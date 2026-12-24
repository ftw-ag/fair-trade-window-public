import { SUI_GRAPHQL_URL } from '../config';
import {
  CLEARED_PACKAGE_ID,
  MARKET_PACKAGE_ID,
  PACKAGE_ORIGINAL_ID,
  PROTOCOL_TREASURY,
  USDC_COIN_TYPE,
} from '../config';
import { brandOf, normalizeMoveType, suiClient } from './sui';
import { V2_TRUSTED_PACKAGE_IDS } from './settlementV2Sdk';

const GQL = SUI_GRAPHQL_URL;
const env = (import.meta as any).env ?? {};
const TAPE_API = String(env.VITE_TAPE_API_URL || (env.DEV ? 'http://127.0.0.1:8792' : '')).replace(/\/$/, '');

export type Clear = {
  itemId: string;
  price: bigint;
  at: number;
  kind: 'ask' | 'bid';
  counterparty: string;
  name?: string;
  itemType?: string;
  txDigest?: string;
  maker?: string;
  buyer?: string;
  venue?: 'market' | 'terminus';
  brand?: string;
};

type EventRow = { json: any; at: number; txDigest?: string; timestamp?: string };

async function events(type: string): Promise<EventRow[]> {
  const res = await fetch(GQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `query($type: String!) {
        events(filter: { type: $type }, last: 50) {
          nodes { timestamp contents { json } transaction { digest } }
        }
      }`,
      variables: { type },
    }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(json.errors?.[0]?.message ?? 'GraphQL error');
  return (json.data?.events?.nodes ?? [])
    .filter((node: any) => node?.contents?.json)
    .map((node: any) => ({
      json: node.contents.json,
      at: Date.parse(node.timestamp ?? '') || 0,
      txDigest: node.transaction?.digest,
      timestamp: node.timestamp,
    }));
}

export type WashTrade = {
  maker: string;
  buyer: string;
  price: bigint;
  at: number;
  txDigest?: string;
  venue?: 'market' | 'terminus';
  brand?: string;
};

export type WashSignal = {
  trades: number;
  wallets: number;
  pairs: number;
  repeats: number;
  roundTrip: boolean;
  rows: WashTrade[];
  funders: Record<string, string | null>;
  funderPaths: Record<string, string[]>;
  sameFunder: string | null;
  sameFunderDepth: number;
  directFunder: boolean;
  newWallets: string[];
  activity: Record<string, { ageDays: number | null; txCount: number; counterparties: number }>;
  lowActivity: string[];
  lowDiversity: string[];
};

export type WashScore = {
  score: number;
  label: 'clean' | 'watch' | 'caution' | 'high';
  signals: string[];
};

/** One number for the page, with the evidence still available underneath. */
export function washScore(wash: WashSignal, priceOutlier: boolean): WashScore {
  let score = 0;
  const signals: string[] = [];
  if (wash.trades <= 1) {
    score += 15;
    signals.push('thin');
  }
  if (wash.newWallets.length) {
    score += 5;
    signals.push('new wallet');
  }
  if (wash.lowActivity.length) {
    score += 10;
    signals.push('low activity');
  }
  if (wash.lowDiversity.length) {
    score += 15;
    signals.push('low diversity');
  }
  if (wash.repeats > 0) {
    score += 15;
    signals.push('repeat pair');
  }
  if (wash.directFunder) {
    score += 30;
    signals.push('direct funder');
  } else if (wash.sameFunderDepth === 1) {
    score += 20;
    signals.push('same funder');
  } else if (wash.sameFunderDepth === 2) {
    score += 10;
    signals.push('linked funder');
  }
  if (wash.roundTrip) {
    score += 25;
    signals.push('round-trip');
  }
  if (priceOutlier) {
    score += 10;
    signals.push('price outlier');
  }
  score = Math.min(100, score);
  const label = score >= 60 ? 'high' : score >= 40 ? 'caution' : score >= 20 ? 'watch' : 'clean';
  return { score, label, signals };
}


export type FunderInfo = { path: string[]; firstAt: number | null; txCount: number; counterparties: number };
const funderInfoCache = new Map<string, FunderInfo>();

