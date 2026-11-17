/**
 * Travel time, traffic factors, and scheduled pickup computation for Rove
 * Timezone: Asia/Karachi (Pakistan)
 */

export interface CampusDestination {
  id: string;
  name: string;
  lat: number;
  lng: number;
  description: string;
}

export const POPULAR_CAMPUS_DESTINATIONS: CampusDestination[] = [
  {
    id: 'main-gate',
    name: 'Main University Campus Gate',
    lat: 33.6844,
    lng: 73.0479,
    description: 'Primary access point & university shuttle terminal',
  },
  {
    id: 'engineering-gate',
    name: 'Faculty of Engineering & Computing (Gate 2)',
    lat: 33.6890,
    lng: 73.0510,
    description: 'North gate access for engineering labs & tech blocks',
  },
  {
    id: 'admin-block',
    name: 'Central Administration & Executive Block',
    lat: 33.6825,
    lng: 73.0460,
    description: 'Registrar, student affairs, and main auditorium',
  },
  {
    id: 'library-hub',
    name: 'Central Library & Student Activity Hub',
    lat: 33.6860,
    lng: 73.0495,
    description: 'Academic core & study center drop-off',
  },
  {
    id: 'medical-complex',
    name: 'Health Sciences & Medical Wing Gate',
    lat: 33.6810,
    lng: 73.0440,
    description: 'South entrance near clinical teaching hospital',
  },
];

// Standard University Class Start Times (Restricted to 8:00 AM, 10:00 AM, and 2:00 PM only)
export const CLASS_START_TIMES = [
  { time: '8:00 AM', label: '8:00 AM Class', isMorningRush: true },
  { time: '10:00 AM', label: '10:00 AM Class', isMorningRush: false },
  { time: '2:00 PM', label: '2:00 PM Class', isMorningRush: false },
];

// Return distance in km between two coords
export function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371; // Earth's radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Convert "8:00 AM" to minutes from midnight
export function parseTimeToMinutes(timeStr: string): number {
  const [timePart, meridiem] = timeStr.trim().split(/\s+/);
  if (!timePart) return 480; // default 8:00 AM
  const [hoursStr, minutesStr] = timePart.split(':');
  let hours = parseInt(hoursStr, 10);
  const minutes = parseInt(minutesStr || '0', 10);

  if (meridiem?.toUpperCase() === 'PM' && hours < 12) {
    hours += 12;
  } else if (meridiem?.toUpperCase() === 'AM' && hours === 12) {
    hours = 0;
  }

  return hours * 60 + minutes;
}

// Convert minutes from midnight to "7:15 AM"
export function formatMinutesToTime(totalMinutes: number): string {
  let normalized = totalMinutes % (24 * 60);
  if (normalized < 0) normalized += 24 * 60;

  let hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  const meridiem = hours >= 12 ? 'PM' : 'AM';

  let displayHours = hours % 12;
  if (displayHours === 0) displayHours = 12;

  const paddedMinutes = minutes < 10 ? `0${minutes}` : `${minutes}`;
  return `${displayHours}:${paddedMinutes} ${meridiem}`;
}

export interface RideScheduleCalculation {
  distanceKm: number;
  travelMinutes: number;
  arrivalBufferMinutes: number;
  totalLeadMinutes: number;
  suggestedPickupTime: string;
  targetArrivalTime: string;
  trafficMultiplier: number;
}

/**
 * Calculates scheduled pickup time as exactly 1 hour before the selected class start time.
 * Examples:
 * - 8:00 AM class -> 7:00 AM pickup
 * - 10:00 AM class -> 9:00 AM pickup
 * - 2:00 PM class -> 1:00 PM pickup
 */
export function calculatePickupTimeOneHourBefore(classStartTimeStr: string = '8:00 AM'): string {
  const classMinutes = parseTimeToMinutes(classStartTimeStr || '8:00 AM');
  return formatMinutesToTime(classMinutes - 60);
}

/**
 * Calculates route distance, estimated transit time, and scheduled pickup time (Class Start Time - 1 Hour).
 */
export function calculateSmartPickupSchedule(
  pickupLat: number,
  pickupLng: number,
  destLat: number,
  destLng: number,
  classStartTimeStr: string = '8:00 AM'
): RideScheduleCalculation {
  const dist = calculateDistanceKm(pickupLat, pickupLng, destLat, destLng);
  const roundedDist = Math.max(1.0, Number(dist.toFixed(1)));

  // Class minutes from midnight
  const classMinutes = parseTimeToMinutes(classStartTimeStr);

  // Informational transit estimate (does not alter scheduled pickup time)
  const baseTravelMinutes = (roundedDist / 25) * 60;
  const transitTime = Math.max(10, Math.ceil(baseTravelMinutes));

  // Fixed policy: Pickup Time = Class Start Time - 1 Hour (no additional buffer)
  const arrivalBufferMinutes = 0;
  const totalLeadMinutes = 60;
  const scheduledPickupTime = formatMinutesToTime(classMinutes - 60);

  return {
    distanceKm: roundedDist,
    travelMinutes: transitTime,
    arrivalBufferMinutes,
    totalLeadMinutes,
    suggestedPickupTime: scheduledPickupTime,
    targetArrivalTime: formatMinutesToTime(classMinutes),
    trafficMultiplier: 1.0,
  };
}
