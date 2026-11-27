export type UserRole = 'student' | 'driver' | 'admin';

export interface User {
  id: number;
  uid: string;
  email?: string | null;
  fullName: string;
  phone: string;
  role: UserRole;
  avatarUrl?: string | null;
}

export interface StudentProfile {
  id: number;
  userId: number;
  studentIdNumber: string;
  gender: 'female' | 'male' | 'other';
  homeAddress: string;
  pickupArea: string;
  latitude: number;
  longitude: number;
  isLocationConfirmed?: boolean;
  defaultDestinationAddress?: string;
  defaultDestinationLat?: number;
  defaultDestinationLng?: number;
}

export interface DriverProfile {
  id: number;
  userId: number;
  licenseNumber: string;
  phone: string;
  emergencyContact?: string | null;
  status: 'pending_approval' | 'approved' | 'rejected' | 'active' | 'inactive';
}

export interface Vehicle {
  id: number;
  driverId: number;
  registrationNumber: string;
  model: string;
  color: string;
  capacity: number;
}

export interface DailySchedule {
  id: number;
  studentId: number;
  scheduleDate: string;
  pickupTiming: string;
  dropoffTiming: string;
  classStartTime?: string;
  pickupAddress: string;
  pickupArea: string;
  pickupLat: number;
  pickupLng: number;
  destinationAddress?: string;
  destinationLat?: number;
  destinationLng?: number;
  isLocationConfirmed?: boolean;
  isScheduled?: boolean;
  status: 'scheduled' | 'cancelled';
  createdAt?: string;
  updatedAt?: string;
}

export interface LiveTrackingInfo {
  latitude: number;
  longitude: number;
  heading?: number;
  speed?: number;
  isSharing: boolean;
  gpsMode?: 'pickup' | 'dropoff' | null;
  gpsStatus?: 'active' | 'paused' | 'stopped';
  lastAddress?: string;
  updatedAt?: string;
  etaMinutes?: number | null;
  distanceKm?: number | null;
  etaUnavailableReason?: string | null;
}

export interface SharedRouteInfo {
  distanceKm: number;
  durationMinutes: number;
  formattedDistance: string;
  formattedDuration: string;
  summary?: string;
}

export interface AssignedTrip {
  tripId: number;
  tripType: 'pickup' | 'dropoff';
  timing: string;
  status: 'scheduled' | 'on_the_way' | 'completed' | 'cancelled';
  stopOrder: number;
  assignmentStatus?: string;
  droppedAt?: string | null;
  stopsAheadCount?: number;
  totalStops?: number;
  pickupStatusCode?: string;
  pickupStatusLabel?: string;
  scheduledPickupTime?: string;
  sharedRoutePoints?: [number, number][];
  routeInfo?: SharedRouteInfo | null;
  routeAvailable?: boolean;
  routeUnavailableReason?: string | null;
  driver: {
    id: number;
    name: string;
    phone: string;
  };
  vehicle: {
    regNumber: string;
  } | null;
  liveTracking: LiveTrackingInfo | null;
}

export interface TripStop {
  assignmentId: number;
  scheduleId?: number;
  stopOrder: number;
  status: string;
  droppedAt?: string | null;
  destinationVerified?: boolean;
  autoDropoffUnavailableReason?: string | null;
  etaMinutes?: number | null;
  distanceKm?: number | null;
  etaUnavailableReason?: string | null;
  student: {
    id: number;
    name: string;
    phone: string;
    studentIdNumber?: string;
    gender?: string;
    address: string;
    area: string;
    destination?: string;
    destinationLat?: number;
    destinationLng?: number;
    latitude?: number;
    longitude?: number;
    lat?: number;
    lng?: number;
    isLocationConfirmed?: boolean;
    classStartTime?: string;
    pickupTiming?: string;
    dropoffTiming?: string;
  };
}

export interface DriverTrip {
  id: number;
  tripDate: string;
  tripType: 'pickup' | 'dropoff';
  timing: string;
  status: 'scheduled' | 'on_the_way' | 'completed' | 'cancelled';
  nextStopAssignmentId?: number | null;
  sharedRoutePoints?: [number, number][];
  routeInfo?: SharedRouteInfo | null;
  routeAvailable?: boolean;
  routeUnavailableReason?: string | null;
  stops: TripStop[];
}

export interface OverviewStats {
  totalStudents: number;
  totalDrivers: number;
  totalDriversRegistered?: number;
  totalVehicles: number;
  activeDailySchedules: number;
  scheduledTrips: number;
  activeSharingDrivers?: number;
  pendingDriversCount?: number;
  approvedDriversCount?: number;
  rejectedDriversCount?: number;
  totalRidesToday?: number;
  totalBookings?: number;
  activeTrips?: number;
}
