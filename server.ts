import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { db } from './src/db/index.ts';
import {
  approvedDriverEmails,
  dailySchedules,
  driverAssignments,
  driverLocations,
  driverProfiles,
  pendingRegistrations,
  studentProfiles,
  trips,
  users,
  vehicles,
} from './src/db/schema.ts';
import { and, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import {
  authenticateUser,
  AuthRequest,
  requireAdmin,
  requireDriver,
  requireStudent,
} from './src/middleware/auth.ts';
import { seedDatabaseIfEmpty } from './src/db/seed.ts';
import {
  calculateDistanceKm,
  runIntelligentAssignment,
  UNIVERSITY_COORDS,
} from './src/server/assignmentAlgorithm.ts';
import {
  createToken,
  hashPassword,
  verifyPassword,
  verifyToken,
} from './src/server/authHelper.ts';
import { reverseGeocode, searchLocations } from './src/server/locationService.ts';
import { computeRoute } from './src/server/routeService.ts';
import {
  buildSharedTripRoute,
  DROPOFF_GEOFENCE_METERS,
  isDriverLocationLiveAndFresh,
  optimizeStopSequence,
  StopRecordForRoute,
} from './src/server/sharedRouteService.ts';
import { isLocationInPakistan, PAKISTAN_LOCATION_ERROR_MSG } from './src/utils/pakistanBoundary.ts';
import { validatePakistaniPhone } from './src/utils/phoneValidation.ts';
import { calculatePickupTimeOneHourBefore } from './src/utils/rideScheduleHelper.ts';
import {
  EmailConfigurationError,
  EmailDeliveryError,
  getEmailProviderStatus,
  sendVerificationOtpEmail,
} from './src/server/emailService.ts';
import {
  findActivePendingRegistrationByEmail,
  findPendingRegistrationByRef,
  findUserByNormalizedEmail,
  generateRegistrationRef,
  getPendingRegistrationStatus,
  invalidateOtpRecord,
  issueEmailOtp,
  normalizeEmail,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  OtpRateLimitError,
  OtpValidationError,
  verifyUserEmailOtp,
} from './src/server/otpService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Real-time WebSocket registry (per userId)
const wsClientsByUserId = new Map<number, Set<WebSocket>>();
const driverDisconnectTimers = new Map<number, NodeJS.Timeout>();

function notifyUserIds(userIds: number[], payload: Record<string, any>) {
  const uniqueIds = Array.from(new Set(userIds));
  const serialized = JSON.stringify(payload);
  for (const uid of uniqueIds) {
    const sockets = wsClientsByUserId.get(uid);
    if (!sockets) continue;
    for (const sock of sockets) {
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(serialized);
      }
    }
  }
}

async function broadcastTripSync(tripId: number, reason: string) {
  try {
    const tripRows = await db
      .select({
        driverUserId: driverProfiles.userId,
      })
      .from(trips)
      .innerJoin(driverProfiles, eq(driverProfiles.id, trips.driverId))
      .where(eq(trips.id, tripId));

    const studentRows = await db
      .select({
        studentUserId: studentProfiles.userId,
      })
      .from(driverAssignments)
      .innerJoin(studentProfiles, eq(studentProfiles.id, driverAssignments.studentId))
      .where(eq(driverAssignments.tripId, tripId));

    const targetIds: number[] = [];
    if (tripRows[0]?.driverUserId) targetIds.push(tripRows[0].driverUserId);
    for (const sr of studentRows) {
      if (sr.studentUserId) targetIds.push(sr.studentUserId);
    }

    notifyUserIds(targetIds, {
      type: 'sync:refresh',
      tripId,
      reason,
      timestamp: Date.now(),
    });
  } catch (err) {
    console.warn('broadcastTripSync warning:', err);
  }
}

async function broadcastDriverTripsSync(driverId: number, driverUserId: number, reason: string) {
  try {
    const driverTrips = await db
      .select({ id: trips.id })
      .from(trips)
      .where(and(eq(trips.driverId, driverId), or(eq(trips.status, 'scheduled'), eq(trips.status, 'on_the_way'))));

    const targetIds: number[] = [driverUserId];
    if (driverTrips.length > 0) {
      const tripIds = driverTrips.map((t) => t.id);
      const studentRows = await db
        .select({ studentUserId: studentProfiles.userId })
        .from(driverAssignments)
        .innerJoin(studentProfiles, eq(studentProfiles.id, driverAssignments.studentId))
        .where(inArray(driverAssignments.tripId, tripIds));
      for (const sr of studentRows) {
        if (sr.studentUserId) targetIds.push(sr.studentUserId);
      }
    }

    notifyUserIds(targetIds, {
      type: 'sync:refresh',
      reason,
      timestamp: Date.now(),
    });
  } catch (err) {
    console.warn('broadcastDriverTripsSync warning:', err);
  }
}

async function broadcastAllDriversIncomingSync(reason: string) {
  try {
    const allDrivers = await db
      .select({ userId: driverProfiles.userId })
      .from(driverProfiles)
      .where(or(eq(driverProfiles.status, 'approved'), eq(driverProfiles.status, 'active')));
    notifyUserIds(
      allDrivers.map((d) => d.userId),
      { type: 'sync:refresh', reason, timestamp: Date.now() }
    );
  } catch (err) {
    console.warn('broadcastAllDriversIncomingSync warning:', err);
  }
}

app.use(express.json());

// Seed core drivers/admin if empty on startup (no dummy students)
seedDatabaseIfEmpty().catch(console.error);

// ==========================================
// REAL LOCATION & ROUTING API PROXY
// ==========================================

// Autocomplete location suggestions while typing (strictly Pakistan)
app.get('/api/locations/autocomplete', async (req, res) => {
  try {
    const query = req.query.q as string;
    if (!query) {
      return res.json([]);
    }
    const results = await searchLocations(query);
    res.json(results);
  } catch (err: any) {
    console.error('Location search error:', err);
    res.status(500).json({ error: 'Location search failed' });
  }
});

// Reverse geocode lat/lng to address (strictly validated in Pakistan)
app.get('/api/locations/reverse', async (req, res) => {
  try {
    const lat = parseFloat(req.query.lat as string);
    const lng = parseFloat(req.query.lng as string);
    if (isNaN(lat) || isNaN(lng)) {
      return res.status(400).json({ error: 'Invalid coordinates' });
    }
    if (!isLocationInPakistan(lat, lng)) {
      return res.status(400).json({ error: PAKISTAN_LOCATION_ERROR_MSG });
    }
    const result = await reverseGeocode(lat, lng);
    res.json(result);
  } catch (err: any) {
    console.error('Reverse geocode error:', err);
    res.status(400).json({ error: err.message || 'Reverse geocode failed' });
  }
});

// Compute actual driving route and road geometry (strictly validated in Pakistan)
app.get('/api/routes/directions', async (req, res) => {
  try {
    const originLat = parseFloat(req.query.originLat as string);
    const originLng = parseFloat(req.query.originLng as string);
    const destLat = parseFloat(req.query.destLat as string);
    const destLng = parseFloat(req.query.destLng as string);

    if (isNaN(originLat) || isNaN(originLng) || isNaN(destLat) || isNaN(destLng)) {
      return res.status(400).json({ error: 'Valid origin and destination coordinates are required.' });
    }

    if (!isLocationInPakistan(originLat, originLng) || !isLocationInPakistan(destLat, destLng)) {
      return res.status(400).json({ error: PAKISTAN_LOCATION_ERROR_MSG });
    }

    const route = await computeRoute(originLat, originLng, destLat, destLng);
    res.json(route);
  } catch (err: any) {
    console.error('Route calculation error:', err);
    const msg = err.message || 'Road routing data is currently unavailable.';
    const status = msg.includes('Pakistan') ? 400 : 503;
    res.status(status).json({ error: msg, unavailable: status === 503 });
  }
});

// ==========================================
// AUTHENTICATION API (STUDENTS & DRIVERS)
// ==========================================

// Get current user session
app.get('/api/auth/me', authenticateUser, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    let profileData: any = null;
    let vehicleData: any = null;

    if (user.role === 'student') {
      const student = await db
        .select()
        .from(studentProfiles)
        .where(eq(studentProfiles.userId, user.id));
      profileData = student[0] || null;
    } else if (user.role === 'driver') {
      const driver = await db
        .select()
        .from(driverProfiles)
        .where(eq(driverProfiles.userId, user.id));
      profileData = driver[0] || null;

      if (profileData) {
        const vehicle = await db
          .select()
          .from(vehicles)
          .where(eq(vehicles.driverId, profileData.id));
        vehicleData = vehicle[0] || null;
      }
    }

    res.json({
      user: {
        id: user.id,
        uid: user.uid,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
        role: user.role,
        avatarUrl: user.avatarUrl,
      },
      profile: profileData,
      vehicle: vehicleData,
    });
  } catch (err: any) {
    console.error('Error fetching current user:', err);
    res.status(500).json({ error: 'Failed to retrieve profile' });
  }
});

// Explicit user logout: if driver, immediately terminate any active GPS sharing session
app.post('/api/auth/logout', authenticateUser, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    if (user.role === 'driver') {
      const driverRows = await db
        .select()
        .from(driverProfiles)
        .where(eq(driverProfiles.userId, user.id));
      if (driverRows[0]) {
        await db
          .update(driverLocations)
          .set({
            isSharing: false,
            gpsMode: null,
            activeTripId: null,
            speed: 0,
            lastAddress: '',
            updatedAt: new Date(),
          })
          .where(eq(driverLocations.driverId, driverRows[0].id));
        await broadcastDriverTripsSync(driverRows[0].id, user.id, 'driver:logout_gps_stopped');
      }
    }
    res.json({ success: true, message: 'Signed out cleanly.' });
  } catch (err: any) {
    console.error('Logout error:', err);
    res.status(500).json({ error: 'Failed to complete sign out' });
  }
});

