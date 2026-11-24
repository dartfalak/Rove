import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

// Users table (connected with Firebase Auth UID or managed users)
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(), // Firebase Auth UID or system UID
  email: text('email').notNull(),
  fullName: text('full_name').notNull(),
  phone: text('phone').notNull().default(''),
  role: text('role').notNull().default('student'), // 'student' | 'driver' | 'admin'
  avatarUrl: text('avatar_url'),
  passwordHash: text('password_hash'),
  emailVerified: boolean('email_verified').notNull().default(false),
  emailVerifiedAt: timestamp('email_verified_at'),
  phoneVerified: boolean('phone_verified').notNull().default(false),
  phoneVerifiedAt: timestamp('phone_verified_at'),
  createdAt: timestamp('created_at').defaultNow(),
});

// Student Profiles
export const studentProfiles = pgTable('student_profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  studentIdNumber: text('student_id_number').notNull(),
  gender: text('gender').notNull().default('female'), // 'female' | 'male' | 'other'
  homeAddress: text('home_address').notNull().default(''),
  pickupArea: text('pickup_area').notNull().default('University Town'),
  latitude: doublePrecision('latitude').notNull().default(33.6844),
  longitude: doublePrecision('longitude').notNull().default(73.0479),
  isLocationConfirmed: boolean('is_location_confirmed').notNull().default(false),
  defaultDestinationAddress: text('default_destination_address').notNull().default('Main University Campus Gate'),
  defaultDestinationLat: doublePrecision('default_destination_lat').notNull().default(33.6844),
  defaultDestinationLng: doublePrecision('default_destination_lng').notNull().default(73.0479),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Driver Profiles
export const driverProfiles = pgTable('driver_profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  licenseNumber: text('license_number').notNull(),
  phone: text('phone').notNull(),
  emergencyContact: text('emergency_contact'),
  status: text('status').notNull().default('active'), // 'active' | 'inactive'
  isAvailable: boolean('is_available').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow(),
});

// Vehicles
export const vehicles = pgTable('vehicles', {
  id: serial('id').primaryKey(),
  driverId: integer('driver_id')
    .references(() => driverProfiles.id, { onDelete: 'set null' })
    .unique(),
  registrationNumber: text('registration_number').notNull().unique(),
  model: text('model').notNull(), // e.g. "Toyota HiAce Grand Cabin"
  color: text('color').notNull().default('White'),
  capacity: integer('capacity').notNull().default(14), // Default 14-seater van
  createdAt: timestamp('created_at').defaultNow(),
});

