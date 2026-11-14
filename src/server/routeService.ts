import { isLocationInPakistan } from '../utils/pakistanBoundary.ts';

export interface RouteLeg {
  distanceKm: number;
  durationMinutes: number;
}

export interface RouteResult {
  points: [number, number][]; // [lat, lng]
  distanceKm: number;
  durationMinutes: number;
  formattedDistance: string;
  formattedDuration: string;
  summary?: string;
}

export interface MultiStopRouteResult extends RouteResult {
  legs: RouteLeg[];
  provider: 'google' | 'osrm';
}

interface CacheEntry {
  expiresAt: number;
  result: MultiStopRouteResult;
}

const routeCache = new Map<string, CacheEntry>();
const ROUTE_CACHE_TTL_MS = 20_000;

function buildCacheKey(waypoints: Array<{ lat: number; lng: number }>): string {
  // Round to ~4 decimal places (~11m) so minor GPS jitter within 20s shares cache cleanly
  return waypoints.map((w) => `${w.lat.toFixed(4)},${w.lng.toFixed(4)}`).join('|');
}

/**
 * Computes an actual road route across 2 or more waypoints inside Pakistan.
 * Returns null if real routing providers are unavailable (never falls back to straight lines).
 */
export async function computeMultiStopRoute(
  waypoints: Array<{ lat: number; lng: number }>
): Promise<MultiStopRouteResult | null> {
  if (!waypoints || waypoints.length < 2) {
    return null;
  }

  for (const wp of waypoints) {
    if (
      wp.lat === undefined ||
      wp.lng === undefined ||
      isNaN(wp.lat) ||
      isNaN(wp.lng) ||
      wp.lat === 0 ||
      wp.lng === 0 ||
      !isLocationInPakistan(wp.lat, wp.lng)
    ) {
      throw new Error('Please select a location within Pakistan.');
    }
  }

  // Deduplicate adjacent identical coordinates so OSRM/Google doesn't emit zero-length legs unexpectedly,
  // while tracking index mapping back to original waypoints.
  const deduped: Array<{ lat: number; lng: number }> = [];
  const origToDedupIdx: number[] = [];
  for (const wp of waypoints) {
    const prev = deduped[deduped.length - 1];
    if (
      prev &&
      Math.abs(prev.lat - wp.lat) < 0.00005 &&
      Math.abs(prev.lng - wp.lng) < 0.00005
    ) {
      origToDedupIdx.push(deduped.length - 1);
    } else {
      deduped.push(wp);
      origToDedupIdx.push(deduped.length - 1);
    }
  }

  if (deduped.length < 2) {
    return {
      points: [
        [waypoints[0].lat, waypoints[0].lng],
        [waypoints[waypoints.length - 1].lat, waypoints[waypoints.length - 1].lng],
      ],
      distanceKm: 0,
      durationMinutes: 0,
      formattedDistance: '0 km',
      formattedDuration: '0 mins',
      legs: waypoints.slice(1).map(() => ({ distanceKm: 0, durationMinutes: 0 })),
      summary: 'At stop',
      provider: 'osrm',
    };
  }

  const cacheKey = buildCacheKey(deduped);
  const cached = routeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return remapDedupedLegs(cached.result, origToDedupIdx, waypoints.length);
  }

  const gmpKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY;

  // 1. Try Google Maps Routes API (New) if key is provisioned
  if (gmpKey) {
    try {
      const origin = deduped[0];
      const destination = deduped[deduped.length - 1];
      const intermediates = deduped.slice(1, -1).map((wp) => ({
        location: { latLng: { latitude: wp.lat, longitude: wp.lng } },
      }));

      const gmpUrl = 'https://routes.googleapis.com/directions/v2:computeRoutes';
      const gmpRes = await fetch(gmpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': gmpKey,
          'X-Goog-FieldMask':
            'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.description,routes.legs.duration,routes.legs.distanceMeters',
        },
        body: JSON.stringify({
          origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
          destination: { location: { latLng: { latitude: destination.lat, longitude: destination.lng } } },
          ...(intermediates.length > 0 ? { intermediates } : {}),
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
        }),
      });

      if (gmpRes.ok) {
        const data = await gmpRes.json();
        if (data.routes && data.routes.length > 0) {
          const r = data.routes[0];
          const distKm = Number(((r.distanceMeters || 0) / 1000).toFixed(1));
          const durSec = parseInt(String(r.duration || '0'), 10);
          const durMin = Math.max(1, Math.round(durSec / 60));
          const decoded = decodePolyline(r.polyline?.encodedPolyline || '');

          const legs: RouteLeg[] = (r.legs || []).map((leg: any) => {
            const lDistKm = Number(((leg.distanceMeters || 0) / 1000).toFixed(1));
            const lDurSec = parseInt(String(leg.duration || '0'), 10);
            return {
              distanceKm: lDistKm,
              durationMinutes: Math.max(1, Math.round(lDurSec / 60)),
            };
          });

          if (decoded.length >= 2) {
            const result: MultiStopRouteResult = {
              points: decoded,
              distanceKm: distKm,
              durationMinutes: durMin,
              formattedDistance: `${distKm} km`,
              formattedDuration: `${durMin} mins`,
              summary: r.description || 'Traffic-Aware Route',
              legs,
              provider: 'google',
            };
            routeCache.set(cacheKey, { expiresAt: Date.now() + ROUTE_CACHE_TTL_MS, result });
            return remapDedupedLegs(result, origToDedupIdx, waypoints.length);
          }
        }
      }
    } catch (gmpErr) {
      console.warn('Google Maps Routes API error, falling back to OSRM:', gmpErr);
    }
  }

  // 2. Real road driving engine via OSRM
  try {
    const coordStr = deduped.map((w) => `${w.lng},${w.lat}`).join(';');
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const osrmRes = await fetch(osrmUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Rove-UniversityTransport/2.0 (contact@rove.edu)',
      },
    }).finally(() => clearTimeout(timer));

    if (osrmRes.ok) {
      const data = await osrmRes.json();
      if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const distKm = Number((route.distance / 1000).toFixed(1));
        const durMin = Math.max(1, Math.round(route.duration / 60));
        const points: [number, number][] = route.geometry.coordinates.map(
          ([lng, lat]: [number, number]) => [lat, lng]
        );
        const legs: RouteLeg[] = (route.legs || []).map((leg: any) => ({
          distanceKm: Number(((leg.distance || 0) / 1000).toFixed(2)),
          durationMinutes: Math.max(1, Math.round((leg.duration || 0) / 60)),
        }));

        if (points.length >= 2) {
          const result: MultiStopRouteResult = {
            points,
            distanceKm: distKm,
            durationMinutes: durMin,
            formattedDistance: `${distKm} km`,
            formattedDuration: `${durMin} mins`,
            summary: 'Shared Road Route',
            legs,
            provider: 'osrm',
          };
          routeCache.set(cacheKey, { expiresAt: Date.now() + ROUTE_CACHE_TTL_MS, result });
          return remapDedupedLegs(result, origToDedupIdx, waypoints.length);
        }
      }
    }
  } catch (osrmErr) {
    console.warn('OSRM multi-stop route calculation failed:', osrmErr);
  }

  // Never substitute a straight line or invent an ETA when routing data is unavailable
  return null;
}