// Student Sign-Up (persists pending_registration + issues linked 6-digit email OTP)
app.post('/api/auth/student/register', async (req, res) => {
  try {
    const {
      fullName,
      email,
      password,
      phone,
      studentIdNumber,
      gender,
      homeAddress,
      pickupArea,
      latitude,
      longitude,
    } = req.body;

    if (!fullName || !email || !password || !studentIdNumber || !phone) {
      return res
        .status(400)
        .json({ error: 'Full name, email, password, Student ID, and phone number are required.' });
    }

    const cleanEmail = normalizeEmail(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const phoneCheck = validatePakistaniPhone(phone);
    if (!phoneCheck.isValid) {
      return res.status(400).json({ error: phoneCheck.error || 'Invalid Pakistani phone number.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    // Check if verified/legacy user already exists
    const existingUser = await findUserByNormalizedEmail(cleanEmail);
    if (existingUser) {
      if (!existingUser.emailVerified && existingUser.role === 'student') {
        return res.status(409).json({
          error:
            'An account with this email is already registered and awaiting email verification. Please enter your verification code or request a new OTP.',
          requiresEmailVerification: true,
          email: existingUser.email,
          role: 'student',
        });
      }
      return res.status(400).json({ error: 'An account with this email already exists.' });
    }

    const emailStatus = getEmailProviderStatus();
    if (!emailStatus.configured) {
      return res.status(503).json({
        error: `Email verification service is not configured. Please set ${emailStatus.missingVars.join(', ')} (or RESEND_API_KEY) on the server.`,
      });
    }

    const hasProvidedLocation = Boolean(
      homeAddress &&
        typeof homeAddress === 'string' &&
        homeAddress.trim() &&
        latitude &&
        longitude &&
        Number(latitude) !== 0 &&
        Number(longitude) !== 0
    );

    const passwordHash = hashPassword(password);
    const registrationRef = generateRegistrationRef();
    const now = new Date();

    // Supersede any earlier pending registration for this email + student role
    await db
      .update(pendingRegistrations)
      .set({ status: 'superseded', updatedAt: now })
      .where(
        and(
          sql`lower(trim(${pendingRegistrations.email})) = ${cleanEmail}`,
          eq(pendingRegistrations.role, 'student'),
          eq(pendingRegistrations.status, 'pending')
        )
      );

    const [pending] = await db
      .insert(pendingRegistrations)
      .values({
        registrationRef,
        email: cleanEmail,
        role: 'student',
        fullName: fullName.trim(),
        phone: phoneCheck.formatted,
        passwordHash,
        profilePayload: {
          studentIdNumber: studentIdNumber.trim(),
          gender: gender || 'female',
          homeAddress: hasProvidedLocation ? homeAddress.trim() : '',
          pickupArea: pickupArea && typeof pickupArea === 'string' ? pickupArea.trim() : '',
          latitude: hasProvidedLocation ? Number(latitude) : 0,
          longitude: hasProvidedLocation ? Number(longitude) : 0,
          isLocationConfirmed: hasProvidedLocation,
        },
        status: 'pending',
      })
      .returning();

    let issuedOtp: { otp: string; recordId: number; expiresAt: Date; cooldownSeconds: number };
    try {
      issuedOtp = await issueEmailOtp({
        pendingRegistrationId: pending.id,
        registrationRef: pending.registrationRef,
        email: cleanEmail,
        role: 'student',
      });
      await sendVerificationOtpEmail({
        toEmail: cleanEmail,
        otp: issuedOtp.otp,
        recipientName: pending.fullName,
      });
    } catch (emailErr: any) {
      // Remove failed pending registration (cascades its OTP) so user never lands on a broken verify screen
      await db.delete(pendingRegistrations).where(eq(pendingRegistrations.id, pending.id));
      console.error('Failed to send student verification email:', emailErr);
      if (emailErr instanceof OtpRateLimitError) {
        return res.status(429).json({
          error: emailErr.message,
          retryAfterSeconds: emailErr.retryAfterSeconds,
        });
      }
      if (emailErr instanceof EmailConfigurationError) {
        return res.status(503).json({ error: emailErr.message });
      }
      if (emailErr instanceof EmailDeliveryError) {
        return res.status(502).json({ error: emailErr.message });
      }
      return res.status(502).json({
        error: 'Unable to send verification email right now. Please verify your email address and try again.',
      });
    }

    res.status(201).json({
      requiresEmailVerification: true,
      registrationRef: pending.registrationRef,
      email: cleanEmail,
      role: 'student',
      expiresInSeconds: Math.round(OTP_TTL_MS / 1000),
      cooldownSeconds: issuedOtp.cooldownSeconds,
      message:
        'We’ve sent a verification code to your email address. Please enter the 6-digit code to verify your account.',
    });
  } catch (err: any) {
    console.error('Student registration error:', err);
    res.status(500).json({ error: 'Registration failed. Please check inputs and try again.' });
  }
});

// Student Login (enforces email verification before issuing access token)
app.post('/api/auth/student/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const cleanEmail = normalizeEmail(email);
    const user = await findUserByNormalizedEmail(cleanEmail);

    if (!user) {
      const pending = await findActivePendingRegistrationByEmail(cleanEmail);
      if (pending) {
        if (pending.role !== 'student') {
          return res
            .status(403)
            .json({ error: 'This account is not registered as a Student. Please use the Driver login.' });
        }
        const pendingPwMatch = verifyPassword(password, pending.passwordHash);
        if (!pendingPwMatch) {
          return res.status(401).json({ error: 'Invalid email or password.' });
        }
        return res.status(403).json({
          error: 'Please verify your email address before signing in.',
          requiresEmailVerification: true,
          registrationRef: pending.registrationRef,
          email: pending.email,
          role: 'student',
        });
      }
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (user.role !== 'student') {
      return res
        .status(403)
        .json({ error: 'This account is not registered as a Student. Please use the Driver login.' });
    }

    const isMatch = verifyPassword(password, user.passwordHash || '');
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (!user.emailVerified) {
      return res.status(403).json({
        error: 'Please verify your email address before signing in.',
        requiresEmailVerification: true,
        email: user.email,
        role: 'student',
      });
    }

    const studentRecord = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, user.id));

    const token = createToken({
      id: user.id,
      uid: user.uid,
      email: user.email,
      role: user.role,
    });

    res.json({
      message: 'Student login successful.',
      token,
      user: {
        id: user.id,
        uid: user.uid,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
        role: user.role,
      },
      profile: studentRecord[0] || null,
    });
  } catch (err: any) {
    console.error('Student login error:', err);
    res.status(500).json({ error: 'Authentication service temporarily unavailable. Please try again.' });
  }
});

// Driver Sign-Up (preserves admin driver-approval check + persists pending_registration & sends 6-digit email OTP)
app.post('/api/auth/driver/register', async (req, res) => {
  try {
    const {
      fullName,
      email,
      password,
      phone,
      licenseNumber,
      vehicleModel,
      registrationNumber,
      vehicleColor,
      vehicleCapacity,
    } = req.body;

    if (!fullName || !email || !password || !licenseNumber || !phone) {
      return res.status(400).json({
        error: 'Full name, email, password, license number, and phone number are required.',
      });
    }

    const cleanEmail = normalizeEmail(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const phoneCheck = validatePakistaniPhone(phone);
    if (!phoneCheck.isValid) {
      return res.status(400).json({ error: phoneCheck.error || 'Invalid Pakistani phone number.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    // Check if driver email is authorized by Rove transport administration
    const approvalCheck = await db
      .select()
      .from(approvedDriverEmails)
      .where(
        and(
          sql`lower(trim(${approvedDriverEmails.email})) = ${cleanEmail}`,
          eq(approvedDriverEmails.status, 'approved')
        )
      );

    if (approvalCheck.length === 0) {
      return res.status(403).json({
        error: 'Driver registration is restricted. Please contact the Rove administrator for approval.',
      });
    }

    const existingUser = await findUserByNormalizedEmail(cleanEmail);
    if (existingUser) {
      if (!existingUser.emailVerified && existingUser.role === 'driver') {
        return res.status(409).json({
          error:
            'A driver account with this email is already registered and awaiting email verification. Please enter your verification code or request a new OTP.',
          requiresEmailVerification: true,
          email: existingUser.email,
          role: 'driver',
        });
      }
      return res.status(400).json({ error: 'An account with this email already exists.' });
    }

    const cleanRegNumber =
      typeof registrationNumber === 'string' ? registrationNumber.toUpperCase().trim() : '';
    if (cleanRegNumber) {
      const existingPlate = await db
        .select({ id: vehicles.id })
        .from(vehicles)
        .where(eq(vehicles.registrationNumber, cleanRegNumber))
        .limit(1);
      if (existingPlate.length > 0) {
        return res.status(400).json({ error: 'This vehicle registration number is already registered.' });
      }
    }

    const emailStatus = getEmailProviderStatus();
    if (!emailStatus.configured) {
      return res.status(503).json({
        error: `Email verification service is not configured. Please set ${emailStatus.missingVars.join(', ')} (or RESEND_API_KEY) on the server.`,
      });
    }

    const passwordHash = hashPassword(password);
    const registrationRef = generateRegistrationRef();
    const now = new Date();
    const cleanModel = typeof vehicleModel === 'string' ? vehicleModel.trim() : '';
    const cleanColor = typeof vehicleColor === 'string' ? vehicleColor.trim() : '';
    const cleanCapacity = Number(vehicleCapacity);

    await db
      .update(pendingRegistrations)
      .set({ status: 'superseded', updatedAt: now })
      .where(
        and(
          sql`lower(trim(${pendingRegistrations.email})) = ${cleanEmail}`,
          eq(pendingRegistrations.role, 'driver'),
          eq(pendingRegistrations.status, 'pending')
        )
      );

    const [pending] = await db
      .insert(pendingRegistrations)
      .values({
        registrationRef,
        email: cleanEmail,
        role: 'driver',
        fullName: fullName.trim(),
        phone: phoneCheck.formatted,
        passwordHash,
        profilePayload: {
          licenseNumber: licenseNumber.trim(),
          vehicleModel: cleanModel,
          registrationNumber: cleanRegNumber,
          vehicleColor: cleanColor,
          vehicleCapacity: !isNaN(cleanCapacity) && cleanCapacity > 0 ? cleanCapacity : 14,
        },
        status: 'pending',
      })
      .returning();

    let issuedOtp: { otp: string; recordId: number; expiresAt: Date; cooldownSeconds: number };
    try {
      issuedOtp = await issueEmailOtp({
        pendingRegistrationId: pending.id,
        registrationRef: pending.registrationRef,
        email: cleanEmail,
        role: 'driver',
      });
      await sendVerificationOtpEmail({
        toEmail: cleanEmail,
        otp: issuedOtp.otp,
        recipientName: pending.fullName,
      });
    } catch (emailErr: any) {
      await db.delete(pendingRegistrations).where(eq(pendingRegistrations.id, pending.id));
      console.error('Failed to send driver verification email:', emailErr);
      if (emailErr instanceof OtpRateLimitError) {
        return res.status(429).json({
          error: emailErr.message,
          retryAfterSeconds: emailErr.retryAfterSeconds,
        });
      }
      if (emailErr instanceof EmailConfigurationError) {
        return res.status(503).json({ error: emailErr.message });
      }
      if (emailErr instanceof EmailDeliveryError) {
        return res.status(502).json({ error: emailErr.message });
      }
      return res.status(502).json({
        error: 'Unable to send verification email right now. Please verify your email address and try again.',
      });
    }

    res.status(201).json({
      requiresEmailVerification: true,
      registrationRef: pending.registrationRef,
      email: cleanEmail,
      role: 'driver',
      expiresInSeconds: Math.round(OTP_TTL_MS / 1000),
      cooldownSeconds: issuedOtp.cooldownSeconds,
      message:
        'We’ve sent a verification code to your email address. Please enter the 6-digit code to verify your account.',
    });
  } catch (err: any) {
    console.error('Driver registration error:', err);
    res.status(500).json({ error: 'Driver registration failed. Check inputs.' });
  }
});

// Driver Login (enforces email verification AND existing admin approval checks)
app.post('/api/auth/driver/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const cleanEmail = normalizeEmail(email);
    const user = await findUserByNormalizedEmail(cleanEmail);

    if (!user) {
      const pending = await findActivePendingRegistrationByEmail(cleanEmail);
      if (pending) {
        if (pending.role !== 'driver') {
          return res
            .status(403)
            .json({ error: 'This account is not registered as a Driver. Please use the Student login.' });
        }
        const pendingPwMatch = verifyPassword(password, pending.passwordHash);
        if (!pendingPwMatch) {
          return res.status(401).json({ error: 'Invalid driver email or password.' });
        }
        return res.status(403).json({
          error: 'Please verify your email address before signing in.',
          requiresEmailVerification: true,
          registrationRef: pending.registrationRef,
          email: pending.email,
          role: 'driver',
        });
      }
      return res.status(401).json({ error: 'Invalid driver email or password.' });
    }

    if (user.role !== 'driver') {
      return res
        .status(403)
        .json({ error: 'This account is not registered as a Driver. Please use the Student login.' });
    }

    const isMatch = verifyPassword(password, user.passwordHash || '');
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid driver email or password.' });
    }

    if (!user.emailVerified) {
      return res.status(403).json({
        error: 'Please verify your email address before signing in.',
        requiresEmailVerification: true,
        email: user.email,
        role: 'driver',
      });
    }

    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, user.id));

    if (driverRecord.length > 0) {
      const driverStatus = driverRecord[0].status;
      if (driverStatus === 'pending_approval') {
        return res.status(403).json({
          error: 'Your driver account is pending approval by the administrator. Please contact Rove transport office.',
        });
      }
      if (driverStatus === 'rejected') {
        return res.status(403).json({
          error: 'Your driver account registration has been rejected by the administrator.',
        });
      }
    }

    const whitelistRows = await db
      .select()
      .from(approvedDriverEmails)
      .where(sql`lower(trim(${approvedDriverEmails.email})) = ${normalizeEmail(user.email)}`);
    if (whitelistRows.length > 0 && whitelistRows[0].status === 'revoked') {
      return res.status(403).json({
        error: 'Your driver authorization has been revoked by the administrator.',
      });
    }

    let vehicleData = null;
    if (driverRecord.length > 0) {
      const v = await db.select().from(vehicles).where(eq(vehicles.driverId, driverRecord[0].id));
      vehicleData = v[0] || null;
    }

    const token = createToken({
      id: user.id,
      uid: user.uid,
      email: user.email,
      role: user.role,
    });

    res.json({
      message: 'Driver login successful.',
      token,
      user: {
        id: user.id,
        uid: user.uid,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
        role: user.role,
      },
      profile: driverRecord[0] || null,
      vehicle: vehicleData,
    });
  } catch (err: any) {
    console.error('Driver login error:', err);
    res.status(500).json({ error: 'Authentication service temporarily unavailable. Please try again.' });
  }
});

// Restore Pending Registration State Across Browser Refresh (no secrets exposed)
app.get('/api/auth/pending-registration', async (req, res) => {
  try {
    const ref = typeof req.query.ref === 'string' ? req.query.ref.trim() : undefined;
    const email = typeof req.query.email === 'string' ? req.query.email.trim() : undefined;
    const rawRole = typeof req.query.role === 'string' ? req.query.role.trim() : undefined;
    const role = rawRole === 'student' || rawRole === 'driver' ? rawRole : undefined;

    if (!ref && !email) {
      return res.status(400).json({ error: 'Registration reference or email is required.' });
    }

    const status = await getPendingRegistrationStatus({ ref, email, role });
    if (!status.found) {
      return res.status(404).json({ found: false, error: 'No pending account found for this email address.' });
    }

    res.json(status);
  } catch (err: any) {
    console.error('Pending registration status lookup error:', err);
    res.status(500).json({ error: 'Unable to check pending registration status.' });
  }
});

// Verify 6-Digit Email OTP (Student & Driver; completes pending registration & preserves driver approval status)
app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const { registrationRef, email, otp, role } = req.body as {
      registrationRef?: string;
      email?: string;
      otp?: string;
      role?: 'student' | 'driver';
    };

    if ((!registrationRef && !email) || !otp) {
      return res.status(400).json({ error: 'Email address and 6-digit verification code are required.' });
    }

    const normalizedRole = role === 'student' || role === 'driver' ? role : undefined;
    const verified = await verifyUserEmailOtp({
      registrationRef,
      email,
      otp,
      role: normalizedRole,
    });

    let requiresAdminApproval = false;
    if (verified.role === 'driver') {
      const driverStatus =
        verified.driverStatus ??
        (
          await db
            .select()
            .from(driverProfiles)
            .where(eq(driverProfiles.userId, verified.userId))
        )[0]?.status;

      const whitelist = await db
        .select()
        .from(approvedDriverEmails)
        .where(sql`lower(trim(${approvedDriverEmails.email})) = ${normalizeEmail(verified.email)}`);

      const isDriverApproved =
        driverStatus === 'approved' &&
        (whitelist.length === 0 || whitelist[0].status === 'approved');
      requiresAdminApproval = !isDriverApproved;
    }

    res.json({
      success: true,
      verified: true,
      registrationRef: verified.registrationRef,
      email: verified.email,
      role: verified.role,
      requiresAdminApproval,
      message:
        verified.role === 'driver' && requiresAdminApproval
          ? 'Email verified successfully! Your driver account is pending administrator approval before you can sign in.'
          : 'Email verified successfully! You can now sign in to your Rove account.',
    });
  } catch (err: any) {
    if (err instanceof OtpValidationError) {
      return res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
        remainingAttempts: err.remainingAttempts,
      });
    }
    console.error('Verify OTP error:', err);
    res.status(500).json({ error: 'Unable to verify code right now. Please try again.' });
  }
});

// Resend 6-Digit Email OTP (works seamlessly via registrationRef OR normalized email across pending_registrations & legacy users)
app.post('/api/auth/resend-otp', async (req, res) => {
  try {
    const { registrationRef, email, role } = req.body as {
      registrationRef?: string;
      email?: string;
      role?: 'student' | 'driver';
    };

    const cleanEmail = email ? normalizeEmail(email) : '';
    const normalizedRole = role === 'student' || role === 'driver' ? role : undefined;

    if (!registrationRef && !cleanEmail) {
      return res.status(400).json({ error: 'Email address is required.' });
    }

    // 1. Resolve active pending_registrations row first
    let pending = registrationRef ? await findPendingRegistrationByRef(registrationRef) : null;
    if (pending && cleanEmail && normalizeEmail(pending.email) !== cleanEmail) {
      pending = null;
    }
    if (pending && pending.status === 'superseded') {
      const replacement = await findActivePendingRegistrationByEmail(
        pending.email,
        normalizedRole || (pending.role === 'driver' ? 'driver' : 'student')
      );
      pending = replacement || pending;
    }
    if (!pending && cleanEmail) {
      pending = await findActivePendingRegistrationByEmail(cleanEmail, normalizedRole);
    }

    let targetEmail = '';
    let targetName = '';
    let targetRole: 'student' | 'driver' | null = null;
    let pendingRegistrationId: number | null = null;
    let targetRef: string | null = null;
    let legacyUserId: number | null = null;

    if (pending) {
      if (normalizedRole && pending.role !== normalizedRole) {
        return res.status(403).json({
          error: `This email belongs to a ${pending.role} account. Please switch to the ${pending.role} portal.`,
        });
      }
      if (pending.status === 'verified') {
        return res.status(400).json({
          error: 'This email address is already verified. Please sign in.',
          alreadyVerified: true,
        });
      }
      if (pending.status === 'pending') {
        targetEmail = normalizeEmail(pending.email);
        targetName = pending.fullName;
        targetRole = pending.role === 'driver' ? 'driver' : 'student';
        pendingRegistrationId = pending.id;
        targetRef = pending.registrationRef;
      }
    }

    // 2. Fallback to legacy users table if no active pending_registrations row
    if (!targetEmail && cleanEmail) {
      const user = await findUserByNormalizedEmail(cleanEmail);
      if (user) {
        if (normalizedRole && user.role !== normalizedRole) {
          return res.status(403).json({
            error: `This email belongs to a ${user.role} account. Please switch to the ${user.role} portal.`,
          });
        }
        if (user.emailVerified) {
          return res.status(400).json({
            error: 'This email address is already verified. Please sign in.',
            alreadyVerified: true,
          });
        }
        if (user.role !== 'student' && user.role !== 'driver') {
          return res.status(400).json({ error: 'Unsupported account role for OTP verification.' });
        }
        targetEmail = normalizeEmail(user.email);
        targetName = user.fullName;
        targetRole = user.role;
        legacyUserId = user.id;
      }
    }

    if (!targetEmail || !targetRole) {
      return res.status(404).json({ error: 'No pending account found for this email address.' });
    }

    const emailStatus = getEmailProviderStatus();
    if (!emailStatus.configured) {
      return res.status(503).json({
        error: `Email verification service is not configured. Please set ${emailStatus.missingVars.join(', ')} (or RESEND_API_KEY) on the server.`,
      });
    }

    const issued = await issueEmailOtp({
      pendingRegistrationId,
      registrationRef: targetRef,
      userId: legacyUserId,
      email: targetEmail,
      role: targetRole,
      enforceCooldown: true,
    });

    try {
      await sendVerificationOtpEmail({
        toEmail: targetEmail,
        otp: issued.otp,
        recipientName: targetName,
      });
    } catch (emailErr: any) {
      await invalidateOtpRecord(issued.recordId);
      console.error('Resend OTP email delivery failed:', emailErr);
      if (emailErr instanceof EmailConfigurationError) {
        return res.status(503).json({ error: emailErr.message });
      }
      if (emailErr instanceof EmailDeliveryError) {
        return res.status(502).json({ error: emailErr.message });
      }
      return res.status(502).json({ error: 'Failed to send verification email. Please try again.' });
    }

    res.json({
      success: true,
      registrationRef: targetRef,
      email: targetEmail,
      role: targetRole,
      expiresInSeconds: Math.round(OTP_TTL_MS / 1000),
      cooldownSeconds: issued.cooldownSeconds,
      message: 'A new 6-digit verification code has been sent to your email address.',
    });
  } catch (err: any) {
    if (err instanceof OtpRateLimitError) {
      return res.status(429).json({
        error: err.message,
        retryAfterSeconds: err.retryAfterSeconds,
      });
    }
    console.error('Resend OTP error:', err);
    res.status(500).json({ error: 'Failed to resend verification code.' });
  }
});