async function rawFunder(address: string): Promise<{ funder: string | null; firstAt: number | null; txCount: number; counterparties: number }> {
  try {
    const res = await fetch(GQL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: `query($a: SuiAddress!) {
          transactions(filter: { affectedAddress: $a }, first: 50) {
            nodes {
              sender { address }
              effects {
                timestamp
                balanceChanges { nodes { owner { address } } }
              }
            }
          }
        }`,
        variables: { a: address },
      }),
    });
    const body = await res.json();
    const nodes = body.data?.transactions?.nodes ?? [];
    const firstAt = Date.parse(nodes[0]?.effects?.timestamp ?? '') || null;
    const funder =
      nodes
        .map((node: any) => node.sender?.address)
        .find((value: string | undefined) => value && value !== address) ?? null;
    const counterparties = new Set<string>();
    for (const node of nodes) {
      for (const change of node.effects?.balanceChanges?.nodes ?? []) {
        const owner = change.owner?.address;
        if (owner && owner !== address && !IGNORED_FUNDERS.has(owner)) counterparties.add(owner);
      }
    }
    return { funder, firstAt, txCount: nodes.length, counterparties: counterparties.size };
  } catch {
    return { funder: null, firstAt: null, txCount: 0, counterparties: 0 };
  }
}

/** Two funding hops, skipping faucets/exchanges at every hop. */
export async function funderInfo(address: string): Promise<FunderInfo> {
  const cached = funderInfoCache.get(address);
  if (cached) return cached;
  const first = await rawFunder(address);
  const path: string[] = [];
  let next = first.funder;
  for (let hop = 0; hop < 2 && next; hop += 1) {
    if (IGNORED_FUNDERS.has(next)) break;
    path.push(next);
    const parent = await rawFunder(next);
    next = parent.funder;
  }
  const info = {
    path,
    firstAt: first.firstAt,
    txCount: first.txCount,
    counterparties: first.counterparties,
  };
  funderInfoCache.set(address, info);
  return info;
}

// Faucets and exchange hot wallets fund many unrelated users. A shared funder
// is only interesting when it is a specific wallet, not infrastructure.
const IGNORED_FUNDERS = new Set([
  '0x059e21c19f9a8233f4fcbc11fba713c022dcf9d3632961b7ac7836a9ffa8d94f', // Sui testnet faucet
  PROTOCOL_TREASURY.toLowerCase(), // protocol fees, not a counterparty
  '0x0000000000000000000000000000000000000000000000000000000000000000',
  '0x0000000000000000000000000000000000000000000000000000000000000002',
]);

/** The sender of the earliest transaction that isn't the wallet itself. */

/** Transparency: who was on each side, and whether the same pair traded twice. */
export async function fetchItemWash(itemId: string): Promise<WashSignal> {
  const [rows, roomClears] = await Promise.all([
    events(`${MARKET_PACKAGE_ID}::market::Taken`),
    fetchRoomClears(),
  ]);
  const trades: WashTrade[] = rows
    .filter(({ json }) => String(json.item) === itemId)
    .map(({ json, timestamp, txDigest }) => ({
      maker: String(json.maker),
      buyer: String(json.buyer),
      price: BigInt(json.price),
      at: Date.parse(timestamp ?? '') || 0,
      txDigest,
    }))
    .sort((a, b) => a.at - b.at);
  for (const clear of roomClears) {
    if (clear.itemId !== itemId || !clear.maker || !clear.buyer) continue;
    trades.push({
      maker: clear.maker,
      buyer: clear.buyer,
      price: clear.price,
      at: clear.at,
      txDigest: clear.txDigest,
      venue: 'terminus',
    });
  }
  trades.sort((a, b) => a.at - b.at);

  const wallets = new Set<string>();
  const pairCounts = new Map<string, number>();
  const seen = new Map<string, number>();
  let roundTrip = false;
  const WINDOW = 90 * 86_400_000;
  for (const trade of trades) {
    wallets.add(trade.maker);
    wallets.add(trade.buyer);
    const key = [trade.maker, trade.buyer].sort().join(':');
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
    const directed = `${trade.maker}:${trade.buyer}`;
    const reverse = `${trade.buyer}:${trade.maker}`;
    const reverseAt = seen.get(reverse);
    if (reverseAt !== undefined && trade.at - reverseAt <= WINDOW) roundTrip = true;
    seen.set(directed, trade.at);
  }
  let repeats = 0;
  for (const count of pairCounts.values()) if (count > 1) repeats += 1;
  const funders: Record<string, string | null> = {};
  const funderPaths: Record<string, string[]> = {};
  const newWallets: string[] = [];
  const infoByWallet = new Map<string, FunderInfo>();
  const activity: Record<string, { ageDays: number | null; txCount: number; counterparties: number }> = {};
  const lowActivity: string[] = [];
  const lowDiversity: string[] = [];
  const now = Date.now();
  for (const wallet of wallets) {
    const info = await funderInfo(wallet);
    infoByWallet.set(wallet, info);
    funders[wallet] = info.path[0] ?? null;
    funderPaths[wallet] = info.path;
    const ageDays = info.firstAt ? Math.floor((now - info.firstAt) / 86_400_000) : null;
    activity[wallet] = {
      ageDays,
      txCount: info.txCount,
      counterparties: info.counterparties,
    };
    if (info.firstAt && now - info.firstAt < 7 * 86_400_000) newWallets.push(wallet);
    if (info.txCount <= 2) lowActivity.push(wallet);
    if (info.counterparties <= 1 && info.txCount >= 2) lowDiversity.push(wallet);
  }
  let sameFunder: string | null = null;
  let sameFunderDepth = 0;
  for (const depth of [0, 1]) {
    const groups = new Map<string, string[]>();
    for (const [wallet, info] of infoByWallet) {
      const funder = info.path[depth];
      if (!funder) continue;
      groups.set(funder, [...(groups.get(funder) ?? []), wallet]);
    }
    for (const [funder, group] of groups) {
      if (group.length > 1) {
        sameFunder = funder;
        sameFunderDepth = depth + 1;
        break;
      }
    }
    if (sameFunder) break;
  }
  const directFunder = trades.some((trade) => {
    const makerPath = infoByWallet.get(trade.maker)?.path ?? [];
    const buyerPath = infoByWallet.get(trade.buyer)?.path ?? [];
    return makerPath.includes(trade.buyer) || buyerPath.includes(trade.maker);
  });

  return {
    trades: trades.length,
    wallets: wallets.size,
    pairs: pairCounts.size,
    repeats,
    roundTrip,
    rows: [...trades].reverse(),
    funders,
    funderPaths,
    sameFunder,
    sameFunderDepth,
    directFunder,
    newWallets,
    activity,
    lowActivity,
    lowDiversity,
  };
}

