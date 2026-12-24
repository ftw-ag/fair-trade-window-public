import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchBundleCounts } from './dynamicFields';
import { normalizeMoveType, normalizeOwned, suiClient } from './sui';
import { isGenericTestNft, isVerifiedIssuer, issuerForType } from './issuers';
import { isGameLantern, isBeast } from './sui';
import type { OwnedItem } from './types';
import { currencyForCoin } from './coinRegistry';

export type TokenOption = {
  type: string;
  symbol: string;
  name: string;
  decimals: number;
  balance: bigint;
  currencyId?: string;
};

const isCoin = (item: OwnedItem) => item.type.includes('::coin::Coin<');
const isDeben = (item: OwnedItem) => /::deben_auth::Note$/.test(item.type);
const isSlab = (item: OwnedItem) => /::slab::Slab</.test(item.type);
const rankOf = (item: OwnedItem) =>
  isSlab(item) ? 0 : isDeben(item) ? 1 : isGenericTestNft(item.type) ? 2 : 3;

/**
 * Owned objects for the collection and the trade picker.
 *
 * The node returns owned objects in object-id order, so a fresh mint can sit on
 * a later page; walk the cursor, drop coins, and put this app's NFTs first.
 * Bundle counts cost one query each, so only resolve the slice on screen.
 */
export function useOwnedItems(address?: string, pageSize = 12, query = '', issuer = '', collection = '', sort = 'newest', includeGameItems = true, permissionless = false) {
  const [items, setItems] = useState<OwnedItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [shown, setShown] = useState(pageSize);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [legacy, setLegacy] = useState(0);

  const refresh = useCallback(async () => {
    if (!address) return;
    setLoading(true);
    setError('');
    try {
      const all: any[] = [];
      let cursor: string | null = null;
      // A wallet can hold hundreds of coins and kiosks ahead of its NFTs.
      // Walk larger pages until the inventory is complete; the old 12×50 cap
      // silently hid every NFT in a busy wallet.
      for (let page = 0; page < 20; page++) {
        const res: any = await suiClient.listOwnedObjects({
          owner: address,
          limit: 200,
          cursor,
          include: { json: true, display: true },
        });
        all.push(...(res?.objects ?? []));
        if (!res?.hasNextPage || !res?.cursor) break;
        cursor = res.cursor;
      }
      const owned = all
        .map(normalizeOwned)
        .filter((item: OwnedItem) => item.objectId && !isCoin(item));
      // Objects from earlier package versions share the module name but are a
      // different Move type; they cannot be deposited, bundled or burned by the
      // current package, so keep them out of every actionable surface.
      const known = (item: OwnedItem) =>
        isSlab(item) || isGenericTestNft(item.type) || isBeast(item.type) || isGameLantern(item.type) || (isDeben(item) && isVerifiedIssuer(item.type));
      const current = permissionless ? owned : owned.filter(known);
      setLegacy(owned.length - owned.filter(known).length);
      const list = current
        .map((item) => ({ ...item, unverified: permissionless && !known(item) }))
        .sort((a, b) => rankOf(a) - rankOf(b));
      setItems(list);
      setCounts({});
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [address, includeGameItems, permissionless]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    const onFocus = () => refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const next = items.filter((item) => {
      if (issuer && issuerForType(item.type).name !== issuer) return false;
      if (collection && (item.brand ?? issuerForType(item.type).name) !== collection) return false;
      if (!q) return true;
      return [item.name, item.objectId, item.type, item.brand]
        .some((value) => String(value ?? '').toLowerCase().includes(q));
    });
    return next.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'serial') {
        const brand = String(a.brand ?? '').localeCompare(String(b.brand ?? ''));
        return brand !== 0 ? brand : (a.serial ?? 0) - (b.serial ?? 0);
      }
      const time = (b.mintedMs ?? 0) - (a.mintedMs ?? 0);
      return time !== 0 ? time : (b.serial ?? 0) - (a.serial ?? 0);
    });
  }, [items, query, issuer, collection, sort]);

  useEffect(() => {
    setShown(pageSize);
  }, [query, issuer, collection, sort, pageSize]);

  const visible = useMemo(() => filtered.slice(0, shown), [filtered, shown]);

  useEffect(() => {
    const pending = visible.filter((item) => counts[item.objectId] === undefined);
    if (pending.length === 0) return;
    let live = true;
    fetchBundleCounts(pending.map((item) => item.objectId)).then((next) => {
      if (live) setCounts((prev) => ({ ...prev, ...next }));
    });
    return () => {
      live = false;
    };
  }, [visible, counts]);

  const countFor = useCallback(
    (objectId: string) => counts[objectId] ?? 0,
    [counts],
  );

  return {
    items,
    visible,
    counts,
    countFor,
    setCount: (objectId: string, value: number) =>
      setCounts((prev) => ({ ...prev, [objectId]: value })),
    refresh,
    showMore: () => setShown((n) => n + pageSize),
    filteredTotal: filtered.length,
    hasMore: filtered.length > shown,
    remaining: Math.max(0, filtered.length - shown),
    loading,
    error,
    legacy,
  };
}

/**
 * Token balances for block trades. NFTs are one picker; coins are another.
 * USDC and SUI stay first, then every other positive coin balance.
 */
export function useOwnedTokens(address?: string) {
  const [tokens, setTokens] = useState<TokenOption[]>([]);
  const refresh = useCallback(async () => {
    if (!address) return;
    try {
      const res: any = await suiClient.listBalances({ owner: address });
      const rows = (res?.balances ?? []).filter((row: any) => BigInt(row.balance ?? 0) > 0n);
      const next: TokenOption[] = [];
      for (const row of rows) {
        const type = normalizeMoveType(String(row.coinType));
        let symbol = type.split('::').pop()?.replace(/>$/, '') ?? 'TOKEN';
        let name = symbol;
        let decimals = 9;
        if (type.endsWith('::usdc::USDC')) { symbol = 'USDC'; name = 'USD Coin'; decimals = 6; }
        if (type === '0x2::sui::SUI') { symbol = 'SUI'; name = 'Sui'; decimals = 9; }
        try {
          const response: any = await suiClient.getCoinMetadata({ coinType: type });
          const meta: any = response?.coinMetadata ?? response;
          symbol = String(meta?.symbol ?? symbol);
          name = String(meta?.name ?? name);
          decimals = Number(meta?.decimals ?? decimals);
        } catch {}
        next.push({ type, symbol, name, decimals, balance: BigInt(row.balance ?? 0), currencyId: currencyForCoin(type) ?? undefined });
      }
      next.sort((a, b) => {
        const rank = (t: TokenOption) => t.type.endsWith('::usdc::USDC') ? 0 : t.type === '0x2::sui::SUI' ? 1 : 2;
        return rank(a) - rank(b) || Number(b.balance) - Number(a.balance);
      });
      setTokens(next);
    } catch {
      setTokens([]);
    }
  }, [address]);
  useEffect(() => { refresh(); }, [refresh]);
  return { tokens, refresh };
}