function remapDedupedLegs(
  result: MultiStopRouteResult,
  origToDedupIdx: number[],
  originalCount: number
): MultiStopRouteResult {
  if (origToDedupIdx.length === result.legs.length + 1) {
    return result;
  }
  const legs: RouteLeg[] = [];
  for (let i = 1; i < originalCount; i++) {
    const prevDedup = origToDedupIdx[i - 1];
    const currDedup = origToDedupIdx[i];
    if (currDedup === prevDedup) {
      legs.push({ distanceKm: 0, durationMinutes: 0 });
    } else {
      legs.push(result.legs[prevDedup] || { distanceKm: 0, durationMinutes: 0 });
    }
  }
  return { ...result, legs };
}

/**
 * Computes driving directions and turn-by-turn road geometry
 * between two points inside Pakistan.
 */
export async function computeRoute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number
): Promise<RouteResult> {
  const result = await computeMultiStopRoute([
    { lat: originLat, lng: originLng },
    { lat: destLat, lng: destLng },
  ]);
  if (!result) {
    throw new Error('Road routing data is currently unavailable.');
  }
  return result;
}

/**
 * Decodes Google Maps encoded polyline into [lat, lng] pairs.
 */
function decodePolyline(encoded: string): [number, number][] {
  if (!encoded) return [];
  const points: [number, number][] = [];
  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lng = 0;

  while (index < len) {
    let b;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    points.push([Number((lat / 1e5).toFixed(6)), Number((lng / 1e5).toFixed(6))]);
  }
  return points;
}
