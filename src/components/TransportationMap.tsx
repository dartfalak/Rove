import React, { useEffect, useRef } from 'react';
import L from 'leaflet';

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
}

interface TransportationMapProps {
  center?: [number, number];
  zoom?: number;
  markers: MapMarker[];
  showRouteLine?: boolean;
  className?: string;
  interactive?: boolean;
  onSelectLocation?: (lat: number, lng: number) => void;
}

export const TransportationMap: React.FC<TransportationMapProps> = ({
  center = [33.6844, 73.0479],
  zoom = 13,
  markers = [],
  showRouteLine = true,
  className = 'h-96 w-full rounded-xl overflow-hidden shadow-sm border border-slate-200',
  interactive = true,
  onSelectLocation,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const layersGroupRef = useRef<L.LayerGroup | null>(null);
  const polylineRef = useRef<L.Polyline | null>(null);

  // Initialize Map
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center,
      zoom,
      zoomControl: interactive,
      dragging: interactive,
      touchZoom: interactive,
      scrollWheelZoom: interactive,
    });

    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
      subdomains: 'abcd',
      maxZoom: 19,
    }).addTo(map);

    if (onSelectLocation) {
      map.on('click', (e) => {
        onSelectLocation(e.latlng.lat, e.latlng.lng);
      });
    }

    layersGroupRef.current = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Update Markers & Polyline
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layersGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    if (polylineRef.current) {
      polylineRef.current.remove();
      polylineRef.current = null;
    }

    const bounds = L.latLngBounds([]);

    markers.forEach((m) => {
      if (!m.lat || !m.lng) return;
      bounds.extend([m.lat, m.lng]);

      let iconHtml = '';
      let iconSize: [number, number] = [40, 40];

      if (m.type === 'driver') {
        iconSize = [48, 48];
        iconHtml = `
          <div class="relative flex items-center justify-center">
            ${
              m.isSharing
                ? '<div class="absolute -inset-2 bg-emerald-500/25 rounded-full animate-ping"></div>'
                : ''
            }
            <div class="relative w-11 h-11 bg-slate-900 text-white rounded-full flex items-center justify-center shadow-lg border-2 border-emerald-400">
              <svg xmlns="http://www.w3.org/2000/svg" class="w-6 h-6 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7h8m-8 4h8m-9 4h10M5 19a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v12z" />
              </svg>
            </div>
            ${
              m.badge
                ? `<span class="absolute -top-1 -right-1 bg-emerald-600 text-[10px] font-bold text-white px-1.5 py-0.5 rounded-full shadow">${m.badge}</span>`
                : ''
            }
          </div>
        `;
      } else if (m.type === 'campus') {
        iconSize = [44, 44];
        iconHtml = `
          <div class="relative flex items-center justify-center">
            <div class="w-10 h-10 bg-indigo-600 text-white rounded-xl flex items-center justify-center shadow-md border-2 border-white">
              <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path d="M12 14l9-5-9-5-9 5 9 5z" />
                <path d="M12 14l6.16-3.422a12.083 12.083 0 01.665 6.479A11.952 11.952 0 0012 20.055a11.952 11.952 0 00-6.824-2.998 12.078 12.078 0 01.665-6.479L12 14z" />
              </svg>
            </div>
          </div>
        `;
      } else if (m.type === 'stop') {
        iconSize = [36, 36];
        iconHtml = `
          <div class="w-8 h-8 bg-blue-600 text-white rounded-full flex items-center justify-center font-bold text-xs shadow-md border-2 border-white">
            ${m.badge || '•'}
          </div>
        `;
      } else {
        // Student pickup
        iconSize = [38, 38];
        iconHtml = `
          <div class="w-9 h-9 bg-rose-500 text-white rounded-full flex items-center justify-center shadow-md border-2 border-white">
            <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </div>
        `;
      }

      const customIcon = L.divIcon({
        html: iconHtml,
        className: 'custom-leaflet-marker',
        iconSize,
        iconAnchor: [iconSize[0] / 2, iconSize[1] / 2],
        popupAnchor: [0, -iconSize[1] / 2],
      });

      const marker = L.marker([m.lat, m.lng], { icon: customIcon }).addTo(group);

      const popupContent = `
        <div class="p-1 font-sans">
          <p class="font-bold text-sm text-slate-900">${m.title}</p>
          ${m.subtitle ? `<p class="text-xs text-slate-600 mt-0.5">${m.subtitle}</p>` : ''}
          ${m.badge ? `<span class="inline-block mt-1 bg-slate-100 text-slate-800 text-[10px] font-semibold px-2 py-0.5 rounded">${m.badge}</span>` : ''}
        </div>
      `;
      marker.bindPopup(popupContent);
    });

    // Draw route polyline if requested and multiple markers exist
    if (showRouteLine && markers.length >= 2) {
      const latLngs = markers.map((m) => [m.lat, m.lng] as [number, number]);
      polylineRef.current = L.polyline(latLngs, {
        color: '#2563eb',
        weight: 4,
        opacity: 0.8,
        dashArray: '8, 8',
      }).addTo(group);
    }

    if (bounds.isValid() && markers.length > 0) {
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
    }
  }, [markers, showRouteLine]);

  return (
    <div className={className}>
      <div ref={mapContainerRef} className="w-full h-full" />
    </div>
  );
};
