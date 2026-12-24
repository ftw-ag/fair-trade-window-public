import { SUI_GRAPHQL_URL } from '../config';
import settlementV2 from '../../shared/settlement-v2.json';
import { Transaction } from '@mysten/sui/transactions';
import { BEASTS, BEAST_PACKAGE, BEAST_PACKAGE_LEGACY } from './beasts';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import {
  AGENT_REGISTRY_ID,
  CLOCK_ID,
  DEFAULT_NFT_IMAGE,
  GENERIC_NFT_IMAGE,
  FTW_PACKAGES,
  PACKAGE_ID,
  TRADE_PACKAGE_ID,
  TRADE_ORIGINAL_ID,
  GENERIC_NFT_TYPE,
  PROTOCOL_CONFIG_ID,
  FEE_POLICY_ID,
  FEE_PACKAGE_ID,
  GRADE_REGISTRY_ID,
  USDC_COIN_TYPE,
  SUI_NETWORK,
  SUI_RPC_URL,
} from '../config';
import { safeImageUrl } from './safeUrl';
import type { OwnedItem, TradeItem } from './types';

export const suiClient = new SuiGrpcClient({
  network: SUI_NETWORK,
  baseUrl: SUI_RPC_URL,
});

export function typeArg(type: string): string {
  const t = type.trim();
  return t.startsWith('0x') ? t : `0x${t}`;
}