// ==========================================
// STUDENT EXPERIENCE API
// ==========================================

// Student Dashboard: get student's ride requests, current schedule, privacy-safe shared route, sequential ETA & status
app.get('/api/student/dashboard', authenticateUser, requireStudent, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const dateStr = (req.query.date as string) || new Date().toISOString().split('T')[0];

    let studentRecord = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, user.id));

    if (studentRecord.length === 0) {
      const [healed] = await db
        .insert(studentProfiles)
        .values({
          userId: user.id,
          studentIdNumber: '',
          gender: 'female',
          homeAddress: '',
          pickupArea: '',
          latitude: 0,
          longitude: 0,
          isLocationConfirmed: false,
          defaultDestinationAddress: '',
          defaultDestinationLat: 0,
          defaultDestinationLng: 0,
        })
        .returning();
      studentRecord = [healed];
    }

    const student = studentRecord[0];

    // Find schedule for this date
    const scheduleRecords = await db
      .select()
      .from(dailySchedules)
      .where(
        and(
          eq(dailySchedules.studentId, student.id),
          eq(dailySchedules.scheduleDate, dateStr)
        )
      );

    const currentSchedule = scheduleRecords[0] || null;

    // Also get all scheduled dates for this student (history / upcoming)
    const rawStudentRides = await db
      .select()
      .from(dailySchedules)
      .where(eq(dailySchedules.studentId, student.id))
      .orderBy(desc(dailySchedules.scheduleDate))
      .limit(10);

    const rideIds = rawStudentRides.map((r) => r.id);
    const completedRideIds = new Set<number>();
    if (rideIds.length > 0) {
      const rideAssignments = await db
        .select({
          scheduleId: driverAssignments.scheduleId,
          assignmentStatus: driverAssignments.status,
          tripStatus: trips.status,
        })
        .from(driverAssignments)
        .innerJoin(trips, eq(trips.id, driverAssignments.tripId))
        .where(inArray(driverAssignments.scheduleId, rideIds));
      for (const ra of rideAssignments) {
        if (ra.tripStatus === 'completed' || ra.assignmentStatus === 'dropped') {
          completedRideIds.add(ra.scheduleId);
        }
      }
    }
    const allStudentRides = rawStudentRides.map((r) => ({
      ...r,
      isCompleted: completedRideIds.has(r.id),
    }));

    let assignedPickupTrip: any = null;
    let assignedDropoffTrip: any = null;

    if (currentSchedule) {
      const assignments = await db
        .select({
          assignment: driverAssignments,
          trip: trips,
          driver: driverProfiles,
          driverUser: users,
          vehicle: vehicles,
          driverLocation: driverLocations,
        })
        .from(driverAssignments)
        .innerJoin(trips, eq(trips.id, driverAssignments.tripId))
        .innerJoin(driverProfiles, eq(driverProfiles.id, trips.driverId))
        .innerJoin(users, eq(users.id, driverProfiles.userId))
        .leftJoin(vehicles, eq(vehicles.driverId, driverProfiles.id))
        .leftJoin(driverLocations, eq(driverLocations.driverId, driverProfiles.id))
        .where(eq(driverAssignments.scheduleId, currentSchedule.id));

      for (const item of assignments) {
        // Query all stop coordinates on this trip ONLY on the server to compute the continuous shared route
        // and sequential ETA. Never expose other students' PII or addresses to the caller.
        const allTripStops = await db
          .select({
            assignment: driverAssignments,
            schedule: dailySchedules,
          })
          .from(driverAssignments)
          .innerJoin(dailySchedules, eq(dailySchedules.id, driverAssignments.scheduleId))
          .where(eq(driverAssignments.tripId, item.trip.id))
          .orderBy(driverAssignments.stopOrder);

        const routeStops: StopRecordForRoute[] = allTripStops.map((s) => ({
          assignmentId: s.assignment.id,
          scheduleId: s.schedule.id,
          studentId: s.assignment.studentId,
          stopOrder: s.assignment.stopOrder,
          assignmentStatus: s.assignment.status,
          pickupTiming: s.schedule.pickupTiming,
          pickupLat: s.schedule.pickupLat,
          pickupLng: s.schedule.pickupLng,
          destinationAddress: s.schedule.destinationAddress,
          destinationLat: s.schedule.destinationLat,
          destinationLng: s.schedule.destinationLng,
        }));

        const effectiveDriverLocation =
          item.trip.tripType === 'dropoff' &&
          item.trip.status === 'scheduled' &&
          item.driverLocation?.activeTripId !== item.trip.id
            ? null
            : item.driverLocation;

        const summary = await buildSharedTripRoute({
          tripStatus: item.trip.status,
          tripType: item.trip.tripType === 'dropoff' ? 'dropoff' : 'pickup',
          stops: routeStops,
          driverLocation: effectiveDriverLocation,
        });

        // Clear stale isSharing flag only if abandoned beyond freshness threshold
        if (item.driverLocation?.isSharing && !isDriverLocationLiveAndFresh(item.driverLocation)) {
          await db
            .update(driverLocations)
            .set({ isSharing: false, gpsMode: null, activeTripId: null, speed: 0, lastAddress: '' })
            .where(eq(driverLocations.id, item.driverLocation.id));
        }

        const evalForStudent = summary.stopEvaluations.get(item.assignment.id);
        const isLive = summary.isDriverLive && item.driverLocation;
        const gpsAgeMs = item.driverLocation?.updatedAt
          ? Date.now() - new Date(item.driverLocation.updatedAt).getTime()
          : Infinity;
        const gpsStatus = isLive
          ? gpsAgeMs > 60_000
            ? 'paused'
            : 'active'
          : 'stopped';

        const formattedTrip = {
          tripId: item.trip.id,
          tripType: item.trip.tripType,
          timing: item.trip.timing,
          status: item.trip.status,
          stopOrder: item.assignment.stopOrder,
          assignmentStatus: item.assignment.status,
          droppedAt: item.assignment.droppedAt ? item.assignment.droppedAt.toISOString() : null,
          stopsAheadCount: evalForStudent?.stopsAheadCount ?? 0,
          totalStops: evalForStudent?.totalStops ?? 1,
          pickupStatusCode: evalForStudent?.pickupStatusCode ?? 'driver_assigned',
          pickupStatusLabel: evalForStudent?.pickupStatusLabel ?? 'Driver Assigned',
          scheduledPickupTime: currentSchedule.pickupTiming,
          sharedRoutePoints: summary.sharedRoutePoints,
          routeInfo: summary.routeInfo,
          routeAvailable: summary.routeAvailable,
          routeUnavailableReason: summary.routeUnavailableReason,
          // Student-facing driver details strictly limited to Name, Phone Number, and Vehicle Plate
          driver: {
            id: item.driver.id,
            name: item.driverUser.fullName,
            phone: item.driver.phone || item.driverUser.phone || '',
          },
          vehicle: item.vehicle?.registrationNumber?.trim()
            ? {
                regNumber: item.vehicle.registrationNumber.trim(),
              }
            : null,
          // Strictly only expose live van coordinates when the driver is genuinely connected & actively sharing
          liveTracking: isLive && item.driverLocation
            ? {
                latitude: item.driverLocation.latitude,
                longitude: item.driverLocation.longitude,
                heading: item.driverLocation.heading,
                speed: item.driverLocation.speed,
                isSharing: true,
                gpsMode: (item.driverLocation.gpsMode as 'pickup' | 'dropoff' | null) || null,
                gpsStatus,
                lastAddress: item.driverLocation.lastAddress,
                updatedAt: item.driverLocation.updatedAt,
                etaMinutes: evalForStudent?.etaMinutes ?? null,
                distanceKm: evalForStudent?.distanceKm ?? null,
                etaUnavailableReason: evalForStudent?.etaUnavailableReason ?? null,
              }
            : null,
        };

        if (item.trip.tripType === 'pickup') {
          assignedPickupTrip = formattedTrip;
        } else {
          assignedDropoffTrip = formattedTrip;
        }
      }
    }

    const activeAssignment =
      (assignedPickupTrip && assignedPickupTrip.status === 'on_the_way' ? assignedPickupTrip : null) ||
      (assignedDropoffTrip && assignedDropoffTrip.status === 'on_the_way' ? assignedDropoffTrip : null) ||
      (assignedPickupTrip && assignedPickupTrip.status !== 'completed' ? assignedPickupTrip : null) ||
      assignedPickupTrip ||
      assignedDropoffTrip;
    const pickupStatusCode = currentSchedule
      ? currentSchedule.status === 'cancelled'
        ? 'cancelled'
        : activeAssignment
        ? activeAssignment.pickupStatusCode
        : 'scheduled'
      : null;
    const pickupStatusLabel = currentSchedule
      ? currentSchedule.status === 'cancelled'
        ? 'Cancelled'
        : activeAssignment
        ? activeAssignment.pickupStatusLabel
        : 'Scheduled (Awaiting Driver)'
      : null;

    res.json({
      student,
      date: dateStr,
      schedule: currentSchedule,
      allRides: allStudentRides,
      assignedPickupTrip,
      assignedDropoffTrip,
      pickupStatusCode,
      pickupStatusLabel,
    });
  } catch (err: any) {
    console.error('Student dashboard error:', err);
    res.status(500).json({ error: 'Failed to retrieve student dashboard' });
  }
});

const inFlightStudentBookings = new Set<string>();

