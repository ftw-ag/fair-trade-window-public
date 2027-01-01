import { Transaction } from '@mysten/sui/transactions';
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import { bcs } from '@mysten/bcs';
import initMoveBytecode, { update_constants } from '@mysten/move-bytecode-template';
import moveBytecodeWasmUrl from '@mysten/move-bytecode-template/web/move_bytecode_template_bg.wasm?url';
import { suiClient } from './sui';
import shareTemplate from './vaultcurveShareTemplate.json';
import { CETUS_GLOBAL_CONFIG_ID, CETUS_POOLS_ID, SUI_GRAPHQL_URL, SUI_NETWORK } from '../config';
import {
  normalizeVault,
  parseVaultType,
  validateVaultPayoutSplit,
  validateVaultProvenance,
  type VaultCurveVault,
} from './vaultcurveMath';

export * from './vaultcurveMath';

const ENV = ((import.meta as any).env ?? {}) as Record<string, string | undefined>;

const TESTNET_VAULTCURVE_V1_PACKAGE_ID = '0x8f8f3e340e0b8afc90a45d754fccb0ad14767a57fe6e88b3325bb2634c9e8660';
const TESTNET_VAULTCURVE_V1_REGISTRY_ID = '0x26ec8c008f562189a921a7c5f9bed7a2439e81f337cc830f6cd97d9d4fd8b181';
const TESTNET_VAULTCURVE_V2_PACKAGE_ID = '0x5ba28020e9fcf0d3ab85a915a0bf430c19ae1089d684e2acde0bae8995cfa805';
const TESTNET_VAULTCURVE_V2_REGISTRY_ID = '0x57d99a794d41dfb464dfd65bce2574e7bd0833543bc9a64e4acdc1d0d281de26';
const TESTNET_VAULTCURVE_V3_PACKAGE_ID = '0xcf4dcc075b7b9603baf41ccb16f0c6c48dc973113cb16f92aead7ecf86e812f6';
const TESTNET_VAULTCURVE_V3_REGISTRY_ID = '0x39adc5b1b82ebc3a82ea0fec087536f9b46c3e131431395403a9e6c55bc21807';
const TESTNET_DEFAULTS = SUI_NETWORK === 'testnet';

export type VaultCurveVersion = 'v1' | 'v2' | 'v3';
export type VaultCurveDeployment = {
  version: VaultCurveVersion;
  packageId: string;
  registryId: string;
  label: string;
};

const V1_PACKAGE_ID = ENV.VITE_VAULTCURVE_V1_PACKAGE_ID
  || ENV.VITE_VAULTCURVE_PACKAGE_ID
  || (TESTNET_DEFAULTS ? TESTNET_VAULTCURVE_V1_PACKAGE_ID : '');
const V1_REGISTRY_ID = ENV.VITE_VAULTCURVE_V1_REGISTRY_ID
  || ENV.VITE_VAULTCURVE_REGISTRY_ID
  || (TESTNET_DEFAULTS ? TESTNET_VAULTCURVE_V1_REGISTRY_ID : '');
const V2_PACKAGE_ID = ENV.VITE_VAULTCURVE_V2_PACKAGE_ID
  || (TESTNET_DEFAULTS ? TESTNET_VAULTCURVE_V2_PACKAGE_ID : '');
const V2_REGISTRY_ID = ENV.VITE_VAULTCURVE_V2_REGISTRY_ID
  || (TESTNET_DEFAULTS ? TESTNET_VAULTCURVE_V2_REGISTRY_ID : '');
const V3_PACKAGE_ID = ENV.VITE_VAULTCURVE_V3_PACKAGE_ID
  || (TESTNET_DEFAULTS ? TESTNET_VAULTCURVE_V3_PACKAGE_ID : '');
const V3_REGISTRY_ID = ENV.VITE_VAULTCURVE_V3_REGISTRY_ID
  || (TESTNET_DEFAULTS ? TESTNET_VAULTCURVE_V3_REGISTRY_ID : '');

