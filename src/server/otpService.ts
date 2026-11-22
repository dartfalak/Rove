import crypto from 'crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { emailOtpVerifications, users } from '../db/schema.ts';

export const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const OTP_RESEND_COOLDOWN_MS = 30 * 1000; // 30 seconds
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const OTP_MAX_ISSUES_PER_WINDOW = 6; // Initial + 5 resends per 15 mins

// Dynamic secret read from environment with strong random in-memory fallback (never hardcoded literal)
let cachedFallbackSecret: string | null = null;
function getOtpHmacSecret(): string {
  const configured = process.env.OTP_SECRET?.trim() || process.env.AUTH_SECRET?.trim();
  if (configured) return configured;
  if (!cachedFallbackSecret) {
    cachedFallbackSecret = crypto.randomBytes(32).toString('hex');
  }
  return cachedFallbackSecret;
}

export function generateSixDigitOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export function hashOtp(otp: string, salt: string): string {
  return crypto
    .createHmac('sha256', getOtpHmacSecret())
    .update(`${salt}:${otp}`)
    .digest('hex');
}

export function verifyOtpHash(otp: string, salt: string, expectedHash: string): boolean {
  const actualHex = hashOtp(otp, salt);
  const actualBuf = Buffer.from(actualHex, 'hex');
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export class OtpRateLimitError extends Error {
  statusCode = 429;
  retryAfterSeconds?: number;

  constructor(message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'OtpRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class OtpValidationError extends Error {
  statusCode: number;
  code: 'expired' | 'used' | 'replaced' | 'locked' | 'incorrect' | 'not_found' | 'already_verified';
  remainingAttempts?: number;

  constructor(
    message: string,
    statusCode: number,
    code: OtpValidationError['code'],
    remainingAttempts?: number
  ) {
    super(message);
    this.name = 'OtpValidationError';
    this.statusCode = statusCode;
    this.code = code;
    this.remainingAttempts = remainingAttempts;
  }
}

export async function issueEmailOtp(params: {
  userId: number;
  email: string;
  role: 'student' | 'driver';
  enforceCooldown?: boolean;
}): Promise<{ otp: string; recordId: number; expiresAt: Date; cooldownSeconds: number }> {
  const cleanEmail = params.email.toLowerCase().trim();
  const now = new Date();
  const windowStart = new Date(now.getTime() - OTP_RATE_LIMIT_WINDOW_MS);

  // Check rate-limit across recent OTP issues in the last 15 minutes
  const recentRecords = await db
    .select()
    .from(emailOtpVerifications)
    .where(
      and(
        eq(emailOtpVerifications.userId, params.userId),
        gt(emailOtpVerifications.createdAt, windowStart)
      )
    )
    .orderBy(desc(emailOtpVerifications.createdAt));

  if (recentRecords.length >= OTP_MAX_ISSUES_PER_WINDOW) {
    const oldest = recentRecords[recentRecords.length - 1];
    const resetMs = oldest.createdAt
      ? new Date(oldest.createdAt).getTime() + OTP_RATE_LIMIT_WINDOW_MS - now.getTime()
      : OTP_RATE_LIMIT_WINDOW_MS;
    const retrySec = Math.max(1, Math.ceil(resetMs / 1000));
    throw new OtpRateLimitError(
      'Too many verification code requests. Please wait a few minutes before trying again.',
      retrySec
    );
  }

  if (params.enforceCooldown && recentRecords.length > 0) {
    const latest = recentRecords[0];
    const elapsedMs = now.getTime() - new Date(latest.lastSentAt).getTime();
    if (elapsedMs < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsedMs) / 1000));
      throw new OtpRateLimitError(
        `Please wait ${waitSec} second${waitSec === 1 ? '' : 's'} before requesting a new verification code.`,
        waitSec
      );
    }
  }

  // Invalidate every previous active OTP for this user so older codes can never be reused
  await db
    .update(emailOtpVerifications)
    .set({ invalidatedAt: now })
    .where(
      and(
        eq(emailOtpVerifications.userId, params.userId),
        eq(emailOtpVerifications.isUsed, false),
        isNull(emailOtpVerifications.invalidatedAt)
      )
    );

  const otp = generateSixDigitOtp();
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHash = hashOtp(otp, salt);
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

  const [inserted] = await db
    .insert(emailOtpVerifications)
    .values({
      userId: params.userId,
      email: cleanEmail,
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
    expiresAt,
    cooldownSeconds: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
  };
}

export async function invalidateOtpRecord(recordId: number) {
  await db
    .update(emailOtpVerifications)
    .set({ invalidatedAt: new Date() })
    .where(eq(emailOtpVerifications.id, recordId));
}