// Student Request / Schedule Ride with real pickup and destination
app.post('/api/student/request-ride', authenticateUser, requireStudent, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const {
      scheduleDate,
      pickupTiming,
      dropoffTiming,
      classStartTime,
      isLocationConfirmed,
      pickupAddress,
      pickupArea,
      pickupLat,
      pickupLng,
      destinationAddress,
      destinationLat,
      destinationLng,
      saveAsDefaultPickup,
      saveAsDefaultDestination,
    } = req.body;

    let studentRecord = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, user.id));

    if (studentRecord.length === 0) {
      const [healed] = await db
        .insert(studentProfiles)
        .values({
          userId: user.id,
          studentIdNumber: '',
          gender: 'female',
          homeAddress: '',
          pickupArea: '',
          latitude: 0,
          longitude: 0,
          isLocationConfirmed: false,
          defaultDestinationAddress: '',
          defaultDestinationLat: 0,
          defaultDestinationLng: 0,
        })
        .returning();
      studentRecord = [healed];
    }

    const student = studentRecord[0];
    const targetDate = scheduleDate || new Date().toISOString().split('T')[0];

    // Check if pickup location was provided in request or already saved in student profile
    const rawAddress = (pickupAddress && typeof pickupAddress === 'string') ? pickupAddress.trim() : '';
    const rawLat = pickupLat !== undefined && pickupLat !== null && !isNaN(Number(pickupLat)) && Number(pickupLat) !== 0 ? Number(pickupLat) : null;
    const rawLng = pickupLng !== undefined && pickupLng !== null && !isNaN(Number(pickupLng)) && Number(pickupLng) !== 0 ? Number(pickupLng) : null;

    // Use provided or saved non-zero student profile location
    const effectiveLat = rawLat !== null ? rawLat : (student.latitude && student.latitude !== 0 ? student.latitude : null);
    const effectiveLng = rawLng !== null ? rawLng : (student.longitude && student.longitude !== 0 ? student.longitude : null);
    const effectiveAddress = rawAddress || (student.homeAddress && student.homeAddress.trim()) || (effectiveLat !== null && effectiveLng !== null ? `Pickup Location (${effectiveLat.toFixed(5)}, ${effectiveLng.toFixed(5)})` : '');

    if (!effectiveAddress || effectiveLat === null || effectiveLng === null) {
      return res.status(400).json({ error: 'Please select location' });
    }

    if (!isLocationInPakistan(effectiveLat, effectiveLng)) {
      return res.status(400).json({ error: PAKISTAN_LOCATION_ERROR_MSG });
    }

    const rawDestAddress =
      (destinationAddress && typeof destinationAddress === 'string' && destinationAddress.trim()) ||
      (student.defaultDestinationAddress && student.defaultDestinationAddress.trim()) ||
      '';
    const rawDestLat =
      destinationLat !== undefined && destinationLat !== null && !isNaN(Number(destinationLat)) && Number(destinationLat) !== 0
        ? Number(destinationLat)
        : student.defaultDestinationLat && student.defaultDestinationLat !== 0
        ? student.defaultDestinationLat
        : null;
    const rawDestLng =
      destinationLng !== undefined && destinationLng !== null && !isNaN(Number(destinationLng)) && Number(destinationLng) !== 0
        ? Number(destinationLng)
        : student.defaultDestinationLng && student.defaultDestinationLng !== 0
        ? student.defaultDestinationLng
        : null;

    if (!rawDestAddress || rawDestLat === null || rawDestLng === null) {
      return res.status(400).json({ error: 'Please select destination location' });
    }

    if (!isLocationInPakistan(rawDestLat, rawDestLng)) {
      return res.status(400).json({ error: PAKISTAN_LOCATION_ERROR_MSG });
    }

    const pLat = effectiveLat;
    const pLng = effectiveLng;
    const pAddress = effectiveAddress;
    const pArea = (pickupArea && typeof pickupArea === 'string' && pickupArea.trim()) || student.pickupArea || '';
    const dAddress = rawDestAddress;
    const dLat = rawDestLat;
    const dLng = rawDestLng;
    const isConfirmed = isLocationConfirmed !== undefined ? Boolean(isLocationConfirmed) : Boolean(student.isLocationConfirmed);

    const bookingLockKey = `${student.id}:${targetDate}`;
    if (inFlightStudentBookings.has(bookingLockKey)) {
      return res.status(409).json({
        error: 'Your ride booking is already being processed. Please wait a moment.',
      });
    }
    inFlightStudentBookings.add(bookingLockKey);

    let savedSchedule;
    try {
      // Authoritative backend pickup calculation: Pickup Time = Class Start Time - 1 Hour
      const existing = await db
        .select()
        .from(dailySchedules)
        .where(
          and(
            eq(dailySchedules.studentId, student.id),
            eq(dailySchedules.scheduleDate, targetDate)
          )
        );

      const activeExisting = existing.find((s) => s.status !== 'cancelled');
      if (activeExisting) {
        return res.status(409).json({
          error:
            'You already have an active ride booking for this date. Delete your existing booking first before booking another ride.',
          existingSchedule: activeExisting,
        });
      }

      const effectiveClassStartTime =
        (typeof classStartTime === 'string' && classStartTime.trim()) ||
        existing[0]?.classStartTime ||
        '8:00 AM';
      const calculatedPickupTiming = calculatePickupTimeOneHourBefore(effectiveClassStartTime);

      if (existing.length > 0) {
        const [updated] = await db
          .update(dailySchedules)
          .set({
            pickupTiming: calculatedPickupTiming,
            dropoffTiming: dropoffTiming || existing[0].dropoffTiming,
            classStartTime: effectiveClassStartTime,
            pickupAddress: pickupAddress || existing[0].pickupAddress,
            pickupArea: pickupArea || existing[0].pickupArea,
            pickupLat: pLat,
            pickupLng: pLng,
            destinationAddress: dAddress,
            destinationLat: dLat,
            destinationLng: dLng,
            isLocationConfirmed: isConfirmed,
            isScheduled: true,
            status: 'scheduled',
            updatedAt: new Date(),
          })
          .where(eq(dailySchedules.id, existing[0].id))
          .returning();
        savedSchedule = updated;
      } else {
        const [inserted] = await db
          .insert(dailySchedules)
          .values({
            studentId: student.id,
            scheduleDate: targetDate,
            pickupTiming: calculatedPickupTiming,
            dropoffTiming: dropoffTiming || '3:00 PM',
            classStartTime: effectiveClassStartTime,
            pickupAddress: pickupAddress || student.homeAddress,
            pickupArea: pickupArea || student.pickupArea,
            pickupLat: pLat,
            pickupLng: pLng,
            destinationAddress: dAddress,
            destinationLat: dLat,
            destinationLng: dLng,
            isLocationConfirmed: isConfirmed,
            isScheduled: true,
            status: 'scheduled',
          })
          .returning();
        savedSchedule = inserted;
      }
    } finally {
      inFlightStudentBookings.delete(bookingLockKey);
    }

    // Update student's profile defaults if requested or if confirmed
    const profileUpdates: any = { updatedAt: new Date() };
    if (saveAsDefaultPickup || isConfirmed) {
      profileUpdates.homeAddress = pickupAddress || student.homeAddress;
      profileUpdates.pickupArea = pickupArea || student.pickupArea;
      profileUpdates.latitude = pLat;
      profileUpdates.longitude = pLng;
      profileUpdates.isLocationConfirmed = isConfirmed;
    }
    if (saveAsDefaultDestination) {
      profileUpdates.defaultDestinationAddress = dAddress;
      profileUpdates.defaultDestinationLat = dLat;
      profileUpdates.defaultDestinationLng = dLng;
    }

    if (Object.keys(profileUpdates).length > 1) {
      await db
        .update(studentProfiles)
        .set(profileUpdates)
        .where(eq(studentProfiles.id, student.id));
    }

    // Notify drivers in real time that a ride request was submitted/updated
    broadcastAllDriversIncomingSync('ride:requested').catch(() => {});

    res.json({
      message: `Ride booked successfully for your ${savedSchedule.classStartTime} class (Pickup at ${savedSchedule.pickupTiming}).`,
      schedule: savedSchedule,
    });
  } catch (err: any) {
    console.error('Request ride error:', err);
    res.status(500).json({ error: err.message || 'Failed to request ride' });
  }
});

// Student Cancel / Delete Booking (enforces ownership, preserves completed history, updates drivers via WS)
app.delete('/api/student/ride/:id', authenticateUser, requireStudent, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const scheduleId = Number(req.params.id);

    if (!scheduleId || isNaN(scheduleId)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const studentRecord = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, user.id));

    if (studentRecord.length === 0) {
      return res.status(404).json({ error: 'Student profile not found.' });
    }
    const student = studentRecord[0];

    const schedRows = await db
      .select()
      .from(dailySchedules)
      .where(eq(dailySchedules.id, scheduleId));

    if (schedRows.length === 0) {
      return res.status(404).json({ error: 'Booking not found.' });
    }
    const sched = schedRows[0];

    if (sched.studentId !== student.id) {
      return res.status(403).json({
        error: 'You are not authorized to delete another student’s booking.',
      });
    }

    // Protect completed ride history
    const linkedAssignments = await db
      .select({
        assignment: driverAssignments,
        trip: trips,
        driverUserId: driverProfiles.userId,
      })
      .from(driverAssignments)
      .innerJoin(trips, eq(trips.id, driverAssignments.tripId))
      .innerJoin(driverProfiles, eq(driverProfiles.id, trips.driverId))
      .where(eq(driverAssignments.scheduleId, sched.id));

    const hasCompletedHistory = linkedAssignments.some(
      (la) => la.trip.status === 'completed' || la.assignment.status === 'dropped'
    );
    if (hasCompletedHistory) {
      return res.status(409).json({
        error: 'Completed rides cannot be deleted from your ride history.',
      });
    }

    const affectedTripIds = Array.from(new Set(linkedAssignments.map((la) => la.trip.id)));
    const affectedDriverUserIds = Array.from(new Set(linkedAssignments.map((la) => la.driverUserId)));

    // Delete student's uncompleted booking (cascades driver_assignments)
    await db
      .delete(dailySchedules)
      .where(and(eq(dailySchedules.id, sched.id), eq(dailySchedules.studentId, student.id)));

    // Clean up any uncompleted trips that no longer have any remaining students
    for (const tid of affectedTripIds) {
      const remaining = await db
        .select({ id: driverAssignments.id })
        .from(driverAssignments)
        .where(eq(driverAssignments.tripId, tid));
      if (remaining.length === 0) {
        await db
          .update(driverLocations)
          .set({ activeTripId: null, gpsMode: null, isSharing: false, speed: 0, lastAddress: '' })
          .where(eq(driverLocations.activeTripId, tid));
        await db
          .delete(trips)
          .where(and(eq(trips.id, tid), ne(trips.status, 'completed')));
      }
    }

    // Notify assigned driver(s), all drivers (incoming requests), and this student in real time
    if (affectedDriverUserIds.length > 0) {
      notifyUserIds(affectedDriverUserIds, {
        type: 'sync:refresh',
        reason: 'ride:deleted',
        scheduleId: sched.id,
        timestamp: Date.now(),
      });
    }
    notifyUserIds([user.id], {
      type: 'sync:refresh',
      reason: 'ride:deleted',
      scheduleId: sched.id,
      timestamp: Date.now(),
    });
    await broadcastAllDriversIncomingSync('ride:deleted');

    res.json({
      success: true,
      deletedScheduleId: sched.id,
      scheduleDate: sched.scheduleDate,
      message: 'Booking deleted successfully and removed from active schedules.',
    });
  } catch (err: any) {
    console.error('Cancel ride error:', err);
    res.status(500).json({ error: 'Failed to delete booking.' });
  }
});

// Update precise student pickup location (exact GPS coordinates and reverse-geocoded address)
app.post('/api/student/update-pickup-location', authenticateUser, requireStudent, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { address, area, latitude, longitude, scheduleDate, saveAsDefault } = req.body;

    const numLat = typeof latitude === 'number' ? latitude : parseFloat(latitude);
    const numLng = typeof longitude === 'number' ? longitude : parseFloat(longitude);

    if (isNaN(numLat) || isNaN(numLng)) {
      return res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
    }

    if (!isLocationInPakistan(numLat, numLng)) {
      return res.status(400).json({ error: PAKISTAN_LOCATION_ERROR_MSG });
    }

    let studentRecord = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, user.id));

    if (studentRecord.length === 0) {
      const [healed] = await db
        .insert(studentProfiles)
        .values({
          userId: user.id,
          studentIdNumber: '',
          gender: 'female',
          homeAddress: (address && typeof address === 'string' && address.trim()) || `Doorstep Pickup (${numLat.toFixed(5)}, ${numLng.toFixed(5)})`,
          pickupArea: (area && typeof area === 'string' && area.trim()) || '',
          latitude: numLat,
          longitude: numLng,
          isLocationConfirmed: true,
          defaultDestinationAddress: '',
          defaultDestinationLat: 0,
          defaultDestinationLng: 0,
        })
        .returning();
      studentRecord = [healed];
    }

    const student = studentRecord[0];
    const cleanAddress = (address && typeof address === 'string' && address.trim()) || student.homeAddress || `Doorstep Pickup (${numLat.toFixed(5)}, ${numLng.toFixed(5)})`;
    const cleanArea = (area && typeof area === 'string' && area.trim()) || student.pickupArea || '';

    // 1. Update the student's profile if saveAsDefault !== false (or if student has no saved pickup yet)
    const shouldSaveProfile = saveAsDefault !== false || !student.latitude || student.latitude === 0;
    if (shouldSaveProfile) {
      await db
        .update(studentProfiles)
        .set({
          homeAddress: cleanAddress,
          pickupArea: cleanArea,
          latitude: numLat,
          longitude: numLng,
          isLocationConfirmed: true,
          updatedAt: new Date(),
        })
        .where(eq(studentProfiles.id, student.id));
    }

    // 2. Also update any active / scheduled / accepted daily_schedules for this student
    const targetDate = scheduleDate || new Date().toISOString().split('T')[0];
    await db
      .update(dailySchedules)
      .set({
        pickupAddress: cleanAddress,
        pickupArea: cleanArea,
        pickupLat: numLat,
        pickupLng: numLng,
        isLocationConfirmed: true,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(dailySchedules.studentId, student.id),
          or(
            eq(dailySchedules.scheduleDate, targetDate),
            eq(dailySchedules.status, 'scheduled'),
            eq(dailySchedules.status, 'pending'),
            eq(dailySchedules.status, 'accepted')
          )
        )
      );

    res.json({
      success: true,
      message: 'Exact pickup location confirmed and saved successfully.',
      student: {
        ...student,
        homeAddress: shouldSaveProfile ? cleanAddress : student.homeAddress,
        pickupArea: shouldSaveProfile ? cleanArea : student.pickupArea,
        latitude: shouldSaveProfile ? numLat : student.latitude,
        longitude: shouldSaveProfile ? numLng : student.longitude,
        isLocationConfirmed: shouldSaveProfile ? true : student.isLocationConfirmed,
      },
      location: {
        address: cleanAddress,
        area: cleanArea,
        latitude: numLat,
        longitude: numLng,
        isLocationConfirmed: true,
      },
    });
  } catch (err: any) {
    console.error('Update pickup location error:', err);
    res.status(500).json({ error: 'Failed to update pickup location' });
  }
});

// Update student destination (e.g. campus gate or campus building) with optional default save
app.post('/api/student/update-destination', authenticateUser, requireStudent, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { destinationAddress, destinationLat, destinationLng, saveAsDefault, scheduleDate } = req.body;

    let studentRecord = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, user.id));

    if (studentRecord.length === 0) {
      const [healed] = await db
        .insert(studentProfiles)
        .values({
          userId: user.id,
          studentIdNumber: '',
          gender: 'female',
          homeAddress: '',
          pickupArea: '',
          latitude: 0,
          longitude: 0,
          isLocationConfirmed: false,
          defaultDestinationAddress: '',
          defaultDestinationLat: 0,
          defaultDestinationLng: 0,
        })
        .returning();
      studentRecord = [healed];
    }

    const student = studentRecord[0];
    const targetDate = scheduleDate || new Date().toISOString().split('T')[0];
    const dLat = typeof destinationLat === 'number' ? destinationLat : parseFloat(destinationLat);
    const dLng = typeof destinationLng === 'number' ? destinationLng : parseFloat(destinationLng);
    const dAddress = (destinationAddress && typeof destinationAddress === 'string') ? destinationAddress.trim() : '';

    if (!dAddress || isNaN(dLat) || isNaN(dLng) || dLat === 0 || dLng === 0) {
      return res.status(400).json({ error: 'Valid destination address and coordinates are required.' });
    }
    if (!isLocationInPakistan(dLat, dLng)) {
      return res.status(400).json({ error: PAKISTAN_LOCATION_ERROR_MSG });
    }

    // 1. If saveAsDefault is true, persist to student profile
    if (saveAsDefault) {
      await db
        .update(studentProfiles)
        .set({
          defaultDestinationAddress: dAddress,
          defaultDestinationLat: dLat,
          defaultDestinationLng: dLng,
          updatedAt: new Date(),
        })
        .where(eq(studentProfiles.id, student.id));
    }

    // 2. Update active schedule for this target date (only when updateSchedule !== false)
    if (req.body.updateSchedule !== false) {
      const updatedScheds = await db
        .update(dailySchedules)
        .set({
          destinationAddress: dAddress,
          destinationLat: dLat,
          destinationLng: dLng,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(dailySchedules.studentId, student.id),
            eq(dailySchedules.scheduleDate, targetDate)
          )
        )
        .returning();

      if (updatedScheds.length > 0) {
        const linkedAssignments = await db
          .select({ tripId: driverAssignments.tripId })
          .from(driverAssignments)
          .where(eq(driverAssignments.scheduleId, updatedScheds[0].id));
        for (const la of linkedAssignments) {
          await broadcastTripSync(la.tripId, 'destination:updated');
        }
      }
    }

    res.json({
      success: true,
      message: saveAsDefault
        ? 'Regular university destination saved to your profile.'
        : 'Booking destination updated for this ride.',
      destination: {
        address: dAddress,
        lat: dLat,
        lng: dLng,
      },
      savedAsDefault: Boolean(saveAsDefault),
    });
  } catch (err: any) {
    console.error('Update destination error:', err);
    res.status(500).json({ error: 'Failed to update destination' });
  }
});

