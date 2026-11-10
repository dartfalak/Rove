import pakistanCoords from './pakistanCoords.json';

// Pakistan Geographical Boundary Polygon & High-Precision Point-in-Polygon Validation
// Coords format: [lng, lat]
export const PAKISTAN_BOUNDARY_POLYGON: [number, number][] = pakistanCoords as [number, number][];

export const PAKISTAN_BOUNDS = {
  minLat: 23.6945,
  maxLat: 37.0545,
  minLng: 60.8443,
  maxLng: 77.049,
};

/**
 * Checks if a given (latitude, longitude) coordinate pair is geographically within Pakistan
 * using Ray-Casting Point-in-Polygon over Pakistan's boundary polygon.
 */
export function isLocationInPakistan(lat: number, lng: number): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number' || isNaN(lat) || isNaN(lng)) {
    return false;
  }

  // Quick bounding box pre-filter
  if (
    lat < PAKISTAN_BOUNDS.minLat ||
    lat > PAKISTAN_BOUNDS.maxLat ||
    lng < PAKISTAN_BOUNDS.minLng ||
    lng > PAKISTAN_BOUNDS.maxLng
  ) {
    return false;
  }

  // Ray-Casting algorithm: test point [lng, lat] against polygon [lng, lat] vertices
  const x = lng;
  const y = lat;
  let inside = false;
  const vs = PAKISTAN_BOUNDARY_POLYGON;

  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    const xi = vs[i][0];
    const yi = vs[i][1];
    const xj = vs[j][0];
    const yj = vs[j][1];

    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) {
      inside = !inside;
    }
  }

  return inside;
}

export const PAKISTAN_LOCATION_ERROR_MSG = 'Please select a location within Pakistan.';
