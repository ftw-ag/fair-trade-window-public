import type { TradeItem } from './types';

/**
 * Compare the terms of two room baskets, not their presentation.
 *
 * The server deliberately owns the canonical item shape: it trims names,
 * sanitizes image URLs and drops unknown fields. A byte-for-byte comparison
 * (JSON.stringify) therefore never acknowledges a valid basket when one of
 * those fields changed. The optimistic copy then gets replayed on every room
 * broadcast, bumping the room version forever and locking both clients.
 *
 * Object identity and the coin amount are what the trade commits to; images,
 * labels and local bundle counts are presentation only.
 */
export function sameOfferItems(sent: readonly TradeItem[], echoed: readonly TradeItem[]): boolean {
  if (sent.length !== echoed.length) return false;
  return sent.every((item, index) => {
    const other = echoed[index];
    if (!other) return false;
    if (item.objectId.toLowerCase() !== other.objectId.toLowerCase()) return false;
    if (item.type !== other.type) return false;
    if (Boolean(item.coin) !== Boolean(other.coin)) return false;
    if (!item.coin || !other.coin) return true;
    return item.coin.amount === other.coin.amount && item.coin.decimals === other.coin.decimals;
  });
}
