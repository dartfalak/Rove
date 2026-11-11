import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import * as dotenv from 'dotenv';
import { db } from './src/db/index.ts';
import {
  approvedDriverEmails,
  dailySchedules,
  driverAssignments,
  driverLocations,
  driverProfiles,
  studentProfiles,
  trips,
  users,
  vehicles,
} from './src/db/schema.ts';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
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
} from './src/server/authHelper.ts';
import { reverseGeocode, searchLocations } from './src/server/locationService.ts';
import { computeRoute } from './src/server/routeService.ts';
import { isLocationInPakistan, PAKISTAN_LOCATION_ERROR_MSG } from './src/utils/pakistanBoundary.ts';
import { validatePakistaniPhone } from './src/utils/phoneValidation.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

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
    res.status(400).json({ error: err.message || 'Failed to compute route directions' });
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

// Student Sign-Up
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

    const phoneCheck = validatePakistaniPhone(phone);
    if (!phoneCheck.isValid) {
      return res.status(400).json({ error: phoneCheck.error || 'Invalid Pakistani phone number.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    // Check if user already exists
    const existing = await db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase().trim()));

    if (existing.length > 0) {
      return res.status(400).json({ error: 'An account with this email already exists.' });
    }

    const uid = 'student-' + Date.now();
    const passwordHash = hashPassword(password);

    const [newUser] = await db
      .insert(users)
      .values({
        uid,
        email: email.toLowerCase().trim(),
        fullName: fullName.trim(),
        phone: phoneCheck.formatted,
        role: 'student',
        passwordHash,
      })
      .returning();

    const [newProfile] = await db
      .insert(studentProfiles)
      .values({
        userId: newUser.id,
        studentIdNumber: studentIdNumber.trim(),
        gender: gender || 'female',
        homeAddress: homeAddress || 'University Hostel',
        pickupArea: pickupArea || 'Islamabad',
        latitude: latitude ? Number(latitude) : 33.6844,
        longitude: longitude ? Number(longitude) : 73.0479,
      })
      .returning();

    const token = createToken({
      id: newUser.id,
      uid: newUser.uid,
      email: newUser.email,
      role: newUser.role,
    });

    res.json({
      message: 'Student account registered successfully.',
      token,
      user: {
        id: newUser.id,
        uid: newUser.uid,
        email: newUser.email,
        fullName: newUser.fullName,
        phone: newUser.phone,
        role: newUser.role,
      },
      profile: newProfile,
    });
  } catch (err: any) {
    console.error('Student registration error:', err);
    res.status(500).json({ error: 'Registration failed. Please check inputs and try again.' });
  }
});