export function shortAddress(address?: string | null): string {
  if (!address) return '—';
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function shortType(type?: string): string {
  if (!type) return 'object';
  const base = type.split('<')[0];
  const parts = base.split('::');
  return parts.length >= 3 ? `${parts[parts.length - 2]}::${parts[parts.length - 1]}` : base;
}

export function packageOf(type: string): string {
  return normalizeMoveType(type).split('::')[0];
}

/** The type's defining package is the unforgeable issuer. */
export function isFtwType(type: string): boolean {
  return FTW_PACKAGES.has(packageOf(type));
}

export function isGameLantern(type: string): boolean {
  return /::lantern::Lantern$/.test(type);
}

export function isBeast(type: string): boolean {
  return String(type || '').startsWith(`${BEAST_PACKAGE}::beasts::Beast`) || String(type || '').startsWith(`${BEAST_PACKAGE_LEGACY}::beasts::Beast`);
}

export function brandOf(obj: any): string | undefined {
  const display = obj?.display?.output ?? obj?.display?.data ?? obj?.display ?? {};
  const content = obj?.content?.dataType === 'moveObject' ? obj.content.fields : obj?.json;
  if (isGameLantern(String(obj?.type ?? ''))) return 'lantern';
  for (const key of ['brand', 'tier', 'collection']) {
    const value = content?.[key] ?? display?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

export function imageOf(obj: any): string {
  const display = obj?.display?.output ?? obj?.display?.data ?? obj?.display ?? {};
  const content = obj?.content?.dataType === 'moveObject' ? obj.content.fields : obj?.json;
  const raw =
    (typeof display?.image_url === 'string' && display.image_url) ||
    (typeof content?.image_url === 'string' && content.image_url) ||
    (typeof content?.metadata_uri === 'string' && content.metadata_uri) ||
    '';
  // Mixed content: an https app cannot render http images. Most hosts serve both.
  return safeImageUrl(raw);
}

export function normalizeOwned(obj: any): OwnedItem {
  const display = obj?.display?.output ?? obj?.display?.data ?? obj?.display ?? {};
  const content = obj?.content?.dataType === 'moveObject' ? obj.content.fields : obj?.json;
  const type = obj?.type ?? '';
  const image = imageOf(obj);
  const brand = brandOf(obj);
  const baseName =
    (typeof display?.name === 'string' && display.name) ||
    (typeof content?.name === 'string' && content.name) ||
    shortType(obj?.type);
  const isSlab = /::slab::Slab</.test(type);
  const inner = content?.item ?? {};
  const serial = isSlab ? content?.slab_serial : content?.serial;
  const mintedMs = isSlab ? content?.sealed_ms : content?.minted_ms;
  const slabBrand = isSlab ? inner?.brand : undefined;
  const isDeben = /::deben_auth::Note$/.test(type);
  const innerName = typeof inner?.name === 'string' ? inner.name : '';
  const slabName = innerName || baseName;
  const isLantern = isGameLantern(type);
  const beast = isBeast(type) ? BEASTS[Number(content?.species ?? 0) - 1] : null;
  return {
    objectId: obj?.objectId ?? '',
    type,
    brand: beast ? 'Aetherlings' : brand || slabBrand,
    serial: serial != null ? Number(serial) : undefined,
    slabScore: isSlab && content?.grade != null ? Number(content.grade) : undefined,
    name: beast
      ? beast.name
      : isLantern
      ? 'Aurora Lantern'
      : isSlab
        ? `${slabName} · Slab #${Number(content?.slab_serial ?? 0)}`
        : isDeben && serial
          ? `${baseName} #${serial}`
          : baseName,
    image:
      beast?.image ||
      image ||
      (isSlab && typeof inner?.image_url === 'string' ? inner.image_url : '') ||
      (type.endsWith('::test_nft::TestNFT')
        ? GENERIC_NFT_IMAGE
        : isDeben
          ? DEFAULT_NFT_IMAGE
          : ''),
    mintedMs: isLantern && content?.collected_ms != null ? Number(content.collected_ms) : (mintedMs != null ? Number(mintedMs) : undefined),
  };
}

/// `Coin<T>` -> `T`, because `deposit_coin<T>` takes the inner type as its type
/// argument while room items describe the whole coin type.
function innerCoinType(type: string): string {
  const match = type.match(/::coin::Coin<(.+)>$/);
  return match ? match[1] : type;
}

export function buildDeposit(
  tx: Transaction,
  sessionId: string,
  item: TradeItem,
  slot: number,
  split = false,
) {
  if (item.coin) {
    // SUI splits from the gas coin; other coins split from their source object.
    // fromBalance sources the exact amount from Sui's address balance (or merges
    // owned coins), so fragmented USDC no longer needs a manual merge.
    let coin;
    if (item.coin.fromBalance) {
      coin = tx.coin({
        balance: BigInt(item.coin.amount),
        type: innerCoinType(item.type),
      });
    } else {
      const source = item.type.includes('0x2::sui::SUI')
        ? tx.gas
        : tx.object(item.objectId);
      [coin] = tx.splitCoins(source, [tx.pure.u64(item.coin.amount)]);
    }
    tx.moveCall({
      target: `${TRADE_PACKAGE_ID}::trade::${split ? 'deposit_coin_split' : 'deposit_coin'}`,
      typeArguments: [innerCoinType(item.type)],
      arguments: [tx.object(sessionId), coin, tx.pure.u64(slot), tx.object(CLOCK_ID)],
    });
    return;
  }
  tx.moveCall({
    target: `${TRADE_PACKAGE_ID}::trade::${split ? 'deposit_split' : 'deposit'}`,
    typeArguments: [typeArg(item.type)],
    arguments: [tx.object(sessionId), tx.object(item.objectId), tx.object(CLOCK_ID)],
  });
}

export function buildSetReady(tx: Transaction, sessionId: string) {
  tx.moveCall({
    target: `${TRADE_PACKAGE_ID}::trade::set_ready`,
    arguments: [tx.object(sessionId), tx.pure.bool(true), tx.object(CLOCK_ID)],
  });
}

/**
 * Deliver by the escrow's own keys, never by the room array index: a settlement
 * that trusts array order breaks as soon as a party withdraws and re-deposits.
 */
const MARKET_COIN_TYPE = USDC_COIN_TYPE;

export function buildListForSale(
  tx: Transaction,
  item: TradeItem,
  priceMist: bigint,
  ttlMs: number,
) {
  tx.moveCall({
    target: `${PACKAGE_ID}::market::list`,
    typeArguments: [MARKET_COIN_TYPE, normalizeMoveType(item.type)],
    arguments: [
      tx.object(item.objectId),
      tx.pure.u64(priceMist),
      tx.pure.u64(ttlMs),
      tx.object(CLOCK_ID),
    ],
  });
}

export function buildTakeListing(
  tx: Transaction,
  listingId: string,
  itemType: string,
  priceUnits: bigint,
  paymentCoinId: string,
) {
  const [payment] = tx.splitCoins(tx.object(paymentCoinId), [tx.pure.u64(priceUnits)]);
  tx.moveCall({
    target: `${PACKAGE_ID}::market::take`,
    typeArguments: [MARKET_COIN_TYPE, normalizeMoveType(itemType)],
    arguments: [tx.object(listingId), payment, tx.object(CLOCK_ID)],
  });
}

export function buildTakeCart(
  tx: Transaction,
  listings: { id: string; itemType: string; price: bigint }[],
  paymentCoinId: string,
) {
  const payments = tx.splitCoins(
    tx.object(paymentCoinId),
    listings.map((listing) => tx.pure.u64(listing.price)),
  );
  listings.forEach((listing, index) => {
    tx.moveCall({
      target: `${PACKAGE_ID}::market::take`,
      typeArguments: [MARKET_COIN_TYPE, normalizeMoveType(listing.itemType)],
      arguments: [tx.object(listing.id), payments[index], tx.object(CLOCK_ID)],
    });
  });
}

export function buildCancelListing(tx: Transaction, listingId: string, itemType: string) {
  tx.moveCall({
    target: `${PACKAGE_ID}::market::cancel`,
    typeArguments: [MARKET_COIN_TYPE, normalizeMoveType(itemType)],
    arguments: [tx.object(listingId)],
  });
}

export function buildBurnDeben(tx: Transaction, packageId: string, objectId: string) {
  tx.moveCall({
    target: `${packageId}::deben_auth::burn`,
    arguments: [tx.object(objectId)],
  });
}

export function buildBurn(tx: Transaction, objectId: string, objectType = '') {
  // Old generic NFTs were minted by the legacy package; current ones use the
  // canonical TestNFT type. Calling the wrong package produces a TypeMismatch.
  const packageId = objectType.split('::')[0]?.toLowerCase();
  const current = packageId === TRADE_ORIGINAL_ID.toLowerCase() || packageId === TRADE_PACKAGE_ID.toLowerCase();
  tx.moveCall({
    target: `${current ? TRADE_PACKAGE_ID : PACKAGE_ID}::test_nft::burn`,
    arguments: [tx.object(objectId)],
  });
}

export function buildMintDeben(
  tx: Transaction,
  packageId: string,
  configId: string,
  feeId: string,
  brand: string,
  name: string,
  imageUrl: string,
  feeMist: bigint,
) {
  const [payment] = tx.splitCoins(tx.gas, [tx.pure.u64(feeMist)]);
  tx.moveCall({
    target: `${packageId}::deben_auth::mint_with_fee`,
    arguments: [
      tx.object(configId),
      tx.object(feeId),
      tx.pure.string(brand),
      tx.pure.string(name),
      tx.pure.string(imageUrl),
      payment,
      tx.object(CLOCK_ID),
    ],
  });
}

export function buildCreateBrand(
  tx: Transaction,
  packageId: string,
  capId: string,
  configId: string,
  brand: string,
  supplyCap: bigint,
  face: bigint,
) {
  tx.moveCall({
    target: `${packageId}::deben_auth::create_brand_with_cap`,
    arguments: [
      tx.object(capId),
      tx.object(configId),
      tx.pure.string(brand),
      tx.pure.u64(supplyCap),
      tx.pure.u64(face),
    ],
  });
}

export function buildSetCap(
  tx: Transaction,
  packageId: string,
  capId: string,
  configId: string,
  brand: string,
  supplyCap: bigint,
) {
  tx.moveCall({
    target: `${packageId}::deben_auth::set_cap_with_cap`,
    arguments: [tx.object(capId), tx.object(configId), tx.pure.string(brand), tx.pure.u64(supplyCap)],
  });
}

export function buildSetFace(
  tx: Transaction,
  packageId: string,
  capId: string,
  configId: string,
  brand: string,
  face: bigint,
) {
  tx.moveCall({
    target: `${packageId}::deben_auth::set_face_with_cap`,
    arguments: [tx.object(capId), tx.object(configId), tx.pure.string(brand), tx.pure.u64(face)],
  });
}

export function buildSetOpen(tx: Transaction, packageId: string, capId: string, configId: string, open: boolean) {
  tx.moveCall({
    target: `${packageId}::deben_auth::set_open_with_cap`,
    arguments: [tx.object(capId), tx.object(configId), tx.pure.bool(open)],
  });
}

export function buildSetFee(
  tx: Transaction,
  packageId: string,
  capId: string,
  feeId: string,
  treasury: string,
  feeMist: bigint,
) {
  tx.moveCall({
    target: `${packageId}::deben_auth::set_fee`,
    arguments: [tx.object(capId), tx.object(feeId), tx.pure.address(treasury), tx.pure.u64(feeMist)],
  });
}

export function buildCreatePolicy(
  tx: Transaction,
  packageId: string,
  capId: string,
  configId: string,
  perWallet: bigint,
  allowlistOnly: boolean,
) {
  tx.moveCall({
    target: `${packageId}::deben_auth::create_policy`,
    arguments: [
      tx.object(capId),
      tx.object(configId),
      tx.pure.u64(perWallet),
      tx.pure.bool(allowlistOnly),
    ],
  });
}

export function buildSetPolicy(
  tx: Transaction,
  packageId: string,
  capId: string,
  policyId: string,
  perWallet: bigint,
  allowlistOnly: boolean,
) {
  tx.moveCall({
    target: `${packageId}::deben_auth::set_policy`,
    arguments: [
      tx.object(capId),
      tx.object(policyId),
      tx.pure.u64(perWallet),
      tx.pure.bool(allowlistOnly),
    ],
  });
}

export function buildAllowMint(tx: Transaction, packageId: string, capId: string, policyId: string, account: string, allow: boolean) {
  tx.moveCall({
    target: `${packageId}::deben_auth::${allow ? 'allow_mint' : 'disallow_mint'}`,
    arguments: [tx.object(capId), tx.object(policyId), tx.pure.address(account)],
  });
}

export function buildTransferAuthority(tx: Transaction, packageId: string, capId: string, to: string) {
  tx.moveCall({
    target: `${packageId}::deben_auth::transfer_authority`,
    arguments: [tx.object(capId), tx.pure.address(to)],
  });
}

export function buildCreateBrandMeta(
  tx: Transaction,
  packageId: string,
  capId: string,
  configId: string,
  brand: string,
  issuer: string,
  image: string,
  docsHash: string,
  description: string,
) {
  tx.moveCall({
    target: `${packageId}::deben_auth::create_brand_meta`,
    arguments: [
      tx.object(capId),
      tx.object(configId),
      tx.pure.string(brand),
      tx.pure.string(issuer),
      tx.pure.string(image),
      tx.pure.string(docsHash),
      tx.pure.string(description),
      tx.object(CLOCK_ID),
    ],
  });
}

export function buildMintPolicy(
  tx: Transaction,
  packageId: string,
  configId: string,
  feeId: string,
  policyId: string,
  brand: string,
  name: string,
  imageUrl: string,
  feeMist: bigint,
) {
  const [payment] = tx.splitCoins(tx.gas, [tx.pure.u64(feeMist)]);
  tx.moveCall({
    target: `${packageId}::deben_auth::mint`,
    arguments: [
      tx.object(configId),
      tx.object(feeId),
      tx.object(policyId),
      tx.pure.string(brand),
      tx.pure.string(name),
      tx.pure.string(imageUrl),
      payment,
      tx.object(CLOCK_ID),
    ],
  });
}

export function buildUnslab(tx: Transaction, packageId: string, slabId: string, itemType: string) {
  tx.moveCall({
    target: `${packageId}::slab::unslab`,
    typeArguments: [normalizeMoveType(itemType)],
    arguments: [tx.object(slabId)],
  });
}

export function buildMintSandbox(tx: Transaction, packageId: string, name: string, imageUrl: string) {
  tx.moveCall({
    target: `${packageId}::sandbox::mint`,
    arguments: [tx.pure.string(name), tx.pure.string(imageUrl)],
  });
}

export function buildMintTestNft(tx: Transaction, name: string, imageUrl: string) {
  tx.moveCall({
    target: `${TRADE_PACKAGE_ID}::test_nft::mint`,
    arguments: [tx.pure.string(name), tx.pure.string(imageUrl)],
  });
}


export const TRADE_RECEIPT_TYPE = `0xcdb93506679e6a48424dec777adf437dd7359820f8cfe17633d4e9d608406a53::trade::TradeReceipt`;
// Upgrades can move receipt type derivation to a newer package. Query every
// trusted settlement-v2 package from the shared registry, never an arbitrary
// package that mimics the name.
const V2_RECEIPT_PACKAGES = [...new Set([settlementV2.current, ...settlementV2.legacy])];
export const V2_TRADE_RECEIPT_TYPES = V2_RECEIPT_PACKAGES.map(
  (id) => `${id}::session::TradeReceipt`,
);

export type TradeReceiptData = {
  id: string;
  sessionId: string;
  role: number;
  counterparty: string;
  itemsGiven: number;
  itemsReceived: number;
  settledMs: number;
};

/// Soulbound receipts are the only activity we can prove; read them all.
export async function fetchReceipts(owner: string): Promise<TradeReceiptData[]> {
  const out: TradeReceiptData[] = [];
  const seen = new Set<string>();
  for (const type of [TRADE_RECEIPT_TYPE, ...V2_TRADE_RECEIPT_TYPES]) {
    let cursor: string | null = null;
    for (let page = 0; page < 4; page += 1) {
      const res: any = await suiClient.listOwnedObjects({
        owner,
        type,
        limit: 50,
        cursor,
        include: { json: true },
      });
      for (const obj of res?.objects ?? []) {
        if (seen.has(obj.objectId)) continue;
        const json = obj?.json;
        if (!json) continue;
        seen.add(obj.objectId);
        out.push({
          id: obj.objectId,
          sessionId: String(json.session_id ?? ''),
          role: Number(json.role ?? 0),
          counterparty: String(json.counterparty ?? ''),
          itemsGiven: Number(json.items_given ?? 0),
          itemsReceived: Number(json.items_received ?? 0),
          settledMs: Number(json.settled_ms ?? 0),
        });
      }
      if (!res?.hasNextPage || !res?.cursor) break;
      cursor = res.cursor;
    }
  }
  return out;
}

export type SessionItemData = {
  keySeq: number;
  itemId: string;
  itemType: string;
};

export type SessionExpected = { addr: string; amount: bigint };

export type SessionData = {
  id: string;
  feeAmount?: bigint;
  initiator: string;
  counterparty: string;
  status: number;
  deadlineMs: number;
  aReady: boolean;
  bReady: boolean;
  offerA: SessionItemData[];
  offerB: SessionItemData[];
  expectedA: SessionExpected[];
  expectedB: SessionExpected[];
  cancelA: boolean;
  cancelB: boolean;
};

export function parseSession(obj: any): SessionData | null {
  const f = obj?.json;
  if (!f) return null;
  const items = (arr: any): SessionItemData[] =>
    (arr ?? []).map((i: any) => ({
      keySeq: Number(i.key_seq),
      itemId: String(i.item_id),
      itemType: String(i.item_type),
    }));
  return {
    id: obj.objectId,
    initiator: String(f.initiator ?? f.maker ?? ''),
    counterparty: String(f.counterparty),
    status: Number(f.status),
    deadlineMs: Number(f.deadline_ms),
    aReady: Boolean(f.a_ready),
    bReady: Boolean(f.b_ready),
    offerA: items(f.offer_a?.items),
    offerB: items(f.offer_b?.items),
    expectedA: (f.expected_a ?? f.offer_a?.expected ?? []).map((row: any) => ({ addr: String(row.addr), amount: BigInt(row.amount ?? 0) })),
    expectedB: (f.expected_b ?? f.offer_b?.expected ?? []).map((row: any) => ({ addr: String(row.addr), amount: BigInt(row.amount ?? 0) })),
    cancelA: Boolean(f.cancel_a),
    cancelB: Boolean(f.cancel_b),
    feeAmount: f.fee_amount != null ? BigInt(f.fee_amount) : undefined,
  };
}

/**
 * Cancel (open, before deadline) or expire (after deadline), then withdraw
 * every item on the caller's side. Returns the action used.
 */
export function buildRecover(
  tx: Transaction,
  session: SessionData,
  address: string,
): 'cancel' | 'expire' | 'withdraw' {
  const side =
    session.initiator === address ? 'a' : session.counterparty === address ? 'b' : null;
  if (!side) throw new Error('You are not a participant in this Terminus session.');
  const items = side === 'a' ? session.offerA : session.offerB;
  const now = Date.now();
  let action: 'cancel' | 'expire' | 'withdraw';

  if (session.status === 0 && now < session.deadlineMs) {
    tx.moveCall({
      target: `${TRADE_PACKAGE_ID}::trade::cancel_split`,
      arguments: [tx.object(session.id), tx.object(PROTOCOL_CONFIG_ID)],
    });
    action = 'cancel';
  } else if ((session.status === 0 || session.status === 1) && now >= session.deadlineMs) {
    tx.moveCall({
      target: `${TRADE_PACKAGE_ID}::trade::expire_split`,
      arguments: [tx.object(session.id), tx.object(CLOCK_ID), tx.object(PROTOCOL_CONFIG_ID)],
    });
    action = 'expire';
  } else if (session.status === 4) {
    action = 'withdraw';
  } else if (session.status === 1) {
    throw new Error('Both sides are ready. Wait for the deadline, then recover.');
  } else {
    throw new Error('This session cannot be recovered.');
  }

  for (const item of items) {
    tx.moveCall({
      target: `${TRADE_PACKAGE_ID}::trade::withdraw`,
      typeArguments: [normalizeMoveType(item.itemType)],
      arguments: [tx.object(session.id), tx.pure.u64(item.keySeq)],
    });
  }
  return action;
}

export function buildRecoverV2(
  tx: Transaction,
  session: SessionData,
  address: string,
  hostEscrow: string,
  guestEscrow: string | null,
  sessionSharedVersion: string,
): 'cancel' | 'expire' | 'withdraw' {
  const side =
    session.initiator === address ? 'a' : session.counterparty === address ? 'b' : null;
  if (!side) throw new Error('You are not a participant in this Terminus session.');
  const items = side === 'a' ? session.offerA : session.offerB;
  const now = Date.now();
  const sessionArg = () =>
    tx.sharedObjectRef({ objectId: session.id, mutable: true, initialSharedVersion: sessionSharedVersion });
  let action: 'cancel' | 'expire' | 'withdraw';

  if (session.status === 0 && now < session.deadlineMs) {
    tx.moveCall({
      target: guestEscrow
        ? `${TRADE_PACKAGE_ID}::trade::cancel_with_escrows`
        : `${TRADE_PACKAGE_ID}::trade::cancel_with_escrow`,
      typeArguments: [normalizeMoveType(USDC_COIN_TYPE)],
      arguments: guestEscrow
        ? [sessionArg(), tx.object(PROTOCOL_CONFIG_ID), tx.object(hostEscrow), tx.object(guestEscrow)]
        : [sessionArg(), tx.object(PROTOCOL_CONFIG_ID), tx.object(hostEscrow)],
    });
    action = 'cancel';
  } else if ((session.status === 0 || session.status === 1) && now >= session.deadlineMs) {
    tx.moveCall({
      target: guestEscrow
        ? `${TRADE_PACKAGE_ID}::trade::expire_with_escrows`
        : `${TRADE_PACKAGE_ID}::trade::expire_with_escrow`,
      typeArguments: [normalizeMoveType(USDC_COIN_TYPE)],
      arguments: guestEscrow
        ? [sessionArg(), tx.object(CLOCK_ID), tx.object(PROTOCOL_CONFIG_ID), tx.object(hostEscrow), tx.object(guestEscrow)]
        : [sessionArg(), tx.object(CLOCK_ID), tx.object(PROTOCOL_CONFIG_ID), tx.object(hostEscrow)],
    });
    action = 'expire';
  } else if (session.status === 4) {
    action = 'withdraw';
  } else if (session.status === 1) {
    throw new Error('Both sides are ready. Wait for the deadline, then recover.');
  } else {
    throw new Error('This session cannot be recovered.');
  }

  for (const item of items) {
    tx.moveCall({
      target: `${TRADE_PACKAGE_ID}::trade::withdraw`,
      typeArguments: [normalizeMoveType(item.itemType)],
      arguments: [sessionArg(), tx.pure.u64(item.keySeq)],
    });
  }
  return action;
}

export function buildMintBundleFrom(
  tx: Transaction,
  name: string,
  imageUrl: string,
  childIds: string[],
  recipient: string,
) {
  const children = tx.makeMoveVec({
    type: GENERIC_NFT_TYPE,
    elements: childIds.map((id) => tx.object(id)),
  });
  const bundle = tx.moveCall({
    target: `${TRADE_PACKAGE_ID}::test_nft::mint_bundle_from`,
    arguments: [tx.pure.string(name), tx.pure.string(imageUrl), children],
  });
  tx.transferObjects([bundle], tx.pure.address(recipient));
}

export function buildUnbundle(tx: Transaction, parentId: string, childId: string) {
  tx.moveCall({
    target: `${TRADE_PACKAGE_ID}::test_nft::unbundle_child`,
    arguments: [tx.object(parentId), tx.pure.id(childId)],
  });
}

export function buildBundleInto(
  tx: Transaction,
  parentId: string,
  childIds: string[],
  recipient: string,
) {
  const children = tx.makeMoveVec({
    type: GENERIC_NFT_TYPE,
    elements: childIds.map((id) => tx.object(id)),
  });
  const parent = tx.moveCall({
    target: `${TRADE_PACKAGE_ID}::test_nft::bundle_into`,
    arguments: [tx.object(parentId), children],
  });
  tx.transferObjects([parent], tx.pure.address(recipient));
}

// === Basket verification ===
//
// The contract records exactly what was deposited, not what the two sides
// agreed to. Before signing a ready or settle, compare the on-chain refs with
// the basket on screen so a substituted item cannot be delivered silently.

/**
 * `type_name::with_defining_ids` renders addresses as bare 64-char hex and only
 * the first one gets a prefix when passed around. Rewrite every address segment
 * to its canonical `0x…` form; the result is valid as a Move type argument.
 */
export function normalizeMoveType(value: string): string {
  return value.replace(/(?:0x)?[0-9a-fA-F]{32,64}/g, (match) => {
    const hex = match.replace(/^0x/i, '').toLowerCase().replace(/^0+/, '');
    return `0x${hex || '0'}`;
  });
}

const normalizeType = normalizeMoveType;

const isCoinRef = (ref: SessionItemData) => ref.itemType.includes('::coin::Coin<');

export function quickSideWarning(
  label: string,
  refs: SessionItemData[],
  items: TradeItem[],
): string | null {
  if (refs.length !== items.length) {
    return `${label} has ${refs.length} deposit(s) on Terminus but ${items.length} item(s) in the offer.`;
  }
  const objects = refs.filter((ref) => !isCoinRef(ref));
  const roomObjects = items.filter((item) => !item.coin);
  if (objects.length !== roomObjects.length) return `${label}'s deposit mix doesn't match the offer.`;
  const deposited = new Set(objects.map((ref) => ref.itemId.toLowerCase()));
  const missing = roomObjects.find((item) => !deposited.has(item.objectId.toLowerCase()));
  if (missing) return `${label} deposited a different item than "${missing.name}".`;
  return null;
}

export function quickBasketWarning(
  session: SessionData,
  makerItems: TradeItem[],
  takerItems: TradeItem[],
): string | null {
  return (
    quickSideWarning('The host', session.offerA, makerItems) ??
    quickSideWarning('The guest', session.offerB, takerItems) ??
    null
  );
}

/**
 * Strict check, including token amounts: a token deposit is a freshly split
 * coin, so its id can't match the offer — read the coin and compare balance.
 */
export async function verifyBasket(
  session: SessionData,
  makerItems: TradeItem[],
  takerItems: TradeItem[],
  ignore?: 'maker' | 'taker',
): Promise<string | null> {
  const sides = [
    { label: 'The host', refs: session.offerA, items: makerItems, skip: ignore === 'maker' },
    { label: 'The guest', refs: session.offerB, items: takerItems, skip: ignore === 'taker' },
  ];

  for (const { label, refs, items, skip } of sides) {
    if (skip) continue;
    const basic = quickSideWarning(label, refs, items);
    if (basic) return basic;

    const roomCoins = items.filter((item) => item.coin);
    const coinRefs = refs.filter(isCoinRef);
    if (roomCoins.length !== coinRefs.length) {
      return `${label}'s token deposit doesn't match the offer.`;
    }

    const deposited: { type: string; amount: bigint }[] = [];
    for (const ref of coinRefs) {
      try {
        const obj: any = await suiClient.getObject({
          objectId: ref.itemId,
          include: { json: true },
        });
        const balance = obj.object?.json?.balance;
        if (balance === undefined || balance === null) throw new Error('no balance');
        deposited.push({ type: normalizeType(ref.itemType), amount: BigInt(balance) });
      } catch {
        return `${label} deposited a token that could not be read. Do not settle.`;
      }
    }

    const expected = roomCoins.map((coin) => ({
      type: normalizeType(coin.type),
      amount: BigInt(coin.coin!.amount),
    }));
    const key = (entry: { type: string; amount: bigint }) => `${entry.type}:${entry.amount}`;
    const left = deposited.map(key).sort();
    const right = expected.map(key).sort();
    if (left.length !== right.length || left.some((value, index) => value !== right[index])) {
      return `${label}'s token amount doesn't match the offer.`;
    }
  }
  return null;
}

export type SessionRecord = {
  session: SessionData;
  packageId: string;
  objectType: string;
  sharedVersion: string;
};

export async function fetchSessionRecord(sessionId: string): Promise<SessionRecord | null> {
  const obj: any = await suiClient.getObject({
    objectId: sessionId,
    include: { json: true },
  });
  const session = parseSession(obj.object);
  if (!session) return null;
  const objectType = String(obj?.object?.type ?? '');
  return {
    session,
    packageId: objectType.split('::')[0] ?? '',
    objectType,
    sharedVersion: String((obj?.object?.owner as any)?.Shared?.initialSharedVersion ?? ''),
  };
}

export async function fetchSession(sessionId: string): Promise<SessionData | null> {
  const obj: any = await suiClient.getObject({
    objectId: sessionId,
    include: { json: true },
  });
  return parseSession(obj.object);
}

/** Item page fallback: gRPC first, then GraphQL, so a slow gRPC call can't
 * leave the page stuck on "Reading item…". */
export async function fetchObjectForPage(objectId: string): Promise<any> {
  try {
    const grpc: any = await Promise.race([
      suiClient.getObject({ objectId, include: { json: true, display: true } }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('rpc timeout')), 6000)),
    ]);
    if (grpc?.object) return grpc;
  } catch {
    /* fall through to GraphQL */
  }
  const res = await fetch(SUI_GRAPHQL_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `query($id: SuiAddress!) {
        object(address: $id) {
          address
          asMoveObject { contents { type { repr } json } }
        }
      }`,
      variables: { id: objectId },
    }),
  });
  const body = await res.json();
  const row = body.data?.object;
  const contents = row?.asMoveObject?.contents;
  if (!contents) throw new Error('Item not found.');
  return {
    object: {
      objectId,
      type: String(contents.type?.repr ?? ''),
      json: contents.json ?? {},
      display: { data: {} },
      owner: null,
    },
  };
}