// Update student profile
app.put('/api/student/profile', authenticateUser, requireStudent, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { fullName, phone, studentIdNumber, gender, homeAddress, pickupArea, latitude, longitude } = req.body;

    if (fullName || phone) {
      await db
        .update(users)
        .set({
          fullName: fullName || user.fullName,
          phone: phone || user.phone,
        })
        .where(eq(users.id, user.id));
    }

    const numLat = latitude ? (typeof latitude === 'number' ? latitude : parseFloat(latitude)) : undefined;
    const numLng = longitude ? (typeof longitude === 'number' ? longitude : parseFloat(longitude)) : undefined;

    await db
      .update(studentProfiles)
      .set({
        studentIdNumber: studentIdNumber || undefined,
        gender: gender || undefined,
        homeAddress: homeAddress || undefined,
        pickupArea: pickupArea || undefined,
        latitude: numLat,
        longitude: numLng,
        updatedAt: new Date(),
      })
      .where(eq(studentProfiles.userId, user.id));

    res.json({ success: true, message: 'Profile updated successfully.' });
  } catch (err: any) {
    console.error('Update student profile error:', err);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// ==========================================
// DRIVER EXPERIENCE API
// ==========================================

// Driver Dashboard: availability, assigned trips with shared continuous route & ETAs, incoming ride requests, and vehicle info
app.get('/api/driver/dashboard', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const dateStr = (req.query.date as string) || new Date().toISOString().split('T')[0];

    const driverRecord = await db
      .select({
        driver: driverProfiles,
        vehicle: vehicles,
        location: driverLocations,
      })
      .from(driverProfiles)
      .leftJoin(vehicles, eq(vehicles.driverId, driverProfiles.id))
      .leftJoin(driverLocations, eq(driverLocations.driverId, driverProfiles.id))
      .where(eq(driverProfiles.userId, user.id));

    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver profile not found.' });
    }

    const { driver, vehicle, location } = driverRecord[0];
    const isDriverLive = isDriverLocationLiveAndFresh(location);

    // Clear stale isSharing flag only if abandoned beyond freshness threshold
    if (location?.isSharing && !isDriverLive) {
      await db
        .update(driverLocations)
        .set({ isSharing: false, gpsMode: null, activeTripId: null, speed: 0, lastAddress: '' })
        .where(eq(driverLocations.id, location.id));
    }

    // Fetch assigned trips for this driver
    const driverTrips = await db
      .select()
      .from(trips)
      .where(and(eq(trips.driverId, driver.id), eq(trips.tripDate, dateStr)));

    const tripsWithStudents = [];
    for (const trip of driverTrips) {
      const stops = await db
        .select({
          assignment: driverAssignments,
          student: studentProfiles,
          studentUser: users,
          schedule: dailySchedules,
        })
        .from(driverAssignments)
        .innerJoin(studentProfiles, eq(studentProfiles.id, driverAssignments.studentId))
        .innerJoin(users, eq(users.id, studentProfiles.userId))
        .innerJoin(dailySchedules, eq(dailySchedules.id, driverAssignments.scheduleId))
        .where(eq(driverAssignments.tripId, trip.id))
        .orderBy(driverAssignments.stopOrder);

      const routeStops: StopRecordForRoute[] = stops.map((s) => ({
        assignmentId: s.assignment.id,
        scheduleId: s.schedule.id,
        studentId: s.assignment.studentId,
        stopOrder: s.assignment.stopOrder,
        assignmentStatus: s.assignment.status,
        pickupTiming: s.schedule.pickupTiming,
        pickupLat: s.schedule.pickupLat,
        pickupLng: s.schedule.pickupLng,
        destinationAddress: s.schedule.destinationAddress,
        destinationLat: s.schedule.destinationLat,
        destinationLng: s.schedule.destinationLng,
      }));

      const effectiveDriverLocForTrip =
        !isDriverLive
          ? null
          : trip.tripType === 'dropoff' && trip.status === 'scheduled' && location?.activeTripId !== trip.id
          ? null
          : location;

      const summary = await buildSharedTripRoute({
        tripStatus: trip.status,
        tripType: trip.tripType === 'dropoff' ? 'dropoff' : 'pickup',
        stops: routeStops,
        driverLocation: effectiveDriverLocForTrip,
      });

      tripsWithStudents.push({
        ...trip,
        nextStopAssignmentId: summary.nextStopAssignmentId,
        sharedRoutePoints: summary.sharedRoutePoints,
        routeInfo: summary.routeInfo,
        routeAvailable: summary.routeAvailable,
        routeUnavailableReason: summary.routeUnavailableReason,
        stops: stops.map((s) => {
          const ev = summary.stopEvaluations.get(s.assignment.id);
          const targetLat = trip.tripType === 'dropoff' ? s.schedule.pickupLat : s.schedule.destinationLat;
          const targetLng = trip.tripType === 'dropoff' ? s.schedule.pickupLng : s.schedule.destinationLng;
          const destinationVerified =
            typeof targetLat === 'number' &&
            typeof targetLng === 'number' &&
            !isNaN(targetLat) &&
            !isNaN(targetLng) &&
            targetLat !== 0 &&
            targetLng !== 0 &&
            isLocationInPakistan(targetLat, targetLng);

          const autoDropoffUnavailableReason =
            s.assignment.status === 'dropped'
              ? null
              : !destinationVerified
              ? 'Destination coordinates could not be verified — automatic drop-off disabled'
              : !isDriverLive
              ? 'Live driver GPS required for automatic destination drop-off'
              : null;

          return {
            assignmentId: s.assignment.id,
            scheduleId: s.schedule.id,
            stopOrder: s.assignment.stopOrder,
            status: s.assignment.status,
            droppedAt: s.assignment.droppedAt ? s.assignment.droppedAt.toISOString() : null,
            destinationVerified,
            autoDropoffUnavailableReason,
            etaMinutes: ev?.etaMinutes ?? null,
            distanceKm: ev?.distanceKm ?? null,
            etaUnavailableReason: ev?.etaUnavailableReason ?? null,
            student: {
              id: s.student.id,
              name: s.studentUser.fullName,
              phone: s.studentUser.phone,
              studentIdNumber: s.student.studentIdNumber,
              gender: s.student.gender,
              address: s.schedule.pickupAddress,
              area: s.schedule.pickupArea,
              destination: s.schedule.destinationAddress,
              destinationLat: s.schedule.destinationLat,
              destinationLng: s.schedule.destinationLng,
              latitude: s.schedule.pickupLat,
              longitude: s.schedule.pickupLng,
              isLocationConfirmed: Boolean(s.schedule.isLocationConfirmed || s.student.isLocationConfirmed),
              classStartTime: s.schedule.classStartTime || '8:00 AM',
              pickupTiming: s.schedule.pickupTiming,
              dropoffTiming: s.schedule.dropoffTiming,
            },
          };
        }),
      });
    }

    // Incoming student ride requests for this date (ONLY pending/unaccepted genuine requests)
    const incomingRequests = await db
      .select({
        schedule: dailySchedules,
        student: studentProfiles,
        studentUser: users,
      })
      .from(dailySchedules)
      .innerJoin(studentProfiles, eq(studentProfiles.id, dailySchedules.studentId))
      .innerJoin(users, eq(users.id, studentProfiles.userId))
      .where(
        and(
          eq(dailySchedules.scheduleDate, dateStr),
          or(eq(dailySchedules.status, 'scheduled'), eq(dailySchedules.status, 'pending'))
        )
      )
      .orderBy(desc(dailySchedules.createdAt))
      .limit(50);

    // Filter out any schedule that already has an accepted driver assignment
    const incomingIds = incomingRequests.map((r) => r.schedule.id);
    const acceptedScheduleIds = new Set<number>();
    if (incomingIds.length > 0) {
      const existingAccepted = await db
        .select({ scheduleId: driverAssignments.scheduleId })
        .from(driverAssignments)
        .where(
          and(
            inArray(driverAssignments.scheduleId, incomingIds),
            or(
              eq(driverAssignments.status, 'accepted'),
              eq(driverAssignments.status, 'approaching'),
              eq(driverAssignments.status, 'arrived'),
              eq(driverAssignments.status, 'picked_up'),
              eq(driverAssignments.status, 'dropped')
            )
          )
        );
      existingAccepted.forEach((a) => acceptedScheduleIds.add(a.scheduleId));
    }

    const filteredIncoming = incomingRequests.filter((r) => !acceptedScheduleIds.has(r.schedule.id));
    const driverLocAgeMs = location?.updatedAt
      ? Date.now() - new Date(location.updatedAt).getTime()
      : Infinity;
    const driverGpsStatus = isDriverLive
      ? driverLocAgeMs > 60_000
        ? 'paused'
        : 'active'
      : 'stopped';

    res.json({
      driver,
      vehicle,
      liveLocation: location
        ? {
            ...location,
            isSharing: isDriverLive,
            gpsMode: isDriverLive ? location.gpsMode || null : null,
            gpsStatus: driverGpsStatus,
          }
        : null,
      trips: tripsWithStudents,
      incomingRequests: filteredIncoming.map((r) => ({
        scheduleId: r.schedule.id,
        date: r.schedule.scheduleDate,
        pickupTiming: r.schedule.pickupTiming,
        dropoffTiming: r.schedule.dropoffTiming,
        classStartTime: r.schedule.classStartTime || '',
        isScheduled: r.schedule.isScheduled ?? true,
        isLocationConfirmed: Boolean(r.schedule.isLocationConfirmed || r.student.isLocationConfirmed),
        pickupAddress: r.schedule.pickupAddress,
        pickupArea: r.schedule.pickupArea,
        destinationAddress: r.schedule.destinationAddress || '',
        destinationLat: r.schedule.destinationLat || null,
        destinationLng: r.schedule.destinationLng || null,
        studentName: r.studentUser.fullName,
        studentPhone: r.studentUser.phone,
        studentId: r.student.studentIdNumber,
        gender: r.student.gender,
        status: r.schedule.status,
        pickupLat: r.schedule.pickupLat || r.student.latitude || null,
        pickupLng: r.schedule.pickupLng || r.student.longitude || null,
        latitude: r.schedule.pickupLat || r.student.latitude || null,
        longitude: r.schedule.pickupLng || r.student.longitude || null,
      })),
      date: dateStr,
    });
  } catch (err: any) {
    console.error('Driver dashboard error:', err);
    res.status(500).json({ error: 'Failed to retrieve driver dashboard' });
  }
});

// Toggle Driver Availability
app.post('/api/driver/toggle-availability', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { isAvailable } = req.body;

    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, user.id));

    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver profile not found' });
    }

    const [updated] = await db
      .update(driverProfiles)
      .set({ isAvailable: Boolean(isAvailable) })
      .where(eq(driverProfiles.id, driverRecord[0].id))
      .returning();

    res.json({
      message: `Availability updated to ${isAvailable ? 'Available for Rides' : 'Offline / On Break'}`,
      driver: updated,
    });
  } catch (err: any) {
    console.error('Toggle availability error:', err);
    res.status(500).json({ error: 'Failed to update availability' });
  }
});

// Save or Update Authenticated Driver's Genuine Vehicle Details
app.put('/api/driver/vehicle', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { model, registrationNumber, color, capacity } = req.body;

    const cleanReg = typeof registrationNumber === 'string' ? registrationNumber.toUpperCase().trim() : '';
    const hasModel = typeof model === 'string';
    const hasColor = typeof color === 'string';
    const hasCapacity = capacity !== undefined && capacity !== null && String(capacity).trim() !== '';
    const parsedCapacity = hasCapacity ? Number(capacity) : undefined;

    if (!cleanReg) {
      return res.status(400).json({ error: 'Vehicle registration / plate number is required.' });
    }
    if (parsedCapacity !== undefined && (isNaN(parsedCapacity) || parsedCapacity < 1 || parsedCapacity > 60)) {
      return res.status(400).json({ error: 'Vehicle capacity must be between 1 and 60 seats.' });
    }

    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, user.id));

    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver profile not found.' });
    }
    const driver = driverRecord[0];

    // Enforce unique plate across different drivers
    const regCollision = await db
      .select()
      .from(vehicles)
      .where(eq(vehicles.registrationNumber, cleanReg));

    if (regCollision.length > 0 && regCollision[0].driverId !== driver.id) {
      return res.status(409).json({ error: `Registration number "${cleanReg}" is already assigned to another vehicle.` });
    }

    const existingForDriver = await db
      .select()
      .from(vehicles)
      .where(eq(vehicles.driverId, driver.id));

    let savedVehicle;
    if (existingForDriver.length > 0) {
      const existing = existingForDriver[0];
      const [updated] = await db
        .update(vehicles)
        .set({
          registrationNumber: cleanReg,
          model: hasModel ? model.trim() : existing.model,
          color: hasColor ? color.trim() : existing.color,
          capacity: parsedCapacity ?? existing.capacity,
        })
        .where(eq(vehicles.id, existing.id))
        .returning();
      savedVehicle = updated;
    } else {
      const [inserted] = await db
        .insert(vehicles)
        .values({
          driverId: driver.id,
          registrationNumber: cleanReg,
          model: hasModel ? model.trim() : '',
          color: hasColor ? color.trim() : '',
          capacity: parsedCapacity ?? 14,
        })
        .returning();
      savedVehicle = inserted;
    }

    // Link driver's upcoming/active trips to this verified vehicle record
    await db
      .update(trips)
      .set({ vehicleId: savedVehicle.id })
      .where(and(eq(trips.driverId, driver.id), or(eq(trips.status, 'scheduled'), eq(trips.status, 'on_the_way'))));

    await broadcastDriverTripsSync(driver.id, user.id, 'driver:vehicle_updated');

    res.json({
      success: true,
      message: 'Vehicle details saved successfully.',
      vehicle: savedVehicle,
    });
  } catch (err: any) {
    console.error('Update driver vehicle error:', err);
    res.status(500).json({ error: 'Failed to save vehicle details.' });
  }
});

// Clear Authenticated Driver's Vehicle Details
app.delete('/api/driver/vehicle', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, user.id));

    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver profile not found.' });
    }
    const driver = driverRecord[0];

    const existingForDriver = await db
      .select()
      .from(vehicles)
      .where(eq(vehicles.driverId, driver.id));

    if (existingForDriver.length > 0) {
      const vIds = existingForDriver.map((v) => v.id);
      await db.update(trips).set({ vehicleId: null }).where(inArray(trips.vehicleId, vIds));
      await db.delete(vehicles).where(eq(vehicles.driverId, driver.id));
    }

    await broadcastDriverTripsSync(driver.id, user.id, 'driver:vehicle_updated');

    res.json({ success: true, message: 'Vehicle details cleared.' });
  } catch (err: any) {
    console.error('Delete driver vehicle error:', err);
    res.status(500).json({ error: 'Failed to clear vehicle details.' });
  }
});