export const VAULTCURVE_VERSIONS: VaultCurveDeployment[] = [
  { version: 'v1', packageId: V1_PACKAGE_ID, registryId: V1_REGISTRY_ID, label: 'VaultCurve v1' },
  { version: 'v2', packageId: V2_PACKAGE_ID, registryId: V2_REGISTRY_ID, label: 'VaultCurve v2 · Advanced' },
  { version: 'v3', packageId: V3_PACKAGE_ID, registryId: V3_REGISTRY_ID, label: 'VaultCurve v3 · Asset provenance & payout split' },
];

/** The active deployment for new launches. Earlier vaults remain readable. */
export const VAULTCURVE_PACKAGE_ID = V3_PACKAGE_ID;
export const VAULTCURVE_REGISTRY_ID = V3_REGISTRY_ID;
export const VAULTCURVE_V2_PACKAGE_ID = V2_PACKAGE_ID;
export const VAULTCURVE_V2_REGISTRY_ID = V2_REGISTRY_ID;
export const VAULTCURVE_V3_PACKAGE_ID = V3_PACKAGE_ID;
export const VAULTCURVE_V3_REGISTRY_ID = V3_REGISTRY_ID;

export function deploymentForVersion(version: VaultCurveVersion): VaultCurveDeployment | undefined {
  return VAULTCURVE_VERSIONS.find((item) => item.version === version);
}

export function deploymentForPackage(packageId: string): VaultCurveDeployment | undefined {
  const wanted = fullType(packageId).toLowerCase();
  return VAULTCURVE_VERSIONS.find((item) => item.packageId.toLowerCase() === wanted);
}

export const VAULT_SHARE_SUPPLY = 1_000_000_000_000_000n;

export type VaultShareCoin = {
  objectId: string;
  type: string;
  coinType: string;
  balance: bigint;
};

type OwnedObject = {
  objectId?: string;
  type?: string;
  json?: any;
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

function fullType(value: string): string {
  return value.startsWith('0x') ? value : `0x${value}`;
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

/**
 * Build the first signature of a VaultCurve launch: publish a fresh share
 * package, patch its metadata, and make it immutable in the same PTB.
 *
 * The publish creates a Coin<...::vaultcurve_coin_template::VAULTCURVE_COIN_TEMPLATE>
 * with the full 1,000,000-share supply owned by the sender. The vault creation
 * PTB consumes that coin.
 */
export async function buildVaultSharePublishTx(meta: {
  name: string;
  symbol: string;
  image: string;
}): Promise<Transaction> {
  await prepareBytecodeTool();
  let bytes: Uint8Array = fromBase64(shareTemplate.module);
  bytes = replaceBytecodeConstant(bytes, 'SHARE', meta.symbol.slice(0, 8));
  bytes = replaceBytecodeConstant(bytes, 'VaultCurve Share', meta.name.slice(0, 64));
  bytes = replaceBytecodeConstant(
    bytes,
    'One NFT. One million shares. Redeemable through the vault.',
    'One NFT, locked in a vault. One million shares, live on VaultCurve.',
  );
  const icon = /^https:\/\//.test(meta.image) ? meta.image.slice(0, 256) : '';
  bytes = replaceBytecodeConstant(bytes, '', icon);

  const tx = new Transaction();
  const [upgradeCap] = tx.publish({
    modules: [toBase64(bytes)],
    dependencies: shareTemplate.dependencies,
  });
  tx.moveCall({ target: '0x2::package::make_immutable', arguments: [upgradeCap] });
  tx.setGasBudget(1_500_000_000);
  return tx;
}

/** Build the second signature for the legacy V1 deployment. */
export function buildVaultCreateTx(input: {
  nftType: string;
  nftId: string;
  kioskId?: string;
  kioskCapId?: string;
  shareCoinObjectId: string;
  shareCoinType: string;
  name: string;
  image: string;
  targetRaiseMist: bigint;
  bMinMist: bigint;
  deadlineMs: bigint;
}): Transaction {
  const deployment = requireDeployment('v1');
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
    target: `${deployment.packageId}::vault_curve::create`,
    typeArguments: [fullType(input.nftType), fullType(input.shareCoinType)],
    arguments: [
      tx.object(deployment.registryId),
      nft,
      tx.object(input.shareCoinObjectId),
      tx.pure.string(input.name.slice(0, 96)),
      tx.pure.string(input.image.slice(0, 512)),
      tx.pure.u64(input.targetRaiseMist),
      tx.pure.u64(input.bMinMist),
      tx.pure.u64(input.deadlineMs),
      tx.object('0x6'),
    ],
  });
  tx.setGasBudget(100_000_000);
  return tx;
}

