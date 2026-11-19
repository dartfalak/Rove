import React, { useState, useEffect, useRef } from 'react';
import { MapPin, Navigation, Search, Loader2, X } from 'lucide-react';
import { isLocationInPakistan, PAKISTAN_LOCATION_ERROR_MSG } from '../utils/pakistanBoundary.ts';

export interface SelectedLocation {
  address: string;
  area: string;
  latitude: number;
  longitude: number;
}

interface LocationSearchInputProps {
  label?: string;
  placeholder?: string;
  initialValue?: string;
  onSelect: (location: SelectedLocation) => void;
  className?: string;
  showCurrentLocationBtn?: boolean;
}

export const LocationSearchInput: React.FC<LocationSearchInputProps> = ({
  label,
  placeholder = 'Search address, sector, street or landmark...',
  initialValue = '',
  onSelect,
  className = '',
  showCurrentLocationBtn = true,
}) => {
  const [query, setQuery] = useState(initialValue);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [detectingGps, setDetectingGps] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    setQuery(initialValue);
  }, [initialValue]);

  // Click outside listener
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Fetch location suggestions
  const fetchSuggestions = async (searchQuery: string) => {
    if (!searchQuery || searchQuery.trim().length < 2) {
      setSuggestions([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/locations/autocomplete?q=${encodeURIComponent(searchQuery.trim())}`
      );
      if (res.ok) {
        const data = await res.json();
        setSuggestions(data || []);
        setIsOpen(true);
      }
    } catch (err) {
      console.error('Location search error:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setQuery(val);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      fetchSuggestions(val);
    }, 300);
  };

  const handleSelectSuggestion = (item: any) => {
    if (!isLocationInPakistan(item.latitude, item.longitude)) {
      setErrorMsg(PAKISTAN_LOCATION_ERROR_MSG);
      return;
    }

    setErrorMsg(null);
    const fullAddress = item.displayName || item.primaryName;
    setQuery(fullAddress);
    setIsOpen(false);
    setSuggestions([]);

    onSelect({
      address: fullAddress,
      area: item.primaryName || item.secondaryName || 'Selected Location',
      latitude: item.latitude,
      longitude: item.longitude,
    });
  };

  // Detect GPS
  const handleDetectCurrentLocation = () => {
    if (!navigator.geolocation) {
      setErrorMsg('Geolocation is not supported by your browser.');
      return;
    }

    setDetectingGps(true);
    setErrorMsg(null);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;

        if (!isLocationInPakistan(lat, lng)) {
          setErrorMsg(PAKISTAN_LOCATION_ERROR_MSG);
          setDetectingGps(false);
          return;
        }

        try {
          const res = await fetch(`/api/locations/reverse?lat=${lat}&lng=${lng}`);
          if (res.ok) {
            const data = await res.json();
            const address = data.address || `GPS: ${lat.toFixed(4)}, ${lng.toFixed(4)}`;
            const area = data.area || 'Current Location';
            setQuery(address);
            onSelect({
              address,
              area,
              latitude: lat,
              longitude: lng,
            });
          }
        } catch (err) {
          console.error('Reverse geocode error:', err);
          const fallback = `GPS: ${lat.toFixed(4)}, ${lng.toFixed(4)}`;
          setQuery(fallback);
          onSelect({
            address: fallback,
            area: 'Current Coordinates',
            latitude: lat,
            longitude: lng,
          });
        } finally {
          setDetectingGps(false);
        }
      },
      (err) => {
        console.warn('Geolocation error:', err);
        setErrorMsg('Unable to access current location. Please allow GPS permission or type above.');
        setDetectingGps(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
          {label}
        </label>
      )}

      <div className="relative flex items-center">
        <MapPin className="w-4 h-4 text-blue-600 dark:text-blue-400 absolute left-3 pointer-events-none" />

        <input
          type="text"
          value={query}
          onChange={handleInputChange}
          onFocus={() => {
            if (suggestions.length > 0) setIsOpen(true);
          }}
          placeholder={placeholder}
          className="w-full pl-9 pr-20 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 focus:outline-none transition shadow-2xs text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500"
        />

        <div className="absolute right-2 flex items-center gap-1">
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setSuggestions([]);
              }}
              className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-md"
              title="Clear"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}

          {loading ? (
            <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin mr-1" />
          ) : (
            showCurrentLocationBtn && (
              <button
                type="button"
                onClick={handleDetectCurrentLocation}
                disabled={detectingGps}
                title="Detect Current Location via GPS"
                className="p-1.5 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-800 rounded-lg transition disabled:opacity-50"
              >
                {detectingGps ? (
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />
                ) : (
                  <Navigation className="w-4 h-4" />
                )}
              </button>
            )
          )}
        </div>
      </div>

      {errorMsg && (
        <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium mt-1">{errorMsg}</p>
      )}

      {/* Autocomplete Dropdown */}
      {isOpen && suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-1.5 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 z-50 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto animate-in fade-in duration-100">
          <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-400 flex items-center justify-between">
            <span>Location Suggestions (Real Geocoder)</span>
            <span>{suggestions.length} places</span>
          </div>

          {suggestions.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectSuggestion(item)}
              className="w-full px-3.5 py-2.5 text-left hover:bg-blue-50/70 dark:hover:bg-slate-800 transition flex items-start gap-2.5 group"
            >
              <MapPin className="w-4 h-4 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 shrink-0 mt-0.5 transition" />
              <div className="overflow-hidden">
                <div className="text-xs font-bold text-slate-900 dark:text-slate-100 group-hover:text-blue-900 dark:group-hover:text-blue-300 truncate">
                  {item.primaryName}
                </div>
                {item.secondaryName && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {item.secondaryName}
                  </div>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
