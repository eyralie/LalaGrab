import React from 'react';
import { CheckCircle2, ExternalLink, KeyRound, RefreshCw, ShieldCheck } from 'lucide-react';
import type { MarketConfig } from '../lib/rates';

interface ApiStatus {
  lalamoveConnected: boolean;
  lalamoveEnv: string;
  grabConnected: boolean;
  grabEnv: string;
}

interface ApiIntegrationPanelProps {
  marketConfig: MarketConfig;
  apiStatus: ApiStatus;
  lastSyncedAt: string;
  lastSyncNote: string;
  autoSyncIntervalHours: number;
  liveReachability: {
    lalamovePortalOk: boolean;
    grabPortalOk: boolean;
  };
  staticMode: boolean;
  isSyncing: boolean;
  onSyncRates: () => void;
}

export const ApiIntegrationPanel: React.FC<ApiIntegrationPanelProps> = ({
  marketConfig,
  apiStatus,
  lastSyncedAt,
  lastSyncNote,
  autoSyncIntervalHours,
  liveReachability,
  staticMode,
  isSyncing,
  onSyncRates,
}) => {
  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Official API &amp; Automatic Rate Sync
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Server-side HMAC-SHA256 &amp; OAuth 2.0 integration architecture with automatic tariff synchronization every {autoSyncIntervalHours} hours, plus static fallback for GitHub Pages.
          </p>
        </div>
        <button
          type="button"
          onClick={onSyncRates}
          disabled={isSyncing}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 dark:bg-slate-100 px-4 py-2.5 min-h-[44px] text-sm font-semibold text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
          <span>{isSyncing ? 'Checking Sources...' : 'Verify & Sync Now'}</span>
        </button>
      </div>

      {/* Sync Overview */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Synchronization Summary · {staticMode ? 'Static Host (GitHub Pages Compatible)' : 'Full-Stack Server Mode'}
            </p>
            <p className="text-base font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{lastSyncNote}</p>
          </div>
          <div className="text-left sm:text-right">
            <p className="text-xs text-slate-500 dark:text-slate-400">Last Verified</p>
            <p className="text-xs font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
              {new Date(lastSyncedAt).toLocaleString()}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-5">
          {/* Lalamove API Card */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Lalamove Partner API v3</h2>
              <span
                className={`text-xs font-semibold ${
                  apiStatus.lalamoveConnected
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {apiStatus.lalamoveConnected
                  ? `Live Connected (${apiStatus.lalamoveEnv})`
                  : 'Calibrated 2026 Tariff Mode'}
              </span>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Queries <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">POST /v3/quotations</code> using HMAC-SHA256 request signing on the backend so API secrets never touch the browser.
            </p>
            <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
              <p>Market Header: <span className="font-mono text-slate-800 dark:text-slate-200">{marketConfig.lalamoveMarketHeader}</span></p>
              <p>
                Rate Portal Reachable:{' '}
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {liveReachability.lalamovePortalOk ? 'Verified' : 'Standard fallback'}
                </span>
              </p>
              <p>
                Env Variables: <span className="font-mono text-slate-800 dark:text-slate-200">LALAMOVE_API_KEY</span>,{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">LALAMOVE_API_SECRET</span>
              </p>
            </div>
            <a
              href={marketConfig.officialRateUrls.lalamove}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-600 dark:text-orange-400 hover:text-orange-700 dark:hover:text-orange-300"
            >
              <span>View Official Lalamove {marketConfig.name} Rates</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          {/* Grab API Card */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">GrabExpress Partner API</h2>
              <span
                className={`text-xs font-semibold ${
                  apiStatus.grabConnected
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {apiStatus.grabConnected
                  ? `Live Connected (${apiStatus.grabEnv})`
                  : 'Calibrated 2026 Tariff Mode'}
              </span>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Authenticates via GrabID OAuth 2.0 (<code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">client_credentials</code>) and fetches <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">POST /v1/deliveries/quotes</code>. GrabCar passenger rides do not offer a public quote API and use verified regional meter formulas.
            </p>
            <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
              <p>Country Code: <span className="font-mono text-slate-800 dark:text-slate-200">{marketConfig.grabCountryCode}</span></p>
              <p>
                Rate Portal Reachable:{' '}
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {liveReachability.grabPortalOk ? 'Verified' : 'Standard fallback'}
                </span>
              </p>
              <p>
                Env Variables: <span className="font-mono text-slate-800 dark:text-slate-200">GRAB_CLIENT_ID</span>,{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">GRAB_CLIENT_SECRET</span>
              </p>
            </div>
            <a
              href={marketConfig.officialRateUrls.grab}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300"
            >
              <span>View Official Grab {marketConfig.name} Fares</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>

      {/* Security & Deployment Modes */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
          <ShieldCheck className="w-5 h-5 text-slate-700 dark:text-slate-300" />
          <h2 className="text-base font-bold">Full-Stack &amp; GitHub Pages Compatibility</h2>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          When hosted with the Node/Express server, RouteFare signs Lalamove v3 and GrabExpress OAuth API requests on the server using environment secrets. When uploaded as a static site to GitHub Pages (<code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">npm run build</code>), it automatically switches to direct OpenStreetMap tiles, Photon address search, OSRM road routing, and browser-side 2026 tariff calculation.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs text-slate-600 dark:text-slate-300">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3.5 border border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100 mb-1">
              <KeyRound className="w-3.5 h-3.5" />
              <span>1. Server-Side Signing</span>
            </div>
            <p>HMAC-SHA256 signatures and OAuth tokens are generated only inside Express routes.</p>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3.5 border border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100 mb-1">
              <RefreshCw className="w-3.5 h-3.5" />
              <span>2. Auto-Sync Every {autoSyncIntervalHours}h</span>
            </div>
            <p>Background scheduler refreshes tariff verification and checks portal availability.</p>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3.5 border border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100 mb-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>3. Static GitHub Pages</span>
            </div>
            <p>Relative bundle paths and direct CORS endpoints keep every feature working on static hosts.</p>
          </div>
        </div>
      </div>
    </div>
  );
};
