import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Bookmark,
  Calculator,
  ChevronDown,
  ChevronUp,
  Cpu,
  Layers,
  Loader2,
  MapPin,
  Moon,
  Package,
  RefreshCw,
  Sun,
  Trash2,
} from 'lucide-react';
import { ApiIntegrationPanel } from './components/ApiIntegrationPanel';
import { LocationSearchInput } from './components/LocationSearchInput';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { RateCardTable } from './components/RateCardTable';
import { RouteMap } from './components/RouteMap';
import {
  addRecentSearchLocation,
  clearRecentSearchLocations,
  computeRoute,
  estimateFares,
  fetchRatesMetadata,
  loadCurrentSessionFromStorage,
  loadRecentSearchLocations,
  reverseGeocode,
  saveCurrentSessionToStorage,
  syncRatesMetadata,
} from './lib/clientApi';
import {
  MARKETS,
  TARIFF_CATALOG,
  formatMoney,
  type LatLngPoint,
  type MarketCode,
  type ProviderCode,
  type QuoteResult,
  type ServiceMode,
  type TariffRule,
} from './lib/rates';

type ActiveTab = 'calculator' | 'rates' | 'api' | 'saved';

interface SavedRoute {
  id: string;
  market: MarketCode;
  mode: ServiceMode;
  pickup: LatLngPoint;
  dropoff: LatLngPoint;
  distanceKm: number;
  durationMin: number;
  bestLalamoveTotal?: number;
  bestGrabTotal?: number;
  savedAt: string;
}

const SAVED_ROUTES_KEY = 'routefare_saved_routes_v1';
const THEME_KEY = 'routefare_theme';

