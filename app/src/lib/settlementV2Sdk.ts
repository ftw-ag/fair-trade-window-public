import { Transaction } from '@mysten/sui/transactions';
import { USDC_COIN_TYPE } from '../config';
import settlementV2 from '../../shared/settlement-v2.json';
import { normalizeMoveType } from './sui';
import { buildCetusFundedCoin } from './cetusSwap';
import type { TradeItem } from './types';

/**
 * Settlement v2 adapter.
 *
 * The contract derives the fee and validates the expected basket. The client
 * only supplies the signed basket and exact deposits.
 */
export const V2_PACKAGE_ID = settlementV2.current;
export const V2_PRIOR_PACKAGE_ID = settlementV2.prior;
export const V2_PREVIOUS_PACKAGE_ID = settlementV2.previous;
export const V2_LEGACY_PACKAGE_IDS = settlementV2.legacy;
export const V2_TRUSTED_PACKAGE_IDS = [...new Set([V2_PACKAGE_ID, ...V2_LEGACY_PACKAGE_IDS])];

export const V2_CONFIG_ID =
  (import.meta as any).env?.VITE_SETTLEMENT_V2_CONFIG_ID ||
  '0x1ea5aa7287955ccf8a6fbcb37a1cd2cb955ee14af1c1dd7db233206be822f495';

export const V2_FEE_POLICY_ID =
  (import.meta as any).env?.VITE_SETTLEMENT_V2_FEE_POLICY_ID ||
  '0xfef9a0ec19df5817908f0e5ecd53832db7eeced876d50c5eb149dd98511b6712';

export const V2_USDC = USDC_COIN_TYPE;

export type V2Refs = {
  packageId: string;
  configId: string;
  feePolicyId: string;
  usdcType: string;
  clockId: string;
};

export const V2_REFS: V2Refs = {
  packageId: V2_PACKAGE_ID,
  configId: V2_CONFIG_ID,
  feePolicyId: V2_FEE_POLICY_ID,
  usdcType: V2_USDC,
  clockId: '0x6',
};

function sessionArg(tx: Transaction, sessionId: string, version: string) {
  return tx.sharedObjectRef({ objectId: sessionId, mutable: true, initialSharedVersion: version });
}

function definingType(value: string): string {
  // type_name::with_defining_ids renders framework addresses padded to 64 hex.
  // Match that representation for the on-chain expected-type comparison.
  return normalizeMoveType(value).replace(/0x([0-9a-fA-F]+)/g, (_, hex: string) =>
    `${hex.padStart(64, '0')}`,
  );
}

function expected(items: TradeItem[]) {
  return {
    ids: items.map((item) => item.objectId),
    types: items.map((item) => definingType(item.type)),
    amounts: items.map((item) => (item.coin ? BigInt(item.coin.amount) : 0n)),
  };
}

export function createSessionV2(
  tx: Transaction,
  input: {
    counterparty: string;
    ttlMs: number;
    maker: TradeItem[];
    taker: TradeItem[];
    feeCoin: any;
  },
) {
  const a = expected(input.maker);
  const b = expected(input.taker);
  return tx.moveCall({
    target: `${V2_PACKAGE_ID}::session::create_session`,
    typeArguments: [normalizeMoveType(V2_USDC)],
    arguments: [
      tx.object(V2_CONFIG_ID),
      tx.object(V2_FEE_POLICY_ID),
      tx.pure.address(input.counterparty),
      tx.pure.u64(input.ttlMs),
      tx.pure.vector('address', a.ids),
      tx.pure.vector('string', a.types),
      tx.pure.vector('u64', a.amounts),
      tx.pure.vector('address', b.ids),
      tx.pure.vector('string', b.types),
      tx.pure.vector('u64', b.amounts),
      input.feeCoin,
      tx.object(V2_REFS.clockId),
    ],
  });
}

