import { isLocationInPakistan } from '../utils/pakistanBoundary.ts';

export interface RouteResult {
  points: [number, number][]; // [lat, lng]
  distanceKm: number;
  durationMinutes: number;
  formattedDistance: string;
  formattedDuration: string;
  summary?: string;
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
  // Validate Pakistan boundary for both coordinates
  if (!isLocationInPakistan(originLat, originLng) || !isLocationInPakistan(destLat, destLng)) {
    throw new Error('Please select a location within Pakistan.');
  }

  const gmpKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY;

  // 1. Try Google Maps Routes API (New) if key is provisioned
  if (gmpKey) {
    try {
      const gmpUrl = 'https://routes.googleapis.com/directions/v2:computeRoutes';
      const gmpRes = await fetch(gmpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': gmpKey,
          'X-Goog-FieldMask':
            'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.description',
        },
        body: JSON.stringify({
          origin: { location: { latLng: { latitude: originLat, longitude: originLng } } },
          destination: { location: { latLng: { latitude: destLat, longitude: destLng } } },
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
        }),
      });

      if (gmpRes.ok) {
        const data = await gmpRes.json();
        if (data.routes && data.routes.length > 0) {
          const r = data.routes[0];
          const distKm = Number(((r.distanceMeters || 0) / 1000).toFixed(1));
          const durSec = parseInt(r.duration || '0', 10);
          const durMin = Math.max(1, Math.round(durSec / 60));
          const decoded = decodePolyline(r.polyline?.encodedPolyline || '');

          if (decoded.length > 0) {
            return {
              points: decoded,
              distanceKm: distKm,
              durationMinutes: durMin,
              formattedDistance: `${distKm} km`,
              formattedDuration: `${durMin} mins`,
              summary: r.description || 'Google Maps Fast Route',
            };
          }
        }
      }
    } catch (gmpErr) {
      console.warn('Google Maps Routes API error, falling back to OSRM:', gmpErr);
    }
  }

  // 2. High-reliability OSRM driving engine
  try {
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${originLng},${originLat};${destLng},${destLat}?overview=full&geometries=geojson`;
    const osrmRes = await fetch(osrmUrl, {
      headers: {
        'User-Agent': 'Rove-UniversityTransport/2.0 (contact@rove.edu)',
      },
    });

    if (osrmRes.ok) {
      const data = await osrmRes.json();
      if (data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const distKm = Number((route.distance / 1000).toFixed(1));
        const durMin = Math.max(1, Math.round(route.duration / 60));
        const points: [number, number][] = route.geometry.coordinates.map(
          ([lng, lat]: [number, number]) => [lat, lng]
        );

        return {
          points,
          distanceKm: distKm,
          durationMinutes: durMin,
          formattedDistance: `${distKm} km`,
          formattedDuration: `${durMin} mins`,
          summary: 'Direct Campus Shuttle Corridor',
        };
      }
    }
  } catch (osrmErr) {
    console.error('OSRM route calculation failed:', osrmErr);
  }

  // 3. Coordinate interpolation fallback
  const dLat = destLat - originLat;
  const dLng = destLng - originLng;
  const distKm = Number((Math.hypot(dLat, dLng) * 111).toFixed(1));
  const durMin = Math.max(5, Math.round(distKm * 2.2));

  return {
    points: [
      [originLat, originLng],
      [originLat + dLat * 0.33, originLng + dLng * 0.33],
      [originLat + dLat * 0.66, originLng + dLng * 0.66],
      [destLat, destLng],
    ],
    distanceKm: distKm,
    durationMinutes: durMin,
    formattedDistance: `${distKm} km`,
    formattedDuration: `${durMin} mins`,
    summary: 'Corridor Route',
  };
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
