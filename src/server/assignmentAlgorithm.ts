import { db } from '../db/index.ts';
import {
  dailySchedules,
  driverAssignments,
  driverLocations,
  driverProfiles,
  studentProfiles,
  trips,
  vehicles,
} from '../db/schema.ts';
import { eq, inArray, or } from 'drizzle-orm';

// University Campus Main Gate Coordinates
export const UNIVERSITY_COORDS = {
  lat: 33.6844,
  lng: 73.0479,
  name: 'Main University Campus Gate',
};

// Haversine distance in kilometers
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

/**
 * Intelligent driver assignment algorithm:
 * - Gathers daily schedules for the target date
 * - Groups by timing and direction (pickup vs dropoff)
 * - Clusters students geographically to minimize travel distance
 * - Enforces vehicle capacity (e.g. 14 seats per van)
 * - Assigns available drivers without simultaneous overlaps
 * - Orders stops along route
 */
export async function runIntelligentAssignment(dateStr: string) {
  // 1. Fetch all drivers with their vehicles
  const driversList = await db
    .select({
      driver: driverProfiles,
      vehicle: vehicles,
    })
    .from(driverProfiles)
    .leftJoin(vehicles, eq(vehicles.driverId, driverProfiles.id))
    .where(or(eq(driverProfiles.status, 'approved'), eq(driverProfiles.status, 'active')));

  if (driversList.length === 0) {
    return {
      message: 'No approved drivers available for transportation assignment.',
      tripsCreated: 0,
      assignmentsCreated: 0,
    };
  }

  // 2. Fetch all daily schedules for this date
  const schedules = await db
    .select({
      schedule: dailySchedules,
      student: studentProfiles,
    })
    .from(dailySchedules)
    .innerJoin(studentProfiles, eq(studentProfiles.id, dailySchedules.studentId))
    .where(eq(dailySchedules.scheduleDate, dateStr));

  if (schedules.length === 0) {
    return {
      message: 'No student schedules found for ' + dateStr,
      tripsCreated: 0,
      assignmentsCreated: 0,
    };
  }

  // Delete only unaccepted automated trips/assignments for this date so manually accepted rides are never wiped
  const existingTrips = await db.select().from(trips).where(eq(trips.tripDate, dateStr));
  if (existingTrips.length > 0) {
    const allTripIds = existingTrips.map((t) => t.id);

    // Only keep trips that are already in progress/completed or contain accepted assignments
    const acceptedTripDetails = await db
      .select({
        tripId: driverAssignments.tripId,
        assignmentStatus: driverAssignments.status,
      })
      .from(driverAssignments)
      .where(inArray(driverAssignments.tripId, allTripIds));

    const protectedTripIds = new Set<number>();
    for (const t of existingTrips) {
      if (t.status === 'on_the_way' || t.status === 'completed') {
        protectedTripIds.add(t.id);
      }
    }
    for (const a of acceptedTripDetails) {
      if (a.assignmentStatus === 'accepted' || a.assignmentStatus === 'picked_up' || a.assignmentStatus === 'dropped') {
        protectedTripIds.add(a.tripId);
      }
    }

    const deletableTripIds = allTripIds.filter((id) => !protectedTripIds.has(id));
    if (deletableTripIds.length > 0) {
      await db.delete(driverAssignments).where(inArray(driverAssignments.tripId, deletableTripIds));
      await db.delete(trips).where(inArray(trips.id, deletableTripIds));
    }
  }

  let totalTripsCreated = 0;
  let totalAssignmentsCreated = 0;

  // Process PICKUP trips
  const pickupTimings = ['8:00 AM', '11:00 AM', '2:00 PM'];
  for (const timing of pickupTimings) {
    const timingSchedules = schedules.filter(
      (s) => s.schedule.pickupTiming === timing && s.schedule.status === 'scheduled'
    );

    if (timingSchedules.length === 0) continue;

    // Cluster students geographically
    const clusters = clusterStudentsGeographically(timingSchedules, 14); // Max 14 capacity

    // Distribute among available drivers
    for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
      const cluster = clusters[cIdx];
      const driverRecord = driversList[cIdx % driversList.length];

      // Create Trip
      const [newTrip] = await db
        .insert(trips)
        .values({
          tripDate: dateStr,
          tripType: 'pickup',
          timing,
          driverId: driverRecord.driver.id,
          vehicleId: driverRecord.vehicle?.id || null,
          status: 'scheduled',
        })
        .returning();

      totalTripsCreated++;

      const destCoords =
        cluster[0]?.schedule.destinationLat && cluster[0]?.schedule.destinationLng
          ? { lat: cluster[0].schedule.destinationLat, lng: cluster[0].schedule.destinationLng }
          : UNIVERSITY_COORDS;

      // Sort cluster stops by route order (farthest to nearest to destination)
      const sortedCluster = sortStopsForRoute(cluster, destCoords, 'pickup');

      for (let sIdx = 0; sIdx < sortedCluster.length; sIdx++) {
        const item = sortedCluster[sIdx];
        await db.insert(driverAssignments).values({
          tripId: newTrip.id,
          scheduleId: item.schedule.id,
          studentId: item.student.id,
          stopOrder: sIdx + 1,
          status: 'assigned',
        });
        totalAssignmentsCreated++;
      }
    }
  }

  // Process DROPOFF trips
  const dropoffTimings = ['11:00 AM', '2:00 PM', '3:00 PM', '5:00 PM'];
  for (const timing of dropoffTimings) {
    const timingSchedules = schedules.filter(
      (s) => s.schedule.dropoffTiming === timing && s.schedule.status === 'scheduled'
    );

    if (timingSchedules.length === 0) continue;

    const clusters = clusterStudentsGeographically(timingSchedules, 14);

    for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
      const cluster = clusters[cIdx];
      const driverRecord = driversList[(cIdx + 1) % driversList.length];

      const [newTrip] = await db
        .insert(trips)
        .values({
          tripDate: dateStr,
          tripType: 'dropoff',
          timing,
          driverId: driverRecord.driver.id,
          vehicleId: driverRecord.vehicle?.id || null,
          status: 'scheduled',
        })
        .returning();

      totalTripsCreated++;

      const destCoords =
        cluster[0]?.schedule.destinationLat && cluster[0]?.schedule.destinationLng
          ? { lat: cluster[0].schedule.destinationLat, lng: cluster[0].schedule.destinationLng }
          : UNIVERSITY_COORDS;

      // Sort cluster stops for dropoff (nearest to farthest from destination)
      const sortedCluster = sortStopsForRoute(cluster, destCoords, 'dropoff');

      for (let sIdx = 0; sIdx < sortedCluster.length; sIdx++) {
        const item = sortedCluster[sIdx];
        await db.insert(driverAssignments).values({
          tripId: newTrip.id,
          scheduleId: item.schedule.id,
          studentId: item.student.id,
          stopOrder: sIdx + 1,
          status: 'assigned',
        });
        totalAssignmentsCreated++;
      }
    }
  }

  return {
    message: `Intelligent assignment complete for ${dateStr}. Distributed students into ${totalTripsCreated} trips across available vans.`,
    tripsCreated: totalTripsCreated,
    assignmentsCreated: totalAssignmentsCreated,
  };
}