// Student Login
app.post('/api/auth/student/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const foundUsers = await db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase().trim()));

    if (foundUsers.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = foundUsers[0];
    if (user.role !== 'student') {
      return res
        .status(403)
        .json({ error: 'This account is not registered as a Student. Please use the Driver login.' });
    }

    const isMatch = verifyPassword(password, user.passwordHash || '');
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password.' });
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

// Driver Sign-Up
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

    const phoneCheck = validatePakistaniPhone(phone);
    if (!phoneCheck.isValid) {
      return res.status(400).json({ error: phoneCheck.error || 'Invalid Pakistani phone number.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    const cleanEmail = email.toLowerCase().trim();

    // Check if driver email is authorized by Rove transport administration
    const approvalCheck = await db
      .select()
      .from(approvedDriverEmails)
      .where(
        and(
          eq(approvedDriverEmails.email, cleanEmail),
          eq(approvedDriverEmails.status, 'approved')
        )
      );

    if (approvalCheck.length === 0) {
      return res.status(403).json({
        error: 'Driver registration is restricted. Please contact the Rove administrator for approval.',
      });
    }

    const existing = await db
      .select()
      .from(users)
      .where(eq(users.email, cleanEmail));

    if (existing.length > 0) {
      return res.status(400).json({ error: 'An account with this email already exists.' });
    }

    const uid = 'driver-' + Date.now();
    const passwordHash = hashPassword(password);

    const [newUser] = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail,
        fullName: fullName.trim(),
        phone: phoneCheck.formatted,
        role: 'driver',
        passwordHash,
      })
      .returning();

    const [newDriverProfile] = await db
      .insert(driverProfiles)
      .values({
        userId: newUser.id,
        licenseNumber: licenseNumber.trim(),
        phone: phoneCheck.formatted,
        status: 'approved',
        isAvailable: true,
      })
      .returning();

    const generatedRegNumber = registrationNumber
      ? registrationNumber.toUpperCase().trim()
      : `VAN-${Math.floor(1000 + Math.random() * 9000)}`;

    const [newVehicle] = await db
      .insert(vehicles)
      .values({
        driverId: newDriverProfile.id,
        registrationNumber: generatedRegNumber,
        model: vehicleModel || 'University Van',
        color: vehicleColor || 'White',
        capacity: Number(vehicleCapacity) || 14,
      })
      .returning();

    // Initialize location record
    await db.insert(driverLocations).values({
      driverId: newDriverProfile.id,
      latitude: 33.6844,
      longitude: 73.0479,
      heading: 0,
      speed: 0,
      isSharing: false,
      lastAddress: 'Terminal Standby',
    });

    const token = createToken({
      id: newUser.id,
      uid: newUser.uid,
      email: newUser.email,
      role: newUser.role,
    });

    res.json({
      message: 'Driver account and vehicle registered successfully.',
      token,
      user: {
        id: newUser.id,
        uid: newUser.uid,
        email: newUser.email,
        fullName: newUser.fullName,
        phone: newUser.phone,
        role: newUser.role,
      },
      profile: newDriverProfile,
      vehicle: newVehicle,
    });
  } catch (err: any) {
    console.error('Driver registration error:', err);
    res.status(500).json({ error: 'Driver registration failed. Check inputs.' });
  }
});

