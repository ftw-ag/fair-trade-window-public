import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchTape, type Clear } from './tape';
import type { TradeItem } from './types';

export type PricePoint = { at: number; price: number };
export type PriceSummary = {
  last: number;
  lastAt: number;
  lastTx?: string;
  changePct: number | null;
  guide: number | null;
  low: number | null;
  high: number | null;
  samples: number;
  exact: boolean;
  basis: 'exact' | 'brand' | 'type';
  history: PricePoint[];
};

const DAY = 86_400_000;
let cacheTape: Clear[] | null = null;
let cacheAt = 0;
let inflight: Promise<Clear[]> | null = null;

function toUsdc(value: bigint): number {
  return Number(value) / 1e6;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Build a price picture from the same clears the trade window uses.
 * Exact item first; brand comps when there are at least three; otherwise type.
 */
export function summarizeItemPrice(
  item: Pick<TradeItem, 'objectId' | 'type' | 'brand'>,
  tape: Clear[] | null,
  windowMs = 30 * DAY,
): PriceSummary | null {
  if (!tape?.length || !item?.type) return null;
  const cutoff = Date.now() - windowMs;

  const exactAll = tape
    .filter((clear) => clear.itemId === item.objectId)
    .sort((a, b) => a.at - b.at);
  const brandAll = item.brand
    ? tape
        .filter((clear) => clear.itemType === item.type && clear.brand === item.brand)
        .sort((a, b) => a.at - b.at)
    : [];
  const typeAll = tape
    .filter((clear) => clear.itemType === item.type)
    .sort((a, b) => a.at - b.at);

  let basis: PriceSummary['basis'] = 'exact';
  let rows = exactAll;
  if (!rows.length) {
    if (brandAll.length >= 3 || (brandAll.length > 0 && typeAll.length < 3)) {
      basis = 'brand';
      rows = brandAll;
    } else {
      basis = 'type';
      rows = typeAll;
    }
  }

  if (!rows.length) return null;
  const lastRow = rows[rows.length - 1];
  const windowRows = rows.filter((row) => row.at >= cutoff);
  const historyRows = windowRows.length ? windowRows : rows.slice(-2);
  const prices = historyRows.map((row) => toUsdc(row.price));
  const last = toUsdc(lastRow.price);
  const first = prices[0];
  const changePct = prices.length > 1 && first > 0 ? ((last - first) / first) * 100 : null;

  return {
    last,
    lastAt: lastRow.at,
    lastTx: lastRow.txDigest,
    changePct,
    guide: median(prices),
    low: prices.length ? Math.min(...prices) : null,
    high: prices.length ? Math.max(...prices) : null,
    samples: prices.length,
    exact: basis === 'exact',
    basis,
    history: historyRows.map((row) => ({ at: row.at, price: toUsdc(row.price) })),
  };
}

export function formatUsdc(value: number, digits = 2): string {
  return value.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function relativeTime(at: number | null | undefined): string {
  if (!at) return 'no clears yet';
  const delta = Date.now() - at;
  if (delta < 60_000) return 'just now';
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h ago`;
  return `${Math.floor(delta / 86_400_000)}d ago`;
}

export function usePriceFeed(intervalMs = 30_000) {
  const [tape, setTape] = useState<Clear[] | null>(cacheTape);
  const [updatedAt, setUpdatedAt] = useState<number>(cacheAt);
  const [loading, setLoading] = useState(!cacheTape);
  const [error, setError] = useState('');
  const live = useRef(true);

  const load = useCallback(async (force = false) => {
    if (!force && cacheTape && Date.now() - cacheAt < intervalMs) {
      setTape(cacheTape);
      setUpdatedAt(cacheAt);
      setLoading(false);
      return;
    }
    if (inflight) {
      try {
        const list = await inflight;
        if (live.current) {
          setTape(list);
          setUpdatedAt(cacheAt);
          setLoading(false);
        }
      } catch {
        // keep the previous picture
      }
      return;
    }
    setLoading(true);
    inflight = fetchTape();
    try {
      const list = await inflight;
      cacheTape = list;
      cacheAt = Date.now();
      if (live.current) {
        setTape(list);
        setUpdatedAt(cacheAt);
        setError('');
      }
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      inflight = null;
      if (live.current) setLoading(false);
    }
  }, [intervalMs]);

  useEffect(() => {
    live.current = true;
    void load();
    const timer = window.setInterval(() => void load(true), intervalMs);
    return () => {
      live.current = false;
      window.clearInterval(timer);
    };
  }, [intervalMs, load]);

  return { tape, updatedAt, loading, error, refresh: () => load(true) };
}
