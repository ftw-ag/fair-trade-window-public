import { Transaction } from '@mysten/sui/transactions';
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import { bcs } from '@mysten/bcs';
import initMoveBytecode, { update_constants } from '@mysten/move-bytecode-template';
import moveBytecodeWasmUrl from '@mysten/move-bytecode-template/web/move_bytecode_template_bg.wasm?url';
import {
  CETUS_GLOBAL_CONFIG_ID,
  CETUS_POOLS_ID,
  SUI_GRAPHQL_URL,
  TRADE_PACKAGE_ID,
} from '../config';
import { fetchKioskItems } from './kiosk';
import { isKnownInventoryItemType } from './ownedItems';
import { normalizeOwned, suiClient } from './sui';
import { safeImageUrl } from './safeUrl';
import coinTemplate from './milliCoinTemplate.json';
import {
  MILLI_CURVE_SUPPLY_RAW,
  MILLI_INITIAL_VIRTUAL_BASE,
  MILLI_INITIAL_VIRTUAL_QUOTE,
  MILLI_LP_RESERVE_RAW,
  milliTicker,
  type MilliMarketState,
} from './milliMath';

const ENV = ((import.meta as any).env ?? {}) as Record<string, string | undefined>;

// Calls target the latest published package. Events and Move types stay bound
// to the original package ID that first defined them.
const MILLI_ORIGINAL_PACKAGE_ID =
  '0x238f14f5ed3d406e25fa0671cb36bcc61d15772678fde63d71cbf553e329e22c';
export const MILLI_PACKAGE_ID =
  ENV.VITE_MILLI_PACKAGE_ID || '0x10b590eb48d9a51aaf7f114f6741aa02a27c51950ee644799a37f2ffbf633b94';
export const MILLI_REGISTRY_ID =
  ENV.VITE_MILLI_REGISTRY_ID || '0xb7d1e54d34d0f1ed3b78f17bd035dc729c580551a7a195ad8bd9ad12b9d38dfd';
export const MILLI_CLOCK_ID = '0x6';
export const MILLI_TESTNET_PREVIEW = true;

const LAUNCHED_EVENT = `${MILLI_ORIGINAL_PACKAGE_ID}::launch::Launched`;
const TRADED_EVENT = `${MILLI_ORIGINAL_PACKAGE_ID}::launch::Traded`;
// Modules newly defined in v2 keep the v2 package as their type origin.
const MIGRATED_EVENT = `${MILLI_PACKAGE_ID}::cetus_migration::Migrated`;

// Earlier MILLI-branded dev sacrifices are kept on-chain for provenance but
// are not product content in the FTW Labs feed.
const LEGACY_DEV_LAUNCHES = new Set([
  '0x1c7a193b26aa867d275f71c34d62000a210f059e7517589048ef90be89b1dbdd',
  '0x4c8f0c2e881aed1bbb4fcb2ecdbf4a940447dfefc97f8e5d3659d036573915e6',
]);

export type MilliLaunch = MilliMarketState & {
  id: string;
  nftId: string;
  name: string;
  image: string;
  ticker: string;
  creator: string;
  nftType: string;
  coinType: string;
  sequence: number;
  createdAtMs: number;
  completedAtMs: number;
  lpReserve: bigint;
  migration?: MilliMigration;
};

export type MilliMigration = {
  migrationId: string;
  poolId: string;
  positionId: string;
  creator: string;
  baseUsed: bigint;
  quoteUsed: bigint;
  baseDust: bigint;
  quoteDust: bigint;
  tickSpacing: number;
  atMs: number;
};

export type MilliTrade = {
  launchId: string;
  trader: string;
  isBuy: boolean;
  baseAmount: bigint;
  quoteGross: bigint;
  feeAmount: bigint;
  virtualBase: bigint;
  virtualQuote: bigint;
  curveBase: bigint;
  curveQuote: bigint;
  phase: number;
  atMs: number;
};