// Driver Login
app.post('/api/auth/driver/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const foundUsers = await db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase().trim()));

    if (foundUsers.length === 0) {
      return res.status(401).json({ error: 'Invalid driver email or password.' });
    }

    const user = foundUsers[0];
    if (user.role !== 'driver') {
      return res
        .status(403)
        .json({ error: 'This account is not registered as a Driver. Please use the Student login.' });
    }

    const isMatch = verifyPassword(password, user.passwordHash || '');
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid driver email or password.' });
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

// ==========================================
// STUDENT EXPERIENCE API
// ==========================================

// Student Dashboard: get student's ride requests, current schedule, and assigned driver with live tracking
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
          studentIdNumber: `STD-${user.id.toString().padStart(4, '0')}`,
          gender: 'female',
          homeAddress: 'Sector F-10, Islamabad',
          pickupArea: 'Islamabad',
          latitude: 33.6844,
          longitude: 73.0479,
          isLocationConfirmed: false,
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
    const allStudentRides = await db
      .select()
      .from(dailySchedules)
      .where(eq(dailySchedules.studentId, student.id))
      .orderBy(desc(dailySchedules.scheduleDate))
      .limit(10);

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
        .leftJoin(vehicles, eq(vehicles.id, trips.vehicleId))
        .leftJoin(driverLocations, eq(driverLocations.driverId, driverProfiles.id))
        .where(eq(driverAssignments.scheduleId, currentSchedule.id));

      for (const item of assignments) {
        let etaMinutes = 15;
        let distanceKm = 3.5;
        if (item.driverLocation && item.driverLocation.isSharing) {
          distanceKm = Number(
            calculateDistanceKm(
              item.driverLocation.latitude,
              item.driverLocation.longitude,
              currentSchedule.pickupLat,
              currentSchedule.pickupLng
            ).toFixed(1)
          );
          etaMinutes = Math.max(3, Math.round((distanceKm / 25) * 60) + 2);
        }

        const formattedTrip = {
          tripId: item.trip.id,
          tripType: item.trip.tripType,
          timing: item.trip.timing,
          status: item.trip.status,
          stopOrder: item.assignment.stopOrder,
          assignmentStatus: item.assignment.status,
          driver: {
            id: item.driver.id,
            name: item.driverUser.fullName,
            phone: item.driver.phone,
            license: item.driver.licenseNumber,
          },
          vehicle: item.vehicle
            ? {
                model: item.vehicle.model,
                regNumber: item.vehicle.registrationNumber,
                color: item.vehicle.color,
                capacity: item.vehicle.capacity,
              }
            : null,
          liveTracking: item.driverLocation
            ? {
                latitude: item.driverLocation.latitude,
                longitude: item.driverLocation.longitude,
                heading: item.driverLocation.heading,
                speed: item.driverLocation.speed,
                isSharing: item.driverLocation.isSharing,
                lastAddress: item.driverLocation.lastAddress,
                updatedAt: item.driverLocation.updatedAt,
                etaMinutes,
                distanceKm,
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

    res.json({
      student,
      date: dateStr,
      schedule: currentSchedule,
      allRides: allStudentRides,
      assignedPickupTrip,
      assignedDropoffTrip,
      universityCampus: UNIVERSITY_COORDS,
    });
  } catch (err: any) {
    console.error('Student dashboard error:', err);
    res.status(500).json({ error: 'Failed to retrieve student dashboard' });
  }
});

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
          studentIdNumber: `STD-${user.id.toString().padStart(4, '0')}`,
          gender: 'female',
          homeAddress: (pickupAddress && typeof pickupAddress === 'string' && pickupAddress.trim()) || 'Sector F-10, Islamabad',
          pickupArea: (pickupArea && typeof pickupArea === 'string' && pickupArea.trim()) || 'Islamabad',
          latitude: pickupLat ? Number(pickupLat) : 33.6844,
          longitude: pickupLng ? Number(pickupLng) : 73.0479,
          isLocationConfirmed: false,
        })
        .returning();
      studentRecord = [healed];
    }

    const student = studentRecord[0];
    const targetDate = scheduleDate || new Date().toISOString().split('T')[0];

    // Check if pickup location was provided in request or already saved in student profile
    const rawAddress = (pickupAddress && typeof pickupAddress === 'string') ? pickupAddress.trim() : '';
    const rawLat = pickupLat !== undefined && pickupLat !== null && !isNaN(Number(pickupLat)) ? Number(pickupLat) : null;
    const rawLng = pickupLng !== undefined && pickupLng !== null && !isNaN(Number(pickupLng)) ? Number(pickupLng) : null;

    // Use provided or fallback to existing student profile location
    const effectiveLat = rawLat !== null ? rawLat : (student.latitude || null);
    const effectiveLng = rawLng !== null ? rawLng : (student.longitude || null);
    const effectiveAddress = rawAddress || (student.homeAddress && student.homeAddress.trim()) || (effectiveLat !== null && effectiveLng !== null ? `Pickup Location (${effectiveLat.toFixed(5)}, ${effectiveLng.toFixed(5)})` : '');

    if (!effectiveAddress || effectiveLat === null || effectiveLng === null) {
      return res.status(400).json({ error: 'Please select location' });
    }

    if (!isLocationInPakistan(effectiveLat, effectiveLng)) {
      return res.status(400).json({ error: PAKISTAN_LOCATION_ERROR_MSG });
    }

    const pLat = effectiveLat;
    const pLng = effectiveLng;
    const pAddress = effectiveAddress;
    const pArea = (pickupArea && typeof pickupArea === 'string' && pickupArea.trim()) || student.pickupArea || 'Islamabad';
    const dAddress = destinationAddress || student.defaultDestinationAddress || 'Main University Campus Gate';
    const dLat = Number(destinationLat) || student.defaultDestinationLat || UNIVERSITY_COORDS.lat;
    const dLng = Number(destinationLng) || student.defaultDestinationLng || UNIVERSITY_COORDS.lng;
    const isConfirmed = isLocationConfirmed !== undefined ? Boolean(isLocationConfirmed) : Boolean(student.isLocationConfirmed);

    // Check existing
    const existing = await db
      .select()
      .from(dailySchedules)
      .where(
        and(
          eq(dailySchedules.studentId, student.id),
          eq(dailySchedules.scheduleDate, targetDate)
        )
      );

    let savedSchedule;

    if (existing.length > 0) {
      const [updated] = await db
        .update(dailySchedules)
        .set({
          pickupTiming: pickupTiming || existing[0].pickupTiming,
          dropoffTiming: dropoffTiming || existing[0].dropoffTiming,
          classStartTime: classStartTime || existing[0].classStartTime || '8:00 AM',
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
          pickupTiming: pickupTiming || '8:00 AM',
          dropoffTiming: dropoffTiming || '3:00 PM',
          classStartTime: classStartTime || '8:00 AM',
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

    // Run assignment for the target date so student is routed
    try {
      await runIntelligentAssignment(targetDate);
    } catch (assignErr) {
      console.warn('Assignment warning for date:', targetDate, assignErr);
    }

    res.json({
      message: 'Ride scheduled successfully and van assigned.',
      schedule: savedSchedule,
    });
  } catch (err: any) {
    console.error('Request ride error:', err);
    res.status(500).json({ error: err.message || 'Failed to request ride' });
  }
});