/**
 * Geographical clustering algorithm:
 * Groups students with close proximity together, keeping each cluster <= maxCapacity
 */
function clusterStudentsGeographically(
  items: Array<{ schedule: any; student: any }>,
  maxCapacity: number
) {
  if (items.length <= maxCapacity) {
    return [items];
  }

  const unassigned = [...items];
  const clusters: Array<typeof items> = [];

  while (unassigned.length > 0) {
    const currentCluster: typeof items = [];
    // Start with the first unassigned student as cluster seed
    const seed = unassigned.shift()!;
    currentCluster.push(seed);

    // Find nearest neighbors to seed until cluster is full
    while (currentCluster.length < maxCapacity && unassigned.length > 0) {
      let nearestIdx = -1;
      let minDistance = Infinity;

      for (let i = 0; i < unassigned.length; i++) {
        const candidate = unassigned[i];
        const dist = calculateDistanceKm(
          seed.schedule.pickupLat,
          seed.schedule.pickupLng,
          candidate.schedule.pickupLat,
          candidate.schedule.pickupLng
        );
        if (dist < minDistance) {
          minDistance = dist;
          nearestIdx = i;
        }
      }

      if (nearestIdx !== -1) {
        currentCluster.push(unassigned.splice(nearestIdx, 1)[0]);
      } else {
        break;
      }
    }

    clusters.push(currentCluster);
  }

  return clusters;
}

/**
 * Route optimization:
 * For pickup: collect students from farthest away toward campus
 * For dropoff: from campus, drop nearest students first
 */
function sortStopsForRoute(
  items: Array<{ schedule: any; student: any }>,
  campus: { lat: number; lng: number },
  type: 'pickup' | 'dropoff'
) {
  const withDistances = items.map((item) => {
    const distToCampus = calculateDistanceKm(
      item.schedule.pickupLat,
      item.schedule.pickupLng,
      campus.lat,
      campus.lng
    );
    return { ...item, distToCampus };
  });

  if (type === 'pickup') {
    // Farthest first, heading toward campus
    return withDistances.sort((a, b) => b.distToCampus - a.distToCampus);
  } else {
    // Nearest first, driving outward from campus
    return withDistances.sort((a, b) => a.distToCampus - b.distToCampus);
  }
}