export type MilliNft = {
  objectId: string;
  type: string;
  name: string;
  image: string;
  kioskId?: string;
  kioskCapId?: string;
  locked?: boolean;
};

export type MilliCoinObject = {
  objectId: string;
  type: string;
  coinType: string;
  balance: bigint;
};

type OwnedObject = {
  objectId?: string;
  type?: string;
  json?: any;
  display?: any;
  content?: any;
};

let bytecodeInit: Promise<unknown> | null = null;

async function prepareBytecodeTool() {
  if (!bytecodeInit) {
    bytecodeInit = Promise.resolve(initMoveBytecode({ module_or_path: moveBytecodeWasmUrl }) as unknown).then(() => undefined);
  }
  await bytecodeInit;
}

function uint(value: unknown, fallback = 0n): bigint {
  try {
    if (value === undefined || value === null || value === '') return fallback;
    return BigInt(String(value));
  } catch {
    return fallback;
  }
}

function numberValue(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function fullType(value: string): string {
  return value.startsWith('0x') ? value : `0x${value}`;
}

export function milliTickerFromCoinType(coinType?: string): string {
  if (!coinType) return 'LABS';
  const parts = coinType.split('::');
  return parts[parts.length - 1]?.slice(0, 10) || 'LABS';
}

async function listAllOwnedObjects(address: string): Promise<OwnedObject[]> {
  const all: OwnedObject[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result: any = await suiClient.listOwnedObjects({
      owner: address,
      limit: 200,
      ...(cursor ? { cursor } : {}),
      include: { json: true, display: true },
    });
    all.push(...(result.objects ?? []));
    const next = result.nextCursor ?? result.cursor;
    if (!result.hasNextPage || !next) break;
    cursor = next;
  }
  return all;
}

function ownedType(object: OwnedObject): string {
  return String(object.type ?? object.content?.type ?? '');
}

function ownedJson(object: OwnedObject): any {
  return object.json ?? object.content?.fields ?? {};
}

function ownedDisplay(object: OwnedObject): any {
  return object.display?.output ?? object.display?.data ?? object.display ?? {};
}

function isCoinType(type: string): boolean {
  return /::coin::Coin</.test(type);
}

function parseMilliCoinType(type: string): string | null {
  const match = type.match(/::coin::Coin<(.+::milli_coin_template::MILLI_COIN_TEMPLATE)>$/);
  return match ? fullType(match[1]) : null;
}

function coinBalanceOf(object: OwnedObject): bigint {
  const json = ownedJson(object);
  return uint(json.balance ?? json.value ?? 0n);
}

export async function listMilliCoinObjects(address: string): Promise<MilliCoinObject[]> {
  const objects = await listAllOwnedObjects(address);
  return objects
    .map((object) => {
      const type = ownedType(object);
      const coinType = parseMilliCoinType(type);
      if (!coinType) return null;
      return {
        objectId: String(object.objectId ?? ownedJson(object).id ?? ''),
        type,
        coinType,
        balance: coinBalanceOf(object),
      } satisfies MilliCoinObject;
    })
    .filter((object): object is MilliCoinObject => Boolean(object?.objectId))
    .sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0));
}

export async function waitForNewMilliCoin(
  address: string,
  before: Set<string>,
  attempts = 24,
): Promise<MilliCoinObject> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const fresh = (await listMilliCoinObjects(address)).find((coin) => !before.has(coin.objectId));
    if (fresh) return fresh;
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  throw new Error('The coin package published, but the new coin is not indexed yet. Refresh and try again.');
}

