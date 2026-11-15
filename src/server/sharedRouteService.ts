import { isLocationInPakistan } from '../utils/pakistanBoundary.ts';
import { parseTimeToMinutes } from '../utils/rideScheduleHelper.ts';
import { calculateDistanceKm } from './assignmentAlgorithm.ts';
import { computeMultiStopRoute, MultiStopRouteResult } from './routeService.ts';

export const LIVE_GPS_FRESHNESS_MS = 5 * 60 * 1000; // 5 minutes
const BOARDING_BUFFER_MINS_PER_STOP = 1;

export type PickupStatusCode =
  | 'scheduled'
  | 'driver_assigned'
  | 'picking_up_other'
  | 'driver_approaching'
  | 'approaching_pickup'
  | 'arrived_at_pickup'
  | 'picked_up'
  | 'ride_in_progress'
  | 'completed'
  | 'cancelled';

export interface StopRecordForRoute {
  assignmentId: number;
  scheduleId: number;
  studentId: number;
  stopOrder: number;
  assignmentStatus: string;
  pickupTiming: string;
  pickupLat: number;
  pickupLng: number;
  destinationAddress: string;
  destinationLat: number;
  destinationLng: number;
}

export interface DriverLocationState {
  latitude: number;
  longitude: number;
  heading?: number | null;
  speed?: number | null;
  isSharing: boolean;
  lastAddress?: string | null;
  updatedAt?: Date | string | null;
}

export interface StudentRouteEvaluation {
  assignmentId: number;
  scheduleId: number;
  stopOrder: number;
  stopsAheadCount: number;
  totalStops: number;
  remainingStopsCount: number;
  etaMinutes: number | null;
  distanceKm: number | null;
  etaUnavailableReason: string | null;
  pickupStatusCode: PickupStatusCode;
  pickupStatusLabel: string;
}

export interface SharedTripRouteSummary {
  sharedRoutePoints: [number, number][];
  routeInfo: {
    distanceKm: number;
    durationMinutes: number;
    formattedDistance: string;
    formattedDuration: string;
    summary?: string;
  } | null;
  routeAvailable: boolean;
  routeUnavailableReason: string | null;
  isDriverLive: boolean;
  nextStopAssignmentId: number | null;
  stopEvaluations: Map<number, StudentRouteEvaluation>;
}

/**
 * Checks whether a driver location record represents an active, genuine, fresh GPS signal.
 */
export function isDriverLocationLiveAndFresh(loc?: DriverLocationState | null): boolean {
  if (!loc || !loc.isSharing) return false;
  if (
    typeof loc.latitude !== 'number' ||
    typeof loc.longitude !== 'number' ||
    isNaN(loc.latitude) ||
    isNaN(loc.longitude) ||
    loc.latitude === 0 ||
    loc.longitude === 0 ||
    !isLocationInPakistan(loc.latitude, loc.longitude)
  ) {
    return false;
  }
  if (!loc.updatedAt) return false;
  const ageMs = Date.now() - new Date(loc.updatedAt).getTime();
  return ageMs >= -60_000 && ageMs <= LIVE_GPS_FRESHNESS_MS;
}

/**
 * Optimizes stop order for a driver's pickup or drop-off route while preserving
 * already-picked-up/dropped stops and respecting scheduled pickup windows.
 */
