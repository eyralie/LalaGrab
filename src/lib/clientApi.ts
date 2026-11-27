import {
  MARKETS,
  TARIFF_CATALOG,
  calculateRuleFare,
  type EstimateRequestOptions,
  type LatLngPoint,
  type MarketCode,
  type QuoteResult,
  type ServiceMode,
  type TariffRule,
} from './rates';

export interface SearchLocationResult {
  lat: number;
  lng: number;
  label: string;
  address: string;
}

export interface RouteResponse {
  distanceKm: number;
  durationMin: number;
  straightLineKm: number;
  geometry: Array<[number, number]>;
  routingSource: 'osrm_road' | 'estimated_road';
}

export interface RatesMetadataResponse {
  market: MarketCode;
  tariffs: TariffRule[];
  lastSyncedAt: string;
  autoSyncIntervalHours: number;
  lastSyncNote: string;
  liveReachability: {
    lalamovePortalOk: boolean;
    grabPortalOk: boolean;
  };
  apiStatus: {
    lalamoveConnected: boolean;
    lalamoveEnv: string;
    grabConnected: boolean;
    grabEnv: string;
  };
  staticMode: boolean;
}

let backendAvailablePromise: Promise<boolean> | null = null;

export async function isBackendAvailable(): Promise<boolean> {
  if (backendAvailablePromise) return backendAvailablePromise;
  backendAvailablePromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const res = await fetch('/api/rates?market=PH', { signal: controller.signal });
      clearTimeout(timer);
      const ct = res.headers.get('content-type') || '';
      return res.ok && ct.includes('application/json');
    } catch {
      return false;
    }
  })();
  return backendAvailablePromise;
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * sinDLng * sinDLng;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export async function fetchRatesMetadata(market: MarketCode): Promise<RatesMetadataResponse> {
  const hasBackend = await isBackendAvailable();
  if (hasBackend) {
    try {
      const res = await fetch(`/api/rates?market=${encodeURIComponent(market)}`);
      if (res.ok) {
        const data = (await res.json()) as Omit<RatesMetadataResponse, 'staticMode'>;
        return { ...data, staticMode: false };
      }
    } catch {
      // Fallback below
    }
  }

  return {
    market,
    tariffs: TARIFF_CATALOG[market],
    lastSyncedAt: new Date().toISOString(),
    autoSyncIntervalHours: 6,
    lastSyncNote: 'Static deployment mode · Using calibrated 2026 Lalamove & Grab tariff schedules.',
    liveReachability: { lalamovePortalOk: false, grabPortalOk: false },
    apiStatus: {
      lalamoveConnected: false,
      lalamoveEnv: 'sandbox',
      grabConnected: false,
      grabEnv: 'sandbox',
    },
    staticMode: true,
  };
}

export async function syncRatesMetadata(market: MarketCode): Promise<{
  lastSyncedAt: string;
  lastSyncNote: string;
  liveReachability: { lalamovePortalOk: boolean; grabPortalOk: boolean };
  apiStatus: {
    lalamoveConnected: boolean;
    lalamoveEnv: string;
    grabConnected: boolean;
    grabEnv: string;
  };
}> {
  const hasBackend = await isBackendAvailable();
  if (hasBackend) {
    try {
      const res = await fetch('/api/rates/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market }),
      });
      if (res.ok) {
        return (await res.json()) as {
          lastSyncedAt: string;
          lastSyncNote: string;
          liveReachability: { lalamovePortalOk: boolean; grabPortalOk: boolean };
          apiStatus: {
            lalamoveConnected: boolean;
            lalamoveEnv: string;
            grabConnected: boolean;
            grabEnv: string;
          };
        };
      }
    } catch {
      // Fallback below
    }
  }

  return {
    lastSyncedAt: new Date().toISOString(),
    lastSyncNote: 'Static deployment mode · Calibrated 2026 tariff schedules verified locally.',
    liveReachability: { lalamovePortalOk: false, grabPortalOk: false },
    apiStatus: {
      lalamoveConnected: false,
      lalamoveEnv: 'sandbox',
      grabConnected: false,
      grabEnv: 'sandbox',
    },
  };
}