export async function verifyUserEmailOtp(params: {
  email: string;
  otp: string;
  role?: 'student' | 'driver';
}): Promise<{ userId: number; email: string; role: string }> {
  const cleanEmail = params.email.toLowerCase().trim();
  const cleanOtp = params.otp.trim();

  if (!/^\d{6}$/.test(cleanOtp)) {
    throw new OtpValidationError('Please enter a valid 6-digit numeric verification code.', 400, 'incorrect');
  }

  const foundUsers = await db
    .select()
    .from(users)
    .where(eq(users.email, cleanEmail));

  if (foundUsers.length === 0) {
    throw new OtpValidationError('No pending account was found for this email address.', 404, 'not_found');
  }

  const user = foundUsers[0];
  if (params.role && user.role !== params.role) {
    throw new OtpValidationError(
      `This email belongs to a ${user.role} account. Please verify from the ${user.role} portal.`,
      403,
      'not_found'
    );
  }

  if (user.emailVerified) {
    throw new OtpValidationError('Your email is already verified. Please sign in to continue.', 400, 'already_verified');
  }

  const userOtps = await db
    .select()
    .from(emailOtpVerifications)
    .where(
      and(
        eq(emailOtpVerifications.userId, user.id),
        eq(emailOtpVerifications.email, cleanEmail)
      )
    )
    .orderBy(desc(emailOtpVerifications.createdAt))
    .limit(10);

  if (userOtps.length === 0) {
    throw new OtpValidationError(
      'No verification code has been issued yet. Please click Resend OTP.',
      400,
      'not_found'
    );
  }

  const now = new Date();
  const activeOtp = userOtps.find((rec) => !rec.isUsed && !rec.invalidatedAt);

  if (!activeOtp) {
    // Check if the entered OTP matches a previously used or invalidated record for clear error feedback
    const matchedUsed = userOtps.find(
      (rec) => rec.isUsed && verifyOtpHash(cleanOtp, rec.salt, rec.otpHash)
    );
    if (matchedUsed) {
      throw new OtpValidationError(
        'This verification code has already been used. Please request a new code.',
        400,
        'used'
      );
    }

    const matchedReplaced = userOtps.find(
      (rec) => Boolean(rec.invalidatedAt) && verifyOtpHash(cleanOtp, rec.salt, rec.otpHash)
    );
    if (matchedReplaced) {
      throw new OtpValidationError(
        'This verification code is no longer valid because a newer code was sent or attempts were exceeded. Please use your latest code or resend a new one.',
        400,
        'replaced'
      );
    }

    throw new OtpValidationError(
      'Your verification code is no longer active. Please request a new verification code.',
      400,
      'replaced'
    );
  }

  // Check if user submitted an older invalidated/used OTP even though a newer active OTP exists
  const matchedPrevious = userOtps
    .filter((rec) => rec.id !== activeOtp.id)
    .find((rec) => verifyOtpHash(cleanOtp, rec.salt, rec.otpHash));
  if (matchedPrevious) {
    throw new OtpValidationError(
      matchedPrevious.isUsed
        ? 'This verification code has already been used. Please enter the latest code.'
        : 'This verification code has been replaced by a newer code. Please enter the latest 6-digit code sent to your email.',
      400,
      matchedPrevious.isUsed ? 'used' : 'replaced'
    );
  }

  if (new Date(activeOtp.expiresAt).getTime() <= now.getTime()) {
    await db
      .update(emailOtpVerifications)
      .set({ invalidatedAt: now })
      .where(eq(emailOtpVerifications.id, activeOtp.id));

    throw new OtpValidationError(
      'This verification code has expired (valid for 5 minutes). Please click Resend OTP for a new code.',
      400,
      'expired'
    );
  }

  if (activeOtp.attemptCount >= OTP_MAX_ATTEMPTS) {
    await db
      .update(emailOtpVerifications)
      .set({ invalidatedAt: now })
      .where(eq(emailOtpVerifications.id, activeOtp.id));

    throw new OtpValidationError(
      'Maximum incorrect attempts reached. This code is locked—please request a new OTP.',
      429,
      'locked',
      0
    );
  }

  const isMatch = verifyOtpHash(cleanOtp, activeOtp.salt, activeOtp.otpHash);
  if (!isMatch) {
    const nextAttempts = activeOtp.attemptCount + 1;
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - nextAttempts);
    const shouldLock = nextAttempts >= OTP_MAX_ATTEMPTS;

    await db
      .update(emailOtpVerifications)
      .set({
        attemptCount: nextAttempts,
        ...(shouldLock ? { invalidatedAt: now } : {}),
      })
      .where(eq(emailOtpVerifications.id, activeOtp.id));

    if (shouldLock) {
      throw new OtpValidationError(
        'Incorrect verification code. Maximum attempts reached—please click Resend OTP to receive a new code.',
        429,
        'locked',
        0
      );
    }

    throw new OtpValidationError(
      `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      400,
      'incorrect',
      remaining
    );
  }

  // Atomically mark OTP used (guards against concurrent replay requests)
  const [consumed] = await db
    .update(emailOtpVerifications)
    .set({
      isUsed: true,
      usedAt: now,
    })
    .where(
      and(
        eq(emailOtpVerifications.id, activeOtp.id),
        eq(emailOtpVerifications.isUsed, false),
        isNull(emailOtpVerifications.invalidatedAt)
      )
    )
    .returning();

  if (!consumed) {
    throw new OtpValidationError(
      'This verification code has already been used. Please request a new code if needed.',
      400,
      'used'
    );
  }

  // Mark user email verified without touching driverProfiles.status or admin approval flags
  await db
    .update(users)
    .set({
      emailVerified: true,
      emailVerifiedAt: now,
    })
    .where(eq(users.id, user.id));

  return {
    userId: user.id,
    email: user.email,
    role: user.role,
  };
}