export function optimizeStopSequence<T extends StopRecordForRoute>(
  stops: T[],
  tripType: 'pickup' | 'dropoff',
  driverLoc?: DriverLocationState | null
): T[] {
  if (stops.length <= 1) return [...stops];

  const completedStatuses = new Set(['picked_up', 'dropped', 'cancelled']);
  const completed = stops
    .filter((s) => completedStatuses.has(s.assignmentStatus))
    .sort((a, b) => a.stopOrder - b.stopOrder);

  const remaining = stops.filter((s) => !completedStatuses.has(s.assignmentStatus));
  if (remaining.length <= 1) {
    return [...completed, ...remaining];
  }

  // Group/sort primarily by scheduled pickup time window, then optimize geographically within window
  const hasLiveStart = isDriverLocationLiveAndFresh(driverLoc);

  if (tripType === 'pickup') {
    const unvisited = [...remaining];
    const ordered: T[] = [];

    const refDest = remaining.find((s) => s.destinationLat !== 0 && s.destinationLng !== 0);
    let currentPos = hasLiveStart
      ? { lat: driverLoc!.latitude, lng: driverLoc!.longitude }
      : null;

    while (unvisited.length > 0) {
      const minTiming = Math.min(...unvisited.map((u) => parseTimeToMinutes(u.pickupTiming || '8:00 AM')));
      const eligible = unvisited.filter(
        (u) => parseTimeToMinutes(u.pickupTiming || '8:00 AM') <= minTiming + 25
      );

      let chosen = eligible[0];
      if (currentPos) {
        let bestDist = Infinity;
        for (const cand of eligible) {
          if (cand.pickupLat && cand.pickupLng) {
            const d = calculateDistanceKm(currentPos.lat, currentPos.lng, cand.pickupLat, cand.pickupLng);
            if (d < bestDist) {
              bestDist = d;
              chosen = cand;
            }
          }
        }
      } else if (refDest) {
        let maxDist = -1;
        for (const cand of eligible) {
          if (cand.pickupLat && cand.pickupLng) {
            const d = calculateDistanceKm(refDest.destinationLat, refDest.destinationLng, cand.pickupLat, cand.pickupLng);
            if (d > maxDist) {
              maxDist = d;
              chosen = cand;
            }
          }
        }
      }

      ordered.push(chosen);
      const idx = unvisited.indexOf(chosen);
      if (idx !== -1) unvisited.splice(idx, 1);
      if (chosen.pickupLat && chosen.pickupLng) {
        currentPos = { lat: chosen.pickupLat, lng: chosen.pickupLng };
      }
    }

    return [...completed, ...ordered];
  } else {
    const refDest = remaining.find((s) => s.destinationLat !== 0 && s.destinationLng !== 0);
    const ordered = [...remaining].sort((a, b) => {
      const originLat = hasLiveStart ? driverLoc!.latitude : refDest?.destinationLat || 0;
      const originLng = hasLiveStart ? driverLoc!.longitude : refDest?.destinationLng || 0;
      if (!originLat || !originLng) return a.stopOrder - b.stopOrder;
      const da = calculateDistanceKm(originLat, originLng, a.pickupLat, a.pickupLng);
      const db = calculateDistanceKm(originLat, originLng, b.pickupLat, b.pickupLng);
      return da - db;
    });
    return [...completed, ...ordered];
  }
}

/**
 * Computes one continuous shared route (driver live GPS -> remaining pickups -> destinations),
 * per-student sequential ETAs along the road route, and honest status labels.
 */