export type VaultCreateV2Input = {
  nftType: string;
  nftId: string;
  kioskId?: string;
  kioskCapId?: string;
  shareCoinObjectId: string;
  shareCoinType: string;
  name: string;
  image: string;
  targetRaiseMist: bigint;
  bMinMist: bigint;
  deadlineMs: bigint;
  auctionDurationMs: bigint;
  creatorRaiseBps: bigint;
  cetusTickSpacing: number;
};

/** Build the second signature for a new V2 vault with Advanced launch terms. */
export function buildVaultCreateV2Tx(input: VaultCreateV2Input): Transaction {
  const deployment = requireDeployment('v2');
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
    target: `${deployment.packageId}::vault_curve::create`,
    typeArguments: [fullType(input.nftType), fullType(input.shareCoinType)],
    arguments: [
      tx.object(deployment.registryId),
      nft,
      tx.object(input.shareCoinObjectId),
      tx.pure.string(input.name.slice(0, 96)),
      tx.pure.string(input.image.slice(0, 512)),
      tx.pure.u64(input.targetRaiseMist),
      tx.pure.u64(input.bMinMist),
      tx.pure.u64(input.deadlineMs),
      tx.pure.u64(input.auctionDurationMs),
      tx.pure.u64(input.creatorRaiseBps),
      tx.pure.u32(input.cetusTickSpacing),
      tx.object(CETUS_GLOBAL_CONFIG_ID),
      tx.object('0x6'),
    ],
  });
  tx.setGasBudget(100_000_000);
  return tx;
}

export type VaultCreateV3Input = VaultCreateV2Input & {
  assetDescription: string;
  provenanceUrl: string;
  payoutRecipients: string[];
  payoutBps: bigint[];
};

/** Build the second signature for an RWA-focused v3 vault. */
export function buildVaultCreateV3Tx(input: VaultCreateV3Input): Transaction {
  const deployment = requireDeployment('v3');
  const provenance = validateVaultProvenance(input.assetDescription, input.provenanceUrl);
  const payouts = validateVaultPayoutSplit(input.payoutRecipients, input.payoutBps);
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
    target: `${deployment.packageId}::vault_curve::create`,
    typeArguments: [fullType(input.nftType), fullType(input.shareCoinType)],
    arguments: [
      tx.object(deployment.registryId),
      nft,
      tx.object(input.shareCoinObjectId),
      tx.pure.string(input.name.slice(0, 96)),
      tx.pure.string(input.image.slice(0, 512)),
      tx.pure.string(provenance.description),
      tx.pure.string(provenance.provenanceUrl),
      tx.pure.u64(input.targetRaiseMist),
      tx.pure.u64(input.bMinMist),
      tx.pure.u64(input.deadlineMs),
      tx.pure.u64(input.auctionDurationMs),
      tx.pure.u64(input.creatorRaiseBps),
      tx.pure.u32(input.cetusTickSpacing),
      tx.pure.vector('address', payouts.recipients),
      tx.pure.vector('u64', payouts.bps),
      tx.object(CETUS_GLOBAL_CONFIG_ID),
      tx.object('0x6'),
    ],
  });
  tx.setGasBudget(150_000_000);
  return tx;
}

function ownedType(object: OwnedObject): string {
  return String(object.type ?? object.content?.type ?? '');
}

function ownedJson(object: OwnedObject): any {
  return object.json ?? object.content?.fields ?? {};
}

function parseVaultShareCoinType(type: string): string | null {
  const match = type.match(/::coin::Coin<(.+::vaultcurve_coin_template::VAULTCURVE_COIN_TEMPLATE)>$/);
  return match ? fullType(match[1]) : null;
}