// Daily Transportation Schedules (per student, per day)
export const dailySchedules = pgTable('daily_schedules', {
  id: serial('id').primaryKey(),
  studentId: integer('student_id')
    .references(() => studentProfiles.id, { onDelete: 'cascade' })
    .notNull(),
  scheduleDate: text('schedule_date').notNull(), // Format YYYY-MM-DD
  pickupTiming: text('pickup_timing').notNull(), // '8:00 AM' | '11:00 AM' | '2:00 PM' or calculated
  dropoffTiming: text('dropoff_timing').notNull(), // '11:00 AM' | '2:00 PM' | '3:00 PM' | '5:00 PM'
  classStartTime: text('class_start_time').default('8:00 AM'),
  pickupAddress: text('pickup_address').notNull(),
  pickupArea: text('pickup_area').notNull(),
  pickupLat: doublePrecision('pickup_lat').notNull(),
  pickupLng: doublePrecision('pickup_lng').notNull(),
  destinationAddress: text('destination_address').notNull().default('Main University Campus Gate'),
  destinationLat: doublePrecision('destination_lat').notNull().default(33.6844),
  destinationLng: doublePrecision('destination_lng').notNull().default(73.0479),
  isLocationConfirmed: boolean('is_location_confirmed').notNull().default(false),
  isScheduled: boolean('is_scheduled').notNull().default(true),
  status: text('status').notNull().default('scheduled'), // 'scheduled' | 'pending' | 'accepted' | 'cancelled'
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Trips scheduled for a specific date, timing, and direction
export const trips = pgTable('trips', {
  id: serial('id').primaryKey(),
  tripDate: text('trip_date').notNull(), // Format YYYY-MM-DD
  tripType: text('trip_type').notNull(), // 'pickup' | 'dropoff'
  timing: text('timing').notNull(), // e.g. '8:00 AM' or '3:00 PM'
  driverId: integer('driver_id')
    .references(() => driverProfiles.id, { onDelete: 'cascade' })
    .notNull(),
  vehicleId: integer('vehicle_id')
    .references(() => vehicles.id, { onDelete: 'set null' }),
  status: text('status').notNull().default('scheduled'), // 'scheduled' | 'on_the_way' | 'completed' | 'cancelled'
  startedAt: timestamp('started_at'),
  completedAt: timestamp('completed_at'),
  createdAt: timestamp('created_at').defaultNow(),
});

// Assignments linking a student's daily schedule to a specific trip
export const driverAssignments = pgTable('driver_assignments', {
  id: serial('id').primaryKey(),
  tripId: integer('trip_id')
    .references(() => trips.id, { onDelete: 'cascade' })
    .notNull(),
  scheduleId: integer('schedule_id')
    .references(() => dailySchedules.id, { onDelete: 'cascade' })
    .notNull(),
  studentId: integer('student_id')
    .references(() => studentProfiles.id, { onDelete: 'cascade' })
    .notNull(),
  stopOrder: integer('stop_order').notNull().default(1),
  status: text('status').notNull().default('assigned'), // 'assigned' | 'accepted' | 'approaching' | 'dropped' | 'cancelled'
  droppedAt: timestamp('dropped_at'),
  createdAt: timestamp('created_at').defaultNow(),
});

// Real-time Driver GPS Locations
export const driverLocations = pgTable('driver_locations', {
  id: serial('id').primaryKey(),
  driverId: integer('driver_id')
    .references(() => driverProfiles.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  heading: doublePrecision('heading').default(0),
  speed: doublePrecision('speed').default(0),
  isSharing: boolean('is_sharing').notNull().default(false),
  gpsMode: text('gps_mode'), // 'pickup' | 'dropoff' | null
  activeTripId: integer('active_trip_id').references(() => trips.id, { onDelete: 'set null' }),
  lastAddress: text('last_address').default(''),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Relationships
export const usersRelations = relations(users, ({ one }) => ({
  studentProfile: one(studentProfiles, {
    fields: [users.id],
    references: [studentProfiles.userId],
  }),
  driverProfile: one(driverProfiles, {
    fields: [users.id],
    references: [driverProfiles.userId],
  }),
}));

export const studentProfilesRelations = relations(studentProfiles, ({ one, many }) => ({
  user: one(users, {
    fields: [studentProfiles.userId],
    references: [users.id],
  }),
  schedules: many(dailySchedules),
  assignments: many(driverAssignments),
}));

export const driverProfilesRelations = relations(driverProfiles, ({ one, many }) => ({
  user: one(users, {
    fields: [driverProfiles.userId],
    references: [users.id],
  }),
  vehicle: one(vehicles, {
    fields: [driverProfiles.id],
    references: [vehicles.driverId],
  }),
  trips: many(trips),
  liveLocation: one(driverLocations, {
    fields: [driverProfiles.id],
    references: [driverLocations.driverId],
  }),
}));

export const vehiclesRelations = relations(vehicles, ({ one }) => ({
  driver: one(driverProfiles, {
    fields: [vehicles.driverId],
    references: [driverProfiles.id],
  }),
}));

export const dailySchedulesRelations = relations(dailySchedules, ({ one, many }) => ({
  student: one(studentProfiles, {
    fields: [dailySchedules.studentId],
    references: [studentProfiles.id],
  }),
  assignments: many(driverAssignments),
}));

export const tripsRelations = relations(trips, ({ one, many }) => ({
  driver: one(driverProfiles, {
    fields: [trips.driverId],
    references: [driverProfiles.id],
  }),
  vehicle: one(vehicles, {
    fields: [trips.vehicleId],
    references: [vehicles.id],
  }),
  assignments: many(driverAssignments),
}));

export const driverAssignmentsRelations = relations(driverAssignments, ({ one }) => ({
  trip: one(trips, {
    fields: [driverAssignments.tripId],
    references: [trips.id],
  }),
  schedule: one(dailySchedules, {
    fields: [driverAssignments.scheduleId],
    references: [dailySchedules.id],
  }),
  student: one(studentProfiles, {
    fields: [driverAssignments.studentId],
    references: [studentProfiles.id],
  }),
}));

// Approved driver emails authorized by transport administrator
export const approvedDriverEmails = pgTable('approved_driver_emails', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  fullName: text('full_name'),
  status: text('status').notNull().default('approved'), // 'approved' | 'revoked'
  notes: text('notes').default('Pre-approved by Transport Administration'),
  createdAt: timestamp('created_at').defaultNow(),
});

// Persistent Pending Registrations (survives page refresh & ties OTP directly to registrationRef)
export const pendingRegistrations = pgTable('pending_registrations', {
  id: serial('id').primaryKey(),
  registrationRef: text('registration_ref').notNull().unique(),
  email: text('email').notNull(),
  role: text('role').notNull(), // 'student' | 'driver'
  fullName: text('full_name').notNull(),
  phone: text('phone').notNull(),
  passwordHash: text('password_hash').notNull(),
  profilePayload: jsonb('profile_payload').$type<Record<string, any>>().notNull(),
  status: text('status').notNull().default('pending'), // 'pending' | 'verified' | 'superseded'
  completedUserId: integer('completed_user_id').references(() => users.id, { onDelete: 'set null' }),
  verifiedAt: timestamp('verified_at'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Secure Email OTP Verifications (hashed OTPs, 5-minute TTL, cooldown & attempt limits)
export const emailOtpVerifications = pgTable('email_otp_verifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  pendingRegistrationId: integer('pending_registration_id').references(
    () => pendingRegistrations.id,
    { onDelete: 'cascade' }
  ),
  registrationRef: text('registration_ref'),
  email: text('email').notNull(),
  role: text('role').notNull(), // 'student' | 'driver'
  otpHash: text('otp_hash').notNull(),
  salt: text('salt').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  lastSentAt: timestamp('last_sent_at').notNull().defaultNow(),
  resendCount: integer('resend_count').notNull().default(0),
  attemptCount: integer('attempt_count').notNull().default(0),
  isUsed: boolean('is_used').notNull().default(false),
  usedAt: timestamp('used_at'),
  invalidatedAt: timestamp('invalidated_at'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const pendingRegistrationsRelations = relations(pendingRegistrations, ({ one, many }) => ({
  completedUser: one(users, {
    fields: [pendingRegistrations.completedUserId],
    references: [users.id],
  }),
  otps: many(emailOtpVerifications),
}));

export const emailOtpVerificationsRelations = relations(emailOtpVerifications, ({ one }) => ({
  user: one(users, {
    fields: [emailOtpVerifications.userId],
    references: [users.id],
  }),
  pendingRegistration: one(pendingRegistrations, {
    fields: [emailOtpVerifications.pendingRegistrationId],
    references: [pendingRegistrations.id],
  }),
}));

// Secure SMS OTP Verifications (hashed OTPs bound to exact +92 phone & role, single-use proof token)
export const smsOtpVerifications = pgTable('sms_otp_verifications', {
  id: serial('id').primaryKey(),
  phone: text('phone').notNull(), // Formatted: +92 3XX XXXXXXX
  phoneE164: text('phone_e164').notNull(), // Canonical: +923XXXXXXXXX
  role: text('role').notNull(), // 'student' | 'driver'
  otpHash: text('otp_hash').notNull(),
  salt: text('salt').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  lastSentAt: timestamp('last_sent_at').notNull().defaultNow(),
  resendCount: integer('resend_count').notNull().default(0),
  attemptCount: integer('attempt_count').notNull().default(0),
  isUsed: boolean('is_used').notNull().default(false),
  usedAt: timestamp('used_at'),
  invalidatedAt: timestamp('invalidated_at'),
  verificationTokenHash: text('verification_token_hash'),
  tokenExpiresAt: timestamp('token_expires_at'),
  tokenConsumedAt: timestamp('token_consumed_at'),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow(),
});

export const smsOtpVerificationsRelations = relations(smsOtpVerifications, ({ one }) => ({
  user: one(users, {
    fields: [smsOtpVerifications.userId],
    references: [users.id],
  }),
}));