export async function fetchMilliNfts(address: string): Promise<MilliNft[]> {
  const [objects, kioskItems] = await Promise.all([
    listAllOwnedObjects(address),
    fetchKioskItems(address, false).catch(() => []),
  ]);
  const nfts: MilliNft[] = [];
  const seen = new Set<string>();
  for (const object of objects) {
    const type = ownedType(object);
    if (!type || isCoinType(type)) continue;
    if (/::(?:package|kiosk|display|dynamic_field|transfer|clock|registry|publisher)::/.test(type)) continue;
    if (/::launch::(?:Launch|Registry)/.test(type)) continue;

    const display = ownedDisplay(object);
    const json = ownedJson(object);
    const explicitName =
      (typeof json?.name === 'string' && json.name.trim()) ||
      (typeof display?.name === 'string' && display.name.trim()) ||
      '';
    if (!explicitName && !isKnownInventoryItemType(type)) continue;

    const rawImage =
      (typeof json?.image_url === 'string' && json.image_url) ||
      (typeof json?.image === 'string' && json.image) ||
      (typeof display?.image_url === 'string' && display.image_url) ||
      (typeof display?.image === 'string' && display.image) ||
      '';
    const objectId = String(object.objectId ?? json?.id ?? '');
    if (!objectId) continue;
    const normalized = normalizeOwned({ ...object, objectId, type });
    const name = normalized.name || explicitName;
    if (!name) continue;
    seen.add(objectId);
    nfts.push({
      objectId,
      type,
      name: String(name).slice(0, 64),
      image: normalized.image || safeImageUrl(rawImage),
    });
  }

  // Inventory shows these separately from plain wallet objects. They can be
  // taken from the kiosk and locked in the same launch transaction.
  for (const item of kioskItems) {
    if (!item.objectId || seen.has(item.objectId)) continue;
    seen.add(item.objectId);
    nfts.push({
      objectId: item.objectId,
      type: item.itemType,
      name: String(item.name).slice(0, 64),
      image: safeImageUrl(item.image ?? ''),
      kioskId: item.kioskId,
      kioskCapId: item.capId,
      locked: item.locked,
    });
  }

  return nfts.sort((a, b) => Number(Boolean(a.locked)) - Number(Boolean(b.locked)) || a.name.localeCompare(b.name));
}

async function gqlEvents(type: string): Promise<Array<Record<string, any>>> {
  const response = await fetch(SUI_GRAPHQL_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: 'query($type:String!){events(filter:{type:$type},last:50){nodes{contents{json}}}}',
      variables: { type },
    }),
  });
  if (!response.ok) throw new Error(`Event index returned ${response.status}.`);
  const body: any = await response.json();
  if (body.errors?.length) throw new Error(String(body.errors[0]?.message ?? 'Event query failed.'));
  return (body.data?.events?.nodes ?? [])
    .map((node: any) => node.contents?.json)
    .filter(Boolean);
}

function parseTrade(raw: Record<string, any>): MilliTrade {
  return {
    launchId: String(raw.launch_id ?? ''),
    trader: String(raw.trader ?? ''),
    isBuy: Boolean(raw.is_buy),
    baseAmount: uint(raw.base_amount),
    quoteGross: uint(raw.quote_gross),
    feeAmount: uint(raw.fee_amount),
    virtualBase: uint(raw.virtual_base),
    virtualQuote: uint(raw.virtual_quote),
    curveBase: uint(raw.curve_base),
    curveQuote: uint(raw.curve_quote),
    phase: numberValue(raw.phase),
    atMs: numberValue(raw.at_ms),
  };
}

function parseMigration(raw: Record<string, any>): (MilliMigration & { launchId: string }) | null {
  const launchId = String(raw.launch_id ?? '');
  const migrationId = String(raw.migration_id ?? '');
  if (!launchId || !migrationId) return null;
  return {
    launchId,
    migrationId,
    poolId: String(raw.pool_id ?? ''),
    positionId: String(raw.position_id ?? ''),
    creator: String(raw.creator ?? ''),
    baseUsed: uint(raw.base_used),
    quoteUsed: uint(raw.quote_used),
    baseDust: uint(raw.base_dust),
    quoteDust: uint(raw.quote_dust),
    tickSpacing: numberValue(raw.tick_spacing),
    atMs: numberValue(raw.at_ms),
  };
}