export async function buildSharedTripRoute(params: {
  tripStatus: string;
  tripType: 'pickup' | 'dropoff';
  stops: StopRecordForRoute[];
  driverLocation?: DriverLocationState | null;
}): Promise<SharedTripRouteSummary> {
  const { tripStatus, tripType, stops, driverLocation } = params;
  const isDriverLive = isDriverLocationLiveAndFresh(driverLocation);
  const sortedStops = [...stops].sort((a, b) => a.stopOrder - b.stopOrder);

  const remainingStops = sortedStops.filter(
    (s) => s.assignmentStatus !== 'picked_up' && s.assignmentStatus !== 'dropped' && s.assignmentStatus !== 'cancelled'
  );
  const nextStopAssignmentId = remainingStops.length > 0 ? remainingStops[0].assignmentId : null;

  // Deduplicate unique drop-off destination points from the assigned bookings
  const uniqueDestinations: Array<{ lat: number; lng: number }> = [];
  for (const s of sortedStops) {
    if (
      s.destinationLat &&
      s.destinationLng &&
      s.destinationLat !== 0 &&
      s.destinationLng !== 0 &&
      isLocationInPakistan(s.destinationLat, s.destinationLng)
    ) {
      const exists = uniqueDestinations.some(
        (d) => Math.abs(d.lat - s.destinationLat) < 0.0002 && Math.abs(d.lng - s.destinationLng) < 0.0002
      );
      if (!exists) {
        uniqueDestinations.push({ lat: s.destinationLat, lng: s.destinationLng });
      }
    }
  }

  // Construct continuous route waypoints
  const waypoints: Array<{ lat: number; lng: number }> = [];
  const stopWaypointIndex = new Map<number, number>(); // assignmentId -> index in waypoints

  let driverWaypointIdx: number | null = null;
  if (isDriverLive && driverLocation) {
    driverWaypointIdx = waypoints.length;
    waypoints.push({ lat: driverLocation.latitude, lng: driverLocation.longitude });
  }

  if (tripType === 'pickup') {
    for (const s of remainingStops) {
      if (s.pickupLat && s.pickupLng && isLocationInPakistan(s.pickupLat, s.pickupLng)) {
        stopWaypointIndex.set(s.assignmentId, waypoints.length);
        waypoints.push({ lat: s.pickupLat, lng: s.pickupLng });
      }
    }
    for (const dest of uniqueDestinations) {
      waypoints.push(dest);
    }
  } else {
    if (!isDriverLive && uniqueDestinations.length > 0) {
      waypoints.push(uniqueDestinations[0]);
    }
    for (const s of remainingStops) {
      if (s.pickupLat && s.pickupLng && isLocationInPakistan(s.pickupLat, s.pickupLng)) {
        stopWaypointIndex.set(s.assignmentId, waypoints.length);
        waypoints.push({ lat: s.pickupLat, lng: s.pickupLng });
      }
    }
  }

  let routeResult: MultiStopRouteResult | null = null;
  let routeUnavailableReason: string | null = null;

  if (waypoints.length >= 2 && tripStatus !== 'completed' && tripStatus !== 'cancelled') {
    try {
      routeResult = await computeMultiStopRoute(waypoints);
      if (!routeResult) {
        routeUnavailableReason = 'Road routing data is currently unavailable.';
      }
    } catch (err: any) {
      routeUnavailableReason = err?.message || 'Road routing data is currently unavailable.';
    }
  } else if (tripStatus === 'completed') {
    routeUnavailableReason = 'Trip completed.';
  } else if (waypoints.length < 2) {
    routeUnavailableReason = 'Route requires valid pickup and destination coordinates.';
  }

  const stopEvaluations = new Map<number, StudentRouteEvaluation>();

  for (const s of sortedStops) {
    const remainingIdx = remainingStops.findIndex((r) => r.assignmentId === s.assignmentId);
    const stopsAheadCount = remainingIdx >= 0 ? remainingIdx : 0;

    // Direct GPS distance from live driver to this student's pickup spot (in km)
    const directDistanceToStopKm =
      isDriverLive && driverLocation && s.pickupLat && s.pickupLng
        ? calculateDistanceKm(driverLocation.latitude, driverLocation.longitude, s.pickupLat, s.pickupLng)
        : null;

    let etaMinutes: number | null = null;
    let distanceKm: number | null = null;
    let etaUnavailableReason: string | null = null;

    if (s.assignmentStatus === 'dropped' || tripStatus === 'completed') {
      etaUnavailableReason = 'Ride completed';
    } else if (s.assignmentStatus === 'picked_up') {
      // Compute ETA to their drop-off destination if driver GPS & routing available
      if (!isDriverLive) {
        etaUnavailableReason = 'Driver live GPS is offline';
      } else if (!routeResult) {
        etaUnavailableReason = routeUnavailableReason || 'Routing data unavailable';
      } else if (driverWaypointIdx !== null) {
        const destStartWpIdx = driverWaypointIdx + 1 + remainingStops.length;
        const targetDestIdx = waypoints.findIndex(
          (w, idx) =>
            idx >= destStartWpIdx &&
            Math.abs(w.lat - s.destinationLat) < 0.0002 &&
            Math.abs(w.lng - s.destinationLng) < 0.0002
        );
        if (targetDestIdx > 0) {
          let totalDist = 0;
          let totalMin = 0;
          for (let legIdx = 0; legIdx < targetDestIdx; legIdx++) {
            const leg = routeResult.legs[legIdx];
            if (leg) {
              totalDist += leg.distanceKm;
              totalMin += leg.durationMinutes;
            }
          }
          totalMin += remainingStops.length * BOARDING_BUFFER_MINS_PER_STOP;
          distanceKm = Number(totalDist.toFixed(1));
          etaMinutes = Math.max(1, Math.round(totalMin));
        }
      }
    } else {
      // Waiting for pickup
      if (!isDriverLive) {
        etaUnavailableReason = 'Waiting for driver live GPS';
      } else if (!routeResult) {
        etaUnavailableReason = routeUnavailableReason || 'Routing data unavailable';
      } else {
        const wpIdx = stopWaypointIndex.get(s.assignmentId);
        if (wpIdx !== undefined && wpIdx > 0) {
          let totalDist = 0;
          let totalMin = 0;
          for (let legIdx = 0; legIdx < wpIdx; legIdx++) {
            const leg = routeResult.legs[legIdx];
            if (leg) {
              totalDist += leg.distanceKm;
              totalMin += leg.durationMinutes;
            }
          }
          totalMin += stopsAheadCount * BOARDING_BUFFER_MINS_PER_STOP;
          distanceKm = Number(totalDist.toFixed(1));
          etaMinutes = Math.max(1, Math.round(totalMin));
        } else {
          etaUnavailableReason = 'Stop coordinates unavailable on route';
        }
      }
    }

    const { code, label } = deriveStudentPickupStatus({
      tripStatus,
      assignmentStatus: s.assignmentStatus,
      isDriverLive,
      stopsAheadCount,
      remainingStopsCount: remainingStops.length,
      directDistanceToStopKm,
    });

    stopEvaluations.set(s.assignmentId, {
      assignmentId: s.assignmentId,
      scheduleId: s.scheduleId,
      stopOrder: s.stopOrder,
      stopsAheadCount,
      totalStops: sortedStops.length,
      remainingStopsCount: remainingStops.length,
      etaMinutes,
      distanceKm,
      etaUnavailableReason,
      pickupStatusCode: code,
      pickupStatusLabel: label,
    });
  }

  return {
    sharedRoutePoints: routeResult ? routeResult.points : [],
    routeInfo: routeResult
      ? {
          distanceKm: routeResult.distanceKm,
          durationMinutes: routeResult.durationMinutes,
          formattedDistance: routeResult.formattedDistance,
          formattedDuration: routeResult.formattedDuration,
          summary: routeResult.summary,
        }
      : null,
    routeAvailable: Boolean(routeResult),
    routeUnavailableReason,
    isDriverLive,
    nextStopAssignmentId,
    stopEvaluations,
  };
}

