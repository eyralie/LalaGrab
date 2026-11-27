import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, Loader2, MapPin, Search, X } from 'lucide-react';
import { reverseGeocode, searchLocations, type SearchLocationResult } from '../lib/clientApi';
import type { LatLngPoint, MarketCode } from '../lib/rates';

interface LocationSearchInputProps {
  id: string;
  label: string;
  pointBadge: 'A' | 'B';
  value: LatLngPoint | null;
  market: MarketCode;
  isMapTarget: boolean;
  onSelect: (point: LatLngPoint) => void;
  onClear: () => void;
  onActivateMapPin: () => void;
  allowGeolocation?: boolean;
  placeholder?: string;
  compact?: boolean;
}

export const LocationSearchInput: React.FC<LocationSearchInputProps> = ({
  id,
  label,
  pointBadge,
  value,
  market,
  isMapTarget,
  onSelect,
  onClear,
  onActivateMapPin,
  allowGeolocation = false,
  placeholder = 'Search street, building, or landmark...',
  compact = false,
}) => {
  const [query, setQuery] = useState(value?.address || '');
  const [results, setResults] = useState<SearchLocationResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const skipNextSearchRef = useRef(false);

  useEffect(() => {
    skipNextSearchRef.current = true;
    setQuery(value?.address || '');
  }, [value?.address, value?.lat, value?.lng]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return;
    }

    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setIsOpen(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const list = await searchLocations(trimmed, market);
        setResults(list);
        setIsOpen(true);
      } catch {
        setResults([]);
      } finally {
        setIsSearching(false);
      }
    }, 280);

    return () => clearTimeout(timer);
  }, [query, market]);

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      setGeoError('Geolocation is not supported by this browser.');
      return;
    }
    setGeoError(null);
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        let address = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        try {
          address = await reverseGeocode(lat, lng);
        } finally {
          setIsLocating(false);
          skipNextSearchRef.current = true;
          setQuery(address);
          setIsOpen(false);
          onSelect({ lat, lng, address });
        }
      },
      () => {
        setIsLocating(false);
        setGeoError('Location permission denied or unavailable.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleChooseResult = (item: SearchLocationResult) => {
    skipNextSearchRef.current = true;
    setQuery(item.address);
    setIsOpen(false);
    setGeoError(null);
    onSelect({ lat: item.lat, lng: item.lng, address: item.address });
  };

  const handleKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (results.length > 0) {
      handleChooseResult(results[0]);
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    setIsSearching(true);
    try {
      const list = await searchLocations(trimmed, market);
      if (list.length > 0) {
        handleChooseResult(list[0]);
      }
    } finally {
      setIsSearching(false);
    }
  };

  if (compact) {
    return (
      <div ref={containerRef} className="relative">
        <div className="relative flex items-center gap-1.5">
          <button
            type="button"
            onClick={onActivateMapPin}
            title={`Click map to set Point ${pointBadge}`}
            className={`shrink-0 h-9 w-8 rounded-lg text-xs font-bold flex items-center justify-center transition-all cursor-pointer ${
              pointBadge === 'A'
                ? isMapTarget
                  ? 'bg-orange-500 text-white ring-2 ring-orange-300 dark:ring-orange-700'
                  : 'bg-orange-500/90 text-white hover:bg-orange-500'
                : isMapTarget
                  ? 'bg-emerald-600 text-white ring-2 ring-emerald-300 dark:ring-emerald-700'
                  : 'bg-emerald-600/90 text-white hover:bg-emerald-600'
            }`}
          >
            {pointBadge}
          </button>

          <div className="relative flex-1 min-w-0 flex items-center">
            <input
              id={id}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setGeoError(null);
              }}
              onKeyDown={handleKeyDown}
              onFocus={() => {
                if (results.length > 0) setIsOpen(true);
              }}
              placeholder={placeholder}
              autoComplete="off"
              className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-2.5 pr-8 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-slate-900 dark:focus:border-slate-400 focus:outline-none"
            />
            {isSearching ? (
              <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin absolute right-2.5" />
            ) : (
              query.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    skipNextSearchRef.current = true;
                    setQuery('');
                    setResults([]);
                    setIsOpen(false);
                    onClear();
                  }}
                  aria-label={`Clear ${label}`}
                  className="absolute right-1 h-7 w-7 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )
            )}
          </div>

          {allowGeolocation && (
            <button
              type="button"
              onClick={handleUseCurrentLocation}
              disabled={isLocating}
              title="Use current GPS location"
              className="shrink-0 h-9 w-9 flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {isLocating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Crosshair className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        {geoError && <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{geoError}</p>}

        {isOpen && results.length > 0 && (
          <ul
            className="absolute z-40 mt-1 w-full max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl divide-y divide-slate-100 dark:divide-slate-800"
            role="listbox"
          >
            {results.map((item, idx) => (
              <li key={`${item.lat}-${item.lng}-${idx}`}>
                <button
                  type="button"
                  onClick={() => handleChooseResult(item)}
                  className="w-full text-left px-3 py-2 min-h-[40px] hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-start gap-2 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{item.label}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">{item.address}</p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <label htmlFor={id} className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
          <span
            className={`inline-flex h-5 w-5 items-center justify-center rounded-md text-[11px] font-bold text-white ${
              pointBadge === 'A' ? 'bg-orange-500' : 'bg-emerald-600'
            }`}
          >
            {pointBadge}
          </span>
          <span>{label}</span>
        </label>
        <div className="flex items-center gap-2">
          {allowGeolocation && (
            <button
              type="button"
              onClick={handleUseCurrentLocation}
              disabled={isLocating}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer py-1 px-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {isLocating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Crosshair className="w-3.5 h-3.5" />}
              <span>GPS</span>
            </button>
          )}
          <button
            type="button"
            onClick={onActivateMapPin}
            className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-md transition-colors cursor-pointer ${
              isMapTarget
                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>{isMapTarget ? 'Clicking Map' : 'Pin on Map'}</span>
          </button>
        </div>
      </div>

      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
        <input
          id={id}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setGeoError(null);
          }}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            if (results.length > 0) setIsOpen(true);
          }}
          placeholder={placeholder}
          autoComplete="off"
          className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-10 pr-10 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-slate-900 dark:focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/10 dark:focus:ring-slate-100/10 transition-colors"
        />
        {isSearching ? (
          <Loader2 className="w-4 h-4 text-slate-400 animate-spin absolute right-3" />
        ) : (
          query.length > 0 && (
            <button
              type="button"
              onClick={() => {
                skipNextSearchRef.current = true;
                setQuery('');
                setResults([]);
                setIsOpen(false);
                onClear();
              }}
              aria-label={`Clear ${label}`}
              className="absolute right-1.5 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )
        )}
      </div>

      {value && (
        <div className="mt-1 flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
          <span>
            {value.lat.toFixed(5)}, {value.lng.toFixed(5)}
          </span>
        </div>
      )}

      {geoError && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{geoError}</p>}

      {isOpen && results.length > 0 && (
        <ul
          className="absolute z-30 mt-1.5 w-full max-h-60 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg divide-y divide-slate-100 dark:divide-slate-800"
          role="listbox"
        >
          {results.map((item, idx) => (
            <li key={`${item.lat}-${item.lng}-${idx}`}>
              <button
                type="button"
                onClick={() => handleChooseResult(item)}
                className="w-full text-left px-3.5 py-2.5 min-h-[44px] hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-start gap-2.5 cursor-pointer"
              >
                <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">{item.label}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{item.address}</p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
