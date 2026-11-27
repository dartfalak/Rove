import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Navigation, Car, Compass, AlertCircle, ZoomIn, ZoomOut } from 'lucide-react';

export interface MapMarker {
  id: string | number;
  lat: number;
  lng: number;
  type: 'driver' | 'student' | 'campus' | 'stop';
  title: string;
  subtitle?: string;
  badge?: string;
  heading?: number;
  isSharing?: boolean;
  speed?: number;
  stopOrder?: number;
  stopStatus?: string;
  isNextStop?: boolean;
}

export interface RouteInfo {
  distanceKm: number;
  durationMinutes: number;
  formattedDistance: string;
  formattedDuration: string;
  summary?: string;
}

interface TransportationMapProps {
  center?: [number, number];
  zoom?: number;
  markers: MapMarker[];
  routePoints?: [number, number][];
  routeInfo?: RouteInfo | null;
  routeUnavailableReason?: string | null;
  showRouteLine?: boolean;
  className?: string;
  interactive?: boolean;
  scrollWheelZoom?: boolean;
  isActiveRide?: boolean;
  emptyMessage?: string;
  pickupLegendLabel?: string;
  dropoffLegendLabel?: string;
  onSelectLocation?: (lat: number, lng: number) => void;
  focusTarget?: { lat: number; lng: number; zoom?: number; token: number } | null;
}