// Accept a complete student ride request (groups onto shared route for same class shift & optimizes stop order)
app.post('/api/driver/accept-ride', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { scheduleId } = req.body;

    if (!scheduleId) {
      return res.status(400).json({ error: 'Ride schedule ID is required.' });
    }

    const driverRecord = await db
      .select({ driver: driverProfiles, vehicle: vehicles, location: driverLocations })
      .from(driverProfiles)
      .leftJoin(vehicles, eq(vehicles.driverId, driverProfiles.id))
      .leftJoin(driverLocations, eq(driverLocations.driverId, driverProfiles.id))
      .where(eq(driverProfiles.userId, user.id));

    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver profile not found.' });
    }

    const { driver, vehicle, location: driverLoc } = driverRecord[0];
    const maxCapacity = vehicle?.capacity || 14;

    const scheduleRows = await db
      .select()
      .from(dailySchedules)
      .where(eq(dailySchedules.id, Number(scheduleId)));

    if (scheduleRows.length === 0) {
      return res.status(404).json({ error: 'Ride request not found.' });
    }

    const sched = scheduleRows[0];
    if (sched.status === 'cancelled') {
      return res.status(400).json({ error: 'This ride request was cancelled by the student.' });
    }

    // Check if any driver already accepted this ride request
    const existingAccepted = await db
      .select({
        assignment: driverAssignments,
        trip: trips,
      })
      .from(driverAssignments)
      .innerJoin(trips, eq(trips.id, driverAssignments.tripId))
      .where(
        and(
          eq(driverAssignments.scheduleId, sched.id),
          or(
            eq(driverAssignments.status, 'accepted'),
            eq(driverAssignments.status, 'approaching'),
            eq(driverAssignments.status, 'arrived'),
            eq(driverAssignments.status, 'picked_up'),
            eq(driverAssignments.status, 'dropped')
          )
        )
      );

    if (sched.status === 'accepted' || existingAccepted.length > 0) {
      const acceptedBySameDriver = existingAccepted.some((item) => item.trip.driverId === driver.id);
      return res.status(409).json({
        error: acceptedBySameDriver
          ? 'You have already accepted this ride request.'
          : 'This ride request has already been accepted by another driver.',
      });
    }

    // Clean up any stale unaccepted automated assignments for this schedule
    await db.delete(driverAssignments).where(eq(driverAssignments.scheduleId, sched.id));

    // Group pickup legs by classStartTime (shared shift route) and dropoff legs by dropoffTiming
    const assignLeg = async (tripType: 'pickup' | 'dropoff', timing: string) => {
      const driverDayTrips = await db
        .select()
        .from(trips)
        .where(
          and(
            eq(trips.driverId, driver.id),
            eq(trips.tripDate, sched.scheduleDate),
            eq(trips.tripType, tripType),
            or(eq(trips.status, 'scheduled'), eq(trips.status, 'on_the_way'))
          )
        );

      let tripRecord: typeof driverDayTrips[number] | undefined;

      for (const candidateTrip of driverDayTrips) {
        const stopsOnTrip = await db
          .select({
            assignment: driverAssignments,
            schedule: dailySchedules,
          })
          .from(driverAssignments)
          .innerJoin(dailySchedules, eq(dailySchedules.id, driverAssignments.scheduleId))
          .where(eq(driverAssignments.tripId, candidateTrip.id));

        if (stopsOnTrip.length >= maxCapacity) continue;

        if (tripType === 'pickup') {
          const sameShift =
            candidateTrip.timing === (sched.classStartTime || sched.pickupTiming) ||
            candidateTrip.timing === timing ||
            stopsOnTrip.some((st) => st.schedule.classStartTime === sched.classStartTime);
          if (sameShift) {
            tripRecord = candidateTrip;
            break;
          }
        } else {
          if (candidateTrip.timing === timing) {
            tripRecord = candidateTrip;
            break;
          }
        }
      }

      if (!tripRecord) {
        const tripTimingLabel = tripType === 'pickup' ? (sched.classStartTime || timing) : timing;
        const [newT] = await db
          .insert(trips)
          .values({
            tripDate: sched.scheduleDate,
            tripType,
            timing: tripTimingLabel,
            driverId: driver.id,
            vehicleId: vehicle?.id || null,
            status: 'scheduled',
          })
          .returning();
        tripRecord = newT;
      }

      const [insertedAssignment] = await db
        .insert(driverAssignments)
        .values({
          tripId: tripRecord.id,
          scheduleId: sched.id,
          studentId: sched.studentId,
          stopOrder: 999,
          status: 'accepted',
        })
        .returning();

      // Re-optimize pickup/dropoff stop sequence across all students on this shared trip
      const allTripStops = await db
        .select({
          assignment: driverAssignments,
          schedule: dailySchedules,
        })
        .from(driverAssignments)
        .innerJoin(dailySchedules, eq(dailySchedules.id, driverAssignments.scheduleId))
        .where(eq(driverAssignments.tripId, tripRecord.id));

      const routeStops: StopRecordForRoute[] = allTripStops.map((s) => ({
        assignmentId: s.assignment.id,
        scheduleId: s.schedule.id,
        studentId: s.assignment.studentId,
        stopOrder: s.assignment.stopOrder,
        assignmentStatus: s.assignment.status,
        pickupTiming: s.schedule.pickupTiming,
        pickupLat: s.schedule.pickupLat,
        pickupLng: s.schedule.pickupLng,
        destinationAddress: s.schedule.destinationAddress,
        destinationLat: s.schedule.destinationLat,
        destinationLng: s.schedule.destinationLng,
      }));

      const orderedStops = optimizeStopSequence(routeStops, tripType, driverLoc);
      for (let i = 0; i < orderedStops.length; i++) {
        await db
          .update(driverAssignments)
          .set({ stopOrder: i + 1 })
          .where(eq(driverAssignments.id, orderedStops[i].assignmentId));
      }

      return { tripRecord, assignmentId: insertedAssignment.id };
    };

    const { tripRecord: pickupTrip } = await assignLeg('pickup', sched.pickupTiming);
    const { tripRecord: dropoffTrip } = await assignLeg('dropoff', sched.dropoffTiming);

    // Atomically mark schedule as accepted only if still unaccepted
    const updatedSched = await db
      .update(dailySchedules)
      .set({ status: 'accepted', updatedAt: new Date() })
      .where(
        and(
          eq(dailySchedules.id, sched.id),
          or(eq(dailySchedules.status, 'scheduled'), eq(dailySchedules.status, 'pending'))
        )
      )
      .returning();

    if (updatedSched.length === 0) {
      return res.status(409).json({
        error: 'This ride request has already been accepted by another driver.',
      });
    }

    await broadcastTripSync(pickupTrip.id, 'ride:accepted');
    await broadcastTripSync(dropoffTrip.id, 'ride:accepted');
    await broadcastAllDriversIncomingSync('ride:accepted');

    res.json({
      message: `Ride accepted! Complete pickup (${sched.pickupTiming}) and drop-off (${sched.dropoffTiming}) assigned to your shared route.`,
      trip: pickupTrip,
      dropoffTrip,
    });
  } catch (err: any) {
    console.error('Accept ride error:', err);
    res.status(500).json({ error: 'Failed to accept ride' });
  }
});

// Helper: Automatic GPS geofence drop-off evaluation using genuine driver coordinates
async function processAutomaticGeofenceDropoffs(
  driverId: number,
  driverUserId: number,
  gpsLat: number,
  gpsLng: number,
  gpsMode: 'pickup' | 'dropoff' | null,
  activeTripId: number | null
): Promise<{
  autoDroppedStops: Array<{ assignmentId: number; tripId: number; droppedAt: string }>;
  autoCompletedTripIds: number[];
}> {
  const autoDroppedStops: Array<{ assignmentId: number; tripId: number; droppedAt: string }> = [];
  const autoCompletedTripIds: number[] = [];

  if (!gpsMode || !isLocationInPakistan(gpsLat, gpsLng)) {
    return { autoDroppedStops, autoCompletedTripIds };
  }

  // Only inspect active, uncompleted trips matching the active GPS mode (or activeTripId) for this driver
  const candidateRows = await db
    .select({
      assignment: driverAssignments,
      trip: trips,
      schedule: dailySchedules,
    })
    .from(driverAssignments)
    .innerJoin(trips, eq(trips.id, driverAssignments.tripId))
    .innerJoin(dailySchedules, eq(dailySchedules.id, driverAssignments.scheduleId))
    .where(
      and(
        eq(trips.driverId, driverId),
        eq(trips.tripType, gpsMode),
        ne(trips.status, 'completed'),
        ne(trips.status, 'cancelled'),
        ne(driverAssignments.status, 'dropped'),
        ne(driverAssignments.status, 'cancelled')
      )
    );

  const affectedTrips = new Set<number>();

  for (const row of candidateRows) {
    // If driver locked onto a specific activeTripId for this mode, ensure match
    if (activeTripId && row.trip.id !== activeTripId && row.trip.status !== 'on_the_way') {
      continue;
    }

    // Verify destination coordinates belong to this student & schedule for the active leg
    const destLat = gpsMode === 'dropoff' ? row.schedule.pickupLat : row.schedule.destinationLat;
    const destLng = gpsMode === 'dropoff' ? row.schedule.pickupLng : row.schedule.destinationLng;
    const destAddr =
      gpsMode === 'dropoff' ? row.schedule.pickupAddress : row.schedule.destinationAddress;

    if (
      typeof destLat !== 'number' ||
      typeof destLng !== 'number' ||
      isNaN(destLat) ||
      isNaN(destLng) ||
      destLat === 0 ||
      destLng === 0 ||
      !destAddr?.trim() ||
      !isLocationInPakistan(destLat, destLng)
    ) {
      // Destination cannot be verified — never falsely mark dropped off
      continue;
    }

    const distanceMeters = calculateDistanceKm(gpsLat, gpsLng, destLat, destLng) * 1000;
    if (distanceMeters <= DROPOFF_GEOFENCE_METERS) {
      const nowTs = new Date();
      const [droppedRow] = await db
        .update(driverAssignments)
        .set({
          status: 'dropped',
          droppedAt: nowTs,
        })
        .where(
          and(
            eq(driverAssignments.id, row.assignment.id),
            ne(driverAssignments.status, 'dropped'),
            ne(driverAssignments.status, 'cancelled')
          )
        )
        .returning();

      if (droppedRow) {
        autoDroppedStops.push({
          assignmentId: droppedRow.id,
          tripId: row.trip.id,
          droppedAt: nowTs.toISOString(),
        });
        affectedTrips.add(row.trip.id);
      }
    }
  }

  for (const tid of affectedTrips) {
    const remainingUndropped = await db
      .select({ id: driverAssignments.id })
      .from(driverAssignments)
      .where(
        and(
          eq(driverAssignments.tripId, tid),
          ne(driverAssignments.status, 'dropped'),
          ne(driverAssignments.status, 'cancelled')
        )
      );

    if (remainingUndropped.length === 0) {
      await db
        .update(trips)
        .set({ status: 'completed', completedAt: new Date() })
        .where(and(eq(trips.id, tid), ne(trips.status, 'completed')));
      autoCompletedTripIds.push(tid);

      // Release active GPS mode lock once its trip is completely dropped off
      await db
        .update(driverLocations)
        .set({ isSharing: false, gpsMode: null, activeTripId: null, speed: 0, lastAddress: '' })
        .where(and(eq(driverLocations.driverId, driverId), eq(driverLocations.activeTripId, tid)));
    }
    await broadcastTripSync(tid, 'assignment:auto_dropped_off');
  }

  if (autoDroppedStops.length > 0 && affectedTrips.size === 0) {
    await broadcastDriverTripsSync(driverId, driverUserId, 'assignment:auto_dropped_off');
  }

  return { autoDroppedStops, autoCompletedTripIds };
}

// Driver Start Trip (transitions scheduled -> on_the_way; enforces mutually exclusive GPS mode)
app.post('/api/driver/trips/:tripId/start', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const tripId = Number(req.params.tripId);

    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, user.id));
    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver profile not found.' });
    }
    const driver = driverRecord[0];

    const tripRows = await db.select().from(trips).where(eq(trips.id, tripId));
    if (tripRows.length === 0) {
      return res.status(404).json({ error: 'Trip not found.' });
    }
    const trip = tripRows[0];

    if (trip.driverId !== driver.id) {
      return res.status(403).json({ error: 'You are not assigned to this trip.' });
    }
    if (trip.status === 'completed' || trip.status === 'cancelled') {
      return res.status(409).json({ error: `Trip is already ${trip.status}.` });
    }
    if (trip.status === 'on_the_way') {
      return res.status(409).json({ error: 'Trip is already in progress.' });
    }

    // Check mutually exclusive GPS mode before starting opposite leg
    const locRows = await db
      .select()
      .from(driverLocations)
      .where(eq(driverLocations.driverId, driver.id));
    const loc = locRows[0];
    if (loc && isDriverLocationLiveAndFresh(loc) && loc.gpsMode && loc.gpsMode !== trip.tripType) {
      const activeLabel = loc.gpsMode === 'pickup' ? 'Pickup GPS' : 'Drop-Off GPS';
      const targetLabel = trip.tripType === 'pickup' ? 'Pickup' : 'Drop-Off';
      return res.status(409).json({
        error: `${activeLabel} is currently active. Stop or complete ${activeLabel} before starting the ${targetLabel} route.`,
      });
    }

    const [updated] = await db
      .update(trips)
      .set({ status: 'on_the_way', startedAt: new Date() })
      .where(and(eq(trips.id, trip.id), eq(trips.status, 'scheduled')))
      .returning();

    if (!updated) {
      return res.status(409).json({ error: 'Trip status changed concurrently. Please refresh.' });
    }

    await db
      .update(driverLocations)
      .set({ activeTripId: trip.id })
      .where(eq(driverLocations.driverId, driver.id));

    await broadcastTripSync(trip.id, 'trip:started');

    res.json({ success: true, message: 'Route started! Assigned students can now track live progress.', trip: updated });
  } catch (err: any) {
    console.error('Start trip error:', err);
    res.status(500).json({ error: 'Failed to start route.' });
  }
});

// Driver Update Individual Stop Status (manual button restricted strictly to 'approaching'; drop-off is automatic via GPS geofence)
app.post('/api/driver/assignments/:assignmentId/status', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const assignmentId = Number(req.params.assignmentId);
    const { status } = req.body as { status?: string };

    if (status !== 'approaching') {
      return res.status(400).json({
        error: 'Only Approaching can be activated manually. Student drop-off is detected automatically via live GPS.',
      });
    }

    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, user.id));
    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver profile not found.' });
    }
    const driver = driverRecord[0];

    const rows = await db
      .select({
        assignment: driverAssignments,
        trip: trips,
      })
      .from(driverAssignments)
      .innerJoin(trips, eq(trips.id, driverAssignments.tripId))
      .where(eq(driverAssignments.id, assignmentId));

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Stop assignment not found.' });
    }

    const { assignment, trip } = rows[0];
    if (trip.driverId !== driver.id) {
      return res.status(403).json({ error: 'You are not authorized to update stops for this trip.' });
    }
    if (trip.status === 'completed' || trip.status === 'cancelled') {
      return res.status(409).json({ error: `Cannot update stop because trip is already ${trip.status}.` });
    }
    if (assignment.status === 'approaching') {
      return res.status(409).json({ error: 'Approaching is already active for this student.' });
    }
    if (assignment.status === 'dropped') {
      return res.status(409).json({ error: 'Student has already been marked Dropped Off.' });
    }

    // Ensure only one stop on this trip is actively approaching at a time
    await db
      .update(driverAssignments)
      .set({ status: 'accepted' })
      .where(
        and(
          eq(driverAssignments.tripId, trip.id),
          ne(driverAssignments.id, assignment.id),
          or(eq(driverAssignments.status, 'approaching'), eq(driverAssignments.status, 'arrived'))
        )
      );

    const [updatedAssignment] = await db
      .update(driverAssignments)
      .set({ status: 'approaching' })
      .where(and(eq(driverAssignments.id, assignment.id), eq(driverAssignments.status, assignment.status)))
      .returning();

    if (!updatedAssignment) {
      return res.status(409).json({ error: 'Conflicting stop update detected. Please refresh.' });
    }

    // Ensure trip is marked on_the_way once driver starts approaching a student
    if (trip.status === 'scheduled') {
      await db
        .update(trips)
        .set({ status: 'on_the_way', startedAt: trip.startedAt || new Date() })
        .where(eq(trips.id, trip.id));
    }

    await broadcastTripSync(trip.id, 'stop:approaching');

    res.json({
      success: true,
      message: 'Driver is Approaching notification sent to student.',
      assignment: updatedAssignment,
    });
  } catch (err: any) {
    console.error('Update assignment status error:', err);
    res.status(500).json({ error: 'Failed to update stop status.' });
  }
});