/** GraphQL fallback for owned objects when gRPC listOwnedObjects stalls or
 * returns nothing in the browser. */
export async function fetchOwnedObjectsGraphql(owner: string, maxPages = 12): Promise<any[]> {
  const out: any[] = [];
  let after: string | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const res: any = await fetch(SUI_GRAPHQL_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: `query($owner: SuiAddress!, $after: String) {
          objects(filter: { owner: $owner }, first: 50, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              address
              asMoveObject { contents { type { repr } json } }
            }
          }
        }`,
        variables: { owner, after },
      }),
    });
    const body: any = await res.json();
    const conn: any = body.data?.objects;
    for (const node of conn?.nodes ?? []) {
      const contents = node.asMoveObject?.contents;
      if (!contents) continue;
      out.push({
        objectId: node.address,
        type: String(contents.type?.repr ?? ''),
        json: contents.json ?? {},
        display: { output: {} },
        owner,
      });
    }
    if (!conn?.pageInfo?.hasNextPage) break;
    after = conn.pageInfo.endCursor ?? null;
    if (!after) break;
  }
  return out;
}


export function buildSettleWithEscrows(
  tx: Transaction,
  sessionId: string,
  offers: { maker: SessionItemData[]; taker: SessionItemData[] },
  hostEscrow: string,
  guestEscrow: string,
  sessionSharedVersion: string,
  policySharedVersion: string,
) {
  const ticket = tx.moveCall({
    target: `${TRADE_PACKAGE_ID}::trade::begin_swap`,
    arguments: [tx.object(sessionId), tx.object(CLOCK_ID)],
  });
  const deliver = (refs: SessionItemData[], side: number) => {
    for (const ref of refs) {
      tx.moveCall({
        target: `${TRADE_PACKAGE_ID}::trade::take_and_deliver`,
        typeArguments: [normalizeMoveType(ref.itemType)],
        arguments: [
          tx.object(sessionId),
          ticket,
          tx.pure.u8(side),
          tx.pure.u64(ref.keySeq),
        ],
      });
    }
  };
  deliver(offers.maker, 0);
  deliver(offers.taker, 1);
  tx.moveCall({
    target: `${TRADE_PACKAGE_ID}::trade::settle_with_escrows_and_agents`,
    typeArguments: [normalizeMoveType(USDC_COIN_TYPE)],
    arguments: [
      tx.sharedObjectRef({ objectId: sessionId, mutable: true, initialSharedVersion: sessionSharedVersion }),
      ticket,
      tx.object(PROTOCOL_CONFIG_ID),
      tx.sharedObjectRef({ objectId: FEE_POLICY_ID, mutable: false, initialSharedVersion: policySharedVersion }),
      tx.object(hostEscrow),
      tx.object(guestEscrow),
      tx.object(AGENT_REGISTRY_ID),
      tx.object(CLOCK_ID),
    ],
  });
}