type LaunchMeta = {
  id: string;
  nftId: string;
  name: string;
  image: string;
  creator: string;
  nftType: string;
  coinType: string;
  sequence: number;
  createdAtMs: number;
};

function launchFromObject(
  meta: LaunchMeta,
  json: any,
  fallback?: MilliTrade,
  migration?: MilliMigration,
): MilliLaunch {
  const initial = {
    virtualBase: MILLI_INITIAL_VIRTUAL_BASE,
    virtualQuote: MILLI_INITIAL_VIRTUAL_QUOTE,
    curveBase: MILLI_CURVE_SUPPLY_RAW,
    curveQuote: 0n,
    phase: 0,
  };
  const state = fallback
    ? {
        virtualBase: fallback.virtualBase,
        virtualQuote: fallback.virtualQuote,
        curveBase: fallback.curveBase,
        curveQuote: fallback.curveQuote,
        phase: fallback.phase,
      }
    : initial;

  const phase = json?.phase !== undefined ? numberValue(json.phase) : state.phase;
  const migratedTotalBase = migration ? migration.baseUsed + migration.baseDust : null;
  const migratedTotalQuote = migration ? migration.quoteUsed + migration.quoteDust : null;

  return {
    ...meta,
    image: safeImageUrl(json?.image_url ?? meta.image),
    name: String(json?.name ?? meta.name),
    creator: String(json?.creator ?? meta.creator),
    ticker: milliTicker(String(json?.name ?? meta.name)),
    virtualBase: json?.virtual_base !== undefined ? uint(json.virtual_base) : state.virtualBase,
    virtualQuote: json?.virtual_quote !== undefined ? uint(json.virtual_quote) : state.virtualQuote,
    curveBase: json?.base !== undefined ? uint(json.base) : state.curveBase,
    curveQuote: migratedTotalQuote !== null
      ? migratedTotalQuote
      : json?.quote !== undefined ? uint(json.quote) : state.curveQuote,
    phase,
    createdAtMs: json?.created_ms !== undefined ? numberValue(json.created_ms) : meta.createdAtMs,
    completedAtMs: json?.completed_ms !== undefined ? numberValue(json.completed_ms) : 0,
    lpReserve: migratedTotalBase !== null
      ? migratedTotalBase
      : json?.lp_reserve !== undefined ? uint(json.lp_reserve) : MILLI_LP_RESERVE_RAW,
    ...(migration ? { migration } : {}),
  };
}

export async function fetchMilliFeed(): Promise<{ launches: MilliLaunch[]; trades: MilliTrade[] }> {
  const [launchRows, tradeRows, migrationRows] = await Promise.all([
    gqlEvents(LAUNCHED_EVENT),
    gqlEvents(TRADED_EVENT),
    gqlEvents(MIGRATED_EVENT).catch(() => []),
  ]);

  const metaById = new Map<string, LaunchMeta>();
  for (const row of launchRows) {
    const id = String(row.launch_id ?? '');
    if (!id || LEGACY_DEV_LAUNCHES.has(id)) continue;
    const meta: LaunchMeta = {
      id,
      nftId: String(row.nft_id ?? ''),
      name: String(row.nft_name ?? 'Untitled sacrifice'),
      image: String(row.nft_image ?? ''),
      creator: String(row.creator ?? ''),
      nftType: fullType(String(row.nft_type ?? '')),
      coinType: fullType(String(row.coin_type ?? '')),
      sequence: numberValue(row.sequence),
      createdAtMs: numberValue(row.at_ms),
    };
    const current = metaById.get(id);
    if (!current || meta.createdAtMs >= current.createdAtMs) metaById.set(id, meta);
  }

  const trades = tradeRows.map(parseTrade).filter((trade) => trade.launchId);
  const latestTrade = new Map<string, MilliTrade>();
  for (const trade of trades) {
    const current = latestTrade.get(trade.launchId);
    if (!current || trade.atMs >= current.atMs) latestTrade.set(trade.launchId, trade);
  }

  const migrations = new Map<string, MilliMigration>();
  for (const raw of migrationRows) {
    const migration = parseMigration(raw);
    if (!migration) continue;
    migrations.set(migration.launchId, migration);
  }

  const ids = [...metaById.keys()].slice(0, 80);
  let objects: any[] = [];
  if (ids.length) {
    const result: any = await suiClient.getObjects({ objectIds: ids, include: { json: true } });
    objects = result.objects ?? [];
  }

  const launches = ids
    .map((id) => {
      const meta = metaById.get(id)!;
      const object = objects.find((entry: any) => entry.objectId === id);
      return launchFromObject(meta, object?.json ?? {}, latestTrade.get(id), migrations.get(id));
    })
    .sort((a, b) => b.createdAtMs - a.createdAtMs || b.sequence - a.sequence);

  return {
    launches,
    trades: trades.sort((a, b) => b.atMs - a.atMs),
  };
}