export async function searchLocations(
  query: string,
  market: MarketCode,
  gpsBias?: { lat: number; lng: number } | null
): Promise<SearchLocationResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const hasBackend = await isBackendAvailable();
  if (hasBackend) {
    try {
      const biasParams =
        gpsBias && Number.isFinite(gpsBias.lat) && Number.isFinite(gpsBias.lng)
          ? `&lat=${encodeURIComponent(gpsBias.lat)}&lng=${encodeURIComponent(gpsBias.lng)}`
          : '';
      const res = await fetch(
        `/api/geocode/search?q=${encodeURIComponent(trimmed)}&market=${encodeURIComponent(market)}${biasParams}`
      );
      if (res.ok) {
        const data = (await res.json()) as { results?: SearchLocationResult[] };
        return data.results || [];
      }
    } catch {
      // Fallback to direct Photon CORS API
    }
  }

  const [defaultLat, defaultLng] = MARKETS[market].defaultCenter;
  const biasLat = gpsBias && Number.isFinite(gpsBias.lat) ? gpsBias.lat : defaultLat;
  const biasLng = gpsBias && Number.isFinite(gpsBias.lng) ? gpsBias.lng : defaultLng;
  try {
    const res = await fetch(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}&lat=${biasLat}&lon=${biasLng}&limit=6&lang=en`
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          name?: string;
          street?: string;
          housenumber?: string;
          district?: string;
          city?: string;
          state?: string;
          country?: string;
        };
      }>;
    };
    return (data.features || [])
      .filter((f) => f.geometry?.coordinates && f.geometry.coordinates.length >= 2)
      .map((f) => {
        const [lng, lat] = f.geometry!.coordinates!;
        const p = f.properties || {};
        const parts = [
          p.name,
          [p.housenumber, p.street].filter(Boolean).join(' '),
          p.district,
          p.city || p.state,
          p.country,
        ].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);
        return {
          lat,
          lng,
          label: p.name || parts[0] || trimmed,
          address: parts.join(', '),
        };
      });
  } catch {
    return [];
  }
}

export async function reverseGeocode(lat: number, lng: number): Promise<string> {
  const hasBackend = await isBackendAvailable();
  if (hasBackend) {
    try {
      const res = await fetch(`/api/geocode/reverse?lat=${lat}&lng=${lng}`);
      if (res.ok) {
        const data = (await res.json()) as { address?: string };
        if (data.address) return data.address;
      }
    } catch {
      // Fallback to direct Photon reverse geocode
    }
  }

  try {
    const res = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}`);
    if (res.ok) {
      const data = (await res.json()) as {
        features?: Array<{
          properties?: {
            name?: string;
            street?: string;
            housenumber?: string;
            district?: string;
            city?: string;
            country?: string;
          };
        }>;
      };
      const p = data.features?.[0]?.properties;
      if (p) {
        const parts = [
          p.name,
          [p.housenumber, p.street].filter(Boolean).join(' '),
          p.district,
          p.city,
          p.country,
        ].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);
        if (parts.length > 0) return parts.join(', ');
      }
    }
  } catch {
    // Coordinate fallback
  }

  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export async function computeRoute(
  pickup: LatLngPoint,
  dropoff: LatLngPoint
): Promise<RouteResponse> {
  const hasBackend = await isBackendAvailable();
  if (hasBackend) {
    try {
      const res = await fetch('/api/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pickup, dropoff }),
      });
      if (res.ok) {
        return (await res.json()) as RouteResponse;
      }
    } catch {
      // Fallback to direct OSRM
    }
  }

  const straightKm = haversineKm(pickup, dropoff);
  try {
    const res = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${pickup.lng},${pickup.lat};${dropoff.lng},${dropoff.lat}?overview=full&geometries=geojson`
    );
    if (res.ok) {
      const json = (await res.json()) as {
        routes?: Array<{
          distance: number;
          duration: number;
          geometry?: { coordinates?: Array<[number, number]> };
        }>;
      };
      const route = json.routes?.[0];
      if (route) {
        return {
          distanceKm: Math.round((route.distance / 1000) * 100) / 100,
          durationMin: Math.max(1, Math.round(route.duration / 60)),
          straightLineKm: Math.round(straightKm * 100) / 100,
          geometry: (route.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng]),
          routingSource: 'osrm_road',
        };
      }
    }
  } catch {
    // Fallback to road factor
  }

  const estimatedRoadKm = Math.round(straightKm * 1.32 * 100) / 100;
  const estimatedDurationMin = Math.max(3, Math.round((estimatedRoadKm / 22) * 60));
  return {
    distanceKm: estimatedRoadKm,
    durationMin: estimatedDurationMin,
    straightLineKm: Math.round(straightKm * 100) / 100,
    geometry: [
      [pickup.lat, pickup.lng],
      [dropoff.lat, dropoff.lng],
    ],
    routingSource: 'estimated_road',
  };
}

export async function estimateFares(params: {
  market: MarketCode;
  mode: ServiceMode;
  pickup: LatLngPoint;
  dropoff: LatLngPoint;
  distanceKm: number;
  durationMin: number;
  extraStops: number;
  surgeMultiplier: number;
  includeHelper: boolean;
  includePriority: boolean;
  tollFee: number;
}): Promise<{
  quotes: QuoteResult[];
  lastSyncedAt: string;
  apiStatus: {
    lalamoveConnected: boolean;
    lalamoveEnv: string;
    grabConnected: boolean;
    grabEnv: string;
  };
}> {
  const hasBackend = await isBackendAvailable();
  if (hasBackend) {
    try {
      const res = await fetch('/api/estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      if (res.ok) {
        return (await res.json()) as {
          quotes: QuoteResult[];
          lastSyncedAt: string;
          apiStatus: {
            lalamoveConnected: boolean;
            lalamoveEnv: string;
            grabConnected: boolean;
            grabEnv: string;
          };
        };
      }
    } catch {
      // Fallback to client-side calculation
    }
  }

  const options: EstimateRequestOptions = {
    market: params.market,
    mode: params.mode,
    distanceKm: params.distanceKm,
    durationMin: params.durationMin,
    extraStops: params.extraStops,
    surgeMultiplier: params.surgeMultiplier,
    includeHelper: params.includeHelper,
    includePriority: params.includePriority,
    tollFee: params.tollFee,
  };

  const quotes = TARIFF_CATALOG[params.market]
    .filter((r) => r.mode === params.mode)
    .map((rule) => calculateRuleFare(rule, options))
    .sort((a, b) => a.breakdown.total - b.breakdown.total);

  return {
    quotes,
    lastSyncedAt: new Date().toISOString(),
    apiStatus: {
      lalamoveConnected: false,
      lalamoveEnv: 'sandbox',
      grabConnected: false,
      grabEnv: 'sandbox',
    },
  };
}

const CURRENT_SESSION_KEY = 'routefare_current_session_v1';
const RECENT_LOCATIONS_KEY = 'routefare_recent_locations_v1';

export interface PersistedSessionState {
  market: MarketCode;
  mode: ServiceMode;
  pickup: LatLngPoint | null;
  dropoff: LatLngPoint | null;
  gpsLocation: LatLngPoint | null;
  updatedAt: string;
}

export function saveCurrentSessionToStorage(state: Omit<PersistedSessionState, 'updatedAt'>): void {
  try {
    const payload: PersistedSessionState = {
      ...state,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(CURRENT_SESSION_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCurrentSessionFromStorage(): PersistedSessionState | null {
  try {
    const raw = localStorage.getItem(CURRENT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedSessionState>;
    if (!parsed.market || !Object.prototype.hasOwnProperty.call(MARKETS, parsed.market)) {
      return null;
    }
    return {
      market: parsed.market,
      mode: parsed.mode === 'ride' ? 'ride' : 'delivery',
      pickup: parsed.pickup || null,
      dropoff: parsed.dropoff || null,
      gpsLocation: parsed.gpsLocation || null,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function loadRecentSearchLocations(): LatLngPoint[] {
  try {
    const raw = localStorage.getItem(RECENT_LOCATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LatLngPoint[]).slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function addRecentSearchLocation(point: LatLngPoint): LatLngPoint[] {
  const existing = loadRecentSearchLocations();
  const filtered = existing.filter(
    (item) =>
      Math.abs(item.lat - point.lat) > 0.0004 ||
      Math.abs(item.lng - point.lng) > 0.0004
  );
  const next = [point, ...filtered].slice(0, 8);
  try {
    localStorage.setItem(RECENT_LOCATIONS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function clearRecentSearchLocations(): void {
  try {
    localStorage.removeItem(RECENT_LOCATIONS_KEY);
  } catch {
    // Ignore
  }
}