export async function fetchSharedVersion(objectId: string): Promise<string> {
  const obj: any = await suiClient.getObject({ objectId, include: { json: true } });
  return String((obj?.object?.owner as any)?.Shared?.initialSharedVersion ?? '');
}


export function buildCreateSharedEscrow(
  tx: Transaction,
  policySharedVersion: string,
  cash: bigint,
  items: number,
  counterparty: string,
  feeCoin: any,
  feeKey = 'default',
) {
  return tx.moveCall({
    target: `${FEE_PACKAGE_ID}::escrow::create_and_pay_shared_for`,
    typeArguments: [normalizeMoveType(USDC_COIN_TYPE)],
    arguments: [
      tx.sharedObjectRef({ objectId: FEE_POLICY_ID, mutable: false, initialSharedVersion: policySharedVersion }),
      tx.pure.string(feeKey),
      tx.pure.u64(cash),
      tx.pure.u64(items),
      tx.pure.address(counterparty),
      tx.object(feeCoin),
    ],
  });
}

export function buildCreateSessionV2(
  tx: Transaction,
  taker: string,
  ttlMs: number,
  makerItems: TradeItem[],
  takerItems: TradeItem[],
  escrowId: any,
) {
  const ids = (items: TradeItem[]) =>
    tx.pure.vector('address', items.map((item) => item.objectId));
  const amounts = (items: TradeItem[]) =>
    tx.pure.vector('u64', items.map((item) => (item.coin ? BigInt(item.coin.amount) : 0n)));
  return tx.moveCall({
    target: `${TRADE_PACKAGE_ID}::trade::create_session_v2`,
    arguments: [
      tx.object(PROTOCOL_CONFIG_ID),
      tx.pure.address(taker),
      tx.pure.u64(ttlMs),
      ids(makerItems),
      amounts(makerItems),
      ids(takerItems),
      amounts(takerItems),
      escrowId,
      tx.object(CLOCK_ID),
    ],
  });
}

export function buildAttachGuestEscrowId(
  tx: Transaction,
  sessionId: string,
  escrowId: any,
  sessionSharedVersion: string,
) {
  return tx.moveCall({
    target: `${TRADE_PACKAGE_ID}::trade::attach_guest_escrow_id`,
    arguments: [
      tx.sharedObjectRef({ objectId: sessionId, mutable: true, initialSharedVersion: sessionSharedVersion }),
      escrowId,
    ],
  });
}


export function buildRefundEscrow(tx: Transaction, escrowId: string) {
  return tx.moveCall({
    target: `${FEE_PACKAGE_ID}::escrow::refund`,
    typeArguments: [normalizeMoveType(USDC_COIN_TYPE)],
    arguments: [tx.object(escrowId)],
  });
}