// Student Cancel Ride
app.delete('/api/student/ride/:id', authenticateUser, requireStudent, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const scheduleId = Number(req.params.id);

    const studentRecord = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, user.id));

    if (studentRecord.length === 0) {
      return res.status(404).json({ error: 'Student not found.' });
    }

    // Delete schedule
    await db
      .delete(dailySchedules)
      .where(
        and(
          eq(dailySchedules.id, scheduleId),
          eq(dailySchedules.studentId, studentRecord[0].id)
        )
      );

    res.json({ message: 'Ride cancelled successfully.' });
  } catch (err: any) {
    console.error('Cancel ride error:', err);
    res.status(500).json({ error: 'Failed to cancel ride' });
  }
});

// Update precise student pickup location (exact GPS coordinates and reverse-geocoded address)
app.post('/api/student/update-pickup-location', authenticateUser, requireStudent, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { address, area, latitude, longitude, scheduleDate } = req.body;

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
          studentIdNumber: `STD-${user.id.toString().padStart(4, '0')}`,
          gender: 'female',
          homeAddress: (address && typeof address === 'string' && address.trim()) || `Doorstep Pickup (${numLat.toFixed(5)}, ${numLng.toFixed(5)})`,
          pickupArea: (area && typeof area === 'string' && area.trim()) || 'Islamabad',
          latitude: numLat,
          longitude: numLng,
          isLocationConfirmed: true,
        })
        .returning();
      studentRecord = [healed];
    }

    const student = studentRecord[0];
    const cleanAddress = (address && typeof address === 'string' && address.trim()) || student.homeAddress || `Doorstep Pickup (${numLat.toFixed(5)}, ${numLng.toFixed(5)})`;
    const cleanArea = (area && typeof area === 'string' && area.trim()) || student.pickupArea || 'Selected Area';

    // 1. Update the student's profile for long-term persistence (so future logins & requests always have this exact location)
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

    // 2. Also update any active / scheduled daily_schedules for this student for today or upcoming dates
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
            eq(dailySchedules.status, 'pending')
          )
        )
      );

    // Re-run intelligent route assignment so stops and driver manifestations recalculate if needed
    try {
      await runIntelligentAssignment(targetDate);
    } catch (assignErr) {
      console.warn('Assignment recalculation after location update:', assignErr);
    }

    res.json({
      success: true,
      message: 'Exact pickup location confirmed and saved successfully.',
      student: {
        ...student,
        homeAddress: cleanAddress,
        pickupArea: cleanArea,
        latitude: numLat,
        longitude: numLng,
        isLocationConfirmed: true,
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
          studentIdNumber: `STD-${user.id.toString().padStart(4, '0')}`,
          gender: 'female',
          homeAddress: 'Sector F-10, Islamabad',
          pickupArea: 'Islamabad',
          latitude: 33.6844,
          longitude: 73.0479,
          isLocationConfirmed: false,
        })
        .returning();
      studentRecord = [healed];
    }

    const student = studentRecord[0];
    const targetDate = scheduleDate || new Date().toISOString().split('T')[0];
    const dLat = typeof destinationLat === 'number' ? destinationLat : parseFloat(destinationLat) || UNIVERSITY_COORDS.lat;
    const dLng = typeof destinationLng === 'number' ? destinationLng : parseFloat(destinationLng) || UNIVERSITY_COORDS.lng;
    const dAddress = (destinationAddress && typeof destinationAddress === 'string' && destinationAddress.trim()) || 'Main University Campus Gate';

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

    // 2. Update active schedule for this target date
    await db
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
      );

    res.json({
      success: true,
      message: 'Destination updated successfully.',
      destination: {
        address: dAddress,
        lat: dLat,
        lng: dLng,
      },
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

// Driver Dashboard: availability, assigned trips, incoming ride requests, and vehicle info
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

      tripsWithStudents.push({
        ...trip,
        stops: stops.map((s) => ({
          assignmentId: s.assignment.id,
          stopOrder: s.assignment.stopOrder,
          status: s.assignment.status,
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
          },
        })),
      });
    }

    // Incoming student ride requests for this date
    // (Students who requested transportation on this date)
    const incomingRequests = await db
      .select({
        schedule: dailySchedules,
        student: studentProfiles,
        studentUser: users,
      })
      .from(dailySchedules)
      .innerJoin(studentProfiles, eq(studentProfiles.id, dailySchedules.studentId))
      .innerJoin(users, eq(users.id, studentProfiles.userId))
      .where(eq(dailySchedules.scheduleDate, dateStr))
      .orderBy(desc(dailySchedules.createdAt))
      .limit(20);

    res.json({
      driver,
      vehicle,
      liveLocation: location,
      trips: tripsWithStudents,
      incomingRequests: incomingRequests.map((r) => ({
        scheduleId: r.schedule.id,
        date: r.schedule.scheduleDate,
        pickupTiming: r.schedule.pickupTiming,
        dropoffTiming: r.schedule.dropoffTiming,
        classStartTime: r.schedule.classStartTime || '8:00 AM',
        isScheduled: r.schedule.isScheduled ?? true,
        isLocationConfirmed: Boolean(r.schedule.isLocationConfirmed || r.student.isLocationConfirmed),
        pickupAddress: r.schedule.pickupAddress,
        pickupArea: r.schedule.pickupArea,
        destinationAddress: r.schedule.destinationAddress || 'Main University Campus Gate',
        destinationLat: r.schedule.destinationLat || UNIVERSITY_COORDS.lat,
        destinationLng: r.schedule.destinationLng || UNIVERSITY_COORDS.lng,
        studentName: r.studentUser.fullName,
        studentPhone: r.studentUser.phone,
        studentId: r.student.studentIdNumber,
        gender: r.student.gender,
        status: r.schedule.status,
        pickupLat: r.schedule.pickupLat || r.student.latitude,
        pickupLng: r.schedule.pickupLng || r.student.longitude,
        latitude: r.schedule.pickupLat || r.student.latitude,
        longitude: r.schedule.pickupLng || r.student.longitude,
      })),
      universityCampus: UNIVERSITY_COORDS,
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

// Accept a student ride request directly
app.post('/api/driver/accept-ride', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { scheduleId, tripType } = req.body;

    const driverRecord = await db
      .select({ driver: driverProfiles, vehicle: vehicles })
      .from(driverProfiles)
      .leftJoin(vehicles, eq(vehicles.driverId, driverProfiles.id))
      .where(eq(driverProfiles.userId, user.id));

    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver not found' });
    }

    const { driver, vehicle } = driverRecord[0];

    const schedule = await db
      .select()
      .from(dailySchedules)
      .where(eq(dailySchedules.id, Number(scheduleId)));

    if (schedule.length === 0) {
      return res.status(404).json({ error: 'Ride request not found' });
    }

    const sched = schedule[0];
    const timing = tripType === 'dropoff' ? sched.dropoffTiming : sched.pickupTiming;
    const type = tripType || 'pickup';

    // Find or create trip for this driver at this timing
    let trip = await db
      .select()
      .from(trips)
      .where(
        and(
          eq(trips.driverId, driver.id),
          eq(trips.tripDate, sched.scheduleDate),
          eq(trips.tripType, type),
          eq(trips.timing, timing)
        )
      );

    let activeTripRecord = trip[0];
    if (!activeTripRecord) {
      const [newT] = await db
        .insert(trips)
        .values({
          tripDate: sched.scheduleDate,
          tripType: type,
          timing,
          driverId: driver.id,
          vehicleId: vehicle?.id || null,
          status: 'scheduled',
        })
        .returning();
      activeTripRecord = newT;
    }

    // Check if already assigned to avoid duplicates
    const existingAssignment = await db
      .select()
      .from(driverAssignments)
      .where(
        and(
          eq(driverAssignments.scheduleId, sched.id),
          eq(driverAssignments.tripId, activeTripRecord.id)
        )
      );

    if (existingAssignment.length > 0) {
      return res.status(400).json({ error: 'This ride request is already accepted and assigned.' });
    }

    // Add assignment
    await db.insert(driverAssignments).values({
      tripId: activeTripRecord.id,
      scheduleId: sched.id,
      studentId: sched.studentId,
      status: 'accepted',
    });

    // Update schedule status to accepted
    await db
      .update(dailySchedules)
      .set({ status: 'accepted' })
      .where(eq(dailySchedules.id, sched.id));

    res.json({
      message: `Ride accepted and added to your ${timing} ${type} trip.`,
      trip: activeTripRecord,
    });
  } catch (err: any) {
    console.error('Accept ride error:', err);
    res.status(500).json({ error: 'Failed to accept ride' });
  }
});

