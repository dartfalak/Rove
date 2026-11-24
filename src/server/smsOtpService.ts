import crypto from 'crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { smsOtpVerifications } from '../db/schema.ts';
import { toPakistaniE164, validatePakistaniPhone } from '../utils/phoneValidation.ts';

export const SMS_OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const SMS_OTP_RESEND_COOLDOWN_MS = 30 * 1000; // 30 seconds
export const SMS_OTP_MAX_ATTEMPTS = 5;
export const SMS_OTP_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const SMS_OTP_MAX_ISSUES_PER_WINDOW = 5; // Max 5 SMS requests per 15 mins per phone+role
export const PHONE_VERIFICATION_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes to complete registration submit

export function generateSixDigitOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export function hashOtpValue(value: string, salt: string): string {
  return crypto.scryptSync(value, `rove-sms-otp:${salt}`, 32).toString('hex');
}

export function verifyHashedValue(value: string, salt: string, expectedHash: string): boolean {
  const actualHex = hashOtpValue(value, salt);
  const actualBuf = Buffer.from(actualHex, 'hex');
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export class SmsOtpRateLimitError extends Error {
  statusCode = 429;
  retryAfterSeconds: number;

  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.name = 'SmsOtpRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class SmsOtpValidationError extends Error {
  statusCode: number;
  code:
    | 'invalid_phone'
    | 'expired'
    | 'used'
    | 'replaced'
    | 'locked'
    | 'incorrect'
    | 'not_found'
    | 'unverified';
  remainingAttempts?: number;

  constructor(
    message: string,
    statusCode: number,
    code: SmsOtpValidationError['code'],
    remainingAttempts?: number
  ) {
    super(message);
    this.name = 'SmsOtpValidationError';
    this.statusCode = statusCode;
    this.code = code;
    this.remainingAttempts = remainingAttempts;
  }
}

function parseAndValidatePhone(phone: string): { formatted: string; phoneE164: string } {
  const validation = validatePakistaniPhone(phone);
  const e164 = toPakistaniE164(phone);
  if (!validation.isValid || !e164) {
    throw new SmsOtpValidationError(
      validation.error || 'Please enter a valid Pakistani mobile number in +92 3XX XXXXXXX format.',
      400,
      'invalid_phone'
    );
  }
  return { formatted: validation.formatted, phoneE164: e164 };
}

export async function issueSmsOtp(params: {
  phone: string;
  role: 'student' | 'driver';
}): Promise<{
  otp: string;
  recordId: number;
  formattedPhone: string;
  phoneE164: string;
  expiresAt: Date;
  expiresInSeconds: number;
  cooldownSeconds: number;
}> {
  const { formatted, phoneE164 } = parseAndValidatePhone(params.phone);
  const now = new Date();
  const windowStart = new Date(now.getTime() - SMS_OTP_RATE_LIMIT_WINDOW_MS);

  const recentRecords = await db
    .select()
    .from(smsOtpVerifications)
    .where(
      and(
        eq(smsOtpVerifications.phoneE164, phoneE164),
        eq(smsOtpVerifications.role, params.role),
        gt(smsOtpVerifications.createdAt, windowStart)
      )
    )
    .orderBy(desc(smsOtpVerifications.createdAt));

  if (recentRecords.length >= SMS_OTP_MAX_ISSUES_PER_WINDOW) {
    const oldest = recentRecords[recentRecords.length - 1];
    const resetMs = oldest.createdAt
      ? new Date(oldest.createdAt).getTime() + SMS_OTP_RATE_LIMIT_WINDOW_MS - now.getTime()
      : SMS_OTP_RATE_LIMIT_WINDOW_MS;
    const retrySec = Math.max(1, Math.ceil(resetMs / 1000));
    throw new SmsOtpRateLimitError(
      'Too many SMS verification requests. Please wait a few minutes before trying again.',
      retrySec
    );
  }

  if (recentRecords.length > 0) {
    const latest = recentRecords[0];
    const elapsedMs = now.getTime() - new Date(latest.lastSentAt).getTime();
    if (elapsedMs < SMS_OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.max(1, Math.ceil((SMS_OTP_RESEND_COOLDOWN_MS - elapsedMs) / 1000));
      throw new SmsOtpRateLimitError(
        `Please wait ${waitSec} second${waitSec === 1 ? '' : 's'} before requesting a new SMS OTP.`,
        waitSec
      );
    }
  }

  // Invalidate any previously active OTPs for this exact phone + role
  await db
    .update(smsOtpVerifications)
    .set({ invalidatedAt: now })
    .where(
      and(
        eq(smsOtpVerifications.phoneE164, phoneE164),
        eq(smsOtpVerifications.role, params.role),
        eq(smsOtpVerifications.isUsed, false),
        isNull(smsOtpVerifications.invalidatedAt)
      )
    );

  const otp = generateSixDigitOtp();
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHash = hashOtpValue(otp, salt);
  const expiresAt = new Date(now.getTime() + SMS_OTP_TTL_MS);

  const [inserted] = await db
    .insert(smsOtpVerifications)
    .values({
      phone: formatted,
      phoneE164,
      role: params.role,
      otpHash,
      salt,
      expiresAt,
      lastSentAt: now,
      resendCount: recentRecords.length,
      attemptCount: 0,
      isUsed: false,
    })
    .returning();

  return {
    otp,
    recordId: inserted.id,
    formattedPhone: formatted,
    phoneE164,
    expiresAt,
    expiresInSeconds: Math.round(SMS_OTP_TTL_MS / 1000),
    cooldownSeconds: Math.round(SMS_OTP_RESEND_COOLDOWN_MS / 1000),
  };
}

export async function removeFailedSmsOtpRecord(recordId: number) {
  await db.delete(smsOtpVerifications).where(eq(smsOtpVerifications.id, recordId));
}

export async function verifySmsOtp(params: {
  phone: string;
  otp: string;
  role: 'student' | 'driver';
}): Promise<{
  verified: true;
  phone: string;
  phoneE164: string;
  role: 'student' | 'driver';
  verificationToken: string;
  tokenExpiresInSeconds: number;
}> {
  const { formatted, phoneE164 } = parseAndValidatePhone(params.phone);
  const cleanOtp = params.otp.trim();

  if (!/^\d{6}$/.test(cleanOtp)) {
    throw new SmsOtpValidationError(
      'Please enter a valid 6-digit numeric verification code.',
      400,
      'incorrect'
    );
  }

  const history = await db
    .select()
    .from(smsOtpVerifications)
    .where(
      and(
        eq(smsOtpVerifications.phoneE164, phoneE164),
        eq(smsOtpVerifications.role, params.role)
      )
    )
    .orderBy(desc(smsOtpVerifications.createdAt))
    .limit(10);

  if (history.length === 0) {
    throw new SmsOtpValidationError(
      'No verification code has been sent to this phone number. Please click Send OTP.',
      404,
      'not_found'
    );
  }

  const now = new Date();
  const activeOtp = history.find((rec) => !rec.isUsed && !rec.invalidatedAt);

  if (!activeOtp) {
    const matchedUsed = history.find(
      (rec) => rec.isUsed && verifyHashedValue(cleanOtp, rec.salt, rec.otpHash)
    );
    if (matchedUsed) {
      throw new SmsOtpValidationError(
        'This verification code has already been used. Please request a new code.',
        400,
        'used'
      );
    }

    const matchedReplaced = history.find(
      (rec) => Boolean(rec.invalidatedAt) && verifyHashedValue(cleanOtp, rec.salt, rec.otpHash)
    );
    if (matchedReplaced) {
      throw new SmsOtpValidationError(
        'This verification code is no longer valid because a newer code was sent or attempts were exceeded.',
        400,
        'replaced'
      );
    }

    throw new SmsOtpValidationError(
      'Your verification code is no longer active. Please request a new SMS OTP.',
      400,
      'replaced'
    );
  }

  const matchedPrevious = history
    .filter((rec) => rec.id !== activeOtp.id)
    .find((rec) => verifyHashedValue(cleanOtp, rec.salt, rec.otpHash));
  if (matchedPrevious) {
    throw new SmsOtpValidationError(
      matchedPrevious.isUsed
        ? 'This verification code has already been used. Please enter the latest code.'
        : 'This verification code has been replaced by a newer code. Please enter the latest 6-digit SMS code.',
      400,
      matchedPrevious.isUsed ? 'used' : 'replaced'
    );
  }

  if (new Date(activeOtp.expiresAt).getTime() <= now.getTime()) {
    await db
      .update(smsOtpVerifications)
      .set({ invalidatedAt: now })
      .where(eq(smsOtpVerifications.id, activeOtp.id));

    throw new SmsOtpValidationError(
      'This verification code has expired (valid for 5 minutes). Please click Resend OTP.',
      400,
      'expired'
    );
  }

  if (activeOtp.attemptCount >= SMS_OTP_MAX_ATTEMPTS) {
    await db
      .update(smsOtpVerifications)
      .set({ invalidatedAt: now })
      .where(eq(smsOtpVerifications.id, activeOtp.id));

    throw new SmsOtpValidationError(
      'Maximum incorrect attempts reached. This code is locked—please request a new SMS OTP.',
      429,
      'locked',
      0
    );
  }

  const isMatch = verifyHashedValue(cleanOtp, activeOtp.salt, activeOtp.otpHash);
  if (!isMatch) {
    const nextAttempts = activeOtp.attemptCount + 1;
    const remaining = Math.max(0, SMS_OTP_MAX_ATTEMPTS - nextAttempts);
    const shouldLock = nextAttempts >= SMS_OTP_MAX_ATTEMPTS;

    await db
      .update(smsOtpVerifications)
      .set({
        attemptCount: nextAttempts,
        ...(shouldLock ? { invalidatedAt: now } : {}),
      })
      .where(eq(smsOtpVerifications.id, activeOtp.id));

    if (shouldLock) {
      throw new SmsOtpValidationError(
        'Incorrect verification code. Maximum attempts reached—please click Resend OTP.',
        429,
        'locked',
        0
      );
    }

    throw new SmsOtpValidationError(
      `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      400,
      'incorrect',
      remaining
    );
  }

  // Generate single-use server verification proof bound strictly to this exact phone + role
  const rawToken = `pv_${activeOtp.id}_${crypto.randomBytes(24).toString('hex')}`;
  const verificationTokenHash = hashOtpValue(rawToken, activeOtp.salt);
  const tokenExpiresAt = new Date(now.getTime() + PHONE_VERIFICATION_TOKEN_TTL_MS);

  const [consumed] = await db
    .update(smsOtpVerifications)
    .set({
      isUsed: true,
      usedAt: now,
      verificationTokenHash,
      tokenExpiresAt,
    })
    .where(
      and(
        eq(smsOtpVerifications.id, activeOtp.id),
        eq(smsOtpVerifications.isUsed, false),
        isNull(smsOtpVerifications.invalidatedAt)
      )
    )
    .returning();

  if (!consumed) {
    throw new SmsOtpValidationError(
      'This verification code has already been used. Please request a new code.',
      400,
      'used'
    );
  }

  return {
    verified: true,
    phone: formatted,
    phoneE164,
    role: params.role,
    verificationToken: rawToken,
    tokenExpiresInSeconds: Math.round(PHONE_VERIFICATION_TOKEN_TTL_MS / 1000),
  };
}

type DbExecutor = Parameters<Parameters<typeof db.transaction>[0]>[0] | typeof db;

export async function consumePhoneVerificationToken(params: {
  phone: string;
  role: 'student' | 'driver';
  verificationToken: string;
  userId?: number;
  tx?: DbExecutor;
}): Promise<{ otpRecordId: number; phone: string; phoneE164: string }> {
  const executor = params.tx ?? db;
  const { formatted, phoneE164 } = parseAndValidatePhone(params.phone);
  const token = typeof params.verificationToken === 'string' ? params.verificationToken.trim() : '';

  const match = token.match(/^pv_(\d+)_[a-f0-9]{48}$/);
  if (!match) {
    throw new SmsOtpValidationError(
      'Please verify your phone number via SMS OTP before completing registration.',
      403,
      'unverified'
    );
  }

  const recordId = Number(match[1]);
  const rows = await executor
    .select()
    .from(smsOtpVerifications)
    .where(eq(smsOtpVerifications.id, recordId))
    .limit(1);

  const rec = rows[0];
  if (
    !rec ||
    rec.role !== params.role ||
    rec.phoneE164 !== phoneE164 ||
    !rec.isUsed ||
    !rec.verificationTokenHash ||
    !rec.tokenExpiresAt ||
    rec.tokenConsumedAt
  ) {
    throw new SmsOtpValidationError(
      'Phone verification does not match this phone number or has already been used. Please verify your phone number via SMS OTP.',
      403,
      'unverified'
    );
  }

  const now = new Date();
  if (new Date(rec.tokenExpiresAt).getTime() <= now.getTime()) {
    throw new SmsOtpValidationError(
      'Your phone verification session expired. Please request and verify a new SMS OTP.',
      403,
      'expired'
    );
  }

  if (!verifyHashedValue(token, rec.salt, rec.verificationTokenHash)) {
    throw new SmsOtpValidationError(
      'Invalid phone verification proof. Please verify your phone number via SMS OTP.',
      403,
      'unverified'
    );
  }

  const [consumed] = await executor
    .update(smsOtpVerifications)
    .set({
      tokenConsumedAt: now,
      ...(params.userId ? { userId: params.userId } : {}),
    })
    .where(
      and(
        eq(smsOtpVerifications.id, rec.id),
        isNull(smsOtpVerifications.tokenConsumedAt)
      )
    )
    .returning();

  if (!consumed) {
    throw new SmsOtpValidationError(
      'This phone verification has already been used. Please request a new SMS OTP.',
      403,
      'used'
    );
  }

  return {
    otpRecordId: consumed.id,
    phone: formatted,
    phoneE164,
  };
}

export async function linkUserToSmsOtpRecord(otpRecordId: number, userId: number, tx?: DbExecutor) {
  const executor = tx ?? db;
  await executor
    .update(smsOtpVerifications)
    .set({ userId })
    .where(eq(smsOtpVerifications.id, otpRecordId));
}