export default function App() {
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark');
    }
    return false;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [isDark]);

  const [initialSession] = useState(() => loadCurrentSessionFromStorage());
  const [activeTab, setActiveTab] = useState<ActiveTab>('calculator');
  const [market, setMarket] = useState<MarketCode>(() => initialSession?.market ?? 'PH');
  const [mode, setMode] = useState<ServiceMode>(() => initialSession?.mode ?? 'delivery');

  const marketConfig = MARKETS[market];

  const [pickup, setPickup] = useState<LatLngPoint | null>(() =>
    initialSession ? initialSession.pickup : MARKETS.PH.samplePickup
  );
  const [dropoff, setDropoff] = useState<LatLngPoint | null>(() =>
    initialSession ? initialSession.dropoff : MARKETS.PH.sampleDropoff
  );
  const [gpsLocation, setGpsLocation] = useState<LatLngPoint | null>(() => initialSession?.gpsLocation ?? null);
  const [recentLocations, setRecentLocations] = useState<LatLngPoint[]>(() => loadRecentSearchLocations());
  const [activePinTarget, setActivePinTarget] = useState<'A' | 'B'>(() =>
    initialSession && !initialSession.dropoff ? 'B' : 'A'
  );
  const gpsLookupInFlightRef = useRef<boolean>(false);
  const gpsAutoPromptedRef = useRef<boolean>(false);

  const [distanceKm, setDistanceKm] = useState<number>(3.8);
  const [durationMin, setDurationMin] = useState<number>(14);
  const [straightLineKm, setStraightLineKm] = useState<number>(2.9);
  const [routeGeometry, setRouteGeometry] = useState<Array<[number, number]>>([]);
  const [routingSource, setRoutingSource] = useState<'osrm_road' | 'estimated_road' | null>(null);
  const [isRouting, setIsRouting] = useState<boolean>(false);

  // Trip modifiers
  const [surgeMultiplier, setSurgeMultiplier] = useState<number>(1);
  const [extraStops, setExtraStops] = useState<number>(0);
  const [includeHelper, setIncludeHelper] = useState<boolean>(false);
  const [includePriority, setIncludePriority] = useState<boolean>(false);
  const [tollFee, setTollFee] = useState<number>(0);
  const [providerFilter, setProviderFilter] = useState<'all' | ProviderCode>('all');
  const [expandedQuoteId, setExpandedQuoteId] = useState<string | null>(null);
  const [showOptions, setShowOptions] = useState<boolean>(false);

  // Quotes & tariff state
  const [quotes, setQuotes] = useState<QuoteResult[]>([]);
  const [isEstimating, setIsEstimating] = useState<boolean>(false);
  const [estimateError, setEstimateError] = useState<string | null>(null);

  const [tariffs, setTariffs] = useState<TariffRule[]>(TARIFF_CATALOG.PH);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>(new Date().toISOString());
  const [lastSyncNote, setLastSyncNote] = useState<string>(
    'Calibrated 2026 Lalamove & Grab regional rate cards synchronized.'
  );
  const [autoSyncIntervalHours, setAutoSyncIntervalHours] = useState<number>(6);
  const [staticMode, setStaticMode] = useState<boolean>(false);
  const [liveReachability, setLiveReachability] = useState({
    lalamovePortalOk: false,
    grabPortalOk: false,
  });
  const [apiStatus, setApiStatus] = useState({
    lalamoveConnected: false,
    lalamoveEnv: 'sandbox',
    grabConnected: false,
    grabEnv: 'sandbox',
  });
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_ROUTES_KEY);
      return raw ? (JSON.parse(raw) as SavedRoute[]) : [];
    } catch {
      return [];
    }
  });
  const [justSaved, setJustSaved] = useState<boolean>(false);

  // Load market tariff metadata (Express backend or static GitHub Pages fallback)
  const loadRatesMeta = useCallback(async (targetMarket: MarketCode) => {
    const data = await fetchRatesMetadata(targetMarket);
    setTariffs(data.tariffs);
    setLastSyncedAt(data.lastSyncedAt);
    setAutoSyncIntervalHours(data.autoSyncIntervalHours);
    setLastSyncNote(data.lastSyncNote);
    setLiveReachability(data.liveReachability);
    setApiStatus(data.apiStatus);
    setStaticMode(data.staticMode);
  }, []);

  useEffect(() => {
    void loadRatesMeta(market);
  }, [market, loadRatesMeta]);

  // Persist current route, mode, market, and GPS state in browser localStorage
  useEffect(() => {
    saveCurrentSessionToStorage({
      market,
      mode,
      pickup,
      dropoff,
      gpsLocation,
    });
  }, [market, mode, pickup, dropoff, gpsLocation]);

  // Recalculate road route whenever pickup & dropoff change
  useEffect(() => {
    if (!pickup || !dropoff) {
      setRouteGeometry([]);
      setRoutingSource(null);
      return;
    }

    let cancelled = false;
    const run = async () => {
      setIsRouting(true);
      try {
        const data = await computeRoute(pickup, dropoff);
        if (!cancelled) {
          setDistanceKm(data.distanceKm);
          setDurationMin(data.durationMin);
          setStraightLineKm(data.straightLineKm);
          setRouteGeometry(data.geometry || []);
          setRoutingSource(data.routingSource);
        }
      } finally {
        if (!cancelled) setIsRouting(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [pickup?.lat, pickup?.lng, dropoff?.lat, dropoff?.lng]);

  // Fetch fare estimates whenever route or modifiers change
  useEffect(() => {
    if (!pickup || !dropoff) {
      setQuotes([]);
      return;
    }

    let cancelled = false;
    const fetchEstimate = async () => {
      setIsEstimating(true);
      setEstimateError(null);
      try {
        const data = await estimateFares({
          market,
          mode,
          pickup,
          dropoff,
          distanceKm,
          durationMin,
          extraStops,
          surgeMultiplier,
          includeHelper: mode === 'delivery' && includeHelper,
          includePriority,
          tollFee,
        });
        if (!cancelled) {
          setQuotes(data.quotes);
          setLastSyncedAt(data.lastSyncedAt);
          setApiStatus(data.apiStatus);
        }
      } catch {
        if (!cancelled) {
          setEstimateError('Unable to calculate fares. Please check your inputs.');
        }
      } finally {
        if (!cancelled) setIsEstimating(false);
      }
    };

    void fetchEstimate();
    return () => {
      cancelled = true;
    };
  }, [
    market,
    mode,
    pickup,
    dropoff,
    distanceKm,
    durationMin,
    extraStops,
    surgeMultiplier,
    includeHelper,
    includePriority,
    tollFee,
  ]);

  const handleMarketChange = (nextMarket: MarketCode) => {
    setMarket(nextMarket);
    const cfg = MARKETS[nextMarket];
    setPickup(cfg.samplePickup);
    setDropoff(cfg.sampleDropoff);
    setTollFee(0);
  };

  const recordRecentLocation = useCallback((point: LatLngPoint) => {
    setRecentLocations(addRecentSearchLocation(point));
  }, []);

  const handleSelectPickupPoint = useCallback(
    (point: LatLngPoint) => {
      setPickup(point);
      recordRecentLocation(point);
      if (!dropoff) setActivePinTarget('B');
    },
    [dropoff, recordRecentLocation]
  );

  const handleSelectDropoffPoint = useCallback(
    (point: LatLngPoint) => {
      setDropoff(point);
      recordRecentLocation(point);
    },
    [recordRecentLocation]
  );

  const handleGpsResolved = useCallback(
    (point: LatLngPoint) => {
      setGpsLocation(point);
      recordRecentLocation(point);
    },
    [recordRecentLocation]
  );

  const handleRequestGpsBias = useCallback(
    (centerMap = false) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) return;
      if (gpsLookupInFlightRef.current) return;
      if (!centerMap && (gpsLocation || gpsAutoPromptedRef.current)) return;

      if (!centerMap) {
        gpsAutoPromptedRef.current = true;
      }
      gpsLookupInFlightRef.current = true;
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          let address = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
          try {
            address = await reverseGeocode(lat, lng);
          } finally {
            gpsLookupInFlightRef.current = false;
            const resolved: LatLngPoint = { lat, lng, address };
            setGpsLocation(resolved);
            if (centerMap && !pickup) {
              setPickup(resolved);
              recordRecentLocation(resolved);
            }
          }
        },
        () => {
          gpsLookupInFlightRef.current = false;
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
      );
    },
    [gpsLocation, pickup, recordRecentLocation]
  );

  const handleClearRecent = useCallback(() => {
    clearRecentSearchLocations();
    setRecentLocations([]);
  }, []);

  const handleMapPick = useCallback(
    async (target: 'A' | 'B', lat: number, lng: number) => {
      const fallbackAddress = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      const immediatePoint: LatLngPoint = { lat, lng, address: fallbackAddress };

      if (target === 'A') {
        setPickup(immediatePoint);
        if (!dropoff) setActivePinTarget('B');
      } else {
        setDropoff(immediatePoint);
      }

      const address = await reverseGeocode(lat, lng);
      const resolved: LatLngPoint = { lat, lng, address };
      if (target === 'A') {
        setPickup(resolved);
      } else {
        setDropoff(resolved);
      }
      recordRecentLocation(resolved);
    },
    [dropoff, recordRecentLocation]
  );

  const handleSwapPoints = () => {
    const prevA = pickup;
    const prevB = dropoff;
    setPickup(prevB);
    setDropoff(prevA);
  };

  const handleClearPins = () => {
    setPickup(null);
    setDropoff(null);
    setRouteGeometry([]);
    setQuotes([]);
    setActivePinTarget('A');
  };

  const handleSyncRates = async () => {
    setIsSyncing(true);
    try {
      const data = await syncRatesMetadata(market);
      setLastSyncedAt(data.lastSyncedAt);
      setLastSyncNote(data.lastSyncNote);
      setLiveReachability(data.liveReachability);
      setApiStatus(data.apiStatus);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSaveRoute = () => {
    if (!pickup || !dropoff) return;
    const bestLala = quotes.find((q) => q.provider === 'lalamove')?.breakdown.total;
    const bestGrab = quotes.find((q) => q.provider === 'grab')?.breakdown.total;

    const entry: SavedRoute = {
      id: `${Date.now()}`,
      market,
      mode,
      pickup,
      dropoff,
      distanceKm,
      durationMin,
      bestLalamoveTotal: bestLala,
      bestGrabTotal: bestGrab,
      savedAt: new Date().toISOString(),
    };
    const next = [entry, ...savedRoutes].slice(0, 20);
    setSavedRoutes(next);
    try {
      localStorage.setItem(SAVED_ROUTES_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 1800);
  };

  const handleLoadSavedRoute = (route: SavedRoute) => {
    setMarket(route.market);
    setMode(route.mode);
    setPickup(route.pickup);
    setDropoff(route.dropoff);
    setActiveTab('calculator');
  };

  const handleDeleteSavedRoute = (id: string) => {
    const next = savedRoutes.filter((r) => r.id !== id);
    setSavedRoutes(next);
    try {
      localStorage.setItem(SAVED_ROUTES_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  };

  const filteredQuotes = useMemo(() => {
    if (providerFilter === 'all') return quotes;
    return quotes.filter((q) => q.provider === providerFilter);
  }, [quotes, providerFilter]);

  const lowestLalamove = useMemo(
    () => quotes.find((q) => q.provider === 'lalamove'),
    [quotes]
  );
  const lowestGrab = useMemo(
    () => quotes.find((q) => q.provider === 'grab'),
    [quotes]
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-16 md:pb-0 transition-colors">
      {/* Top Bar Contract: Zone 1 (Wordmark) — Zone 2 (4 single-line links) — Zone 3 (Actions) */}
      <header className="sticky top-0 z-30 h-16 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
        <a
          href="#calculator"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('calculator');
          }}
          className="font-display text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
        >
          RouteFare
        </a>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-400">
          <button
            type="button"
            onClick={() => setActiveTab('calculator')}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'calculator'
                ? 'border-slate-900 dark:border-slate-100 text-slate-900 dark:text-white font-semibold'
                : 'border-transparent hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Calculator
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('rates')}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'rates'
                ? 'border-slate-900 dark:border-slate-100 text-slate-900 dark:text-white font-semibold'
                : 'border-transparent hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Compare Rates
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('api')}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'api'
                ? 'border-slate-900 dark:border-slate-100 text-slate-900 dark:text-white font-semibold'
                : 'border-transparent hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            API &amp; Sync
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('saved')}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'saved'
                ? 'border-slate-900 dark:border-slate-100 text-slate-900 dark:text-white font-semibold'
                : 'border-transparent hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Saved Routes ({savedRoutes.length})
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIsDark((d) => !d)}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={isDark ? 'Light mode' : 'Dark mode'}
            className="min-h-[40px] min-w-[40px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
            <span className="hidden lg:inline">{isDark ? 'Light' : 'Dark'}</span>
          </button>
          <PWAInstallButton />
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {activeTab === 'calculator' && (
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 sm:py-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Interactive Map Pane */}
              <div className="order-1 lg:order-2 lg:col-span-7 lg:sticky lg:top-20 lg:h-[calc(100vh-6.5rem)]">
                <RouteMap
                  market={market}
                  isDark={isDark}
                  center={marketConfig.defaultCenter}
                  pickup={pickup}
                  dropoff={dropoff}
                  gpsLocation={gpsLocation}
                  recentLocations={recentLocations}
                  routeGeometry={routeGeometry}
                  distanceKm={distanceKm}
                  durationMin={durationMin}
                  straightLineKm={straightLineKm}
                  routingSource={routingSource}
                  activePinTarget={activePinTarget}
                  onChangePinTarget={setActivePinTarget}
                  onMapPick={handleMapPick}
                  onSelectPickup={handleSelectPickupPoint}
                  onSelectDropoff={handleSelectDropoffPoint}
                  onClearPickup={() => setPickup(null)}
                  onClearDropoff={() => setDropoff(null)}
                  onSwapPoints={handleSwapPoints}
                  onClearPins={handleClearPins}
                  onGpsResolved={handleGpsResolved}
                  onRequestGpsBias={handleRequestGpsBias}
                  onClearRecent={handleClearRecent}
                />
              </div>

              {/* Controls & Fare Comparison Pane */}
              <div className="order-2 lg:order-1 lg:col-span-5 space-y-5">
                <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
                        Lalamove &amp; Grab Fare Estimator
                      </h1>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Tap map pins or search Point A &amp; Point B
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <label htmlFor="market-select" className="sr-only">
                        Select Region
                      </label>
                      <select
                        id="market-select"
                        value={market}
                        onChange={(e) => handleMarketChange(e.target.value as MarketCode)}
                        className="min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:border-slate-900 dark:focus:border-slate-400 focus:outline-none cursor-pointer"
                      >
                        {Object.values(MARKETS).map((m) => (
                          <option key={m.code} value={m.code}>
                            {m.code} · {m.name} ({m.currency})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Mode Switcher */}
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setMode('delivery')}
                      className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        mode === 'delivery'
                          ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Parcel &amp; Cargo Delivery
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('ride')}
                      className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        mode === 'ride'
                          ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      GrabCar Passenger Ride
                    </button>
                  </div>

                  {/* Point A & Point B Inputs */}
                  <div className="space-y-3 relative">
                    <LocationSearchInput
                      id="point-a-input"
                      label="Point A (Pickup)"
                      pointBadge="A"
                      value={pickup}
                      market={market}
                      isMapTarget={activePinTarget === 'A'}
                      gpsLocation={gpsLocation}
                      recentLocations={recentLocations}
                      onSelect={handleSelectPickupPoint}
                      onClear={() => setPickup(null)}
                      onActivateMapPin={() => setActivePinTarget('A')}
                      onGpsResolved={handleGpsResolved}
                      onRequestGpsBias={() => handleRequestGpsBias(false)}
                      onClearRecent={handleClearRecent}
                      allowGeolocation
                      placeholder="Type pickup street, mall, or building..."
                    />

                    <div className="flex items-center justify-end">
                      <button
                        type="button"
                        onClick={handleSwapPoints}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <ArrowUpDown className="w-3.5 h-3.5" />
                        <span>Swap A / B</span>
                      </button>
                    </div>

                    <LocationSearchInput
                      id="point-b-input"
                      label="Point B (Drop-off)"
                      pointBadge="B"
                      value={dropoff}
                      market={market}
                      isMapTarget={activePinTarget === 'B'}
                      gpsLocation={gpsLocation}
                      recentLocations={recentLocations}
                      onSelect={handleSelectDropoffPoint}
                      onClear={() => setDropoff(null)}
                      onActivateMapPin={() => setActivePinTarget('B')}
                      onGpsResolved={handleGpsResolved}
                      onRequestGpsBias={() => handleRequestGpsBias(false)}
                      onClearRecent={handleClearRecent}
                      placeholder="Type destination street, mall, or city..."
                    />
                  </div>

                  {/* Collapsible Trip Options */}
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setShowOptions((v) => !v)}
                      className="w-full flex items-center justify-between py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      <span>
                        Trip Modifiers · {surgeMultiplier.toFixed(2)}x surge
                        {extraStops > 0 ? ` · +${extraStops} stop${extraStops > 1 ? 's' : ''}` : ''}
                        {tollFee > 0 ? ` · +${formatMoney(tollFee, marketConfig.symbol, marketConfig.decimals)} toll` : ''}
                      </span>
                      {showOptions ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>

                    {showOptions && (
                      <div className="mt-3 space-y-3 pt-2">
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label htmlFor="surge-select" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Demand / Weather Surge
                            </label>
                            <select
                              id="surge-select"
                              value={surgeMultiplier}
                              onChange={(e) => setSurgeMultiplier(Number(e.target.value))}
                              className="w-full min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200"
                            >
                              <option value={1}>1.00× Standard</option>
                              <option value={1.2}>1.20× Moderate Traffic</option>
                              <option value={1.5}>1.50× Peak Rush Hour</option>
                              <option value={1.8}>1.80× Heavy Rain / High Demand</option>
                              <option value={2.2}>2.20× Extreme Surge</option>
                            </select>
                          </div>

                          <div>
                            <label htmlFor="toll-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Tolls / Parking ({marketConfig.currency})
                            </label>
                            <input
                              id="toll-input"
                              type="number"
                              min={0}
                              step={marketConfig.decimals === 0 ? 5 : 0.5}
                              value={tollFee}
                              onChange={(e) => setTollFee(Math.max(0, Number(e.target.value) || 0))}
                              className="w-full min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Extra Stops</span>
                            <div className="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden">
                              <button
                                type="button"
                                onClick={() => setExtraStops((s) => Math.max(0, s - 1))}
                                className="min-h-[36px] min-w-[36px] text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                -
                              </button>
                              <span className="px-3 text-xs font-mono tabular-nums font-semibold">
                                {extraStops}
                              </span>
                              <button
                                type="button"
                                onClick={() => setExtraStops((s) => Math.min(5, s + 1))}
                                className="min-h-[36px] min-w-[36px] text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                +
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
                            {mode === 'delivery' && (
                              <label className="inline-flex items-center gap-1.5 cursor-pointer min-h-[36px]">
                                <input
                                  type="checkbox"
                                  checked={includeHelper}
                                  onChange={(e) => setIncludeHelper(e.target.checked)}
                                  className="rounded border-slate-300 dark:border-slate-600 text-slate-900"
                                />
                                <span>Helper / Loading</span>
                              </label>
                            )}
                            <label className="inline-flex items-center gap-1.5 cursor-pointer min-h-[36px]">
                              <input
                                type="checkbox"
                                checked={includePriority}
                                onChange={(e) => setIncludePriority(e.target.checked)}
                                className="rounded border-slate-300 dark:border-slate-600 text-slate-900"
                              />
                              <span>Priority</span>
                            </label>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </section>

                {/* Head-to-Head Summary Strip */}
                {pickup && dropoff && quotes.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-5">
                      {lowestLalamove && (
                        <div>
                          <p className="text-[11px] font-semibold text-orange-600 dark:text-orange-400">
                            Lalamove Starts At
                          </p>
                          <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {formatMoney(
                              lowestLalamove.breakdown.total,
                              lowestLalamove.symbol,
                              lowestLalamove.decimals
                            )}
                          </p>
                        </div>
                      )}
                      {lowestLalamove && lowestGrab && (
                        <div className="h-8 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
                      )}
                      {lowestGrab && (
                        <div>
                          <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            Grab Starts At
                          </p>
                          <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {formatMoney(
                              lowestGrab.breakdown.total,
                              lowestGrab.symbol,
                              lowestGrab.decimals
                            )}
                          </p>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleSaveRoute}
                      className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Bookmark className="w-3.5 h-3.5" />
                      <span>{justSaved ? 'Saved' : 'Save Route'}</span>
                    </button>
                  </section>
                )}

                {/* Fare Results List */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        Calculated Fares
                      </h2>
                      {(isRouting || isEstimating) && (
                        <Loader2 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 animate-spin" />
                      )}
                    </div>

                    <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                      <button
                        type="button"
                        onClick={() => setProviderFilter('all')}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                          providerFilter === 'all'
                            ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => setProviderFilter('lalamove')}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                          providerFilter === 'lalamove'
                            ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Lalamove
                      </button>
                      <button
                        type="button"
                        onClick={() => setProviderFilter('grab')}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                          providerFilter === 'grab'
                            ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Grab
                      </button>
                    </div>
                  </div>

                  {estimateError && (
                    <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300">
                      {estimateError}
                    </div>
                  )}

                  {!pickup || !dropoff ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center space-y-2">
                      <MapPin className="w-6 h-6 text-slate-400 mx-auto" />
                      <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                        Select Point A and Point B
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                        Click directly on the map or search addresses above to calculate real-time road distance and fares.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {filteredQuotes.map((quote, index) => {
                        const isExpanded = expandedQuoteId === quote.id;
                        const isBest = index === 0;
                        return (
                          <div
                            key={quote.id}
                            className={`rounded-2xl border bg-white dark:bg-slate-900 transition-colors ${
                              isBest
                                ? 'border-slate-900 dark:border-slate-300'
                                : 'border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setExpandedQuoteId(isExpanded ? null : quote.id)}
                              className="w-full text-left p-4 flex items-center justify-between gap-4 cursor-pointer min-h-[72px]"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`text-xs font-bold ${
                                      quote.provider === 'lalamove'
                                        ? 'text-orange-600 dark:text-orange-400'
                                        : 'text-emerald-700 dark:text-emerald-400'
                                    }`}
                                  >
                                    {quote.provider === 'lalamove' ? 'LALAMOVE' : 'GRAB'}
                                  </span>
                                  {isBest && (
                                    <>
                                      <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                        Lowest Fare
                                      </span>
                                    </>
                                  )}
                                  {quote.source === 'official_api' && (
                                    <>
                                      <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                        Live API
                                      </span>
                                    </>
                                  )}
                                </div>
                                <p className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                                  {quote.name}
                                </p>
                                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                                  {quote.maxWeightKg ? `Up to ${quote.maxWeightKg.toLocaleString()} kg · ` : ''}
                                  ~{quote.etaMinutes} min · {quote.sourceLabel}
                                </p>
                              </div>

                              <div className="text-right shrink-0">
                                <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                  {formatMoney(quote.breakdown.total, quote.symbol, quote.decimals)}
                                </p>
                                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 inline-flex items-center gap-0.5">
                                  {isExpanded ? 'Hide details' : 'Breakdown'}
                                  {isExpanded ? (
                                    <ChevronUp className="w-3 h-3" />
                                  ) : (
                                    <ChevronDown className="w-3 h-3" />
                                  )}
                                </span>
                              </div>
                            </button>

                            {isExpanded && (
                              <div className="px-4 pb-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs space-y-1.5 text-slate-600 dark:text-slate-400">
                                <div className="flex justify-between">
                                  <span>Base Fare</span>
                                  <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                    {formatMoney(quote.breakdown.baseFare, quote.symbol, quote.decimals)}
                                  </span>
                                </div>
                                <div className="flex justify-between">
                                  <span>Distance Charge ({distanceKm.toFixed(2)} km total)</span>
                                  <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                    {formatMoney(quote.breakdown.distanceCharge, quote.symbol, quote.decimals)}
                                  </span>
                                </div>
                                {quote.breakdown.timeCharge > 0 && (
                                  <div className="flex justify-between">
                                    <span>Time Charge ({durationMin} min)</span>
                                    <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                      {formatMoney(quote.breakdown.timeCharge, quote.symbol, quote.decimals)}
                                    </span>
                                  </div>
                                )}
                                {quote.breakdown.platformFee > 0 && (
                                  <div className="flex justify-between">
                                    <span>Platform / Booking Fee</span>
                                    <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                      {formatMoney(quote.breakdown.platformFee, quote.symbol, quote.decimals)}
                                    </span>
                                  </div>
                                )}
                                {quote.breakdown.extraStopsFee > 0 && (
                                  <div className="flex justify-between">
                                    <span>Extra Stops ({extraStops})</span>
                                    <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                      {formatMoney(quote.breakdown.extraStopsFee, quote.symbol, quote.decimals)}
                                    </span>
                                  </div>
                                )}
                                {quote.breakdown.addOnsFee > 0 && (
                                  <div className="flex justify-between">
                                    <span>Helper / Priority Add-ons</span>
                                    <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                      {formatMoney(quote.breakdown.addOnsFee, quote.symbol, quote.decimals)}
                                    </span>
                                  </div>
                                )}
                                {quote.breakdown.surgeAdjustment > 0 && (
                                  <div className="flex justify-between text-amber-700 dark:text-amber-400">
                                    <span>Surge Multiplier ({surgeMultiplier.toFixed(2)}×)</span>
                                    <span className="font-mono tabular-nums font-medium">
                                      +{formatMoney(quote.breakdown.surgeAdjustment, quote.symbol, quote.decimals)}
                                    </span>
                                  </div>
                                )}
                                {quote.breakdown.tollFee > 0 && (
                                  <div className="flex justify-between">
                                    <span>Tolls / Parking</span>
                                    <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                      {formatMoney(quote.breakdown.tollFee, quote.symbol, quote.decimals)}
                                    </span>
                                  </div>
                                )}
                                <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex justify-between text-slate-500 dark:text-slate-400">
                                  <span>Capacity / Specs</span>
                                  <span>{quote.dimensionsText}</span>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Quick Sync Footer */}
                  <div className="pt-2 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      Tariffs synced {new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <button
                      type="button"
                      onClick={handleSyncRates}
                      disabled={isSyncing}
                      className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
                      <span>{isSyncing ? 'Syncing...' : 'Refresh Rates'}</span>
                    </button>
                  </div>
                </section>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'rates' && (
          <RateCardTable
            marketConfig={marketConfig}
            tariffs={tariffs}
            lastSyncedAt={lastSyncedAt}
            isSyncing={isSyncing}
            onSyncRates={handleSyncRates}
          />
        )}

        {activeTab === 'api' && (
          <ApiIntegrationPanel
            marketConfig={marketConfig}
            apiStatus={apiStatus}
            lastSyncedAt={lastSyncedAt}
            lastSyncNote={lastSyncNote}
            autoSyncIntervalHours={autoSyncIntervalHours}
            liveReachability={liveReachability}
            staticMode={staticMode}
            isSyncing={isSyncing}
            onSyncRates={handleSyncRates}
          />
        )}

        {activeTab === 'saved' && (
          <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                Saved Routes
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Quickly reload frequent pickup and drop-off pairs to re-check current fares.
              </p>
            </div>

            {savedRoutes.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
                <Package className="w-7 h-7 text-slate-400 mx-auto" />
                <p className="text-base font-semibold text-slate-900 dark:text-slate-100">No saved routes yet</p>
                <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  Select Point A and Point B in the Calculator and tap Save Route to bookmark frequent trips.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('calculator')}
                  className="mt-2 inline-flex items-center justify-center rounded-xl bg-slate-900 dark:bg-slate-100 px-4 py-2.5 min-h-[44px] text-sm font-semibold text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
                >
                  Open Calculator
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {savedRoutes.map((route) => {
                  const cfg = MARKETS[route.market];
                  return (
                    <div
                      key={route.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          {cfg.name} · {route.mode === 'delivery' ? 'Delivery' : 'Passenger Ride'} ·{' '}
                          <span className="font-mono tabular-nums">{route.distanceKm.toFixed(2)} km</span> ·{' '}
                          {new Date(route.savedAt).toLocaleDateString()}
                        </div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          A: {route.pickup.address}
                        </p>
                        <p className="text-sm text-slate-700 dark:text-slate-300 truncate">
                          B: {route.dropoff.address}
                        </p>
                        <div className="flex flex-wrap gap-3 pt-1 text-xs font-mono tabular-nums">
                          {typeof route.bestLalamoveTotal === 'number' && (
                            <span className="text-orange-600 dark:text-orange-400 font-semibold">
                              Lalamove from {formatMoney(route.bestLalamoveTotal, cfg.symbol, cfg.decimals)}
                            </span>
                          )}
                          {typeof route.bestGrabTotal === 'number' && (
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                              Grab from {formatMoney(route.bestGrabTotal, cfg.symbol, cfg.decimals)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleLoadSavedRoute(route)}
                          className="min-h-[42px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-xs font-semibold text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
                        >
                          Load Route
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSavedRoute(route.id)}
                          aria-label="Delete saved route"
                          className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-800 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
        aria-label="Mobile Navigation"
      >
        <div className="grid grid-cols-4 h-14">
          <button
            type="button"
            onClick={() => setActiveTab('calculator')}
            className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
              activeTab === 'calculator'
                ? 'text-slate-900 dark:text-white font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Calculator className="w-5 h-5" />
            <span className="text-[11px] tracking-tight">Estimate</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('rates')}
            className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
              activeTab === 'rates'
                ? 'text-slate-900 dark:text-white font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Layers className="w-5 h-5" />
            <span className="text-[11px] tracking-tight">Rates</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('api')}
            className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
              activeTab === 'api'
                ? 'text-slate-900 dark:text-white font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Cpu className="w-5 h-5" />
            <span className="text-[11px] tracking-tight">API Sync</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('saved')}
            className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
              activeTab === 'saved'
                ? 'text-slate-900 dark:text-white font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Bookmark className="w-5 h-5" />
            <span className="text-[11px] tracking-tight">Saved</span>
          </button>
        </div>
      </nav>

      <OfflineIndicator />
    </div>
  );
}
