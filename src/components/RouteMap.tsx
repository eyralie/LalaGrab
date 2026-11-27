import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { ArrowUpDown, Crosshair, LocateFixed, Navigation, RotateCcw } from 'lucide-react';
import { isBackendAvailable } from '../lib/clientApi';
import type { LatLngPoint, MarketCode } from '../lib/rates';
import { LocationSearchInput } from './LocationSearchInput';

interface RouteMapProps {
  market: MarketCode;
  isDark: boolean;
  center: [number, number];
  pickup: LatLngPoint | null;
  dropoff: LatLngPoint | null;
  gpsLocation: LatLngPoint | null;
  recentLocations: LatLngPoint[];
  routeGeometry: Array<[number, number]>;
  distanceKm: number;
  durationMin: number;
  straightLineKm: number;
  routingSource: 'osrm_road' | 'estimated_road' | null;
  activePinTarget: 'A' | 'B';
  onChangePinTarget: (target: 'A' | 'B') => void;
  onMapPick: (target: 'A' | 'B', lat: number, lng: number) => void;
  onSelectPickup: (point: LatLngPoint) => void;
  onSelectDropoff: (point: LatLngPoint) => void;
  onClearPickup: () => void;
  onClearDropoff: () => void;
  onSwapPoints: () => void;
  onClearPins: () => void;
  onGpsResolved: (point: LatLngPoint) => void;
  onRequestGpsBias: (centerMap?: boolean) => void;
  onClearRecent: () => void;
}

