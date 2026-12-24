import type { Clear } from './tape';
import type { TradeItem } from './types';
import { normalizeMoveType } from './sui';
import { USDC_COIN_TYPE } from '../config';

export type SideValue = {
  total: bigint;
  priced: number;
  unpriced: number;
  coverage: 'full' | 'partial' | 'none';
};

const USDC = normalizeMoveType(USDC_COIN_TYPE);

function median(values: bigint[]): bigint | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sorted[Math.floor(sorted.length / 2)];
}

/** USDC reference for a basket: last clear per item, else the item type's median. */
export function valueBasket(items: TradeItem[], tape: Clear[]): SideValue {
  const byItem = new Map(tape.map((clear) => [clear.itemId, clear]));
  const byType = new Map<string, bigint[]>();
  for (const clear of tape) {
    if (!clear.itemType) continue;
    const type = normalizeMoveType(clear.itemType);
    const list = byType.get(type) ?? [];
    list.push(clear.price);
    byType.set(type, list);
  }

  let total = 0n;
  let priced = 0;
  let unpriced = 0;

  for (const item of items) {
    if (item.coin) {
      let units: bigint;
      try {
        units = BigInt(item.coin.amount);
      } catch {
        unpriced += 1;
        continue;
      }
      if (normalizeMoveType(item.type.replace(/^0x2::coin::Coin</, '').replace(/>$/, '')) === USDC) {
        total += units;
        priced += 1;
      } else {
        unpriced += 1;
      }
      continue;
    }
    const clear = byItem.get(item.objectId);
    if (clear) {
      total += clear.price;
      priced += 1;
      continue;
    }
    const typeMedian = median(byType.get(normalizeMoveType(item.type)) ?? []);
    if (typeMedian !== null) {
      total += typeMedian;
      priced += 1;
    } else {
      unpriced += 1;
    }
  }

  const coverage = priced === 0 ? 'none' : unpriced === 0 ? 'full' : 'partial';
  return { total, priced, unpriced, coverage };
}
