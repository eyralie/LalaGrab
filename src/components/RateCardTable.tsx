import React, { useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { formatMoney, type MarketConfig, type ProviderCode, type TariffRule } from '../lib/rates';

interface RateCardTableProps {
  marketConfig: MarketConfig;
  tariffs: TariffRule[];
  lastSyncedAt: string;
  isSyncing: boolean;
  onSyncRates: () => void;
}

export const RateCardTable: React.FC<RateCardTableProps> = ({
  marketConfig,
  tariffs,
  lastSyncedAt,
  isSyncing,
  onSyncRates,
}) => {
  const [providerFilter, setProviderFilter] = useState<'all' | ProviderCode>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return tariffs.filter((t) => {
      if (providerFilter !== 'all' && t.provider !== providerFilter) return false;
      if (q && !t.name.toLowerCase().includes(q) && !t.dimensionsText.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [tariffs, providerFilter, searchTerm]);

  const formattedSync = useMemo(() => {
    try {
      return new Date(lastSyncedAt).toLocaleString();
    } catch {
      return lastSyncedAt;
    }
  }, [lastSyncedAt]);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {marketConfig.name} Official Tariff Schedule
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {marketConfig.cityLabel} · Currency {marketConfig.currency} ({marketConfig.symbol}) · Last verified {formattedSync}
          </p>
        </div>

        <button
          type="button"
          onClick={onSyncRates}
          disabled={isSyncing}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 dark:bg-slate-100 px-4 py-2.5 min-h-[44px] text-sm font-semibold text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
          <span>{isSyncing ? 'Syncing Rates...' : 'Sync Rate Card'}</span>
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setProviderFilter('all')}
            className={`px-3.5 py-2 min-h-[38px] text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              providerFilter === 'all'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            All Providers
          </button>
          <button
            type="button"
            onClick={() => setProviderFilter('lalamove')}
            className={`px-3.5 py-2 min-h-[38px] text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              providerFilter === 'lalamove'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Lalamove
          </button>
          <button
            type="button"
            onClick={() => setProviderFilter('grab')}
            className={`px-3.5 py-2 min-h-[38px] text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              providerFilter === 'grab'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Grab
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter vehicle or service..."
            className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-slate-900 dark:focus:border-slate-400 focus:outline-none"
          />
        </div>
      </div>

      {/* Data Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-xs font-semibold text-slate-600 dark:text-slate-400">
                <th className="py-3.5 px-4">Service &amp; Vehicle</th>
                <th className="py-3.5 px-4">Provider</th>
                <th className="py-3.5 px-4">Capacity / Spec</th>
                <th className="py-3.5 px-4 text-right">Base Fare</th>
                <th className="py-3.5 px-4 text-right">Per Km</th>
                <th className="py-3.5 px-4 text-right">Per Min</th>
                <th className="py-3.5 px-4 text-right">Extra Stop</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    No vehicle classes match your filter.
                  </td>
                </tr>
              ) : (
                filtered.map((rule) => (
                  <tr key={rule.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="py-3.5 px-4">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{rule.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {rule.mode === 'delivery' ? 'Courier / Freight' : 'Passenger Ride'}
                        {rule.bookingOrPlatformFee > 0 &&
                          ` · Platform fee ${formatMoney(rule.bookingOrPlatformFee, marketConfig.symbol, marketConfig.decimals)}`}
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`font-semibold text-xs ${
                          rule.provider === 'lalamove'
                            ? 'text-orange-600 dark:text-orange-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {rule.provider === 'lalamove' ? 'Lalamove' : 'Grab'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {rule.maxWeightKg ? `Up to ${rule.maxWeightKg.toLocaleString()} kg · ` : ''}
                      {rule.dimensionsText}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {formatMoney(rule.baseFare, marketConfig.symbol, marketConfig.decimals)}
                      {rule.baseKmIncluded > 0 && (
                        <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">
                          incl. {rule.baseKmIncluded} km
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {formatMoney(rule.perKmRate, marketConfig.symbol, marketConfig.decimals)}
                      {rule.longHaulPerKmRate && (
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                          {formatMoney(rule.longHaulPerKmRate, marketConfig.symbol, marketConfig.decimals)} &gt;{rule.longHaulThresholdKm}km
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {rule.perMinuteRate > 0
                        ? formatMoney(rule.perMinuteRate, marketConfig.symbol, marketConfig.decimals)
                        : '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatMoney(rule.extraStopFee, marketConfig.symbol, marketConfig.decimals)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