function createPinIcon(label: 'A' | 'B') {
  const bg = label === 'A' ? '#F97316' : '#00B14F';
  const title = label === 'A' ? 'Pickup' : 'Drop-off';
  return L.divIcon({
    className: 'routefare-pin',
    iconSize: [34, 42],
    iconAnchor: [17, 40],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;filter:drop-shadow(0 3px 6px rgba(15,23,42,0.28));" title="${title}">
        <div style="width:30px;height:30px;border-radius:10px;background:${bg};border:2.5px solid #ffffff;color:#ffffff;font-family:'Plus Jakarta Sans',sans-serif;font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center;">
          ${label}
        </div>
        <div style="width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-top:8px solid ${bg};margin-top:-1px;"></div>
      </div>
    `,
  });
}

export const RouteMap: React.FC<RouteMapProps> = ({
  market,
  isDark,
  center,
  pickup,
  dropoff,
  gpsLocation,
  recentLocations,
  routeGeometry,
  distanceKm,
  durationMin,
  straightLineKm,
  routingSource,
  activePinTarget,
  onChangePinTarget,
  onMapPick,
  onSelectPickup,
  onSelectDropoff,
  onClearPickup,
  onClearDropoff,
  onSwapPoints,
  onClearPins,
  onGpsResolved,
  onRequestGpsBias,
  onClearRecent,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markerARef = useRef<L.Marker | null>(null);
  const markerBRef = useRef<L.Marker | null>(null);
  const gpsMarkerRef = useRef<L.CircleMarker | null>(null);
  const polylineRef = useRef<L.Polyline | null>(null);

  const activeTargetRef = useRef(activePinTarget);
  const onMapPickRef = useRef(onMapPick);
  const pendingCenterGpsRef = useRef(false);

  useEffect(() => {
    activeTargetRef.current = activePinTarget;
  }, [activePinTarget]);

  useEffect(() => {
    onMapPickRef.current = onMapPick;
  }, [onMapPick]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center,
      zoom: 13,
      zoomControl: false,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    let disposed = false;
    void isBackendAvailable().then((hasBackend) => {
      if (disposed || !mapRef.current) return;
      const tileUrl = hasBackend
        ? '/api/tiles/{z}/{x}/{y}.png'
        : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
      tileLayerRef.current = L.tileLayer(tileUrl, {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      onMapPickRef.current(activeTargetRef.current, e.latlng.lat, e.latlng.lng);
    });

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(mapContainerRef.current);

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      markerARef.current = null;
      markerBRef.current = null;
      gpsMarkerRef.current = null;
      polylineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (gpsLocation) {
      if (!gpsMarkerRef.current) {
        gpsMarkerRef.current = L.circleMarker([gpsLocation.lat, gpsLocation.lng], {
          radius: 7,
          color: '#FFFFFF',
          weight: 2.5,
          fillColor: '#0284C7',
          fillOpacity: 1,
        })
          .bindTooltip('Your GPS Location')
          .addTo(map);
      } else {
        gpsMarkerRef.current.setLatLng([gpsLocation.lat, gpsLocation.lng]);
      }

      if (pendingCenterGpsRef.current) {
        pendingCenterGpsRef.current = false;
        map.setView([gpsLocation.lat, gpsLocation.lng], 15);
      }
    } else if (gpsMarkerRef.current) {
      gpsMarkerRef.current.remove();
      gpsMarkerRef.current = null;
    }
  }, [gpsLocation]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (pickup) {
      if (!markerARef.current) {
        const m = L.marker([pickup.lat, pickup.lng], {
          icon: createPinIcon('A'),
          draggable: true,
        }).addTo(map);
        m.on('dragend', () => {
          const pos = m.getLatLng();
          onMapPickRef.current('A', pos.lat, pos.lng);
        });
        markerARef.current = m;
      } else {
        markerARef.current.setLatLng([pickup.lat, pickup.lng]);
      }
    } else if (markerARef.current) {
      markerARef.current.remove();
      markerARef.current = null;
    }

    if (dropoff) {
      if (!markerBRef.current) {
        const m = L.marker([dropoff.lat, dropoff.lng], {
          icon: createPinIcon('B'),
          draggable: true,
        }).addTo(map);
        m.on('dragend', () => {
          const pos = m.getLatLng();
          onMapPickRef.current('B', pos.lat, pos.lng);
        });
        markerBRef.current = m;
      } else {
        markerBRef.current.setLatLng([dropoff.lat, dropoff.lng]);
      }
    } else if (markerBRef.current) {
      markerBRef.current.remove();
      markerBRef.current = null;
    }

    if (polylineRef.current) {
      polylineRef.current.remove();
      polylineRef.current = null;
    }

    if (routeGeometry.length >= 2) {
      polylineRef.current = L.polyline(routeGeometry, {
        color: isDark ? '#38BDF8' : '#0F172A',
        weight: 4.5,
        opacity: 0.92,
        lineJoin: 'round',
      }).addTo(map);
    }

    if (pickup && dropoff) {
      const bounds = L.latLngBounds([pickup.lat, pickup.lng], [dropoff.lat, dropoff.lng]);
      map.fitBounds(bounds, { paddingTopLeft: [40, 145], paddingBottomRight: [40, 75], maxZoom: 15 });
    } else if (pickup) {
      map.setView([pickup.lat, pickup.lng], 14);
    } else if (dropoff) {
      map.setView([dropoff.lat, dropoff.lng], 14);
    }
  }, [pickup, dropoff, routeGeometry, isDark]);

  const handleFitRoute = () => {
    const map = mapRef.current;
    if (!map) return;
    if (pickup && dropoff) {
      const bounds = L.latLngBounds([pickup.lat, pickup.lng], [dropoff.lat, dropoff.lng]);
      map.fitBounds(bounds, { paddingTopLeft: [40, 145], paddingBottomRight: [40, 75], maxZoom: 15 });
    } else if (gpsLocation) {
      map.setView([gpsLocation.lat, gpsLocation.lng], 15);
    } else {
      map.setView(center, 13);
    }
  };

  const handleFocusMyGps = () => {
    if (gpsLocation && mapRef.current) {
      mapRef.current.setView([gpsLocation.lat, gpsLocation.lng], 15);
    } else {
      pendingCenterGpsRef.current = true;
    }
    onRequestGpsBias(true);
  };

  return (
    <div className="relative w-full h-[460px] sm:h-[520px] lg:h-full rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
      <div ref={mapContainerRef} className="w-full h-full z-0" />

      {/* Top Map Search & Pin Overlay */}
      <div className="absolute top-3 left-3 right-3 z-10 flex flex-col sm:flex-row items-stretch sm:items-start justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto w-full sm:max-w-md rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-2.5 border border-slate-200 dark:border-slate-700 shadow-md space-y-1.5">
          <LocationSearchInput
            id="map-search-a"
            label="Point A"
            pointBadge="A"
            value={pickup}
            market={market}
            isMapTarget={activePinTarget === 'A'}
            gpsLocation={gpsLocation}
            recentLocations={recentLocations}
            onSelect={(pt) => {
              onSelectPickup(pt);
              if (!dropoff) onChangePinTarget('B');
            }}
            onClear={onClearPickup}
            onActivateMapPin={() => onChangePinTarget('A')}
            onGpsResolved={onGpsResolved}
            onRequestGpsBias={() => onRequestGpsBias(false)}
            onClearRecent={onClearRecent}
            allowGeolocation
            placeholder="Search Point A (GPS-biased)..."
            compact
          />
          <LocationSearchInput
            id="map-search-b"
            label="Point B"
            pointBadge="B"
            value={dropoff}
            market={market}
            isMapTarget={activePinTarget === 'B'}
            gpsLocation={gpsLocation}
            recentLocations={recentLocations}
            onSelect={onSelectDropoff}
            onClear={onClearDropoff}
            onActivateMapPin={() => onChangePinTarget('B')}
            onGpsResolved={onGpsResolved}
            onRequestGpsBias={() => onRequestGpsBias(false)}
            onClearRecent={onClearRecent}
            placeholder="Search Point B (GPS-biased)..."
            compact
          />
          <div className="flex items-center justify-between pt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span>
              Map click sets:{' '}
              <strong className={activePinTarget === 'A' ? 'text-orange-600 dark:text-orange-400' : 'text-emerald-700 dark:text-emerald-400'}>
                Point {activePinTarget}
              </strong>
              {gpsLocation && ' · GPS Ready'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onSwapPoints}
                className="inline-flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <ArrowUpDown className="w-3 h-3" />
                <span>Swap</span>
              </button>
              <button
                type="button"
                onClick={onClearPins}
                className="inline-flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5 shrink-0 self-end sm:self-auto">
          <button
            type="button"
            onClick={handleFocusMyGps}
            title="Center map on my GPS"
            className="min-h-[40px] px-3 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-sm inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Crosshair className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            <span>My GPS</span>
          </button>
          <button
            type="button"
            onClick={handleFitRoute}
            title="Fit route to map"
            className="min-h-[40px] px-3 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-sm inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LocateFixed className="w-3.5 h-3.5" />
            <span>Fit Route</span>
          </button>
        </div>
      </div>

      {/* Bottom Overlay: Route Distance & Duration Readout */}
      {pickup && dropoff && (
        <div className="absolute bottom-3 left-3 right-14 sm:right-auto z-10 pointer-events-auto">
          <div className="inline-flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-4 py-2.5 border border-slate-200 dark:border-slate-700 shadow-sm">
            <div className="flex items-center gap-2">
              <Navigation className="w-4 h-4 text-slate-700 dark:text-slate-300" />
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Road Distance</p>
                <p className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {distanceKm.toFixed(2)} km
                </p>
              </div>
            </div>
            <div className="h-6 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Est. Drive</p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {durationMin} min
              </p>
            </div>
            <div className="hidden sm:block h-6 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
            <div className="hidden sm:block">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Direct Line</p>
              <p className="text-sm font-semibold font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {straightLineKm.toFixed(2)} km
              </p>
            </div>
            {routingSource && (
              <>
                <div className="hidden md:block h-6 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
                <span className="hidden md:inline text-xs text-slate-500 dark:text-slate-400">
                  {routingSource === 'osrm_road' ? 'OSRM Road Routing' : 'Estimated Road Path'}
                </span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
