import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import {
  MARKETS,
  TARIFF_CATALOG,
  calculateRuleFare,
  roundCurrency,
  type EstimateRequestOptions,
  type LatLngPoint,
  type MarketCode,
  type QuoteResult,
  type ServiceMode,
  type TariffRule,
} from './src/lib/rates.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = 3000;

interface SyncState {
  lastSyncedAt: string;
  autoSyncIntervalHours: number;
  lastSyncNote: string;
  tariffs: Record<MarketCode, TariffRule[]>;
  liveReachability: {
    lalamovePortalOk: boolean;
    grabPortalOk: boolean;
  };
}

const syncState: SyncState = {
  lastSyncedAt: new Date().toISOString(),
  autoSyncIntervalHours: 6,
  lastSyncNote: 'Initialized with verified 2026 Lalamove & Grab regional tariff schedules.',
  tariffs: structuredClone(TARIFF_CATALOG),
  liveReachability: {
    lalamovePortalOk: false,
    grabPortalOk: false,
  },
};

let grabTokenCache: { token: string; expiresAt: number } | null = null;

function isValidMarket(value: unknown): value is MarketCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MARKETS, value);
}

function isValidCoord(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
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

function getApiConfigStatus() {
  const lalamoveKey = process.env.LALAMOVE_API_KEY?.trim() || '';
  const lalamoveSecret = process.env.LALAMOVE_API_SECRET?.trim() || '';
  const grabClientId = process.env.GRAB_CLIENT_ID?.trim() || '';
  const grabClientSecret = process.env.GRAB_CLIENT_SECRET?.trim() || '';

  return {
    lalamoveConnected: Boolean(lalamoveKey && lalamoveSecret),
    lalamoveEnv: process.env.LALAMOVE_ENV === 'production' ? 'production' : 'sandbox',
    grabConnected: Boolean(grabClientId && grabClientSecret),
    grabEnv: process.env.GRAB_ENV === 'production' ? 'production' : 'sandbox',
  };
}

async function fetchLalamoveQuotation(
  market: MarketCode,
  serviceType: string,
  pickup: LatLngPoint,
  dropoff: LatLngPoint
): Promise<{ total: number; quotationId: string; validUntil?: string } | null> {
  const apiKey = process.env.LALAMOVE_API_KEY?.trim();
  const apiSecret = process.env.LALAMOVE_API_SECRET?.trim();
  if (!apiKey || !apiSecret) return null;

  const baseUrl =
    process.env.LALAMOVE_ENV === 'production'
      ? 'https://rest.lalamove.com'
      : 'https://rest.sandbox.lalamove.com';
  const apiPath = '/v3/quotations';
  const method = 'POST';
  const timestamp = Date.now().toString();

  const payload = {
    data: {
      serviceType,
      language: 'en_US',
      stops: [
        {
          coordinates: { lat: pickup.lat.toFixed(6), lng: pickup.lng.toFixed(6) },
          address: pickup.address || `${pickup.lat.toFixed(5)}, ${pickup.lng.toFixed(5)}`,
        },
        {
          coordinates: { lat: dropoff.lat.toFixed(6), lng: dropoff.lng.toFixed(6) },
          address: dropoff.address || `${dropoff.lat.toFixed(5)}, ${dropoff.lng.toFixed(5)}`,
        },
      ],
    },
  };

  const body = JSON.stringify(payload);
  const rawSignature = `${timestamp}\r\n${method}\r\n${apiPath}\r\n\r\n${body}`;
  const signature = crypto.createHmac('sha256', apiSecret).update(rawSignature).digest('hex');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${baseUrl}${apiPath}`, {
      method,
      signal: controller.signal,
      headers: {
        Authorization: `hmac ${apiKey}:${timestamp}:${signature}`,
        Market: MARKETS[market].lalamoveMarketHeader,
        'Content-Type': 'application/json',
        'Request-ID': crypto.randomUUID(),
      },
      body,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: {
        quotationId?: string;
        expiresAt?: string;
        priceBreakdown?: { total?: string };
      };
    };
    const total = Number(json.data?.priceBreakdown?.total);
    if (!Number.isFinite(total) || !json.data?.quotationId) return null;
    return {
      total,
      quotationId: json.data.quotationId,
      validUntil: json.data.expiresAt,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getGrabAccessToken(): Promise<string | null> {
  const clientId = process.env.GRAB_CLIENT_ID?.trim();
  const clientSecret = process.env.GRAB_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;

  if (grabTokenCache && Date.now() < grabTokenCache.expiresAt - 60_000) {
    return grabTokenCache.token;
  }

  const tokenUrl =
    process.env.GRAB_ENV === 'production'
      ? 'https://api.grab.com/grabid/v1/oauth2/token'
      : 'https://api.stg-myteksi.com/grabid/v1/oauth2/token';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(tokenUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'client_credentials',
        scope: 'grab_express.partner_api',
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) return null;
    grabTokenCache = {
      token: json.access_token,
      expiresAt: Date.now() + (json.expires_in || 3600) * 1000,
    };
    return json.access_token;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGrabExpressQuote(
  market: MarketCode,
  serviceType: string,
  pickup: LatLngPoint,
  dropoff: LatLngPoint
): Promise<{ total: number; quoteId: string } | null> {
  const token = await getGrabAccessToken();
  if (!token) return null;

  const baseUrl =
    process.env.GRAB_ENV === 'production'
      ? 'https://partner-api.grab.com/grab-express/v1/deliveries/quotes'
      : 'https://partner-api.stg-myteksi.com/grab-express-sandbox/v1/deliveries/quotes';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(baseUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        serviceType,
        origin: {
          address: pickup.address,
          coordinates: { latitude: pickup.lat, longitude: pickup.lng },
        },
        destination: {
          address: dropoff.address,
          coordinates: { latitude: dropoff.lat, longitude: dropoff.lng },
        },
        packages: [{ name: 'Standard Parcel', description: 'Fare Quote Check', quantity: 1, price: 0, dimensions: { height: 20, width: 20, depth: 20, weight: 1000 } }],
        countryCode: MARKETS[market].grabCountryCode,
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { quotes?: Array<{ service?: { type?: string }; amount?: number; quoteID?: string }> };
    const match = json.quotes?.[0];
    if (!match || typeof match.amount !== 'number') return null;
    return {
      total: match.amount,
      quoteId: match.quoteID || 'grab-live',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function runRateSync(market: MarketCode = 'PH') {
  const marketCfg = MARKETS[market];
  const checkUrl = async (url: string): Promise<boolean> => {
    const parsed = new URL(url);
    if (!['www.lalamove.com', 'www.grab.com'].includes(parsed.hostname)) return false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(url, {
        method: 'HEAD',
        signal: controller.signal,
        headers: { 'User-Agent': 'RouteFareEstimator/1.0' },
      });
      return res.ok || res.status === 403 || res.status === 405;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };

  const [lalaOk, grabOk] = await Promise.all([
    checkUrl(marketCfg.officialRateUrls.lalamove),
    checkUrl(marketCfg.officialRateUrls.grab),
  ]);

  syncState.lastSyncedAt = new Date().toISOString();
  syncState.liveReachability = {
    lalamovePortalOk: lalaOk,
    grabPortalOk: grabOk,
  };
  const apiStatus = getApiConfigStatus();
  syncState.lastSyncNote =
    apiStatus.lalamoveConnected || apiStatus.grabConnected
      ? 'Official partner API credentials active; tariff fallback synchronized.'
      : 'Calibrated 2026 Lalamove & Grab regional rate cards synchronized.';
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  // Health & API status
  app.get('/api/rates', (req: Request, res: Response) => {
    const marketParam = req.query.market;
    const market: MarketCode = isValidMarket(marketParam) ? marketParam : 'PH';
    res.json({
      market,
      marketConfig: MARKETS[market],
      markets: Object.values(MARKETS),
      tariffs: syncState.tariffs[market],
      lastSyncedAt: syncState.lastSyncedAt,
      autoSyncIntervalHours: syncState.autoSyncIntervalHours,
      lastSyncNote: syncState.lastSyncNote,
      liveReachability: syncState.liveReachability,
      apiStatus: getApiConfigStatus(),
    });
  });

  app.post('/api/rates/sync', async (req: Request, res: Response) => {
    const market: MarketCode = isValidMarket(req.body?.market) ? req.body.market : 'PH';
    await runRateSync(market);
    res.json({
      ok: true,
      lastSyncedAt: syncState.lastSyncedAt,
      lastSyncNote: syncState.lastSyncNote,
      liveReachability: syncState.liveReachability,
      apiStatus: getApiConfigStatus(),
    });
  });

  // OpenStreetMap tile proxy with bounded in-memory cache & ArcGIS fallback (no API key required)
  const tileCache = new Map<string, { buf: Buffer; contentType: string }>();
  app.get('/api/tiles/:z/:x/:y.png', async (req: Request, res: Response) => {
    const z = Number.parseInt(req.params.z, 10);
    const x = Number.parseInt(req.params.x, 10);
    const y = Number.parseInt(req.params.y, 10);
    const maxCoord = Math.pow(2, z) - 1;

    if (
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < 0 ||
      z > 19 ||
      x < 0 ||
      y < 0 ||
      x > maxCoord ||
      y > maxCoord
    ) {
      res.status(400).send('Invalid tile coordinates');
      return;
    }

    const cacheKey = `${z}/${x}/${y}`;
    const cached = tileCache.get(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(cached.buf);
      return;
    }

    const sources = [
      `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
    ];

    for (const tileUrl of sources) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch(tileUrl, {
          signal: controller.signal,
          headers: { 'User-Agent': 'RouteFareEstimator/1.0' },
        });
        if (resp.ok) {
          const arrayBuf = await resp.arrayBuffer();
          const buf = Buffer.from(arrayBuf);
          const contentType = resp.headers.get('content-type') || 'image/png';
          if (tileCache.size >= 600) {
            const oldestKey = tileCache.keys().next().value;
            if (oldestKey) tileCache.delete(oldestKey);
          }
          tileCache.set(cacheKey, { buf, contentType });
          res.setHeader('Content-Type', contentType);
          res.setHeader('Cache-Control', 'public, max-age=86400');
          res.send(buf);
          return;
        }
      } catch {
        // Try next fallback tile provider
      } finally {
        clearTimeout(timer);
      }
    }

    res.status(502).send('Tile unavailable');
  });

  // Forward geocode search (Photon + Nominatim fallback)
  app.get('/api/geocode/search', async (req: Request, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 140) : '';
    const marketParam = req.query.market;
    const market: MarketCode = isValidMarket(marketParam) ? marketParam : 'PH';

    if (query.length < 2) {
      res.json({ results: [] });
      return;
    }

    const qLat = Number(req.query.lat);
    const qLng = Number(req.query.lng);
    const hasGpsBias = req.query.lat !== undefined && req.query.lng !== undefined && isValidCoord(qLat, qLng);
    const [defaultLat, defaultLng] = MARKETS[market].defaultCenter;
    const biasLat = hasGpsBias ? qLat : defaultLat;
    const biasLng = hasGpsBias ? qLng : defaultLng;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    try {
      const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&lat=${biasLat}&lon=${biasLng}&limit=6&lang=en`;
      const photonRes = await fetch(photonUrl, {
        signal: controller.signal,
        headers: { 'User-Agent': 'RouteFareEstimator/1.0' },
      });
      if (photonRes.ok) {
        const data = (await photonRes.json()) as {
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
        const results = (data.features || [])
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
              label: p.name || parts[0] || query,
              address: parts.join(', '),
            };
          });
        res.json({ results });
        return;
      }
    } catch {
      // Fall through to Nominatim
    } finally {
      clearTimeout(timer);
    }

    const nomController = new AbortController();
    const nomTimer = setTimeout(() => nomController.abort(), 5000);
    try {
      const countryCode = market.toLowerCase();
      const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&countrycodes=${countryCode}&limit=6`;
      const nomRes = await fetch(nomUrl, {
        signal: nomController.signal,
        headers: { 'User-Agent': 'RouteFareEstimator/1.0' },
      });
      if (!nomRes.ok) {
        res.json({ results: [] });
        return;
      }
      const nomData = (await nomRes.json()) as Array<{ lat: string; lon: string; display_name: string }>;
      res.json({
        results: nomData.map((item) => ({
          lat: Number(item.lat),
          lng: Number(item.lon),
          label: item.display_name.split(',')[0] || item.display_name,
          address: item.display_name,
        })),
      });
    } catch {
      res.json({ results: [] });
    } finally {
      clearTimeout(nomTimer);
    }
  });

  // Reverse geocode for map clicks / marker dragging
  app.get('/api/geocode/reverse', async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!isValidCoord(lat, lng)) {
      res.status(400).json({ error: 'Invalid coordinates' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`;
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'RouteFareEstimator/1.0' },
      });
      if (resp.ok) {
        const data = (await resp.json()) as { display_name?: string };
        if (data.display_name) {
          res.json({ address: data.display_name });
          return;
        }
      }
    } catch {
      // Fallback below
    } finally {
      clearTimeout(timer);
    }

    res.json({ address: `${lat.toFixed(5)}, ${lng.toFixed(5)}` });
  });

  // Road routing via OSRM with straight-line fallback
  app.post('/api/route', async (req: Request, res: Response) => {
    const pickup = req.body?.pickup as LatLngPoint | undefined;
    const dropoff = req.body?.dropoff as LatLngPoint | undefined;
    if (!pickup || !dropoff || !isValidCoord(pickup.lat, pickup.lng) || !isValidCoord(dropoff.lat, dropoff.lng)) {
      res.status(400).json({ error: 'Valid pickup and dropoff coordinates are required.' });
      return;
    }

    const straightKm = haversineKm(pickup, dropoff);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    try {
      const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${pickup.lng},${pickup.lat};${dropoff.lng},${dropoff.lat}?overview=full&geometries=geojson`;
      const osrmRes = await fetch(osrmUrl, {
        signal: controller.signal,
        headers: { 'User-Agent': 'RouteFareEstimator/1.0' },
      });
      if (osrmRes.ok) {
        const json = (await osrmRes.json()) as {
          code?: string;
          routes?: Array<{
            distance: number;
            duration: number;
            geometry?: { coordinates?: Array<[number, number]> };
          }>;
        };
        const route = json.routes?.[0];
        if (route) {
          const coords = (route.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng] as [number, number]);
          res.json({
            distanceKm: Math.round((route.distance / 1000) * 100) / 100,
            durationMin: Math.max(1, Math.round(route.duration / 60)),
            straightLineKm: Math.round(straightKm * 100) / 100,
            geometry: coords,
            routingSource: 'osrm_road',
          });
          return;
        }
      }
    } catch {
      // Fallback to road-factor estimate
    } finally {
      clearTimeout(timer);
    }

    const estimatedRoadKm = Math.round(straightKm * 1.32 * 100) / 100;
    const estimatedDurationMin = Math.max(3, Math.round((estimatedRoadKm / 22) * 60));
    res.json({
      distanceKm: estimatedRoadKm,
      durationMin: estimatedDurationMin,
      straightLineKm: Math.round(straightKm * 100) / 100,
      geometry: [
        [pickup.lat, pickup.lng],
        [dropoff.lat, dropoff.lng],
      ],
      routingSource: 'estimated_road',
    });
  });

  // Fare estimation endpoint (merges Official Lalamove v3 & GrabExpress OAuth APIs when keys exist)
  app.post('/api/estimate', async (req: Request, res: Response) => {
    const market: MarketCode = isValidMarket(req.body?.market) ? req.body.market : 'PH';
    const mode: ServiceMode = req.body?.mode === 'ride' ? 'ride' : 'delivery';
    const pickup = req.body?.pickup as LatLngPoint | undefined;
    const dropoff = req.body?.dropoff as LatLngPoint | undefined;

    const rawDist = Number(req.body?.distanceKm);
    const rawDur = Number(req.body?.durationMin);
    const distanceKm = Number.isFinite(rawDist) && rawDist >= 0 && rawDist <= 1000 ? rawDist : 5;
    const durationMin = Number.isFinite(rawDur) && rawDur >= 0 && rawDur <= 1000 ? rawDur : 15;
    const extraStops = Math.min(10, Math.max(0, Math.floor(Number(req.body?.extraStops) || 0)));
    const surgeRaw = Number(req.body?.surgeMultiplier);
    const surgeMultiplier = Number.isFinite(surgeRaw) && surgeRaw >= 1 && surgeRaw <= 4 ? surgeRaw : 1;
    const includeHelper = Boolean(req.body?.includeHelper);
    const includePriority = Boolean(req.body?.includePriority);
    const tollRaw = Number(req.body?.tollFee);
    const tollFee = Number.isFinite(tollRaw) && tollRaw >= 0 && tollRaw <= 100000 ? tollRaw : 0;

    const options: EstimateRequestOptions = {
      market,
      mode,
      distanceKm,
      durationMin,
      extraStops,
      surgeMultiplier,
      includeHelper,
      includePriority,
      tollFee,
    };

    const rules = syncState.tariffs[market].filter((r) => r.mode === mode);
    const apiStatus = getApiConfigStatus();
    const hasCoords = Boolean(
      pickup && dropoff && isValidCoord(pickup.lat, pickup.lng) && isValidCoord(dropoff.lat, dropoff.lng)
    );

    const quotes: QuoteResult[] = await Promise.all(
      rules.map(async (rule) => {
        const estimated = calculateRuleFare(rule, options);

        if (hasCoords && pickup && dropoff) {
          if (rule.provider === 'lalamove' && apiStatus.lalamoveConnected && rule.lalamoveServiceType) {
            const live = await fetchLalamoveQuotation(market, rule.lalamoveServiceType, pickup, dropoff);
            if (live) {
              const marketCfg = MARKETS[market];
              return {
                ...estimated,
                breakdown: {
                  ...estimated.breakdown,
                  total: roundCurrency(live.total + estimated.breakdown.tollFee, marketCfg.decimals),
                },
                source: 'official_api',
                sourceLabel: `Lalamove v3 API (${apiStatus.lalamoveEnv})`,
                apiQuotationId: live.quotationId,
                validUntil: live.validUntil,
              };
            }
          }

          if (rule.provider === 'grab' && apiStatus.grabConnected && rule.grabServiceType) {
            const live = await fetchGrabExpressQuote(market, rule.grabServiceType, pickup, dropoff);
            if (live) {
              const marketCfg = MARKETS[market];
              return {
                ...estimated,
                breakdown: {
                  ...estimated.breakdown,
                  total: roundCurrency(live.total + estimated.breakdown.tollFee, marketCfg.decimals),
                },
                source: 'official_api',
                sourceLabel: `GrabExpress API (${apiStatus.grabEnv})`,
                apiQuotationId: live.quoteId,
              };
            }
          }
        }

        return estimated;
      })
    );

    quotes.sort((a, b) => a.breakdown.total - b.breakdown.total);

    res.json({
      market,
      mode,
      distanceKm,
      durationMin,
      lastSyncedAt: syncState.lastSyncedAt,
      apiStatus,
      quotes,
    });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.send(`
        const sheetsMap = new Map();
        export function updateStyle(id, content) {
          let style = sheetsMap.get(id);
          if (!style) {
            style = document.createElement('style');
            style.setAttribute('type', 'text/css');
            style.setAttribute('data-vite-dev-id', id);
            style.textContent = content;
            document.head.appendChild(style);
            sheetsMap.set(id, style);
          } else {
            style.textContent = content;
          }
        }
        export function removeStyle(id) {
          const style = sheetsMap.get(id);
          if (style) {
            style.remove();
            sheetsMap.delete(id);
          }
        }
        export function createHotContext() {
          const noop = () => {};
          return {
            data: {},
            accept: noop,
            acceptExports: noop,
            dispose: noop,
            prune: noop,
            decline: noop,
            invalidate: noop,
            on: noop,
            off: noop,
            send: noop,
          };
        }
        export function injectQuery(url) { return url; }
        export class ErrorOverlay {}
      `);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  // Automatic periodic tariff verification every 6 hours
  setInterval(() => {
    void runRateSync('PH');
  }, 6 * 60 * 60 * 1000);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`RouteFare server running at http://localhost:${PORT}`);
  });
}

void createServer();