/**
 * Cash-for-item Terminus settlements are sales, so they belong on the tape.
 * The session stores expected amounts; ItemDeposited stores ids and types.
 */
async function fetchRoomClears(): Promise<Clear[]> {
  const [deposits, swaps] = await Promise.all([
    events(`${PACKAGE_ORIGINAL_ID}::events::ItemDeposited`),
    events(`${PACKAGE_ORIGINAL_ID}::events::SwapExecuted`),
  ]);
  const settled = new Map(swaps.map((row) => [String(row.json.session_id), row]));
  const bySession = new Map<string, EventRow[]>();
  for (const row of deposits) {
    const id = String(row.json.session_id);
    bySession.set(id, [...(bySession.get(id) ?? []), row]);
  }
  const wanted = normalizeMoveType(USDC_COIN_TYPE);
  const rows: Clear[] = [];
  for (const [sessionId, depositsForSession] of bySession) {
    const swap = settled.get(sessionId);
    if (!swap) continue;
    try {
      const obj: any = await suiClient.getObject({ objectId: sessionId, include: { json: true } });
      const session = obj.object?.json;
      if (!session) continue;
      const expected = {
        0: session.offer_a?.expected ?? [],
        1: session.offer_b?.expected ?? [],
      };
      const sides = {
        0: [] as { id: string; type: string; amount: bigint; owner: string }[],
        1: [] as { id: string; type: string; amount: bigint; owner: string }[],
      };
      for (const deposit of depositsForSession) {
        const side = Number(deposit.json.side) as 0 | 1;
        const seq = Number(deposit.json.key_seq);
        const amount = BigInt(expected[side]?.[seq]?.amount ?? 0);
        sides[side].push({
          id: String(deposit.json.item_id),
          type: normalizeMoveType(String(deposit.json.item_type)),
          amount,
          owner: String(deposit.json.owner),
        });
      }
      const innerCoin = (type: string) => {
        const match = type.match(/::coin::Coin<(.+)>$/);
        return normalizeMoveType(match ? match[1] : type);
      };
      for (const [side] of Object.entries(sides) as ['0' | '1', any[]][]) {
        const list = sides[side];
        const cash = list.filter((entry) => innerCoin(entry.type) === wanted && entry.amount > 0n);
        const otherSide = side === '0' ? '1' : '0';
        const otherItems = sides[otherSide].filter(
          (entry) => innerCoin(entry.type) !== wanted && entry.amount === 0n,
        );
        if (cash.length !== 1 || otherItems.length !== 1) continue;
        let brand: string | undefined;
        try {
          const itemObj: any = await suiClient.getObject({
            objectId: otherItems[0].id,
            include: { json: true },
          });
          brand = brandOf(itemObj.object);
        } catch {
          /* item gone */
        }
        rows.push({
          venue: 'terminus',
          brand,
          itemId: otherItems[0].id,
          price: cash[0].amount,
          at: Number(swap.json.executed_ms) || 0,
          kind: 'ask',
          counterparty: '',
          itemType: otherItems[0].type,
          txDigest: swap.txDigest,
          maker: otherItems[0].owner,
          buyer: cash[0].owner,
        });
      }
    } catch {
      /* session gone or unreadable */
    }
  }
  return rows;
}