// Toggle driver live GPS location sharing
app.post('/api/driver/toggle-tracking', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { isSharing, activeTripId, latitude, longitude } = req.body;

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

    let updatedLocation;

    if (existingLoc.length > 0) {
      const [loc] = await db
        .update(driverLocations)
        .set({
          isSharing: Boolean(isSharing),
          activeTripId: activeTripId || existingLoc[0].activeTripId,
          latitude: latitude !== undefined ? Number(latitude) : existingLoc[0].latitude,
          longitude: longitude !== undefined ? Number(longitude) : existingLoc[0].longitude,
          speed: isSharing ? 32 : 0,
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
          isSharing: Boolean(isSharing),
          activeTripId: activeTripId || null,
          latitude: latitude !== undefined ? Number(latitude) : 33.6844,
          longitude: longitude !== undefined ? Number(longitude) : 73.0479,
          speed: isSharing ? 30 : 0,
        })
        .returning();
      updatedLocation = loc;
    }

    if (activeTripId) {
      await db
        .update(trips)
        .set({
          status: isSharing ? 'on_the_way' : 'scheduled',
          startedAt: isSharing ? new Date() : undefined,
        })
        .where(eq(trips.id, activeTripId));
    }

    res.json({
      message: isSharing ? 'Live GPS tracking started' : 'Live GPS tracking stopped',
      location: updatedLocation,
    });
  } catch (err: any) {
    console.error('Error toggling driver tracking:', err);
    res.status(500).json({ error: 'Failed to toggle location sharing' });
  }
});

