export interface LocationSuggestion {
  id: string;
  displayName: string;
  primaryName: string;
  secondaryName: string;
  latitude: number;
  longitude: number;
  type?: string;
}

export async function searchLocations(query: string): Promise<LocationSuggestion[]> {
  if (!query || query.trim().length < 2) {
    return [];
  }

  const cleanQuery = query.trim();

  // Try Photon Geocoder (Fast OSM-based search built specifically for autocomplete suggestions)
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(cleanQuery)}&limit=6`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'UniRide-UniversityApp/2.0 (student.transport@uniride.edu)',
      },
    });

    if (res.ok) {
      const data = await res.json();
      if (data.features && data.features.length > 0) {
        return data.features.map((f: any, idx: number) => {
          const props = f.properties || {};
          const [lon, lat] = f.geometry.coordinates;

          const nameParts = [props.name, props.street, props.district || props.suburb].filter(Boolean);
          const cityParts = [props.city, props.state, props.country].filter(Boolean);

          const primaryName = nameParts.length > 0 ? nameParts.join(', ') : props.name || cleanQuery;
          const secondaryName = cityParts.join(', ');
          const displayName = [primaryName, secondaryName].filter(Boolean).join(' - ');

          return {
            id: `loc-${idx}-${lat.toFixed(4)}-${lon.toFixed(4)}`,
            displayName,
            primaryName,
            secondaryName,
            latitude: lat,
            longitude: lon,
            type: props.type || 'place',
          };
        });
      }
    }
  } catch (err) {
    console.warn('Photon autocomplete query failed, falling back to Nominatim:', err);
  }

  // Fallback to OpenStreetMap Nominatim
  try {
    const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
      cleanQuery
    )}&limit=5&addressdetails=1`;
    const res = await fetch(nominatimUrl, {
      headers: {
        'User-Agent': 'UniRide-UniversityTransport/2.0 (contact@uniride.edu)',
        'Accept-Language': 'en',
      },
    });

    if (res.ok) {
      const data = await res.json();
      return data.map((item: any, idx: number) => {
        const parts = item.display_name.split(',');
        const primary = parts[0]?.trim() || item.name || cleanQuery;
        const secondary = parts.slice(1, 4).join(',').trim();

        return {
          id: `nom-${item.place_id || idx}`,
          displayName: item.display_name,
          primaryName: primary,
          secondaryName: secondary,
          latitude: parseFloat(item.lat),
          longitude: parseFloat(item.lon),
          type: item.type,
        };
      });
    }
  } catch (err) {
    console.error('Nominatim query failed:', err);
  }

  return [];
}

export async function reverseGeocode(lat: number, lng: number): Promise<{ address: string; area: string }> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'UniRide-UniversityTransport/2.0 (contact@uniride.edu)',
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
        'University Vicinity';

      return {
        address: data.display_name || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        area,
      };
    }
  } catch (err) {
    console.error('Reverse geocode failed:', err);
  }

  return {
    address: `Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
    area: 'Current Coordinates',
  };
}
