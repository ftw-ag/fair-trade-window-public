import { Transaction } from '@mysten/sui/transactions';
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import { bcs } from '@mysten/bcs';
import initMoveBytecode, { update_constants } from '@mysten/move-bytecode-template';
import moveBytecodeWasmUrl from '@mysten/move-bytecode-template/web/move_bytecode_template_bg.wasm?url';
import { suiClient } from './sui';
import shareTemplate from './vaultcurveShareTemplate.json';

const ENV = ((import.meta as any).env ?? {}) as Record<string, string | undefined>;

export const VAULTCURVE_PACKAGE_ID = ENV.VITE_VAULTCURVE_PACKAGE_ID || '';
export const VAULTCURVE_REGISTRY_ID = ENV.VITE_VAULTCURVE_REGISTRY_ID || '';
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

/** Build the second signature: lock the NFT and create the Vault. */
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
  if (!VAULTCURVE_PACKAGE_ID || !VAULTCURVE_REGISTRY_ID) {
    throw new Error('VaultCurve is not configured. Set VITE_VAULTCURVE_PACKAGE_ID and VITE_VAULTCURVE_REGISTRY_ID.');
  }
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
    target: `${VAULTCURVE_PACKAGE_ID}::vault_curve::create`,
    typeArguments: [fullType(input.nftType), fullType(input.shareCoinType)],
    arguments: [
      tx.object(VAULTCURVE_REGISTRY_ID),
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
