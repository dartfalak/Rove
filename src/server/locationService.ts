import { isLocationInPakistan } from '../utils/pakistanBoundary.ts';

export interface LocationSuggestion {
  id: string;
  displayName: string;
  primaryName: string;
  secondaryName: string;
  latitude: number;
  longitude: number;
  type?: string;
}

/**
 * Searches location suggestions strictly restricted to Pakistan.
 */
export async function searchLocations(query: string): Promise<LocationSuggestion[]> {
  if (!query || query.trim().length < 2) {
    return [];
  }

  const cleanQuery = query.trim();

  // 1. Try Photon Geocoder restricted to Pakistan (country code: PK, bounding box filter)
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(
      cleanQuery
    )}&limit=8&countrycodes=pk&bbox=60.84,23.69,77.05,37.05`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Rove-UniversityTransport/2.0 (contact@rove.edu)',
      },
    });

    if (res.ok) {
      const data = await res.json();
      if (data.features && data.features.length > 0) {
        const results: LocationSuggestion[] = [];

        data.features.forEach((f: any, idx: number) => {
          const props = f.properties || {};
          const [lon, lat] = f.geometry.coordinates;

          // Strictly filter against Pakistan boundary polygon
          if (!isLocationInPakistan(lat, lon)) {
            return;
          }

          const nameParts = [props.name, props.street, props.district || props.suburb].filter(Boolean);
          const cityParts = [props.city, props.state, 'Pakistan'].filter(Boolean);

          const primaryName = nameParts.length > 0 ? nameParts.join(', ') : props.name || cleanQuery;
          const secondaryName = cityParts.join(', ');
          const displayName = [primaryName, secondaryName].filter(Boolean).join(' - ');

          results.push({
            id: `loc-${idx}-${lat.toFixed(4)}-${lon.toFixed(4)}`,
            displayName,
            primaryName,
            secondaryName,
            latitude: lat,
            longitude: lon,
            type: props.type || 'place',
          });
        });

        if (results.length > 0) {
          return results;
        }
      }
    }
  } catch (err) {
    console.warn('Photon autocomplete query failed, falling back to Nominatim:', err);
  }

  // 2. Fallback to OpenStreetMap Nominatim restricted to Pakistan
  try {
    const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
      cleanQuery
    )}&limit=8&countrycodes=pk&addressdetails=1`;
    const res = await fetch(nominatimUrl, {
      headers: {
        'User-Agent': 'Rove-UniversityTransport/2.0 (contact@rove.edu)',
        'Accept-Language': 'en',
      },
    });

    if (res.ok) {
      const data = await res.json();
      const results: LocationSuggestion[] = [];

      data.forEach((item: any, idx: number) => {
        const lat = parseFloat(item.lat);
        const lon = parseFloat(item.lon);

        // Strictly filter against Pakistan boundary polygon
        if (!isLocationInPakistan(lat, lon)) {
          return;
        }

        const parts = item.display_name.split(',');
        const primary = parts[0]?.trim() || item.name || cleanQuery;
        const secondary = parts.slice(1, 4).join(',').trim();

        results.push({
          id: `nom-${item.place_id || idx}`,
          displayName: item.display_name,
          primaryName: primary,
          secondaryName: secondary,
          latitude: lat,
          longitude: lon,
          type: item.type,
        });
      });

      return results;
    }
  } catch (err) {
    console.error('Nominatim query failed:', err);
  }

  return [];
}

/**
 * Reverse geocode latitude and longitude to readable street address,
 * strictly verifying that the coordinate is geographically within Pakistan.
 */
export async function reverseGeocode(
  lat: number,
  lng: number
): Promise<{ address: string; area: string }> {
  // Validate Pakistan boundary
  if (!isLocationInPakistan(lat, lng)) {
    throw new Error('Please select a location within Pakistan.');
  }

  const gmpKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY;
  if (gmpKey) {
    try {
      const gUrl = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${gmpKey}`;
      const gRes = await fetch(gUrl);
      if (gRes.ok) {
        const gData = await gRes.json();
        if (gData.results && gData.results.length > 0) {
          const top = gData.results[0];
          let area = 'Selected Location';
          for (const comp of top.address_components || []) {
            if (
              comp.types.includes('sublocality') ||
              comp.types.includes('sublocality_level_1') ||
              comp.types.includes('neighborhood') ||
              comp.types.includes('locality')
            ) {
              area = comp.long_name;
              break;
            }
          }
          return {
            address: top.formatted_address,
            area,
          };
        }
      }
    } catch (err) {
      console.warn('Google Maps reverse geocoding failed, falling back to Nominatim:', err);
    }
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Rove-UniversityTransport/2.0 (contact@rove.edu)',
        'Accept-Language': 'en',
      },
    });

    if (res.ok) {
      const data = await res.json();
      const addr = data.address || {};
      const area =
        addr.suburb ||
        addr.neighbourhood ||
        addr.residential ||
        addr.city_district ||
        addr.city ||
        'Pakistan';

      const parts = [
        addr.road || addr.street,
        addr.suburb || addr.neighbourhood || addr.residential,
        addr.city || addr.town || addr.county,
      ].filter(Boolean);

      const readableAddress = parts.length >= 2 ? parts.join(', ') : data.display_name;

      return {
        address: readableAddress || data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
        area,
      };
    }
  } catch (err) {
    console.error('Reverse geocode failed:', err);
  }

  return {
    address: `Location (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
    area: 'Current Coordinates',
  };
}