/** Read the launch ID out of the launch transaction's own events. */
export async function launchIdFromDigest(digest: string): Promise<string | null> {
  try {
    const result: any = await suiClient.waitForTransaction({ digest, include: { effects: true, events: true } });
    if (result?.$kind && result.$kind !== 'Transaction') return null;
    const tx = result?.Transaction ?? result?.transaction ?? result;
    const events: any[] = tx?.events ?? [];
    const event = events.find((entry) => String(entry.eventType ?? entry.type ?? '').endsWith('::launch::Launched'));
    const id = event?.json?.launch_id ?? event?.parsedJson?.launch_id;
    return id ? String(id) : null;
  } catch {
    return null;
  }
}

/** Wait for a submitted PTB and throw if its execution failed. */
export async function waitForMilliTx(digest: string): Promise<void> {
  const result: any = await suiClient.waitForTransaction({ digest, include: { effects: true, events: true } });
  if (result?.$kind && result.$kind !== 'Transaction') throw new Error('Transaction failed.');
  const tx = result?.Transaction ?? result?.transaction ?? result;
  const status = tx?.effects?.status;
  if (status && status.success === false) throw new Error(status.error ?? 'Transaction failed.');
}

function replaceBytecodeConstant(bytes: Uint8Array, oldValue: string, newValue: string): Uint8Array {
  if (oldValue === newValue) return bytes;
  return update_constants(
    bytes,
    bcs.string().serialize(newValue).toBytes(),
    bcs.string().serialize(oldValue).toBytes(),
    'Vector(U8)',
  );
}

export async function buildMilliPublishTx(meta: { name: string; symbol: string; image: string }): Promise<Transaction> {
  await prepareBytecodeTool();
  let bytes: Uint8Array = fromBase64(coinTemplate.module);
  bytes = replaceBytecodeConstant(bytes, 'TEMPLATE', meta.symbol.slice(0, 8));
  bytes = replaceBytecodeConstant(bytes, 'MILLI Template', meta.name.slice(0, 64));
  bytes = replaceBytecodeConstant(
    bytes,
    'One NFT. One million tokens. Locked forever.',
    'One NFT, locked forever. One million tokens, live in FTW Labs.',
  );
  const icon = /^https:\/\//.test(meta.image) ? meta.image.slice(0, 256) : '';
  bytes = replaceBytecodeConstant(bytes, '', icon);

  const tx = new Transaction();
  const [upgradeCap] = tx.publish({
    modules: [toBase64(bytes)],
    dependencies: coinTemplate.dependencies,
  });
  tx.moveCall({ target: '0x2::package::make_immutable', arguments: [upgradeCap] });
  tx.setGasBudget(1_500_000_000);
  return tx;
}