// Update driver GPS coordinates
app.post('/api/driver/location', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { latitude, longitude, heading, speed, lastAddress } = req.body;

    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, user.id));

    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver not found' });
    }

    const driver = driverRecord[0];

    const [updated] = await db
      .update(driverLocations)
      .set({
        latitude: Number(latitude),
        longitude: Number(longitude),
        heading: heading !== undefined ? Number(heading) : undefined,
        speed: speed !== undefined ? Number(speed) : undefined,
        lastAddress: lastAddress || undefined,
        updatedAt: new Date(),
      })
      .where(eq(driverLocations.driverId, driver.id))
      .returning();

    res.json({ success: true, location: updated });
  } catch (err: any) {
    console.error('Error updating driver location:', err);
    res.status(500).json({ error: 'Failed to update location' });
  }
});

// Driver Simulation Step
app.post('/api/driver/simulate-step', authenticateUser, requireDriver, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { tripId } = req.body;

    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, user.id));

    if (driverRecord.length === 0) {
      return res.status(404).json({ error: 'Driver not found' });
    }

    const driver = driverRecord[0];

    const currentLoc = await db
      .select()
      .from(driverLocations)
      .where(eq(driverLocations.driverId, driver.id));

    if (currentLoc.length === 0) {
      return res.status(400).json({ error: 'Driver location record not found' });
    }

    const cur = currentLoc[0];
    const targetLat = UNIVERSITY_COORDS.lat;
    const targetLng = UNIVERSITY_COORDS.lng;

    const newLat = cur.latitude + (targetLat - cur.latitude) * 0.15 + (Math.random() - 0.5) * 0.001;
    const newLng = cur.longitude + (targetLng - cur.longitude) * 0.15 + (Math.random() - 0.5) * 0.001;

    const [updated] = await db
      .update(driverLocations)
      .set({
        latitude: newLat,
        longitude: newLng,
        isSharing: true,
        speed: 35 + Math.round(Math.random() * 8),
        heading: 90,
        lastAddress: 'En route to student stop',
        updatedAt: new Date(),
      })
      .where(eq(driverLocations.driverId, driver.id))
      .returning();

    res.json({ success: true, location: updated });
  } catch (err: any) {
    console.error('Simulation error:', err);
    res.status(500).json({ error: 'Simulation failed' });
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
      .leftJoin(vehicles, eq(vehicles.id, trips.vehicleId))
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

    const formattedDrivers = locs.map((l) => ({
      driverId: l.driver.id,
      name: l.driverUser.fullName,
      phone: l.driver.phone,
      latitude: l.location.latitude,
      longitude: l.location.longitude,
      heading: l.location.heading,
      speed: l.location.speed,
      isSharing: l.location.isSharing,
      lastAddress: l.location.lastAddress,
      updatedAt: l.location.updatedAt,
      vehicle: l.vehicle
        ? {
            model: l.vehicle.model,
            regNumber: l.vehicle.registrationNumber,
            capacity: l.vehicle.capacity,
          }
        : null,
    }));

    res.json({ drivers: formattedDrivers, campus: UNIVERSITY_COORDS });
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
        phone: phone || '+92 300 0000000',
        role: 'student',
      })
      .returning();

    const [newProfile] = await db
      .insert(studentProfiles)
      .values({
        userId: newUser.id,
        studentIdNumber: studentIdNumber || `STD-${newUser.id}`,
        gender: gender || 'female',
        homeAddress: homeAddress || 'Doorstep Pickup, Islamabad',
        pickupArea: pickupArea || 'Islamabad',
        latitude: latitude ? Number(latitude) : 33.6844,
        longitude: longitude ? Number(longitude) : 73.0479,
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
// VITE DEV / PRODUCTION MIDDLEWARE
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

  app.listen(PORT, () => {
    console.log(`UniRide server running on port ${PORT}`);
  });
}

startServer();
