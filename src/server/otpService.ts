import crypto from 'crypto';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  approvedDriverEmails,
  driverLocations,
  driverProfiles,
  emailOtpVerifications,
  pendingRegistrations,
  studentProfiles,
  users,
  vehicles,
} from '../db/schema.ts';

export const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const OTP_RESEND_COOLDOWN_MS = 30 * 1000; // 30 seconds
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const OTP_MAX_ISSUES_PER_WINDOW = 6; // Initial + 5 resends per 15 mins

export function normalizeEmail(email: string): string {
  return email.toLowerCase().trim();
}

export function generateRegistrationRef(): string {
  return `reg_${crypto.randomBytes(12).toString('hex')}`;
}

export function generateSixDigitOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

// Per-OTP salted scrypt hash so OTP verification remains deterministic across server restarts/deployments
export function hashOtp(otp: string, salt: string): string {
  return crypto.scryptSync(otp, `rove-otp:${salt}`, 32).toString('hex');
}

export function verifyOtpHash(otp: string, salt: string, expectedHash: string): boolean {
  const actualHex = hashOtp(otp, salt);
  const actualBuf = Buffer.from(actualHex, 'hex');
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return true;
  }

  // Fallback check if a legacy HMAC hash was created when OTP_SECRET/AUTH_SECRET was configured
  const legacySecret = process.env.OTP_SECRET?.trim() || process.env.AUTH_SECRET?.trim();
  if (legacySecret) {
    const legacyHex = crypto
      .createHmac('sha256', legacySecret)
      .update(`${salt}:${otp}`)
      .digest('hex');
    const legacyBuf = Buffer.from(legacyHex, 'hex');
    if (legacyBuf.length === expectedBuf.length && crypto.timingSafeEqual(legacyBuf, expectedBuf)) {
      return true;
    }
  }

  return false;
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

export async function findPendingRegistrationByRef(registrationRef: string) {
  const cleanRef = registrationRef.trim();
  if (!cleanRef) return null;
  const rows = await db
    .select()
    .from(pendingRegistrations)
    .where(eq(pendingRegistrations.registrationRef, cleanRef))
    .limit(1);
  return rows[0] || null;
}

export async function findActivePendingRegistrationByEmail(
  email: string,
  role?: 'student' | 'driver'
) {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return null;

  const conditions = [
    sql`lower(trim(${pendingRegistrations.email})) = ${cleanEmail}`,
    eq(pendingRegistrations.status, 'pending'),
  ];
  if (role) {
    conditions.push(eq(pendingRegistrations.role, role));
  }

  const rows = await db
    .select()
    .from(pendingRegistrations)
    .where(and(...conditions))
    .orderBy(desc(pendingRegistrations.createdAt))
    .limit(1);

  return rows[0] || null;
}

export async function findUserByNormalizedEmail(email: string) {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return null;
  const rows = await db
    .select()
    .from(users)
    .where(sql`lower(trim(${users.email})) = ${cleanEmail}`)
    .orderBy(desc(users.createdAt))
    .limit(1);
  return rows[0] || null;
}