export function buildMilliLaunchTx(input: {
  nftType: string;
  nftId: string;
  kioskId?: string;
  kioskCapId?: string;
  coinObjectId: string;
  coinType: string;
  name: string;
  image: string;
}): Transaction {
  const tx = new Transaction();
  const nft = input.kioskId && input.kioskCapId
    ? tx.moveCall({
        target: '0x2::kiosk::take',
        typeArguments: [fullType(input.nftType)],
        arguments: [
          tx.object(input.kioskId),
          tx.object(input.kioskCapId),
          tx.pure.id(input.nftId),
        ],
      })
    : tx.object(input.nftId);
  tx.moveCall({
    target: `${MILLI_PACKAGE_ID}::launch::launch`,
    typeArguments: [fullType(input.nftType), fullType(input.coinType)],
    arguments: [
      tx.object(MILLI_REGISTRY_ID),
      nft,
      tx.object(input.coinObjectId),
      tx.pure.string(input.name.slice(0, 64)),
      tx.pure.string(input.image.slice(0, 512)),
      tx.object(MILLI_CLOCK_ID),
    ],
  });
  tx.setGasBudget(100_000_000);
  return tx;
}

export function buildMilliBuyTx(input: {
  launch: Pick<MilliLaunch, 'id' | 'nftType' | 'coinType'>;
  quoteInMist: bigint;
  minBaseOut: bigint;
}): Transaction {
  const tx = new Transaction();
  const [payment] = tx.splitCoins(tx.gas, [tx.pure.u64(input.quoteInMist)]);
  tx.moveCall({
    target: `${MILLI_PACKAGE_ID}::launch::buy`,
    typeArguments: [fullType(input.launch.nftType), fullType(input.launch.coinType)],
    arguments: [
      tx.object(input.launch.id),
      tx.object(MILLI_REGISTRY_ID),
      payment,
      tx.pure.u64(input.minBaseOut < 0n ? 0n : input.minBaseOut),
      tx.object(MILLI_CLOCK_ID),
    ],
  });
  tx.setGasBudget(100_000_000);
  return tx;
}

export function buildMilliSellTx(input: {
  launch: Pick<MilliLaunch, 'id' | 'nftType' | 'coinType'>;
  coinObjectIds: string[];
  baseInRaw: bigint;
  minQuoteOut: bigint;
}): Transaction {
  if (!input.coinObjectIds.length) throw new Error('No FTW Labs tokens in this wallet.');
  const tx = new Transaction();
  const source = input.coinObjectIds[0];
  if (input.coinObjectIds.length > 1) {
    tx.mergeCoins(tx.object(source), input.coinObjectIds.slice(1).map((id) => tx.object(id)));
  }
  const [tokens] = tx.splitCoins(tx.object(source), [tx.pure.u64(input.baseInRaw)]);
  tx.moveCall({
    target: `${MILLI_PACKAGE_ID}::launch::sell`,
    typeArguments: [fullType(input.launch.nftType), fullType(input.launch.coinType)],
    arguments: [
      tx.object(input.launch.id),
      tx.object(MILLI_REGISTRY_ID),
      tokens,
      tx.pure.u64(input.minQuoteOut < 0n ? 0n : input.minQuoteOut),
      tx.object(MILLI_CLOCK_ID),
    ],
  });
  tx.setGasBudget(100_000_000);
  return tx;
}

export function buildMilliMigrateTx(input: {
  launchId: string;
  nftType: string;
  coinType: string;
}): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${MILLI_PACKAGE_ID}::cetus_migration::migrate`,
    typeArguments: [fullType(input.nftType), fullType(input.coinType)],
    arguments: [
      tx.object(input.launchId),
      tx.object(CETUS_GLOBAL_CONFIG_ID),
      tx.object(CETUS_POOLS_ID),
      tx.object(MILLI_CLOCK_ID),
    ],
  });
  tx.setGasBudget(300_000_000);
  return tx;
}

export function buildMilliTestNftTx(name: string): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${TRADE_PACKAGE_ID}::test_nft::mint`,
    arguments: [
      tx.pure.string(name.slice(0, 64)),
      tx.pure.string('https://placehold.co/900x900/15110c/e8c06a/png?text=FTW%0ALAB'),
    ],
  });
  tx.setGasBudget(100_000_000);
  return tx;
}
