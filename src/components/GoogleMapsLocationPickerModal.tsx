import React, { useState, useEffect, useRef } from 'react';
import {
  MapPin,
  Search,
  Check,
  X,
  Loader2,
  Navigation,
  Layers,
  Crosshair,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react';
import L from 'leaflet';
import { isLocationInPakistan, PAKISTAN_LOCATION_ERROR_MSG } from '../utils/pakistanBoundary.ts';

interface GoogleMapsLocationPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialLat: number;
  initialLng: number;
  initialAddress?: string;
  initialArea?: string;
  mode?: 'pickup' | 'destination';
  defaultSaveAsDefault?: boolean;
  onConfirmLocation: (location: {
    address: string;
    area: string;
    latitude: number;
    longitude: number;
    saveAsDefault?: boolean;
  }) => Promise<void> | void;
}

export const GoogleMapsLocationPickerModal: React.FC<GoogleMapsLocationPickerModalProps> = ({
  isOpen,
  onClose,
  initialLat,
  initialLng,
  initialAddress = '',
  initialArea = '',
  mode = 'pickup',
  defaultSaveAsDefault = true,
  onConfirmLocation,
}) => {
  const isDestMode = mode === 'destination';
  // Ensure valid fallback coordinates if initial are 0 or NaN
  const defaultLat = !isNaN(initialLat) && initialLat !== 0 ? initialLat : 33.6844;
  const defaultLng = !isNaN(initialLng) && initialLng !== 0 ? initialLng : 73.0479;

  const [coords, setCoords] = useState<{ lat: number; lng: number }>({
    lat: defaultLat,
    lng: defaultLng,
  });
  const [address, setAddress] = useState<string>(initialAddress);
  const [area, setArea] = useState<string>(initialArea);

  // GPS High-Accuracy state
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string>('Ready');
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [isManualPin, setIsManualPin] = useState<boolean>(false);

  const [saveAsDefault, setSaveAsDefault] = useState<boolean>(defaultSaveAsDefault);
  const [mapType, setMapType] = useState<'streets' | 'satellite' | 'hybrid'>('hybrid');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [isGeocoding, setIsGeocoding] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const searchDebounceRef = useRef<NodeJS.Timeout | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const watchTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Stop any active geolocation watchers
  const stopGpsWatcher = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (watchTimeoutRef.current !== null) {
      clearTimeout(watchTimeoutRef.current);
      watchTimeoutRef.current = null;
    }
    setIsLocating(false);
  };

  // Sync coords when opened and optionally acquire high-accuracy location
  useEffect(() => {
    if (isOpen) {
      const hasInitialCoords = !isNaN(initialLat) && !isNaN(initialLng) && initialLat !== 0 && initialLng !== 0;
      const startLat = hasInitialCoords && isLocationInPakistan(initialLat, initialLng) ? initialLat : 33.6844;
      const startLng = hasInitialCoords && isLocationInPakistan(initialLat, initialLng) ? initialLng : 73.0479;
      setCoords({ lat: startLat, lng: startLng });
      setAddress(initialAddress);
      setArea(initialArea);
      setSaveAsDefault(defaultSaveAsDefault);
      setErrorMsg(null);
      setSaveSuccess(null);
      setGpsAccuracy(null);
      setIsManualPin(false);

      if (hasInitialCoords && !initialAddress) {
        performReverseGeocode(startLat, startLng);
      }

      if (!isDestMode) {
        acquireHighAccuracyGPS();
      } else {
        setGpsStatus('Search your university or click/drag the pin directly onto your campus gate.');
      }
    } else {
      stopGpsWatcher();
    }

    return () => {
      stopGpsWatcher();
    };
  }, [isOpen]);

  // Reverse geocode latitude and longitude to readable street address
  const performReverseGeocode = async (lat: number, lng: number) => {
    setIsGeocoding(true);
    try {
      const res = await fetch(`/api/locations/reverse?lat=${lat}&lng=${lng}`);
      if (res.ok) {
        const data = await res.json();
        if (data.address) {
          setAddress(data.address);
        }
        if (data.area) {
          setArea(data.area);
        }
      }
    } catch (err) {
      console.warn('Reverse geocode error:', err);
    } finally {
      setIsGeocoding(false);
    }
  };

  // Tile layer URL selector based on map type
  const getTileUrl = (type: 'streets' | 'satellite' | 'hybrid') => {
    if (type === 'satellite') {
      return 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}';
    } else if (type === 'hybrid') {
      return 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}';
    }
    return 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}';
  };

  // Update or draw accuracy circle
  const updateAccuracyCircle = (lat: number, lng: number, accuracyMeters: number) => {
    if (!mapInstanceRef.current) return;
    if (accuracyCircleRef.current) {
      accuracyCircleRef.current.setLatLng([lat, lng]);
      accuracyCircleRef.current.setRadius(accuracyMeters);
    } else {
      accuracyCircleRef.current = L.circle([lat, lng], {
        radius: accuracyMeters,
        color: '#2563eb',
        fillColor: '#3b82f6',
        fillOpacity: 0.15,
        weight: 1.5,
        dashArray: '4, 4',
      }).addTo(mapInstanceRef.current);
    }
  };

  // High-precision GPS acquisition engine
  const acquireHighAccuracyGPS = () => {
    if (!navigator.geolocation) {
      setErrorMsg('Geolocation is not supported by your browser or device.');
      return;
    }

    stopGpsWatcher();
    setIsLocating(true);
    setErrorMsg(null);
    setGpsStatus('Requesting precise device GPS satellites...');

    let bestReading: { lat: number; lng: number; accuracy: number } | null = null;
    let samplesCount = 0;
    const maxSamples = 6;

    const finalizeGps = () => {
      stopGpsWatcher();
      if (bestReading) {
        const { lat, lng, accuracy } = bestReading;
        setCoords({ lat, lng });
        setGpsAccuracy(accuracy);
        setGpsStatus(
          accuracy <= 8
            ? `High-Precision GPS Lock (±${Math.round(accuracy)}m)`
            : `GPS Acquired (±${Math.round(accuracy)}m) — Drag pin to doorstep if needed`
        );

        if (mapInstanceRef.current) {
          mapInstanceRef.current.flyTo([lat, lng], 19, { duration: 1.2 });
        }
        if (markerRef.current) {
          markerRef.current.setLatLng([lat, lng]);
        }
        updateAccuracyCircle(lat, lng, accuracy);
        performReverseGeocode(lat, lng);
      } else {
        setGpsStatus('GPS signal weak. Please drag pin manually.');
      }
    };

    // Safety timeout: finalize with best reading achieved within 10 seconds
    watchTimeoutRef.current = setTimeout(() => {
      finalizeGps();
    }, 10000);

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        samplesCount++;
        const currentLat = Number(pos.coords.latitude.toFixed(6));
        const currentLng = Number(pos.coords.longitude.toFixed(6));
        const currentAccuracy = pos.coords.accuracy; // accuracy radius in meters

        setGpsStatus(`Acquiring satellite lock #${samplesCount}... (Current: ±${Math.round(currentAccuracy)}m)`);

        // Check if GPS reading is inside Pakistan boundary
        if (!isLocationInPakistan(currentLat, currentLng)) {
          setGpsStatus('GPS location detected outside Pakistan. Please place pin within Pakistan.');
          setErrorMsg(PAKISTAN_LOCATION_ERROR_MSG);
          return;
        }

        setErrorMsg(null);

        // Check if this reading is better than previous readings
        if (!bestReading || currentAccuracy < bestReading.accuracy) {
          bestReading = {
            lat: currentLat,
            lng: currentLng,
            accuracy: currentAccuracy,
          };

          setCoords({ lat: currentLat, lng: currentLng });
          setGpsAccuracy(currentAccuracy);
          updateAccuracyCircle(currentLat, currentLng, currentAccuracy);

          if (mapInstanceRef.current) {
            mapInstanceRef.current.setView([currentLat, currentLng], 19);
          }
          if (markerRef.current) {
            markerRef.current.setLatLng([currentLat, currentLng]);
          }
        }

        // If accuracy is high (under 7 meters) or enough samples taken, finalize early
        if (currentAccuracy <= 7 || samplesCount >= maxSamples) {
          finalizeGps();
        }
      },
      (err) => {
        console.warn('Geolocation acquisition error:', err.message);
        if (!bestReading) {
          stopGpsWatcher();
          if (err.code === err.PERMISSION_DENIED) {
            setErrorMsg('Location permission was denied. Please grant location access in browser settings, or drag the pin manually.');
          } else {
            setErrorMsg('Unable to retrieve precise GPS coordinates. Please drag the pin on the map to your exact building entrance.');
          }
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  };

  // Initialize Leaflet Map with Google Maps Tiles and Draggable Pin
  useEffect(() => {
    if (!isOpen || !mapContainerRef.current) return;

    const timer = setTimeout(() => {
      if (!mapContainerRef.current) return;

      if (!mapInstanceRef.current) {
        const map = L.map(mapContainerRef.current, {
          center: [coords.lat, coords.lng],
          zoom: 18,
          maxZoom: 21,
          minZoom: 5,
          maxBounds: L.latLngBounds([23.5, 60.5], [37.2, 77.5]),
          maxBoundsViscosity: 0.9,
          zoomControl: false,
          attributionControl: true,
        });

        // Add Google Maps Tile Layer
        const tileLayer = L.tileLayer(getTileUrl(mapType), {
          maxZoom: 21,
          attribution: '&copy; Google Maps',
          subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
        }).addTo(map);

        tileLayerRef.current = tileLayer;

        // Custom High-Precision Draggable Pickup Marker
        const customPinIcon = L.divIcon({
          className: 'custom-pickup-pin',
          html: `
            <div class="relative flex flex-col items-center group cursor-grab active:cursor-grabbing -translate-x-1/2 -translate-y-full">
              <div class="absolute -inset-3 bg-rose-500/30 rounded-full animate-ping pointer-events-none"></div>
              <div class="relative w-11 h-11 bg-rose-600 text-white rounded-full flex items-center justify-center shadow-2xl border-3 border-white ring-4 ring-rose-500/20">
                <svg xmlns="http://www.w3.org/2000/svg" class="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </div>
              <div class="w-2.5 h-2.5 bg-rose-700 rotate-45 -mt-1 rounded-xs shadow-xs"></div>
              <div class="bg-slate-900/90 backdrop-blur-xs text-white text-[10px] font-extrabold px-2 py-0.5 rounded-full shadow-md mt-1 whitespace-nowrap border border-white/20">
                Doorstep Pickup Pin
              </div>
            </div>
          `,
          iconSize: [44, 44],
          iconAnchor: [22, 44],
        });

        const marker = L.marker([coords.lat, coords.lng], {
          draggable: true,
          icon: customPinIcon,
          autoPan: true,
        }).addTo(map);

        // Drag end listener: manual adjustment for doorstep precision
        marker.on('dragend', (e) => {
          const newLatLng = e.target.getLatLng();
          const newLat = Number(newLatLng.lat.toFixed(6));
          const newLng = Number(newLatLng.lng.toFixed(6));

          // Validate Pakistan boundary
          if (!isLocationInPakistan(newLat, newLng)) {
            setErrorMsg(PAKISTAN_LOCATION_ERROR_MSG);
            marker.setLatLng([coords.lat, coords.lng]);
            return;
          }

          setErrorMsg(null);
          setCoords({ lat: newLat, lng: newLng });
          setIsManualPin(true);
          performReverseGeocode(newLat, newLng);

          // Update accuracy circle location if present
          if (accuracyCircleRef.current) {
            accuracyCircleRef.current.setLatLng([newLat, newLng]);
          }
        });

        // Click on map to place pin
        map.on('click', (e) => {
          const newLat = Number(e.latlng.lat.toFixed(6));
          const newLng = Number(e.latlng.lng.toFixed(6));

          // Validate Pakistan boundary
          if (!isLocationInPakistan(newLat, newLng)) {
            setErrorMsg(PAKISTAN_LOCATION_ERROR_MSG);
            return;
          }

          setErrorMsg(null);
          marker.setLatLng([newLat, newLng]);
          setCoords({ lat: newLat, lng: newLng });
          setIsManualPin(true);
          performReverseGeocode(newLat, newLng);

          if (accuracyCircleRef.current) {
            accuracyCircleRef.current.setLatLng([newLat, newLng]);
          }
        });

        markerRef.current = marker;
        mapInstanceRef.current = map;
      } else {
        mapInstanceRef.current.invalidateSize();
        mapInstanceRef.current.setView([coords.lat, coords.lng], 18);
        if (markerRef.current) {
          markerRef.current.setLatLng([coords.lat, coords.lng]);
        }
      }
    }, 150);

    return () => {
      clearTimeout(timer);
    };
  }, [isOpen]);

  // Handle Map Type change
  useEffect(() => {
    if (mapInstanceRef.current && tileLayerRef.current) {
      tileLayerRef.current.setUrl(getTileUrl(mapType));
    }
  }, [mapType]);

  // Autocomplete search suggestions
  const handleSearchInput = (val: string) => {
    setSearchQuery(val);
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }

    if (!val || val.trim().length < 2) {
      setSuggestions([]);
      setIsSearching(false);
      return;
    }

    searchDebounceRef.current = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await fetch(`/api/locations/autocomplete?q=${encodeURIComponent(val.trim())}`);
        if (res.ok) {
          const data = await res.json();
          setSuggestions(data || []);
        }
      } catch (err) {
        console.error('Search error:', err);
      } finally {
        setIsSearching(false);
      }
    }, 300);
  };

  // Select suggestion
  const handleSelectSuggestion = (item: any) => {
    const lat = Number(item.latitude.toFixed(6));
    const lng = Number(item.longitude.toFixed(6));

    if (!isLocationInPakistan(lat, lng)) {
      setErrorMsg(PAKISTAN_LOCATION_ERROR_MSG);
      return;
    }

    setErrorMsg(null);
    const selectedAddress = item.displayName || item.primaryName;
    const selectedArea = item.primaryName || item.secondaryName || 'Selected Area';

    setCoords({ lat, lng });
    setAddress(selectedAddress);
    setArea(selectedArea);
    setSearchQuery('');
    setSuggestions([]);
    setIsManualPin(true);

    if (mapInstanceRef.current) {
      mapInstanceRef.current.flyTo([lat, lng], 19, { duration: 1 });
    }
    if (markerRef.current) {
      markerRef.current.setLatLng([lat, lng]);
    }
    if (accuracyCircleRef.current) {
      accuracyCircleRef.current.setLatLng([lat, lng]);
    }
  };

  // Confirm and Save Exact Location
  const handleConfirm = async () => {
    if (!isLocationInPakistan(coords.lat, coords.lng)) {
      setErrorMsg(PAKISTAN_LOCATION_ERROR_MSG);
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);
    try {
      await onConfirmLocation({
        address: address || `Pickup Point (${coords.lat}, ${coords.lng})`,
        area: area || 'Selected Pickup Zone',
        latitude: coords.lat,
        longitude: coords.lng,
        saveAsDefault,
      });

      setSaveSuccess('Exact pickup location confirmed and saved!');
      setTimeout(() => {
        onClose();
      }, 900);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save location. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200">
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-4xl w-full shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[95vh] h-[850px]">
        {/* Header */}
        <div className="p-4 sm:p-5 bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5 text-rose-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2 truncate">
                {isDestMode ? 'Select University / Destination on Map' : 'Set Exact Pickup Location'}
              </h3>
              <p className="text-xs text-slate-300 truncate">
                {isDestMode
                  ? 'Search your university name or place the pin directly on your campus drop-off gate.'
                  : 'High-precision GPS active. Drag the red pin directly to your exact front door or gate entrance.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white flex items-center justify-center transition shrink-0"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search Bar & Map Layer Controls */}
        <div className="p-3 sm:p-4 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 relative z-10">
          {/* Autocomplete Search */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => handleSearchInput(e.target.value)}
              placeholder="Search address, house number, or sector (e.g. Sector P, Rawalpindi)..."
              className="w-full pl-9 pr-8 py-2 text-xs sm:text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none shadow-2xs text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500"
            />
            {isSearching && (
              <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
            )}

            {/* Suggestions Dropdown */}
            {suggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden z-50 max-h-56 overflow-y-auto">
                {suggestions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectSuggestion(item)}
                    className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-blue-50 dark:hover:bg-slate-800 transition border-b border-slate-100 dark:border-slate-800 last:border-b-0 flex items-start gap-2.5"
                  >
                    <MapPin className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {item.primaryName || item.displayName}
                      </div>
                      {item.secondaryName && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {item.secondaryName}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Map Layer Switcher & High-Precision GPS Locate Button */}
          <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
            <button
              type="button"
              onClick={acquireHighAccuracyGPS}
              disabled={isLocating}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/70 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-300 text-xs font-bold rounded-xl transition shadow-2xs disabled:opacity-50"
              title="Acquire fresh device high-precision GPS lock"
            >
              <Crosshair className={`w-3.5 h-3.5 text-blue-600 dark:text-blue-400 ${isLocating ? 'animate-spin' : ''}`} />
              <span>{isLocating ? 'Acquiring GPS...' : 'Locate Me'}</span>
            </button>

            <div className="flex items-center bg-slate-200/80 dark:bg-slate-900 p-0.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300">
              <button
                type="button"
                onClick={() => setMapType('hybrid')}
                className={`px-2.5 py-1.5 rounded-lg transition ${
                  mapType === 'hybrid'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
                title="Satellite imagery with street labels"
              >
                Satellite
              </button>
              <button
                type="button"
                onClick={() => setMapType('streets')}
                className={`px-2.5 py-1.5 rounded-lg transition ${
                  mapType === 'streets'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
                title="Google Maps standard roadmap"
              >
                Roadmap
              </button>
            </div>
          </div>
        </div>

        {/* GPS Accuracy Status Bar */}
        <div className="px-4 py-2 bg-slate-100 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between text-xs gap-2">
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${isLocating ? 'bg-amber-500 animate-ping' : 'bg-emerald-500'}`} />
            <span className="font-semibold text-slate-800 dark:text-slate-200">{gpsStatus}</span>
          </div>

          <div className="flex items-center gap-2">
            {gpsAccuracy !== null && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold text-[11px] border ${
                  gpsAccuracy <= 10
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                }`}
              >
                <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                <span>Accuracy: ±{Math.round(gpsAccuracy)}m</span>
              </span>
            )}

            {isManualPin && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800 rounded-full font-bold text-[11px]">
                <span>Pin Adjusted to Doorstep</span>
              </span>
            )}
          </div>
        </div>

        {/* Main Map Container */}
        <div className={`relative flex-1 w-full bg-slate-100 dark:bg-slate-900 min-h-[300px] ${mapType === 'streets' ? 'rove-map-dark-tiles' : ''}`}>
          <div ref={mapContainerRef} className="absolute inset-0 w-full h-full z-0" />

          {/* Floating Instructions Helper Card */}
          <div className="absolute top-3 left-3 z-[400] bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 shadow-md text-xs text-slate-800 dark:text-slate-200 max-w-sm">
            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 mb-0.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
              <span>Doorstep Pinpoint Active</span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-tight">
              Drag the red marker directly onto your house roof or entrance gate for exact 1-meter driver accuracy.
            </p>
          </div>

          {/* Floating Zoom Controls */}
          <div className="absolute bottom-3 right-3 z-[400] flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => mapInstanceRef.current?.zoomIn()}
              className="w-9 h-9 bg-white/95 dark:bg-slate-900/95 hover:bg-white dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-black rounded-xl border border-slate-300 dark:border-slate-700 shadow flex items-center justify-center text-base transition"
              title="Zoom In"
            >
              +
            </button>
            <button
              type="button"
              onClick={() => mapInstanceRef.current?.zoomOut()}
              className="w-9 h-9 bg-white/95 dark:bg-slate-900/95 hover:bg-white dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-black rounded-xl border border-slate-300 dark:border-slate-700 shadow flex items-center justify-center text-base transition"
              title="Zoom Out"
            >
              -
            </button>
          </div>
        </div>

        {/* Selected Coordinates & Geocoded Address Preview Footer */}
        <div className="p-4 sm:p-5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Confirmed Pickup Point
                </span>
                {isGeocoding && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 font-medium">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Resolving exact address...
                  </span>
                )}
              </div>

              <div className="font-bold text-slate-900 dark:text-white text-sm sm:text-base flex items-start gap-2">
                <MapPin className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-1" />
                <span className="truncate">
                  {address || `Exact Coordinates (${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)})`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono">
                <span className="bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded text-slate-700 dark:text-slate-200 font-bold">
                  Lat: {coords.lat.toFixed(6)}, Lng: {coords.lng.toFixed(6)}
                </span>
                {area && (
                  <span className="text-blue-700 dark:text-blue-300 font-semibold bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 rounded font-sans">
                    Sector/Area: {area}
                  </span>
                )}
                {gpsAccuracy !== null && (
                  <span className="text-slate-600 dark:text-slate-400 font-sans font-medium">
                    (Device Accuracy: ±{Math.round(gpsAccuracy)}m)
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <a
                href={`https://www.google.com/maps?q=${coords.lat},${coords.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold rounded-xl transition"
                title="Verify on Google Maps"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Google Maps</span>
              </a>

              <button
                type="button"
                onClick={handleConfirm}
                disabled={isSaving}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs sm:text-sm font-bold shadow-md transition disabled:opacity-50 cursor-pointer"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving Location...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>{isDestMode ? 'Confirm Destination' : 'Confirm Pickup Location'}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Default Location Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-slate-300 font-semibold">
              <input
                type="checkbox"
                checked={saveAsDefault}
                onChange={(e) => setSaveAsDefault(e.target.checked)}
                className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 border-slate-300 dark:border-slate-700"
              />
              <span>
                {isDestMode
                  ? 'Save as my regular university destination for future bookings'
                  : 'Save as my default pickup location for future bookings'}
              </span>
            </label>
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              {isDestMode
                ? 'Uncheck to change destination for this booking only'
                : 'Never overwritten by approximate GPS'}
            </span>
          </div>

          {/* Feedback Alerts */}
          {errorMsg && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {saveSuccess && (
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-bold rounded-xl flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{saveSuccess}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