export async function getPendingRegistrationStatus(params: {
  ref?: string;
  email?: string;
  role?: 'student' | 'driver';
}) {
  const nowMs = Date.now();
  let pendingRow = params.ref ? await findPendingRegistrationByRef(params.ref) : null;

  if (pendingRow && pendingRow.status === 'superseded') {
    const newer = await findActivePendingRegistrationByEmail(
      pendingRow.email,
      pendingRow.role === 'driver' ? 'driver' : 'student'
    );
    if (newer) {
      pendingRow = newer;
    } else {
      const existingUser = await findUserByNormalizedEmail(pendingRow.email);
      if (existingUser?.emailVerified) {
        return {
          found: true as const,
          status: 'verified' as const,
          registrationRef: pendingRow.registrationRef,
          email: existingUser.email,
          role: existingUser.role as 'student' | 'driver',
          expiresInSeconds: 0,
          cooldownSeconds: 0,
        };
      }
      pendingRow = null;
    }
  }

  if (!pendingRow && params.email) {
    pendingRow = await findActivePendingRegistrationByEmail(params.email, params.role);
  }

  if (pendingRow) {
    if (pendingRow.status === 'verified') {
      return {
        found: true as const,
        status: 'verified' as const,
        registrationRef: pendingRow.registrationRef,
        email: pendingRow.email,
        role: pendingRow.role as 'student' | 'driver',
        expiresInSeconds: 0,
        cooldownSeconds: 0,
      };
    }

    const latestOtps = await db
      .select()
      .from(emailOtpVerifications)
      .where(
        and(
          eq(emailOtpVerifications.pendingRegistrationId, pendingRow.id),
          eq(emailOtpVerifications.isUsed, false),
          isNull(emailOtpVerifications.invalidatedAt)
        )
      )
      .orderBy(desc(emailOtpVerifications.createdAt))
      .limit(1);

    const anySentOtps =
      latestOtps.length > 0
        ? latestOtps
        : await db
            .select()
            .from(emailOtpVerifications)
            .where(eq(emailOtpVerifications.pendingRegistrationId, pendingRow.id))
            .orderBy(desc(emailOtpVerifications.createdAt))
            .limit(1);

    const activeOtp = latestOtps[0];
    const lastSent = anySentOtps[0];

    const expiresInSeconds = activeOtp
      ? Math.max(0, Math.ceil((new Date(activeOtp.expiresAt).getTime() - nowMs) / 1000))
      : 0;
    const cooldownSeconds = lastSent
      ? Math.max(
          0,
          Math.ceil(
            (new Date(lastSent.lastSentAt).getTime() + OTP_RESEND_COOLDOWN_MS - nowMs) / 1000
          )
        )
      : 0;

    return {
      found: true as const,
      status: 'pending' as const,
      registrationRef: pendingRow.registrationRef,
      email: pendingRow.email,
      role: pendingRow.role as 'student' | 'driver',
      expiresInSeconds,
      cooldownSeconds,
    };
  }

  // Fallback for legacy unverified users created before pending_registrations existed
  if (params.email) {
    const legacyUser = await findUserByNormalizedEmail(params.email);
    if (legacyUser && (legacyUser.role === 'student' || legacyUser.role === 'driver')) {
      if (params.role && legacyUser.role !== params.role) {
        return { found: false as const };
      }
      if (legacyUser.emailVerified) {
        return {
          found: true as const,
          status: 'verified' as const,
          registrationRef: null,
          email: legacyUser.email,
          role: legacyUser.role,
          expiresInSeconds: 0,
          cooldownSeconds: 0,
        };
      }

      const activeOtps = await db
        .select()
        .from(emailOtpVerifications)
        .where(
          and(
            eq(emailOtpVerifications.userId, legacyUser.id),
            eq(emailOtpVerifications.isUsed, false),
            isNull(emailOtpVerifications.invalidatedAt)
          )
        )
        .orderBy(desc(emailOtpVerifications.createdAt))
        .limit(1);

      const anySent =
        activeOtps.length > 0
          ? activeOtps
          : await db
              .select()
              .from(emailOtpVerifications)
              .where(eq(emailOtpVerifications.userId, legacyUser.id))
              .orderBy(desc(emailOtpVerifications.createdAt))
              .limit(1);

      const expiresInSeconds = activeOtps[0]
        ? Math.max(0, Math.ceil((new Date(activeOtps[0].expiresAt).getTime() - nowMs) / 1000))
        : 0;
      const cooldownSeconds = anySent[0]
        ? Math.max(
            0,
            Math.ceil(
              (new Date(anySent[0].lastSentAt).getTime() + OTP_RESEND_COOLDOWN_MS - nowMs) / 1000
            )
          )
        : 0;

      return {
        found: true as const,
        status: 'pending' as const,
        registrationRef: null,
        email: legacyUser.email,
        role: legacyUser.role,
        expiresInSeconds,
        cooldownSeconds,
      };
    }
  }

  return { found: false as const };
}