export function depositV2(
  tx: Transaction,
  input: {
    sessionId: string;
    sessionVersion: string;
    item: TradeItem;
    slot: number;
    sender?: string;
    /** Current Cetus pool sqrt price, fetched during deposit preparation. */
    poolSqrtPrice?: bigint;
  },
) {
  const item = input.item;
  if (!item.coin) {
    return tx.moveCall({
      target: `${V2_PACKAGE_ID}::session::deposit`,
      typeArguments: [normalizeMoveType(V2_USDC), normalizeMoveType(item.type)],
      arguments: [
        sessionArg(tx, input.sessionId, input.sessionVersion),
        tx.object(item.objectId),
        tx.object(V2_REFS.clockId),
      ],
    });
  }
  const moveType = normalizeMoveType(item.type);
  const inner = moveType.match(/^0x2::coin::Coin<(.+)>$/)?.[1] ?? moveType;
  let coin: any;
  if (item.coin.fund) {
    if (!input.sender) throw new Error('The wallet address is required for a Cetus-funded deposit.');
    if (!input.poolSqrtPrice) throw new Error('The Cetus price guard was not prepared. Reopen the session and retry.');
    coin = buildCetusFundedCoin(tx, {
      item,
      sender: input.sender,
      poolSqrtPrice: input.poolSqrtPrice,
    });
  } else if (item.coin.fromBalance) {
    coin = tx.coin({ balance: BigInt(item.coin.amount), type: inner });
  } else {
    const source = inner === '0x2::sui::SUI' ? tx.gas : tx.object(item.objectId);
    [coin] = tx.splitCoins(source, [tx.pure.u64(item.coin.amount)]);
  }
  return tx.moveCall({
    target: `${V2_PACKAGE_ID}::session::deposit_coin`,
    typeArguments: [normalizeMoveType(V2_USDC), inner],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionVersion),
      coin,
      tx.pure.u64(input.slot),
      tx.object(V2_REFS.clockId),
    ],
  });
}

export function setReadyV2(
  tx: Transaction,
  input: { sessionId: string; sessionVersion: string; ready?: boolean },
) {
  return tx.moveCall({
    target: `${V2_PACKAGE_ID}::session::set_ready`,
    typeArguments: [normalizeMoveType(V2_USDC)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionVersion),
      tx.pure.bool(input.ready ?? true),
      tx.object(V2_REFS.clockId),
    ],
  });
}

export function beginSwapV2(
  tx: Transaction,
  input: { sessionId: string; sessionVersion: string },
) {
  return tx.moveCall({
    target: `${V2_PACKAGE_ID}::session::begin_swap`,
    typeArguments: [normalizeMoveType(V2_USDC)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionVersion),
      tx.object(V2_REFS.clockId),
    ],
  });
}

export function takeV2(
  tx: Transaction,
  input: {
    sessionId: string;
    sessionVersion: string;
    ticket: any;
    side: number;
    keySeq: bigint;
    type: string;
  },
) {
  return tx.moveCall({
    target: `${V2_PACKAGE_ID}::session::take_and_deliver`,
    typeArguments: [normalizeMoveType(V2_USDC), normalizeMoveType(input.type)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionVersion),
      input.ticket,
      tx.pure.u8(input.side),
      tx.pure.u64(input.keySeq),
    ],
  });
}

export function settleV2(
  tx: Transaction,
  input: { sessionId: string; sessionVersion: string; ticket: any },
) {
  return tx.moveCall({
    target: `${V2_PACKAGE_ID}::session::settle`,
    typeArguments: [normalizeMoveType(V2_USDC)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionVersion),
      input.ticket,
      tx.object(V2_CONFIG_ID),
      tx.object(V2_REFS.clockId),
    ],
  });
}

export function cancelV2(tx: Transaction, input: { sessionId: string; sessionVersion: string }) {
  return tx.moveCall({
    target: `${V2_PACKAGE_ID}::session::cancel`,
    typeArguments: [normalizeMoveType(V2_USDC)],
    arguments: [sessionArg(tx, input.sessionId, input.sessionVersion)],
  });
}

export function approveCancelV2(tx: Transaction, input: { sessionId: string; sessionVersion: string }) {
  return tx.moveCall({
    target: `${V2_PACKAGE_ID}::session::approve_cancel`,
    typeArguments: [normalizeMoveType(V2_USDC)],
    arguments: [sessionArg(tx, input.sessionId, input.sessionVersion)],
  });
}

export function expireV2(tx: Transaction, input: { sessionId: string; sessionVersion: string }) {
  return tx.moveCall({
    target: `${V2_PACKAGE_ID}::session::expire`,
    typeArguments: [normalizeMoveType(V2_USDC)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionVersion),
      tx.object(V2_REFS.clockId),
    ],
  });
}

export function withdrawV2(
  tx: Transaction,
  input: { sessionId: string; sessionVersion: string; keySeq: bigint; type: string },
) {
  return tx.moveCall({
    target: `${V2_PACKAGE_ID}::session::withdraw`,
    typeArguments: [normalizeMoveType(V2_USDC), normalizeMoveType(input.type)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionVersion),
      tx.pure.u64(input.keySeq),
    ],
  });
}
