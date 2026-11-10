export type UserRole = 'student' | 'driver' | 'admin';

export interface User {
  id: number;
  uid: string;
  email: string;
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
  status: 'active' | 'inactive';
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
  lastAddress?: string;
  updatedAt?: string;
  etaMinutes?: number;
  distanceKm?: number;
}

export interface AssignedTrip {
  tripId: number;
  tripType: 'pickup' | 'dropoff';
  timing: string;
  status: 'scheduled' | 'on_the_way' | 'completed' | 'cancelled';
  stopOrder: number;
  driver: {
    id: number;
    name: string;
    phone: string;
    license: string;
  };
  vehicle: {
    model: string;
    regNumber: string;
    color: string;
    capacity: number;
  } | null;
  liveTracking: LiveTrackingInfo | null;
}

export interface TripStop {
  assignmentId: number;
  stopOrder: number;
  status: string;
  student: {
    id: number;
    name: string;
    phone: string;
    studentIdNumber?: string;
    gender?: string;
    address: string;
    area: string;
    latitude?: number;
    longitude?: number;
    lat?: number;
    lng?: number;
  };
}

export interface DriverTrip {
  id: number;
  tripDate: string;
  tripType: 'pickup' | 'dropoff';
  timing: string;
  status: 'scheduled' | 'on_the_way' | 'completed' | 'cancelled';
  stops: TripStop[];
}

export interface OverviewStats {
  totalStudents: number;
  totalDrivers: number;
  totalVehicles: number;
  totalFleetCapacity: number;
  activeDailySchedules: number;
  scheduledTrips: number;
  activeSharingDrivers: number;
}