export async function issueEmailOtp(params: {
  pendingRegistrationId?: number | null;
  registrationRef?: string | null;
  userId?: number | null;
  email: string;
  role: 'student' | 'driver';
  enforceCooldown?: boolean;
}): Promise<{ otp: string; recordId: number; expiresAt: Date; cooldownSeconds: number }> {
  const cleanEmail = normalizeEmail(params.email);
  const now = new Date();
  const windowStart = new Date(now.getTime() - OTP_RATE_LIMIT_WINDOW_MS);

  // Check rate-limit across recent OTP issues for this normalized email + role in the last 15 minutes
  const recentRecords = await db
    .select()
    .from(emailOtpVerifications)
    .where(
      and(
        sql`lower(trim(${emailOtpVerifications.email})) = ${cleanEmail}`,
        eq(emailOtpVerifications.role, params.role),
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

  // Invalidate every previous active OTP for this email+role so older codes can never be reused
  await db
    .update(emailOtpVerifications)
    .set({ invalidatedAt: now })
    .where(
      and(
        sql`lower(trim(${emailOtpVerifications.email})) = ${cleanEmail}`,
        eq(emailOtpVerifications.role, params.role),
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
      userId: params.userId ?? null,
      pendingRegistrationId: params.pendingRegistrationId ?? null,
      registrationRef: params.registrationRef ?? null,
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

async function validateActiveOtpFromHistory(params: {
  cleanOtp: string;
  otpHistory: Array<typeof emailOtpVerifications.$inferSelect>;
  pendingRegistrationId?: number;
}) {
  if (params.otpHistory.length === 0) {
    throw new OtpValidationError(
      'No verification code has been issued yet. Please click Resend OTP.',
      400,
      'not_found'
    );
  }

  const now = new Date();
  const activeOtp = params.otpHistory.find((rec) => {
    if (rec.isUsed || rec.invalidatedAt) return false;
    if (params.pendingRegistrationId !== undefined) {
      return rec.pendingRegistrationId === params.pendingRegistrationId;
    }
    return true;
  });

  if (!activeOtp) {
    const matchedUsed = params.otpHistory.find(
      (rec) => rec.isUsed && verifyOtpHash(params.cleanOtp, rec.salt, rec.otpHash)
    );
    if (matchedUsed) {
      throw new OtpValidationError(
        'This verification code has already been used. Please request a new code.',
        400,
        'used'
      );
    }

    const matchedReplaced = params.otpHistory.find(
      (rec) => Boolean(rec.invalidatedAt) && verifyOtpHash(params.cleanOtp, rec.salt, rec.otpHash)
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
  const matchedPrevious = params.otpHistory
    .filter((rec) => rec.id !== activeOtp.id)
    .find((rec) => verifyOtpHash(params.cleanOtp, rec.salt, rec.otpHash));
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

  const isMatch = verifyOtpHash(params.cleanOtp, activeOtp.salt, activeOtp.otpHash);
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

  return { activeOtp, now };
}

export async function verifyUserEmailOtp(params: {
  registrationRef?: string;
  email?: string;
  otp: string;
  role?: 'student' | 'driver';
}): Promise<{
  userId: number;
  email: string;
  role: string;
  registrationRef: string | null;
  driverStatus?: string;
}> {
  const cleanEmail = params.email ? normalizeEmail(params.email) : '';
  const cleanOtp = params.otp.trim();

  if (!/^\d{6}$/.test(cleanOtp)) {
    throw new OtpValidationError(
      'Please enter a valid 6-digit numeric verification code.',
      400,
      'incorrect'
    );
  }

  // 1. Resolve persistent pending registration (by registrationRef first, then normalized email)
  let pending = params.registrationRef
    ? await findPendingRegistrationByRef(params.registrationRef)
    : null;

  if (pending && cleanEmail && normalizeEmail(pending.email) !== cleanEmail) {
    pending = null;
  }

  if (pending && pending.status === 'superseded') {
    const replacement = await findActivePendingRegistrationByEmail(
      pending.email,
      params.role || (pending.role === 'driver' ? 'driver' : 'student')
    );
    pending = replacement || pending;
  }

  if (!pending && cleanEmail) {
    pending = await findActivePendingRegistrationByEmail(cleanEmail, params.role);
  }

  if (pending) {
    if (params.role && pending.role !== params.role) {
      throw new OtpValidationError(
        `This email belongs to a ${pending.role} account. Please verify from the ${pending.role} portal.`,
        403,
        'not_found'
      );
    }

    if (pending.status === 'verified') {
      throw new OtpValidationError(
        'Your email is already verified. Please sign in to continue.',
        400,
        'already_verified'
      );
    }

    if (pending.status !== 'pending') {
      throw new OtpValidationError(
        'No pending account was found for this email address.',
        404,
        'not_found'
      );
    }

    const pendingEmail = normalizeEmail(pending.email);
    const otpHistory = await db
      .select()
      .from(emailOtpVerifications)
      .where(
        and(
          sql`lower(trim(${emailOtpVerifications.email})) = ${pendingEmail}`,
          eq(emailOtpVerifications.role, pending.role)
        )
      )
      .orderBy(desc(emailOtpVerifications.createdAt))
      .limit(15);

    const { activeOtp, now } = await validateActiveOtpFromHistory({
      cleanOtp,
      otpHistory,
      pendingRegistrationId: pending.id,
    });

    // Atomically consume OTP and create the verified User + Student/Driver profile in one DB transaction
    const completionResult = await db.transaction(async (tx) => {
      const [consumed] = await tx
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

      const existingUsers = await tx
        .select()
        .from(users)
        .where(sql`lower(trim(${users.email})) = ${pendingEmail}`)
        .limit(1);

      if (existingUsers[0]?.emailVerified) {
        await tx
          .update(pendingRegistrations)
          .set({
            status: 'verified',
            completedUserId: existingUsers[0].id,
            verifiedAt: existingUsers[0].emailVerifiedAt || now,
            updatedAt: now,
          })
          .where(eq(pendingRegistrations.id, pending!.id));

        throw new OtpValidationError(
          'Your email is already verified. Please sign in to continue.',
          400,
          'already_verified'
        );
      }

      const payload = (pending!.profilePayload || {}) as Record<string, any>;
      let finalUserId: number;
      let finalDriverStatus: string | undefined;

      if (existingUsers[0]) {
        const [updatedUser] = await tx
          .update(users)
          .set({
            emailVerified: true,
            emailVerifiedAt: now,
            fullName: pending!.fullName,
            phone: pending!.phone,
            passwordHash: pending!.passwordHash,
          })
          .where(eq(users.id, existingUsers[0].id))
          .returning();
        finalUserId = updatedUser.id;
      } else {
        const prefix = pending!.role === 'driver' ? 'driver' : 'student';
        const uid = `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
        const [createdUser] = await tx
          .insert(users)
          .values({
            uid,
            email: pendingEmail,
            fullName: pending!.fullName,
            phone: pending!.phone,
            role: pending!.role,
            passwordHash: pending!.passwordHash,
            emailVerified: true,
            emailVerifiedAt: now,
          })
          .returning();
        finalUserId = createdUser.id;
      }

      if (pending!.role === 'student') {
        const existingStudent = await tx
          .select()
          .from(studentProfiles)
          .where(eq(studentProfiles.userId, finalUserId))
          .limit(1);

        if (existingStudent.length === 0) {
          const homeAddress =
            typeof payload.homeAddress === 'string' ? payload.homeAddress.trim() : '';
          const pickupArea =
            typeof payload.pickupArea === 'string' ? payload.pickupArea.trim() : '';
          const lat = Number(payload.latitude) || 0;
          const lng = Number(payload.longitude) || 0;
          const hasProvidedLocation = Boolean(homeAddress && lat !== 0 && lng !== 0);

          await tx.insert(studentProfiles).values({
            userId: finalUserId,
            studentIdNumber: String(payload.studentIdNumber || '').trim(),
            gender: String(payload.gender || 'female'),
            homeAddress: hasProvidedLocation ? homeAddress : '',
            pickupArea,
            latitude: hasProvidedLocation ? lat : 0,
            longitude: hasProvidedLocation ? lng : 0,
            isLocationConfirmed: hasProvidedLocation,
            defaultDestinationAddress: '',
            defaultDestinationLat: 0,
            defaultDestinationLng: 0,
          });
        }
      } else {
        // Driver account completion: ALWAYS check approvedDriverEmails and NEVER auto-approve unapproved drivers
        const whitelist = await tx
          .select()
          .from(approvedDriverEmails)
          .where(sql`lower(trim(${approvedDriverEmails.email})) = ${pendingEmail}`)
          .limit(1);

        const isAdminApproved = whitelist[0]?.status === 'approved';
        finalDriverStatus = isAdminApproved ? 'approved' : 'pending_approval';

        let driverProfileId: number;
        const existingDriver = await tx
          .select()
          .from(driverProfiles)
          .where(eq(driverProfiles.userId, finalUserId))
          .limit(1);

        if (existingDriver.length === 0) {
          const [createdDriver] = await tx
            .insert(driverProfiles)
            .values({
              userId: finalUserId,
              licenseNumber: String(payload.licenseNumber || '').trim(),
              phone: pending!.phone,
              status: finalDriverStatus,
              isAvailable: isAdminApproved,
            })
            .returning();
          driverProfileId = createdDriver.id;
        } else {
          driverProfileId = existingDriver[0].id;
          finalDriverStatus = existingDriver[0].status;
        }

        const cleanRegNumber =
          typeof payload.registrationNumber === 'string'
            ? payload.registrationNumber.toUpperCase().trim()
            : '';
        if (cleanRegNumber) {
          const existingVehicle = await tx
            .select()
            .from(vehicles)
            .where(eq(vehicles.driverId, driverProfileId))
            .limit(1);
          if (existingVehicle.length === 0) {
            const cleanCapacity = Number(payload.vehicleCapacity);
            await tx.insert(vehicles).values({
              driverId: driverProfileId,
              registrationNumber: cleanRegNumber,
              model: typeof payload.vehicleModel === 'string' ? payload.vehicleModel.trim() : '',
              color: typeof payload.vehicleColor === 'string' ? payload.vehicleColor.trim() : '',
              capacity: !isNaN(cleanCapacity) && cleanCapacity > 0 ? cleanCapacity : 14,
            });
          }
        }

        const existingLoc = await tx
          .select()
          .from(driverLocations)
          .where(eq(driverLocations.driverId, driverProfileId))
          .limit(1);
        if (existingLoc.length === 0) {
          await tx.insert(driverLocations).values({
            driverId: driverProfileId,
            latitude: 0,
            longitude: 0,
            heading: 0,
            speed: 0,
            isSharing: false,
            lastAddress: '',
          });
        }
      }

      await tx
        .update(pendingRegistrations)
        .set({
          status: 'verified',
          completedUserId: finalUserId,
          verifiedAt: now,
          updatedAt: now,
        })
        .where(eq(pendingRegistrations.id, pending!.id));

      await tx
        .update(emailOtpVerifications)
        .set({ userId: finalUserId })
        .where(eq(emailOtpVerifications.id, activeOtp.id));

      return {
        userId: finalUserId,
        email: pendingEmail,
        role: pending!.role,
        registrationRef: pending!.registrationRef,
        driverStatus: finalDriverStatus,
      };
    });

    return completionResult;
  }

  // 2. Fallback: Legacy unverified users created directly in `users`
  if (!cleanEmail) {
    throw new OtpValidationError(
      'No pending account was found for this email address.',
      404,
      'not_found'
    );
  }

  const user = await findUserByNormalizedEmail(cleanEmail);
  if (!user) {
    throw new OtpValidationError(
      'No pending account was found for this email address.',
      404,
      'not_found'
    );
  }

  if (params.role && user.role !== params.role) {
    throw new OtpValidationError(
      `This email belongs to a ${user.role} account. Please verify from the ${user.role} portal.`,
      403,
      'not_found'
    );
  }

  if (user.emailVerified) {
    throw new OtpValidationError(
      'Your email is already verified. Please sign in to continue.',
      400,
      'already_verified'
    );
  }

  const userOtps = await db
    .select()
    .from(emailOtpVerifications)
    .where(
      and(
        eq(emailOtpVerifications.userId, user.id),
        sql`lower(trim(${emailOtpVerifications.email})) = ${cleanEmail}`
      )
    )
    .orderBy(desc(emailOtpVerifications.createdAt))
    .limit(10);

  const { activeOtp, now } = await validateActiveOtpFromHistory({
    cleanOtp,
    otpHistory: userOtps,
  });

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
    registrationRef: null,
  };
}