async function listAllOwnedObjects(address: string): Promise<OwnedObject[]> {
  const all: OwnedObject[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result: any = await suiClient.listOwnedObjects({
      owner: address,
      limit: 200,
      ...(cursor ? { cursor } : {}),
      include: { json: true },
    });
    all.push(...(result.objects ?? []));
    const next = result.nextCursor ?? result.cursor;
    if (!result.hasNextPage || !next) break;
    cursor = next;
  }
  return all;
}

export async function listVaultShareCoins(address: string): Promise<VaultShareCoin[]> {
  const objects = await listAllOwnedObjects(address);
  return objects
    .map((object) => {
      const type = ownedType(object);
      const coinType = parseVaultShareCoinType(type);
      if (!coinType) return null;
      return {
        objectId: String(object.objectId ?? ownedJson(object).id ?? ''),
        type,
        coinType,
        balance: uint(ownedJson(object).balance ?? ownedJson(object).value ?? 0n),
      } satisfies VaultShareCoin;
    })
    .filter((coin): coin is VaultShareCoin => Boolean(coin?.objectId))
    .sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0));
}

/** Wait for the newly published share coin to appear in the sender's inventory. */
export async function waitForNewVaultShareCoin(
  address: string,
  before: Set<string>,
  attempts = 24,
): Promise<VaultShareCoin> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const fresh = (await listVaultShareCoins(address)).find((coin) => !before.has(coin.objectId));
    if (fresh) return fresh;
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  throw new Error('The share package published, but the new 1,000,000-share coin is not indexed yet. Refresh and try again.');
}

// === Chain reads ===

function requireConfig(): { packageId: string; registryId: string } {
  if (!VAULTCURVE_PACKAGE_ID || !VAULTCURVE_REGISTRY_ID) {
    throw new Error('VaultCurve v3 is not configured. Set VITE_VAULTCURVE_V3_PACKAGE_ID and VITE_VAULTCURVE_V3_REGISTRY_ID.');
  }
  return { packageId: VAULTCURVE_PACKAGE_ID, registryId: VAULTCURVE_REGISTRY_ID };
}

function requireDeployment(version: VaultCurveVersion): VaultCurveDeployment {
  const deployment = deploymentForVersion(version);
  if (!deployment?.packageId || !deployment.registryId) {
    throw new Error(`VaultCurve ${version} is not configured in this build.`);
  }
  return deployment;
}

function vaultDeployment(vault: VaultCurveVault): { packageId: string; registryId: string } {
  const packageId = fullType(vault.packageId || VAULTCURVE_PACKAGE_ID);
  const registryId = vault.registryId || deploymentForPackage(packageId)?.registryId || '';
  if (!packageId || !registryId) {
    throw new Error('This vault belongs to a package version that is not configured in this build.');
  }
  return { packageId, registryId };
}

async function vaultEvents(packageId: string, eventName: string, limit = 50): Promise<Array<Record<string, any>>> {
  const response = await fetch(SUI_GRAPHQL_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: 'query($type:String!,$last:Int!){events(filter:{type:$type},last:$last){nodes{contents{json}}}}',
      variables: { type: `${packageId}::vault_curve::${eventName}`, last: Math.max(1, Math.min(limit, 50)) },
    }),
  });
  const body: any = await response.json().catch(() => ({}));
  if (!response.ok || body.errors?.length) {
    throw new Error(String(body.errors?.[0]?.message ?? `VaultCurve event query failed (${response.status}).`));
  }
  return (body.data?.events?.nodes ?? [])
    .map((node: any) => node.contents?.json)
    .filter(Boolean);
}

