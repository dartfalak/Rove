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

// Standard Pakistani University Class Start Times
export const CLASS_START_TIMES = [
  { time: '8:00 AM', label: '8:00 AM Class', isMorningRush: true },
  { time: '9:00 AM', label: '9:00 AM Class', isMorningRush: true },
  { time: '10:00 AM', label: '10:00 AM Class', isMorningRush: false },
  { time: '11:30 AM', label: '11:30 AM Class', isMorningRush: false },
  { time: '1:00 PM', label: '1:00 PM Class', isMorningRush: false },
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
 * Calculates estimated travel time, traffic factor, arrival buffer, and suggested pickup time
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

  // Check if morning rush hour traffic applies (7:15 AM to 9:30 AM arrival)
  const isRushHour = classMinutes >= 450 && classMinutes <= 570; // 7:30 AM to 9:30 AM
  const trafficMultiplier = isRushHour ? 1.25 : 1.0;

  // Average city shuttle transit speed = 25 km/h
  const baseTravelMinutes = (roundedDist / 25) * 60;
  const transitTime = Math.max(10, Math.ceil(baseTravelMinutes * trafficMultiplier));

  // Target arrival buffer: arrive 15 minutes before class
  const arrivalBufferMinutes = 15;
  const totalLeadMinutes = transitTime + arrivalBufferMinutes;

  // Round suggested pickup time to nearest 5 minutes
  const rawPickupMinutes = classMinutes - totalLeadMinutes;
  const roundedPickupMinutes = Math.floor(rawPickupMinutes / 5) * 5;

  const targetArrivalMinutes = classMinutes - arrivalBufferMinutes;

  return {
    distanceKm: roundedDist,
    travelMinutes: transitTime,
    arrivalBufferMinutes,
    totalLeadMinutes,
    suggestedPickupTime: formatMinutesToTime(roundedPickupMinutes),
    targetArrivalTime: formatMinutesToTime(targetArrivalMinutes),
    trafficMultiplier,
  };
}