const ARRIVAL_PROXIMITY_KM = 0.15; // 150 meters

function deriveStudentPickupStatus(input: {
  tripStatus: string;
  assignmentStatus: string;
  isDriverLive: boolean;
  stopsAheadCount: number;
  remainingStopsCount: number;
  directDistanceToStopKm: number | null;
}): { code: PickupStatusCode; label: string } {
  const {
    tripStatus,
    assignmentStatus,
    isDriverLive,
    stopsAheadCount,
    remainingStopsCount,
    directDistanceToStopKm,
  } = input;

  if (tripStatus === 'cancelled' || assignmentStatus === 'cancelled') {
    return { code: 'cancelled', label: 'Cancelled' };
  }
  if (tripStatus === 'completed' || assignmentStatus === 'dropped') {
    return { code: 'completed', label: 'Completed' };
  }
  if (assignmentStatus === 'picked_up') {
    // Transition from "Picked Up" to "Ride in Progress" once the van moves away from the pickup spot
    // or all pickups are finished and the van is actively travelling to the destination.
    const movedAwayFromPickup =
      isDriverLive && directDistanceToStopKm !== null && directDistanceToStopKm > ARRIVAL_PROXIMITY_KM;
    if (movedAwayFromPickup || (remainingStopsCount === 0 && isDriverLive && tripStatus === 'on_the_way')) {
      return { code: 'ride_in_progress', label: 'Ride in Progress' };
    }
    return { code: 'picked_up', label: 'Picked Up' };
  }

  if (assignmentStatus === 'arrived') {
    return { code: 'arrived_at_pickup', label: 'Driver has arrived at your pickup' };
  }

  const tripActive = tripStatus === 'on_the_way' || isDriverLive || assignmentStatus === 'approaching';
  if (!tripActive) {
    return { code: 'driver_assigned', label: 'Driver Assigned' };
  }

  if (stopsAheadCount > 0) {
    return { code: 'picking_up_other', label: 'Driver is picking up another student' };
  }

  // Next stop on route: check physical GPS arrival proximity first
  if (isDriverLive && directDistanceToStopKm !== null && directDistanceToStopKm <= ARRIVAL_PROXIMITY_KM) {
    return { code: 'arrived_at_pickup', label: 'Driver has arrived at your pickup' };
  }

  return { code: 'approaching_pickup', label: 'Driver is approaching your pickup' };
}