export async function fetchVaultCurveVaults(limit = 50): Promise<VaultCurveVault[]> {
  const deployments = VAULTCURVE_VERSIONS.filter((item) => item.packageId);
  if (deployments.length === 0) return [];
  const queries = await Promise.allSettled(deployments.map((item) => vaultEvents(item.packageId, 'VaultCreated', limit)));
  const rows: Array<Record<string, any>> = [];
  let firstError: unknown = null;
  for (const query of queries) {
    if (query.status === 'fulfilled') rows.push(...query.value);
    else if (!firstError) firstError = query.reason;
  }
  if (rows.length === 0 && queries.every((query) => query.status === 'rejected')) throw firstError;
  const ids = [...new Set(rows
    .map((row) => String(row.vault_id ?? ''))
    .filter(Boolean)
    .map(fullType))];
  if (ids.length === 0) return [];
  const result: any = await suiClient.getObjects({ objectIds: ids, include: { json: true } });
  return (result.objects ?? [])
    .map((object: any) => withDeployment(normalizeVault(object)))
    .filter((vault: VaultCurveVault) => vault.id)
    .sort((a: VaultCurveVault, b: VaultCurveVault) => Number(b.createdAtMs - a.createdAtMs) || b.sequence - a.sequence);
}

export async function fetchVaultCurveVault(objectId: string): Promise<VaultCurveVault> {
  const result: any = await suiClient.getObjects({ objectIds: [fullType(objectId)], include: { json: true } });
  const object = result.objects?.[0];
  if (!object) throw new Error('That vault was not found.');
  return withDeployment(normalizeVault(object));
}

function withDeployment(vault: VaultCurveVault): VaultCurveVault {
  return {
    ...vault,
    registryId: deploymentForPackage(vault.packageId)?.registryId || '',
  };
}

export type VaultCurveCetusTier = {
  tickSpacing: number;
  feeRate: bigint;
  feePercent: number;
  label: string;
};

export const VAULTCURVE_CETUS_TIER_FALLBACKS: VaultCurveCetusTier[] = [
  { tickSpacing: 10, feeRate: 500n, feePercent: 0.05, label: '0.05%' },
  { tickSpacing: 60, feeRate: 2_500n, feePercent: 0.25, label: '0.25%' },
  { tickSpacing: 200, feeRate: 10_000n, feePercent: 1, label: '1%' },
  { tickSpacing: 220, feeRate: 20_000n, feePercent: 2, label: '2%' },
  { tickSpacing: 260, feeRate: 40_000n, feePercent: 4, label: '4%' },
];

/**
 * Read the live Cetus fee tiers. The tick spacing is what VaultCurve stores at
 * creation and validates against this same GlobalConfig.
 */
export async function fetchVaultCurveCetusTiers(): Promise<VaultCurveCetusTier[]> {
  try {
    const result: any = await suiClient.getObjects({
      objectIds: [CETUS_GLOBAL_CONFIG_ID],
      include: { json: true },
    });
    const json = result.objects?.[0]?.json ?? {};
    const entries: any[] = json.fee_tiers?.contents ?? json.fee_tiers ?? [];
    const tiers = entries
      .map((entry) => {
        const value = entry.value ?? entry;
        const feeRate = uint(value.fee_rate ?? value.feeRate);
        const tickSpacing = Number(entry.key ?? value.tick_spacing ?? value.tickSpacing);
        if (!Number.isFinite(tickSpacing) || tickSpacing <= 0 || feeRate <= 0n) return null;
        const feePercent = Number(feeRate) / 10_000;
        return {
          tickSpacing,
          feeRate,
          feePercent,
          label: `${feePercent}%`,
        } satisfies VaultCurveCetusTier;
      })
      .filter((tier): tier is VaultCurveCetusTier => Boolean(tier))
      .sort((a, b) => a.tickSpacing - b.tickSpacing);
    return tiers.length ? tiers : VAULTCURVE_CETUS_TIER_FALLBACKS;
  } catch {
    return VAULTCURVE_CETUS_TIER_FALLBACKS;
  }
}

/** Wait for a submitted VaultCurve PTB and throw if execution failed. */
export async function waitForVaultCurveTx(digest: string): Promise<void> {
  const result: any = await suiClient.waitForTransaction({ digest, include: { effects: true, events: true } });
  if (result?.$kind && result.$kind !== 'Transaction') throw new Error('Transaction failed.');
  const tx = result?.Transaction ?? result?.transaction ?? result;
  const status = tx?.effects?.status;
  if (status && status.success === false) throw new Error(status.error ?? 'Transaction failed.');
}