export const TransportationMap: React.FC<TransportationMapProps> = ({
  center = [33.6844, 73.0479],
  zoom = 13,
  markers = [],
  routePoints = [],
  routeInfo = null,
  routeUnavailableReason = null,
  showRouteLine = true,
  className = 'h-96 w-full rounded-2xl overflow-hidden shadow-sm border border-slate-200 dark:border-slate-700 relative',
  interactive = true,
  scrollWheelZoom = false,
  isActiveRide = true,
  emptyMessage = 'No active ride scheduled for this date. Book your daily ride above to view your confirmed pickup location, road route, and real-time assigned driver tracking.',
  pickupLegendLabel = 'Pickup',
  dropoffLegendLabel = 'Drop-off',
  onSelectLocation,
  focusTarget = null,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const layersGroupRef = useRef<L.LayerGroup | null>(null);
  const polylineGlowRef = useRef<L.Polyline | null>(null);
  const polylineMainRef = useRef<L.Polyline | null>(null);
  const driverMarkerRef = useRef<L.Marker | null>(null);
  const lastBoundsKeyRef = useRef<string>('');

  const [, setMapReady] = useState(false);

  // Invalidate map size when isActiveRide toggles or map is ready
  useEffect(() => {
    if (mapInstanceRef.current && isActiveRide) {
      const timer = setTimeout(() => {
        mapInstanceRef.current?.invalidateSize();
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [isActiveRide]);

  // Initialize Map
  useEffect(() => {
    if (!mapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      const map = L.map(mapContainerRef.current, {
        center,
        zoom,
        zoomControl: false,
        dragging: interactive,
        touchZoom: interactive,
        scrollWheelZoom: interactive && scrollWheelZoom,
        attributionControl: true,
      });

      L.tileLayer('https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
        maxZoom: 20,
        attribution: '&copy; Google Maps',
        subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
      }).addTo(map);

      if (onSelectLocation) {
        map.on('click', (e) => {
          onSelectLocation(e.latlng.lat, e.latlng.lng);
        });
      }

      layersGroupRef.current = L.layerGroup().addTo(map);
      mapInstanceRef.current = map;
      setMapReady(true);
    }

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
        setMapReady(false);
      }
    };
  }, []);

  // Update Markers & Real Road Driving Route
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layersGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    if (polylineGlowRef.current) {
      polylineGlowRef.current.remove();
      polylineGlowRef.current = null;
    }
    if (polylineMainRef.current) {
      polylineMainRef.current.remove();
      polylineMainRef.current = null;
    }
    driverMarkerRef.current = null;

    const bounds = L.latLngBounds([]);

    // 1. Draw Real Road Route Polylines (Never draw straight lines)
    const effectiveRoute = routePoints.length >= 2 ? routePoints : [];
    if (showRouteLine && effectiveRoute.length >= 2) {
      effectiveRoute.forEach(([lat, lng]) => {
        bounds.extend([lat, lng]);
      });

      polylineGlowRef.current = L.polyline(effectiveRoute, {
        color: '#3b82f6',
        weight: 8,
        opacity: 0.3,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);

      polylineMainRef.current = L.polyline(effectiveRoute, {
        color: '#2563eb',
        weight: 5,
        opacity: 0.95,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);
    }

    // 2. Add Markers
    markers.forEach((m) => {
      if (!m.lat || !m.lng) return;
      bounds.extend([m.lat, m.lng]);

      let iconHtml = '';
      let iconSize: [number, number] = [40, 40];
      let anchor: [number, number] = [20, 20];

      if (m.type === 'driver') {
        iconSize = [52, 52];
        anchor = [26, 26];
        const headingDeg = m.heading || 0;
        iconHtml = `
          <div class="relative flex items-center justify-center group cursor-pointer">
            ${
              m.isSharing
                ? '<div class="absolute -inset-3 bg-emerald-500/30 rounded-full animate-ping pointer-events-none"></div>'
                : ''
            }
            <div class="relative w-12 h-12 bg-slate-950 text-white rounded-full flex items-center justify-center shadow-xl border-3 border-emerald-400 ring-4 ring-emerald-500/20 transform transition-transform" style="transform: rotate(${headingDeg}deg)">
              <svg xmlns="http://www.w3.org/2000/svg" class="w-6 h-6 text-emerald-400" viewBox="0 0 24 24" fill="currentColor">
                <path d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.85 7h10.29l1.04 3H5.81l1.04-3zM19 17H5v-4.66l.12-.34h13.77l.11.34V17z"/>
                <circle cx="7.5" cy="14.5" r="1.5"/>
                <circle cx="16.5" cy="14.5" r="1.5"/>
              </svg>
            </div>
            ${
              m.badge
                ? `<span class="absolute -top-2 -right-2 bg-emerald-600 text-[10px] font-extrabold text-white px-2 py-0.5 rounded-full shadow-md border border-white/50 whitespace-nowrap">${m.badge}</span>`
                : ''
            }
          </div>
        `;
      } else if (m.type === 'campus') {
        // Drop-off / University marker
        iconSize = [46, 52];
        anchor = [23, 50];
        iconHtml = `
          <div class="relative flex flex-col items-center cursor-pointer group -translate-y-1">
            <div class="w-11 h-11 bg-indigo-600 text-white rounded-2xl flex items-center justify-center shadow-xl border-3 border-white ring-4 ring-indigo-500/20 group-hover:scale-105 transition">
              <svg xmlns="http://www.w3.org/2000/svg" class="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 14l9-5-9-5-9 5 9 5z" />
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 14l6.16-3.422a12.083 12.083 0 01.665 6.479A11.952 11.952 0 0012 20.055a11.952 11.952 0 00-6.824-2.998 12.078 12.078 0 01.665-6.479L12 14z" />
              </svg>
            </div>
            <div class="w-2.5 h-2.5 bg-indigo-800 rotate-45 -mt-1 rounded-xs"></div>
          </div>
        `;
      } else if (m.type === 'stop') {
        // Driver Route Stop Marker with sequence badge
        iconSize = [42, 48];
        anchor = [21, 46];
        const isDone = m.stopStatus === 'picked_up' || m.stopStatus === 'dropped';
        const bgClass = isDone
          ? 'bg-emerald-600 ring-emerald-500/20'
          : m.isNextStop
          ? 'bg-rose-600 ring-rose-500/30'
          : 'bg-blue-600 ring-blue-500/20';
        const tipClass = isDone ? 'bg-emerald-800' : m.isNextStop ? 'bg-rose-800' : 'bg-blue-800';
        iconHtml = `
          <div class="relative flex flex-col items-center cursor-pointer group -translate-y-1">
            ${m.isNextStop && !isDone ? '<div class="absolute -inset-2 bg-rose-500/25 rounded-full animate-ping pointer-events-none"></div>' : ''}
            <div class="relative w-10 h-10 ${bgClass} text-white rounded-full flex items-center justify-center shadow-xl border-3 border-white ring-4 font-black text-xs group-hover:scale-105 transition">
              ${isDone ? '✓' : `#${m.stopOrder || ''}`}
            </div>
            <div class="w-2.5 h-2.5 ${tipClass} rotate-45 -mt-1 rounded-xs"></div>
          </div>
        `;
      } else {
        // Student Pickup marker (distinct house/pin icon)
        iconSize = [46, 52];
        anchor = [23, 50];
        iconHtml = `
          <div class="relative flex flex-col items-center cursor-pointer group -translate-y-1">
            <div class="absolute -inset-2 bg-rose-500/20 rounded-full animate-ping pointer-events-none"></div>
            <div class="relative w-11 h-11 bg-rose-600 text-white rounded-2xl flex items-center justify-center shadow-xl border-3 border-white ring-4 ring-rose-500/20 group-hover:scale-105 transition">
              <svg xmlns="http://www.w3.org/2000/svg" class="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
              </svg>
            </div>
            <div class="w-2.5 h-2.5 bg-rose-800 rotate-45 -mt-1 rounded-xs"></div>
          </div>
        `;
      }

      const customIcon = L.divIcon({
        html: iconHtml,
        className: 'custom-leaflet-marker',
        iconSize,
        iconAnchor: anchor,
        popupAnchor: [0, -anchor[1]],
      });

      const marker = L.marker([m.lat, m.lng], { icon: customIcon }).addTo(group);

      if (m.type === 'driver') {
        driverMarkerRef.current = marker;
      }

      const escapeHtml = (val: string) =>
        val
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');

      const popupContent = `
        <div class="p-1.5 font-sans min-w-[160px]">
          <p class="font-extrabold text-sm text-slate-900 dark:text-white">${escapeHtml(m.title)}</p>
          ${m.subtitle ? `<p class="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">${escapeHtml(m.subtitle)}</p>` : ''}
          ${
            m.badge
              ? `<span class="inline-block mt-1.5 bg-slate-900 dark:bg-blue-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full shadow-xs">${escapeHtml(m.badge)}</span>`
              : ''
          }
        </div>
      `;
      marker.bindPopup(popupContent);
    });

    // Only auto-fit bounds when static markers/route signature changes (avoids jarring zoom jumps on live GPS ticks)
    const staticKey = [
      ...markers
        .filter((m) => m.type !== 'driver')
        .map((m) => `${m.id}:${m.lat.toFixed(4)},${m.lng.toFixed(4)}`),
      effectiveRoute.length >= 2 ? `r:${effectiveRoute.length}` : 'r:0',
    ].join('|');

    if (bounds.isValid() && (markers.length > 0 || effectiveRoute.length > 0) && staticKey !== lastBoundsKeyRef.current) {
      lastBoundsKeyRef.current = staticKey;
      map.fitBounds(bounds, { padding: [45, 45], maxZoom: 15 });
    }
  }, [markers, routePoints, showRouteLine]);

  // Smoothly focus on an explicit marker when requested
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !focusTarget || !focusTarget.lat || !focusTarget.lng) return;
    map.flyTo([focusTarget.lat, focusTarget.lng], focusTarget.zoom || 16, { duration: 0.9 });
  }, [focusTarget?.token]);

  // Center on Route
  const handleFitRoute = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const bounds = L.latLngBounds([]);
    if (routePoints.length >= 2) {
      routePoints.forEach(([lat, lng]) => bounds.extend([lat, lng]));
    }
    markers.forEach((m) => {
      if (m.lat && m.lng) bounds.extend([m.lat, m.lng]);
    });
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [45, 45], maxZoom: 16 });
    }
  };

  // Center on Driver
  const driverMarker = markers.find((m) => m.type === 'driver');
  const handleFocusDriver = () => {
    const map = mapInstanceRef.current;
    if (!map || !driverMarker) return;
    map.flyTo([driverMarker.lat, driverMarker.lng], 16, { duration: 1.2 });
  };

  const handleZoomIn = () => mapInstanceRef.current?.zoomIn();
  const handleZoomOut = () => mapInstanceRef.current?.zoomOut();

  const hasPickupMarker = markers.some((m) => m.type === 'student' || m.type === 'stop');
  const hasCampusMarker = markers.some((m) => m.type === 'campus');

  return (
    <div className={`${className} relative isolate z-0 rove-map-dark-tiles bg-slate-100 dark:bg-slate-900`}>
      {/* Interactive Map DOM Container (Mounted Unconditionally for Leaflet) */}
      <div ref={mapContainerRef} className="w-full h-full min-h-[340px]" />

      {/* Standby Empty State Overlay when no active ride */}
      {!isActiveRide && (
        <div className="absolute inset-0 z-[450] bg-slate-50 dark:bg-slate-900 flex flex-col items-center justify-center p-8 text-center animate-in fade-in duration-150">
          <div className="w-16 h-16 rounded-3xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-4 shadow-sm">
            <Navigation className="w-8 h-8 text-blue-600 dark:text-blue-400" />
          </div>
          <h4 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-1">Live Transportation Map Standby</h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">{emptyMessage}</p>
        </div>
      )}

      {/* Top Floating Route & Status HUD */}
      {isActiveRide && routeInfo && routePoints.length >= 2 && (
        <div className="absolute top-3 left-3 right-14 sm:right-auto z-[400] flex flex-wrap items-center gap-2 pointer-events-none">
          <div className="bg-slate-950/90 backdrop-blur-md text-white px-3.5 py-2 rounded-xl shadow-xl border border-white/15 flex flex-wrap items-center gap-2.5 text-xs pointer-events-auto">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-500 animate-pulse" />
              <span className="font-extrabold text-blue-300">{routeInfo.summary || 'Shared Road Route'}</span>
            </div>
            <span className="text-slate-500">•</span>
            <div>
              <span className="text-slate-400">Distance:</span>{' '}
              <strong className="text-white font-mono">{routeInfo.formattedDistance}</strong>
            </div>
            <span className="text-slate-500">•</span>
            <div>
              <span className="text-slate-400">Est. Route Time:</span>{' '}
              <strong className="text-emerald-300 font-mono">~{routeInfo.formattedDuration}</strong>
            </div>
          </div>
        </div>
      )}

      {/* Honest Route Unavailable Notice (when external road routing cannot be calculated) */}
      {isActiveRide && routePoints.length < 2 && routeUnavailableReason && (
        <div className="absolute top-3 left-3 right-14 sm:right-auto z-[400] pointer-events-none">
          <div className="bg-amber-950/90 backdrop-blur-md text-amber-100 px-3.5 py-2 rounded-xl shadow-lg border border-amber-500/40 flex items-center gap-2 text-xs pointer-events-auto">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{routeUnavailableReason}</span>
          </div>
        </div>
      )}

      {/* Right Map Action Controls */}
      {isActiveRide && (
        <div className="absolute top-3 right-3 z-[400] flex flex-col gap-1.5">
          <button
            type="button"
            onClick={handleZoomIn}
            title="Zoom In"
            className="w-8 h-8 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-white dark:hover:bg-slate-800 shadow-md flex items-center justify-center transition cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            title="Zoom Out"
            className="w-8 h-8 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-white dark:hover:bg-slate-800 shadow-md flex items-center justify-center transition cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleFitRoute}
            title="Center on Route & Waypoints"
            className="w-8 h-8 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-white dark:hover:bg-slate-800 shadow-md flex items-center justify-center transition cursor-pointer"
          >
            <Compass className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </button>
          {driverMarker && (
            <button
              type="button"
              onClick={handleFocusDriver}
              title="Focus on Driver Van"
              className="w-8 h-8 rounded-xl bg-emerald-600 text-white shadow-md flex items-center justify-center transition hover:bg-emerald-700 cursor-pointer"
            >
              <Car className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Bottom Floating Legend Bar */}
      {isActiveRide && (hasPickupMarker || hasCampusMarker || driverMarker || routePoints.length >= 2) && (
        <div className="absolute bottom-2 left-2 right-2 sm:left-auto sm:right-2 z-[400] bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-3 py-1.5 rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
          {hasPickupMarker && (
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-600 inline-block ring-2 ring-rose-200 dark:ring-rose-900" />
              <span>{pickupLegendLabel}</span>
            </span>
          )}
          {routePoints.length >= 2 && (
            <span className="flex items-center gap-1.5">
              <span className="w-3.5 h-1.5 rounded-full bg-blue-600 dark:bg-blue-400 inline-block" />
              <span>Road Route</span>
            </span>
          )}
          {hasCampusMarker && (
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 inline-block ring-2 ring-indigo-200 dark:ring-indigo-900" />
              <span>{dropoffLegendLabel}</span>
            </span>
          )}
          {driverMarker && (
            <span className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block ring-2 ring-emerald-200 dark:ring-emerald-900 animate-pulse" />
              <span>Driver Van (Live GPS)</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
};