// Driver Complete Trip
app.post('/api/driver/trips/:tripId/complete', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const tripId = Number(req.params.tripId);

    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, user.id));
    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver profile not found.' });
    }
    const driver = driverRecord[0];

    const tripRows = await db.select().from(trips).where(eq(trips.id, tripId));
    if (tripRows.length === 0) {
      return res.status(404).json({ error: 'Trip not found.' });
    }
    const trip = tripRows[0];

    if (trip.driverId !== driver.id) {
      return res.status(403).json({ error: 'You are not assigned to this trip.' });
    }
    if (trip.status === 'completed') {
      return res.status(409).json({ error: 'This trip is already completed.' });
    }
    if (trip.status === 'cancelled') {
      return res.status(409).json({ error: 'Cannot complete a cancelled trip.' });
    }

    // Mark remaining non-cancelled stops on this trip as dropped with recorded timestamp
    await db
      .update(driverAssignments)
      .set({ status: 'dropped', droppedAt: new Date() })
      .where(
        and(
          eq(driverAssignments.tripId, trip.id),
          or(
            eq(driverAssignments.status, 'picked_up'),
            eq(driverAssignments.status, 'arrived'),
            eq(driverAssignments.status, 'approaching'),
            eq(driverAssignments.status, 'accepted'),
            eq(driverAssignments.status, 'assigned')
          )
        )
      );

    const [updated] = await db
      .update(trips)
      .set({ status: 'completed', completedAt: new Date() })
      .where(eq(trips.id, trip.id))
      .returning();

    // Release active GPS mode if it belonged to this trip / tripType
    await db
      .update(driverLocations)
      .set({ isSharing: false, gpsMode: null, activeTripId: null, speed: 0, lastAddress: '' })
      .where(
        and(
          eq(driverLocations.driverId, driver.id),
          or(eq(driverLocations.activeTripId, trip.id), eq(driverLocations.gpsMode, trip.tripType))
        )
      );

    await broadcastTripSync(trip.id, 'trip:completed');

    res.json({ success: true, message: 'Trip completed! All assigned students notified.', trip: updated });
  } catch (err: any) {
    console.error('Complete trip error:', err);
    res.status(500).json({ error: 'Failed to complete trip.' });
  }
});

// Toggle driver live GPS location sharing (mutually exclusive Pickup vs Drop-Off GPS modes)
app.post('/api/driver/toggle-tracking', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { isSharing, gpsMode, activeTripId, latitude, longitude, heading, speed } = req.body;

    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, user.id));

    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver not found' });
    }

    const driver = driverRecord[0];

    const existingLoc = await db
      .select()
      .from(driverLocations)
      .where(eq(driverLocations.driverId, driver.id));

    const currentLoc = existingLoc[0] || null;
    const isCurrentlyLive = isDriverLocationLiveAndFresh(currentLoc);

    if (Boolean(isSharing)) {
      const requestedMode: 'pickup' | 'dropoff' =
        gpsMode === 'dropoff' ? 'dropoff' : 'pickup';

      // Mutual Exclusion Check: prevent Pickup GPS & Drop-Off GPS running simultaneously
      if (
        isCurrentlyLive &&
        currentLoc?.gpsMode &&
        currentLoc.gpsMode !== requestedMode
      ) {
        const activeLabel = currentLoc.gpsMode === 'pickup' ? 'Pickup GPS' : 'Drop-Off GPS';
        const requestedLabel = requestedMode === 'pickup' ? 'Pickup GPS' : 'Drop-Off GPS';
        return res.status(409).json({
          error: `${activeLabel} is already active. Please complete or stop ${activeLabel} before starting ${requestedLabel}.`,
        });
      }

      const hasIncomingCoords =
        latitude !== undefined &&
        longitude !== undefined &&
        !isNaN(Number(latitude)) &&
        !isNaN(Number(longitude)) &&
        Number(latitude) !== 0 &&
        Number(longitude) !== 0;

      if (hasIncomingCoords && !isLocationInPakistan(Number(latitude), Number(longitude))) {
        return res.status(400).json({ error: PAKISTAN_LOCATION_ERROR_MSG });
      }

      const existingValid =
        currentLoc && currentLoc.latitude !== 0 && currentLoc.longitude !== 0;

      if (!hasIncomingCoords && !existingValid) {
        return res.status(400).json({
          error: 'Real device GPS coordinates are required to start live location sharing.',
        });
      }

      let resolvedTripId: number | null = activeTripId ? Number(activeTripId) : null;
      if (resolvedTripId) {
        const targetTripRows = await db
          .select()
          .from(trips)
          .where(and(eq(trips.id, resolvedTripId), eq(trips.driverId, driver.id)));
        if (targetTripRows.length === 0 || targetTripRows[0].tripType !== requestedMode) {
          resolvedTripId = null;
        }
      }

      let updatedLocation;
      if (currentLoc) {
        const [loc] = await db
          .update(driverLocations)
          .set({
            isSharing: true,
            gpsMode: requestedMode,
            activeTripId: resolvedTripId ?? currentLoc.activeTripId,
            latitude: hasIncomingCoords ? Number(latitude) : currentLoc.latitude,
            longitude: hasIncomingCoords ? Number(longitude) : currentLoc.longitude,
            heading: heading !== undefined ? Number(heading) : currentLoc.heading,
            speed: speed !== undefined && speed !== null ? Number(speed) : 0,
            lastAddress: 'Live GPS from driver device',
            updatedAt: new Date(),
          })
          .where(eq(driverLocations.driverId, driver.id))
          .returning();
        updatedLocation = loc;
      } else {
        const [loc] = await db
          .insert(driverLocations)
          .values({
            driverId: driver.id,
            isSharing: true,
            gpsMode: requestedMode,
            activeTripId: resolvedTripId,
            latitude: hasIncomingCoords ? Number(latitude) : 0,
            longitude: hasIncomingCoords ? Number(longitude) : 0,
            heading: heading !== undefined ? Number(heading) : 0,
            speed: speed !== undefined && speed !== null ? Number(speed) : 0,
            lastAddress: 'Live GPS from driver device',
          })
          .returning();
        updatedLocation = loc;
      }

      if (resolvedTripId) {
        await db
          .update(trips)
          .set({
            status: 'on_the_way',
            startedAt: new Date(),
          })
          .where(and(eq(trips.id, resolvedTripId), eq(trips.driverId, driver.id), eq(trips.status, 'scheduled')));
      }

      // Also check geofence on initial coordinate arrival
      const effectiveLat = updatedLocation.latitude;
      const effectiveLng = updatedLocation.longitude;
      const geofenceResult = await processAutomaticGeofenceDropoffs(
        driver.id,
        user.id,
        effectiveLat,
        effectiveLng,
        requestedMode,
        updatedLocation.activeTripId
      );

      await broadcastDriverTripsSync(driver.id, user.id, `driver:gps_started:${requestedMode}`);

      // Reload latest location state in case auto-completion cleared mode
      const refreshedLocRows = await db
        .select()
        .from(driverLocations)
        .where(eq(driverLocations.driverId, driver.id));

      return res.json({
        message: `${requestedMode === 'pickup' ? 'Pickup' : 'Drop-Off'} GPS tracking started`,
        location: refreshedLocRows[0] || updatedLocation,
        autoDroppedStops: geofenceResult.autoDroppedStops,
        autoCompletedTripIds: geofenceResult.autoCompletedTripIds,
      });
    } else {
      // Explicit Stop GPS
      let updatedLocation = currentLoc;
      if (currentLoc) {
        const [loc] = await db
          .update(driverLocations)
          .set({
            isSharing: false,
            gpsMode: null,
            activeTripId: null,
            speed: 0,
            lastAddress: '',
            updatedAt: new Date(),
          })
          .where(eq(driverLocations.driverId, driver.id))
          .returning();
        updatedLocation = loc;
      }

      await broadcastDriverTripsSync(driver.id, user.id, 'driver:gps_stopped');

      return res.json({
        message: 'Live GPS tracking stopped',
        location: updatedLocation,
      });
    }
  } catch (err: any) {
    console.error('Error toggling driver tracking:', err);
    res.status(500).json({ error: 'Failed to toggle location sharing' });
  }
});

// Update driver GPS coordinates (real device GPS only + automatic destination geofence drop-off)
app.post('/api/driver/location', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { latitude, longitude, heading, speed, lastAddress, isSharing, gpsMode, activeTripId } = req.body;

    const numLat = Number(latitude);
    const numLng = Number(longitude);
    if (isNaN(numLat) || isNaN(numLng) || numLat === 0 || numLng === 0) {
      return res.status(400).json({ error: 'Valid GPS coordinates are required.' });
    }
    if (!isLocationInPakistan(numLat, numLng)) {
      return res.status(400).json({ error: PAKISTAN_LOCATION_ERROR_MSG });
    }

    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, user.id));

    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver not found' });
    }

    const driver = driverRecord[0];

    const existingLoc = await db
      .select()
      .from(driverLocations)
      .where(eq(driverLocations.driverId, driver.id));

    const currentLoc = existingLoc[0] || null;
    const isCurrentlyLive = isDriverLocationLiveAndFresh(currentLoc);
    const requestedMode: 'pickup' | 'dropoff' | null =
      gpsMode === 'pickup' ? 'pickup' : gpsMode === 'dropoff' ? 'dropoff' : (currentLoc?.gpsMode as 'pickup' | 'dropoff' | null) || null;

    if (
      isCurrentlyLive &&
      currentLoc?.gpsMode &&
      gpsMode &&
      currentLoc.gpsMode !== gpsMode
    ) {
      const activeLabel = currentLoc.gpsMode === 'pickup' ? 'Pickup GPS' : 'Drop-Off GPS';
      const targetLabel = gpsMode === 'pickup' ? 'Pickup GPS' : 'Drop-Off GPS';
      return res.status(409).json({
        error: `${activeLabel} is currently active. Stop or complete ${activeLabel} before sending ${targetLabel} updates.`,
      });
    }

    let updated;
    const effectiveSharing = isSharing !== undefined ? Boolean(isSharing) : Boolean(currentLoc?.isSharing ?? true);
    const effectiveMode = effectiveSharing ? requestedMode || 'pickup' : null;
    const effectiveTripId = activeTripId !== undefined && activeTripId !== null ? Number(activeTripId) : (currentLoc?.activeTripId ?? null);

    if (currentLoc) {
      const [loc] = await db
        .update(driverLocations)
        .set({
          latitude: numLat,
          longitude: numLng,
          heading: heading !== undefined && heading !== null ? Number(heading) : 0,
          speed: speed !== undefined && speed !== null ? Number(speed) : 0,
          isSharing: effectiveSharing,
          gpsMode: effectiveMode,
          activeTripId: effectiveTripId,
          lastAddress: lastAddress || 'Live GPS from driver device',
          updatedAt: new Date(),
        })
        .where(eq(driverLocations.driverId, driver.id))
        .returning();
      updated = loc;
    } else {
      const [loc] = await db
        .insert(driverLocations)
        .values({
          driverId: driver.id,
          latitude: numLat,
          longitude: numLng,
          heading: heading !== undefined && heading !== null ? Number(heading) : 0,
          speed: speed !== undefined && speed !== null ? Number(speed) : 0,
          isSharing: effectiveSharing,
          gpsMode: effectiveMode,
          activeTripId: effectiveTripId,
          lastAddress: lastAddress || 'Live GPS from driver device',
        })
        .returning();
      updated = loc;
    }

    let geofenceResult: {
      autoDroppedStops: Array<{ assignmentId: number; tripId: number; droppedAt: string }>;
      autoCompletedTripIds: number[];
    } = { autoDroppedStops: [], autoCompletedTripIds: [] };

    if (effectiveSharing && effectiveMode) {
      geofenceResult = await processAutomaticGeofenceDropoffs(
        driver.id,
        user.id,
        numLat,
        numLng,
        effectiveMode,
        updated.activeTripId
      );
    }

    await broadcastDriverTripsSync(driver.id, user.id, 'driver:location');

    const latestLocRows = await db
      .select()
      .from(driverLocations)
      .where(eq(driverLocations.driverId, driver.id));

    res.json({
      success: true,
      location: latestLocRows[0] || updated,
      autoDroppedStops: geofenceResult.autoDroppedStops,
      autoCompletedTripIds: geofenceResult.autoCompletedTripIds,
    });
  } catch (err: any) {
    console.error('Error updating driver location:', err);
    res.status(500).json({ error: 'Failed to update location' });
  }
});

// ==========================================
// ADMIN DASHBOARD & DRIVER APPROVAL API
// ==========================================

// Get driver approvals whitelist and registered driver accounts
app.get('/api/admin/driver-approvals', authenticateUser, requireAdmin, async (_req, res) => {
  try {
    const whitelist = await db
      .select()
      .from(approvedDriverEmails)
      .orderBy(desc(approvedDriverEmails.createdAt));

    const registeredDrivers = await db
      .select({
        driverId: driverProfiles.id,
        userId: users.id,
        fullName: users.fullName,
        email: users.email,
        phone: users.phone,
        licenseNumber: driverProfiles.licenseNumber,
        status: driverProfiles.status,
        isAvailable: driverProfiles.isAvailable,
        vehicle: vehicles,
      })
      .from(driverProfiles)
      .innerJoin(users, eq(users.id, driverProfiles.userId))
      .leftJoin(vehicles, eq(vehicles.driverId, driverProfiles.id))
      .orderBy(driverProfiles.id);

    res.json({ whitelist, registeredDrivers });
  } catch (err: any) {
    console.error('Error fetching driver approvals:', err);
    res.status(500).json({ error: 'Failed to retrieve driver approvals' });
  }
});