export type Reputation = {
  address: string;
  score: number | null;
  confidence: 'none' | 'low' | 'medium' | 'high';
  total: number;
  completed: number;
  expired?: number;
  expiredLocked?: number;
  cancelled?: number;
  completionRate?: number;
  uniqueCounterparties: number;
  roles?: Record<string, { completed: number; completionRate: number; medianSettleMs: number | null }>;
};

export async function fetchReputation(address: string): Promise<Reputation | null> {
  if (!TAPE_API || !/^0x[0-9a-fA-F]{1,64}$/.test(address)) return null;
  try {
    const response = await fetch(
      `${TAPE_API.replace(/\/$/, '')}/v1/reputation/${encodeURIComponent(address)}`,
      { signal: AbortSignal.timeout(6000) },
    );
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/** v5 indexer clears; separate from the legacy v1 tape. */
/** SettlementCompleted events carry the session id; the completed session
 * carries both expected baskets. Read the exact basket, like legacy clears. */
async function fetchV2RoomClears(): Promise<Clear[]> {
  const eventSets = await Promise.all(
    V2_TRUSTED_PACKAGE_IDS.map((packageId) =>
      events(`${packageId}::session::SettlementCompleted`).catch(() => [] as EventRow[]),
    ),
  );
  const wanted = normalizeMoveType(USDC_COIN_TYPE);
  const seen = new Set<string>();
  const rows: Clear[] = [];
  for (const event of eventSets.flat()) {
    const sessionId = String(event.json.session_id ?? '');
    if (!sessionId || seen.has(sessionId)) continue;
    seen.add(sessionId);
    try {
      const obj: any = await suiClient.getObject({ objectId: sessionId, include: { json: true } });
      const session = obj.object?.json;
      if (!session || Number(session.status) !== 3) continue;
      for (const side of ['expected_a', 'expected_b']) {
        const terms = Array.isArray(session[side]) ? session[side] : [];
        const normalized = terms.map((term: any) => ({
          addr: String(term.addr ?? ''),
          amount: BigInt(String(term.amount ?? 0)),
          type: normalizeMoveType(String(term.item_type ?? '')),
        }));
        const coin = (type: string) => normalizeMoveType(type.match(/::coin::Coin<(.+)>$/)?.[1] ?? type);
        const cash = normalized.filter((term) => term.amount > 0n && coin(term.type) === wanted);
        const items = normalized.filter((term) => term.amount === 0n);
        if (cash.length !== 1 || items.length !== 1) continue;
        rows.push({
          venue: 'terminus',
          itemId: items[0].addr,
          itemType: items[0].type,
          price: cash[0].amount,
          at: Number(session.executed_ms) || event.at,
          kind: 'ask',
          counterparty: '',
          txDigest: event.txDigest,
          maker: String(session.maker ?? ''),
          buyer: String(session.counterparty ?? ''),
        });
      }
    } catch {
      /* session gone or unreadable */
    }
  }
  return rows;
}

async function fetchIndexerClears(): Promise<Clear[]> {
  if (!TAPE_API) return [];
  try {
    const response = await fetch(`${TAPE_API.replace(/\/$/, '')}/v1/tape?limit=100`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return [];
    const payload = await response.json();
    return (payload.rows ?? []).map((row: any) => {
      const asset = row.assets?.[0] || {};
      return {
        venue: 'terminus' as const,
        itemId: String(asset.id || row.itemId || ''),
        price: BigInt(row.cash?.amount || row.price || 0),
        at: Number(row.timestamp || row.at) || 0,
        kind: row.role === 'buyer' ? ('bid' as const) : ('ask' as const),
        counterparty: String(row.counterparty || row.actor || ''),
        itemType: asset.type ? String(asset.type) : undefined,
        txDigest: row.txDigest ? String(row.txDigest) : undefined,
        maker: row.role === 'seller' ? String(row.actor || '') : undefined,
        buyer: row.role === 'buyer' ? String(row.actor || '') : undefined,
        brand: asset.gameId ? String(asset.gameId) : undefined,
      };
    });
  } catch {
    return [];
  }
}

/** Recent indexer prints for the live channel ticker. */
export async function fetchRecentTape(limit = 60): Promise<Clear[]> {
  if (!TAPE_API) return [];
  try {
    const response = await fetch(`${TAPE_API.replace(/\/$/, '')}/v1/tape?limit=${Math.min(Math.max(limit, 1), 100)}`, {
      signal: AbortSignal.timeout(7000),
      cache: 'no-store',
    });
    if (!response.ok) return [];
    const payload = await response.json();
    return (payload.rows ?? []).map((row: any) => {
      const asset = row.assets?.[0] || {};
      return {
        venue: 'terminus' as const,
        itemId: String(asset.id || row.itemId || ''),
        price: BigInt(row.cash?.amount || row.price || 0),
        at: Number(row.timestamp || row.at) || 0,
        kind: row.role === 'buyer' ? ('bid' as const) : ('ask' as const),
        counterparty: String(row.counterparty || row.actor || ''),
        itemType: asset.type ? String(asset.type) : undefined,
        txDigest: row.txDigest ? String(row.txDigest) : undefined,
        maker: row.role === 'seller' ? String(row.actor || '') : undefined,
        buyer: row.role === 'buyer' ? String(row.actor || '') : undefined,
        brand: asset.gameId ? String(asset.gameId) : undefined,
      };
    });
  } catch { return []; }
}

/** Cleared trades, currency-tagged (v6 `Cleared` event), newest first. */
export async function fetchTape(): Promise<Clear[]> {
  const [rows, taken] = await Promise.all([
    events(`${CLEARED_PACKAGE_ID}::market::Cleared`),
    events(`${MARKET_PACKAGE_ID}::market::Taken`),
  ]);
  const parties = new Map<string, { maker: string; buyer: string }>();
  for (const row of taken) {
    const key = `${row.json.item}|${row.json.price}|${row.timestamp}`;
    parties.set(key, { maker: String(row.json.maker), buyer: String(row.json.buyer) });
  }
  const wanted = normalizeMoveType(USDC_COIN_TYPE);
  const marketClears: Clear[] = rows
    .filter(({ json }) => normalizeMoveType(String(json.coin_type)) === wanted)
    .map(({ json, at, txDigest, timestamp }) => {
      const party = parties.get(`${json.item}|${json.price}|${timestamp}`);
      return {
      venue: 'market' as const,
      maker: party?.maker,
      buyer: party?.buyer,
      txDigest,
      itemId: String(json.item),
      price: BigInt(json.price),
      at: Number(json.at) || at,
      kind: Number(json.kind) === 1 ? ('bid' as const) : ('ask' as const),
      counterparty: '',
      };
    });
  const [roomClears, v2RoomClears, indexerClears] = await Promise.all([
    fetchRoomClears(),
    fetchV2RoomClears(),
    fetchIndexerClears(),
  ]);
  const clears: Clear[] = [...marketClears, ...roomClears, ...v2RoomClears, ...indexerClears]
    .filter((row, index, rows) =>
      index === rows.findIndex((other) =>
        other.itemId === row.itemId && other.at === row.at && other.txDigest === row.txDigest,
      ),
    )
    .sort((a, b) => b.at - a.at);

  const unique = [...new Set(clears.map((clear) => clear.itemId))].slice(0, 20);
  const meta = new Map<string, { name?: string; type?: string; brand?: string }>();
  for (const id of unique) {
    try {
      const obj: any = await suiClient.getObject({ objectId: id, include: { json: true, display: true } });
      const name = obj.object?.display?.data?.name ?? obj.object?.json?.name;
      meta.set(id, {
        name: name ? String(name) : undefined,
        type: obj.object?.type,
        brand: brandOf(obj.object),
      });
    } catch {
      /* item may be gone */
    }
  }
  return clears.map((clear) => ({
    ...clear,
    name: meta.get(clear.itemId)?.name ?? clear.name,
    itemType: meta.get(clear.itemId)?.type ?? clear.itemType,
    brand: meta.get(clear.itemId)?.brand,
  }));
}

export type TapeStats = {
  count: number;
  h24: number;
  d7: number;
  median: bigint | null;
  last: Clear | null;
};

export function summarizeTape(clears: Clear[]): TapeStats {
  const now = Date.now();
  const recent = clears.filter((clear) => now - clear.at < 7 * 86_400_000);
  const prices = recent.map((clear) => clear.price).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const median = prices.length ? prices[Math.floor(prices.length / 2)] : null;
  return {
    count: clears.length,
    h24: clears.filter((clear) => now - clear.at < 86_400_000).length,
    d7: recent.length,
    median,
    last: clears[0] ?? null,
  };
}