/** Read the new Vault id from the create transaction's own events. */
export async function vaultIdFromDigest(digest: string): Promise<string | null> {
  try {
    const result: any = await suiClient.waitForTransaction({ digest, include: { effects: true, events: true } });
    if (result?.$kind && result.$kind !== 'Transaction') return null;
    const tx = result?.Transaction ?? result?.transaction ?? result;
    const events: any[] = tx?.events ?? [];
    const event = events.find((entry) => String(entry.eventType ?? entry.type ?? '').endsWith('::vault_curve::VaultCreated'));
    const id = event?.json?.vault_id ?? event?.parsedJson?.vault_id;
    return id ? fullType(String(id)) : null;
  } catch {
    return null;
  }
}

export async function listVaultShareCoinObjects(address: string, shareType: string): Promise<VaultShareCoin[]> {
  const objects = await listAllOwnedObjects(address);
  const wanted = fullType(shareType);
  return objects
    .map((object) => {
      const type = ownedType(object);
      const match = type.match(/::coin::Coin<(.+)>$/);
      if (!match || fullType(match[1]) !== wanted) return null;
      return {
        objectId: String(object.objectId ?? ownedJson(object).id ?? ''),
        type,
        coinType: wanted,
        balance: uint(ownedJson(object).balance ?? ownedJson(object).value ?? 0n),
      } satisfies VaultShareCoin;
    })
    .filter((coin): coin is VaultShareCoin => Boolean(coin?.objectId))
    .sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0));
}

export { parseVaultType };
export type { VaultCurveVault };

// === Transaction builders ===

function vaultTypeArgs(vault: VaultCurveVault): [string, string] {
  return [fullType(vault.nftType), fullType(vault.shareType)];
}

function requirePool(vault: VaultCurveVault): string {
  if (!vault.poolId) throw new Error('This vault has no Cetus position yet.');
  return vault.poolId;
}

export function buildVaultBuyTx(vault: VaultCurveVault, amountMist: bigint, minBaseOut: bigint, sender: string): Transaction {
  const config = vaultDeployment(vault);
  const tx = new Transaction();
  const [payment] = tx.splitCoins(tx.gas, [tx.pure.u64(amountMist)]);
  const [bought] = tx.moveCall({
    target: `${config.packageId}::vault_curve::buy`,
    typeArguments: vaultTypeArgs(vault),
    arguments: [
      tx.object(vault.id),
      tx.object(config.registryId),
      payment,
      tx.pure.u64(minBaseOut),
      tx.object('0x6'),
    ],
  });
  tx.transferObjects([bought], sender);
  tx.setGasBudget(100_000_000);
  return tx;
}

export function buildVaultSellTx(vault: VaultCurveVault, shareCoinObjectId: string, minQuoteOut: bigint, sender: string): Transaction {
  const config = vaultDeployment(vault);
  const tx = new Transaction();
  const [proceeds] = tx.moveCall({
    target: `${config.packageId}::vault_curve::sell`,
    typeArguments: vaultTypeArgs(vault),
    arguments: [
      tx.object(vault.id),
      tx.object(config.registryId),
      tx.object(shareCoinObjectId),
      tx.pure.u64(minQuoteOut),
      tx.object('0x6'),
    ],
  });
  tx.transferObjects([proceeds], sender);
  tx.setGasBudget(100_000_000);
  return tx;
}

export function buildVaultBidTx(vault: VaultCurveVault, amountMist: bigint): Transaction {
  const config = vaultDeployment(vault);
  const tx = new Transaction();
  const [payment] = tx.splitCoins(tx.gas, [tx.pure.u64(amountMist)]);
  tx.moveCall({
    target: `${config.packageId}::vault_curve::bid`,
    typeArguments: vaultTypeArgs(vault),
    arguments: [tx.object(vault.id), payment, tx.object('0x6')],
  });
  tx.setGasBudget(100_000_000);
  return tx;
}