// Pre-approve a driver email
app.post('/api/admin/approve-driver-email', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const { email, fullName, notes } = req.body;
    if (!email) {
      return res.status(400).json({ error: 'Driver email is required.' });
    }
    const cleanEmail = email.toLowerCase().trim();

    const existing = await db
      .select()
      .from(approvedDriverEmails)
      .where(eq(approvedDriverEmails.email, cleanEmail));

    let resultRecord;
    if (existing.length > 0) {
      const [updated] = await db
        .update(approvedDriverEmails)
        .set({
          status: 'approved',
          fullName: fullName ? fullName.trim() : existing[0].fullName,
          notes: notes ? notes.trim() : existing[0].notes,
        })
        .where(eq(approvedDriverEmails.id, existing[0].id))
        .returning();
      resultRecord = updated;
    } else {
      const [inserted] = await db
        .insert(approvedDriverEmails)
        .values({
          email: cleanEmail,
          fullName: fullName ? fullName.trim() : null,
          notes: notes ? notes.trim() : 'Pre-approved by Transport Administration',
          status: 'approved',
        })
        .returning();
      resultRecord = inserted;
    }

    // If driver account already exists, activate driver profile status to approved
    const existingUser = await db.select().from(users).where(eq(users.email, cleanEmail));
    if (existingUser.length > 0) {
      await db
        .update(driverProfiles)
        .set({ status: 'approved' })
        .where(eq(driverProfiles.userId, existingUser[0].id));
    }

    res.json({
      success: true,
      message: `Driver email "${cleanEmail}" approved successfully.`,
      record: resultRecord,
    });
  } catch (err: any) {
    console.error('Error approving driver email:', err);
    res.status(500).json({ error: 'Failed to approve driver email' });
  }
});

// Revoke a driver email approval
app.post('/api/admin/revoke-driver-email', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const { email, id } = req.body;
    if (!email && !id) {
      return res.status(400).json({ error: 'Email or ID is required.' });
    }

    const condition = id
      ? eq(approvedDriverEmails.id, Number(id))
      : eq(approvedDriverEmails.email, email.toLowerCase().trim());

    await db
      .update(approvedDriverEmails)
      .set({ status: 'revoked' })
      .where(condition);

    res.json({ success: true, message: 'Driver email approval revoked.' });
  } catch (err: any) {
    console.error('Error revoking driver email:', err);
    res.status(500).json({ error: 'Failed to revoke driver email' });
  }
});

// Update driver account status (e.g. approved / rejected / pending_approval)
app.post('/api/admin/update-driver-status', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const { driverId, status } = req.body;
    if (!driverId || !status) {
      return res.status(400).json({ error: 'Driver ID and status are required.' });
    }

    const [updated] = await db
      .update(driverProfiles)
      .set({ status })
      .where(eq(driverProfiles.id, Number(driverId)))
      .returning();

    res.json({
      success: true,
      message: `Driver status updated to "${status}".`,
      driver: updated,
    });
  } catch (err: any) {
    console.error('Error updating driver status:', err);
    res.status(500).json({ error: 'Failed to update driver status' });
  }
});

// Admin Overview
app.get('/api/admin/overview', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const dateStr = (req.query.date as string) || new Date().toISOString().split('T')[0];

    const totalStudentsCount = await db.select().from(studentProfiles);
    const totalDriversCount = await db.select().from(driverProfiles);
    const activeTripsCount = await db.select().from(trips).where(eq(trips.tripDate, dateStr));
    const scheduledRidesCount = await db.select().from(dailySchedules).where(eq(dailySchedules.scheduleDate, dateStr));

    const pickupStats: Record<string, number> = {};
    const dropoffStats: Record<string, number> = {};

    for (const r of scheduledRidesCount) {
      if (r.pickupTiming) pickupStats[r.pickupTiming] = (pickupStats[r.pickupTiming] || 0) + 1;
      if (r.dropoffTiming) dropoffStats[r.dropoffTiming] = (dropoffStats[r.dropoffTiming] || 0) + 1;
    }

    res.json({
      stats: {
        totalStudents: totalStudentsCount.length,
        totalDrivers: totalDriversCount.length,
        activeTrips: activeTripsCount.length,
        totalRidesToday: scheduledRidesCount.length,
      },
      pickupTimingStats: pickupStats,
      dropoffTimingStats: dropoffStats,
    });
  } catch (err: any) {
    console.error('Admin overview error:', err);
    res.status(500).json({ error: 'Failed to fetch admin overview' });
  }
});

// Admin Students
app.get('/api/admin/students', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const dateStr = (req.query.date as string) || new Date().toISOString().split('T')[0];
    const allStudents = await db
      .select({
        id: studentProfiles.id,
        userId: users.id,
        fullName: users.fullName,
        email: users.email,
        phone: users.phone,
        studentIdNumber: studentProfiles.studentIdNumber,
        gender: studentProfiles.gender,
        homeAddress: studentProfiles.homeAddress,
        pickupArea: studentProfiles.pickupArea,
        latitude: studentProfiles.latitude,
        longitude: studentProfiles.longitude,
        isLocationConfirmed: studentProfiles.isLocationConfirmed,
      })
      .from(studentProfiles)
      .innerJoin(users, eq(users.id, studentProfiles.userId));

    const schedules = await db
      .select()
      .from(dailySchedules)
      .where(eq(dailySchedules.scheduleDate, dateStr));
    const scheduleMap = new Map(schedules.map((s) => [s.studentId, s]));

    const enriched = allStudents.map((st) => ({
      ...st,
      todaySchedule: scheduleMap.get(st.id) || null,
    }));

    res.json(enriched);
  } catch (err: any) {
    console.error('Admin students error:', err);
    res.status(500).json({ error: 'Failed to fetch students' });
  }
});

// Admin Drivers
app.get('/api/admin/drivers', authenticateUser, requireAdmin, async (_req, res) => {
  try {
    const allDrivers = await db
      .select({
        id: driverProfiles.id,
        userId: users.id,
        fullName: users.fullName,
        email: users.email,
        phone: users.phone,
        licenseNumber: driverProfiles.licenseNumber,
        status: driverProfiles.status,
        isAvailable: driverProfiles.isAvailable,
        vehicle: vehicles,
      })
      .from(driverProfiles)
      .innerJoin(users, eq(users.id, driverProfiles.userId))
      .leftJoin(vehicles, eq(vehicles.driverId, driverProfiles.id));

    res.json(allDrivers);
  } catch (err: any) {
    console.error('Admin drivers error:', err);
    res.status(500).json({ error: 'Failed to fetch drivers' });
  }
});

// Admin Trips
app.get('/api/admin/trips', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const dateStr = (req.query.date as string) || new Date().toISOString().split('T')[0];
    const tripList = await db
      .select({
        trip: trips,
        driver: driverProfiles,
        driverUser: users,
        vehicle: vehicles,
      })
      .from(trips)
      .innerJoin(driverProfiles, eq(driverProfiles.id, trips.driverId))
      .innerJoin(users, eq(users.id, driverProfiles.userId))
      .leftJoin(vehicles, eq(vehicles.driverId, driverProfiles.id))
      .where(eq(trips.tripDate, dateStr));

    const tripIds = tripList.map((t) => t.trip.id);
    let assignments: any[] = [];
    if (tripIds.length > 0) {
      assignments = await db
        .select({
          assignment: driverAssignments,
          student: studentProfiles,
          studentUser: users,
          schedule: dailySchedules,
        })
        .from(driverAssignments)
        .innerJoin(studentProfiles, eq(studentProfiles.id, driverAssignments.studentId))
        .innerJoin(users, eq(users.id, studentProfiles.userId))
        .leftJoin(dailySchedules, eq(dailySchedules.id, driverAssignments.scheduleId))
        .where(inArray(driverAssignments.tripId, tripIds));
    }

    const formatted = tripList.map((t) => {
      const tripAssignments = assignments
        .filter((a) => a.assignment.tripId === t.trip.id)
        .map((a) => ({
          id: a.assignment.id,
          stopOrder: a.assignment.stopOrder,
          status: a.assignment.status,
          student: {
            id: a.student.id,
            name: a.studentUser.fullName,
            phone: a.studentUser.phone,
            address: a.schedule?.pickupAddress || a.student.homeAddress,
            area: a.schedule?.pickupArea || a.student.pickupArea,
            lat: a.schedule?.pickupLat || a.student.latitude,
            lng: a.schedule?.pickupLng || a.student.longitude,
          },
        }));

      return {
        id: t.trip.id,
        tripDate: t.trip.tripDate,
        tripType: t.trip.tripType,
        timing: t.trip.timing,
        status: t.trip.status,
        driver: {
          id: t.driver.id,
          name: t.driverUser.fullName,
          phone: t.driver.phone,
        },
        vehicle: t.vehicle,
        stops: tripAssignments,
      };
    });

    res.json(formatted);
  } catch (err: any) {
    console.error('Admin trips error:', err);
    res.status(500).json({ error: 'Failed to fetch trips' });
  }
});

// Admin Fleet Live
app.get('/api/admin/fleet-live', authenticateUser, requireAdmin, async (_req, res) => {
  try {
    const locs = await db
      .select({
        location: driverLocations,
        driver: driverProfiles,
        driverUser: users,
        vehicle: vehicles,
      })
      .from(driverLocations)
      .innerJoin(driverProfiles, eq(driverProfiles.id, driverLocations.driverId))
      .innerJoin(users, eq(users.id, driverProfiles.userId))
      .leftJoin(vehicles, eq(vehicles.driverId, driverProfiles.id));

    const formattedDrivers = locs.map((l) => {
      const isLive = isDriverLocationLiveAndFresh(l.location);
      return {
        driverId: l.driver.id,
        name: l.driverUser.fullName,
        phone: l.driver.phone,
        latitude: isLive ? l.location.latitude : 0,
        longitude: isLive ? l.location.longitude : 0,
        heading: isLive ? l.location.heading : 0,
        speed: isLive ? l.location.speed : 0,
        isSharing: isLive,
        lastAddress: isLive ? l.location.lastAddress : '',
        updatedAt: l.location.updatedAt,
        vehicle: l.vehicle
          ? {
              model: l.vehicle.model,
              regNumber: l.vehicle.registrationNumber,
              capacity: l.vehicle.capacity,
            }
          : null,
      };
    });

    res.json({ drivers: formattedDrivers });
  } catch (err: any) {
    console.error('Admin fleet-live error:', err);
    res.status(500).json({ error: 'Failed to fetch fleet live data' });
  }
});

// Admin Run Assignment
app.post('/api/admin/run-assignment', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const { date } = req.body;
    const targetDate = date || new Date().toISOString().split('T')[0];
    const result = await runIntelligentAssignment(targetDate);
    res.json({ ...result, info: 'Optimization algorithm executed successfully.' });
  } catch (err: any) {
    console.error('Admin run assignment error:', err);
    res.status(500).json({ error: 'Failed to run assignment algorithm' });
  }
});

// Admin Reassign Driver
app.post('/api/admin/trips/:id/reassign-driver', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const tripId = Number(req.params.id);
    const { driverId } = req.body;

    const driver = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.id, Number(driverId)));
    if (driver.length === 0) {
      return res.status(404).json({ error: 'Driver not found' });
    }

    const v = await db.select().from(vehicles).where(eq(vehicles.driverId, driver[0].id));

    await db
      .update(trips)
      .set({
        driverId: driver[0].id,
        vehicleId: v[0]?.id || null,
      })
      .where(eq(trips.id, tripId));

    res.json({ success: true, message: 'Trip reassigned to driver.' });
  } catch (err: any) {
    console.error('Reassign trip error:', err);
    res.status(500).json({ error: 'Failed to reassign trip' });
  }
});

// Admin Add Student
app.post('/api/admin/students', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const { fullName, email, phone, studentIdNumber, gender, homeAddress, pickupArea, latitude, longitude } = req.body;
    if (!fullName || !email) {
      return res.status(400).json({ error: 'Full name and email are required.' });
    }

    const uid = 'student-' + Date.now();
    const [newUser] = await db
      .insert(users)
      .values({
        uid,
        email: email.toLowerCase().trim(),
        fullName: fullName.trim(),
        phone: phone?.trim() || '',
        role: 'student',
      })
      .returning();

    const hasCoords = Boolean(latitude && longitude && Number(latitude) !== 0 && Number(longitude) !== 0);
    const [newProfile] = await db
      .insert(studentProfiles)
      .values({
        userId: newUser.id,
        studentIdNumber: studentIdNumber?.trim() || '',
        gender: gender || 'female',
        homeAddress: homeAddress?.trim() || '',
        pickupArea: pickupArea?.trim() || '',
        latitude: hasCoords ? Number(latitude) : 0,
        longitude: hasCoords ? Number(longitude) : 0,
        isLocationConfirmed: hasCoords,
        defaultDestinationAddress: '',
        defaultDestinationLat: 0,
        defaultDestinationLng: 0,
      })
      .returning();

    res.json({ success: true, student: { ...newProfile, user: newUser } });
  } catch (err: any) {
    console.error('Admin create student error:', err);
    res.status(500).json({ error: 'Failed to create student' });
  }
});

// Admin Delete Student
app.delete('/api/admin/students/:id', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const profileId = Number(req.params.id);
    const profile = await db.select().from(studentProfiles).where(eq(studentProfiles.id, profileId));
    if (profile.length > 0) {
      await db.delete(users).where(eq(users.id, profile[0].userId));
    }
    res.json({ success: true, message: 'Student removed successfully.' });
  } catch (err: any) {
    console.error('Admin delete student error:', err);
    res.status(500).json({ error: 'Failed to delete student' });
  }
});

// ==========================================
// VITE DEV / PRODUCTION MIDDLEWARE + WEBSOCKET SERVER
// ==========================================
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', async (ws, req) => {
    try {
      const urlObj = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
      const token = urlObj.searchParams.get('token');
      const uidParam = urlObj.searchParams.get('uid');

      let resolvedUid: string | null = null;
      if (token) {
        const verified = verifyToken(token);
        if (verified) {
          resolvedUid = verified.uid;
        }
      }
      if (!resolvedUid && uidParam) {
        resolvedUid = uidParam;
      }

      if (!resolvedUid) {
        ws.close(1008, 'Authentication required');
        return;
      }

      const foundUsers = await db.select().from(users).where(eq(users.uid, resolvedUid));
      if (foundUsers.length === 0) {
        ws.close(1008, 'User not found');
        return;
      }

      const authUser = foundUsers[0];
      if (!wsClientsByUserId.has(authUser.id)) {
        wsClientsByUserId.set(authUser.id, new Set());
      }
      wsClientsByUserId.get(authUser.id)!.add(ws);

      // Cancel pending driver disconnect cleanup if driver reconnected
      if (authUser.role === 'driver' && driverDisconnectTimers.has(authUser.id)) {
        clearTimeout(driverDisconnectTimers.get(authUser.id)!);
        driverDisconnectTimers.delete(authUser.id);
      }

      ws.send(JSON.stringify({ type: 'ws:connected', userId: authUser.id, role: authUser.role }));

      ws.on('close', () => {
        const set = wsClientsByUserId.get(authUser.id);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            wsClientsByUserId.delete(authUser.id);
          }
        }
        // NOTE: Do NOT automatically disable driverLocations.isSharing on WebSocket close.
        // Active GPS sharing persists across navigation, browser refresh, and temporary network interruptions,
        // and is stopped strictly upon explicit sign-out (/api/auth/logout), manual stop, trip completion, or auth loss.
      });
    } catch (err) {
      console.warn('WebSocket connection error:', err);
      ws.close(1011, 'Internal server error');
    }
  });

  server.listen(PORT, () => {
    console.log(`Rove server (HTTP + WebSocket /ws) running on port ${PORT}`);
  });
}

startServer();