export function buildVaultGraduateTx(vault: VaultCurveVault): Transaction {
  const config = vaultDeployment(vault);
  const tx = new Transaction();
  tx.moveCall({
    target: `${config.packageId}::vault_cetus::graduate_to_cetus`,
    typeArguments: vaultTypeArgs(vault),
    arguments: [
      tx.object(vault.id),
      tx.object(CETUS_GLOBAL_CONFIG_ID),
      tx.object(CETUS_POOLS_ID),
      tx.object('0x6'),
    ],
  });
  tx.setGasBudget(400_000_000);
  return tx;
}

export function buildVaultSettleBuyoutTx(vault: VaultCurveVault): Transaction {
  const config = vaultDeployment(vault);
  const poolId = requirePool(vault);
  const tx = new Transaction();
  const target = vault.shareIsCoinA
    ? `${config.packageId}::vault_buyout::settle_buyout`
    : `${config.packageId}::vault_buyout::settle_buyout_reversed`;
  tx.moveCall({
    target,
    typeArguments: vaultTypeArgs(vault),
    arguments: [
      tx.object(vault.id),
      tx.object(CETUS_GLOBAL_CONFIG_ID),
      tx.object(poolId),
      tx.object('0x6'),
    ],
  });
  tx.setGasBudget(400_000_000);
  return tx;
}

export function buildVaultRedeemBuyoutTx(vault: VaultCurveVault, shareCoinObjectId: string, sender: string): Transaction {
  const config = vaultDeployment(vault);
  const tx = new Transaction();
  const [paid] = tx.moveCall({
    target: `${config.packageId}::vault_curve::redeem_buyout`,
    typeArguments: vaultTypeArgs(vault),
    arguments: [tx.object(vault.id), tx.object(shareCoinObjectId)],
  });
  tx.transferObjects([paid], sender);
  tx.setGasBudget(100_000_000);
  return tx;
}

export function buildVaultRedeemSoleTx(vault: VaultCurveVault, shareCoinObjectIds: string | string[]): Transaction {
  const config = vaultDeployment(vault);
  const poolId = requirePool(vault);
  const tx = new Transaction();
  const ids = Array.isArray(shareCoinObjectIds) ? shareCoinObjectIds : [shareCoinObjectIds];
  if (ids.length === 0) throw new Error('A share coin is required for sole-holder redemption.');
  const shares = tx.object(ids[0]);
  if (ids.length > 1) tx.mergeCoins(shares, ids.slice(1).map((id) => tx.object(id)));
  const target = vault.shareIsCoinA
    ? `${config.packageId}::vault_buyout::redeem_sole`
    : `${config.packageId}::vault_buyout::redeem_sole_reversed`;
  tx.moveCall({
    target,
    typeArguments: vaultTypeArgs(vault),
    arguments: [
      tx.object(vault.id),
      shares,
      tx.object(CETUS_GLOBAL_CONFIG_ID),
      tx.object(poolId),
      tx.object('0x6'),
    ],
  });
  tx.setGasBudget(400_000_000);
  return tx;
}

export function buildVaultUnwindTx(vault: VaultCurveVault): Transaction {
  const config = vaultDeployment(vault);
  const tx = new Transaction();
  tx.moveCall({
    target: `${config.packageId}::vault_curve::unwind`,
    typeArguments: vaultTypeArgs(vault),
    arguments: [tx.object(vault.id), tx.object('0x6')],
  });
  tx.setGasBudget(100_000_000);
  return tx;
}

export function buildVaultRedeemUnwindTx(vault: VaultCurveVault, shareCoinObjectId: string, sender: string): Transaction {
  const config = vaultDeployment(vault);
  const tx = new Transaction();
  const [paid] = tx.moveCall({
    target: `${config.packageId}::vault_curve::redeem_unwind`,
    typeArguments: vaultTypeArgs(vault),
    arguments: [tx.object(vault.id), tx.object(shareCoinObjectId)],
  });
  tx.transferObjects([paid], sender);
  tx.setGasBudget(100_000_000);
  return tx;
}
