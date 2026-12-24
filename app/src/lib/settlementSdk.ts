import { Transaction } from '@mysten/sui/transactions';
import { normalizeMoveType } from './sui';
import type { OwnedItem, TradeItem } from './types';
import type { SessionData } from './sui';

/**
 * App-facing adapter for the canonical `settlement` package.
 *
 * The live app still uses the legacy trade_engine package. This module is the
 * only place that should know the canonical package name and entry points, so
 * deployment can switch package IDs without touching UI code.
 */

export const SETTLEMENT_PACKAGE_ID =
  (import.meta as any).env?.VITE_SETTLEMENT_PACKAGE_ID ||
  '0xc14edc5c4f3891bff2eccf8deac58a58123622c93f6bd0293a790f784c6b44bd';

export const SETTLEMENT_TYPE = `${SETTLEMENT_PACKAGE_ID}::trade::TradeSession`;
export const SETTLEMENT_ESCROW_TYPE = `${SETTLEMENT_PACKAGE_ID}::escrow::FeeEscrow`;

export type SettlementAsset = Pick<OwnedItem, 'objectId' | 'type'> & {
  name?: string;
  coin?: { amount: string };
};

export type SettlementRefs = {
  configId: string;
  clockId?: string;
  policyId: string;
  agentRegistryId: string;
  usdcType: string;
};

export const SETTLEMENT_REFS: SettlementRefs = {
  configId: '0x3bc4a4445ecd219d799f1ea48429e46dd891126f73de31345f49e5d87ef080b6',
  clockId: '0x6',
  policyId: '0x01cf4e6640189bdd8fd21f89d41d609d42c4b9936027dc8eb622fd66feb4286f',
  agentRegistryId: '0x38180888480f175d6c2d5c205aab05a5c7f4f1702ee236a7249eccad56109b75',
  usdcType: '0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC',
};

function packageId(): string {
  if (!SETTLEMENT_PACKAGE_ID || SETTLEMENT_PACKAGE_ID === '0x0') {
    throw new Error('Settlement package is not configured.');
  }
  return SETTLEMENT_PACKAGE_ID;
}

function sessionArg(tx: Transaction, sessionId: string, version: string) {
  return tx.sharedObjectRef({
    objectId: sessionId,
    mutable: true,
    initialSharedVersion: version,
  });
}

function expected(items: SettlementAsset[]) {
  return {
    ids: items.map((item) => item.objectId),
    amounts: items.map((item) => (item.coin ? BigInt(item.coin.amount) : 0n)),
  };
}

/** Create a session with a host FeeEscrow already attached. */
export function buildCreateSession(
  tx: Transaction,
  input: {
    configId: string;
    counterparty: string;
    ttlMs: number;
    maker: SettlementAsset[];
    taker: SettlementAsset[];
    hostEscrowId: any;
    clockId?: string;
  },
) {
  const a = expected(input.maker);
  const b = expected(input.taker);
  return tx.moveCall({
    target: `${packageId()}::trade::create_session`,
    arguments: [
      tx.object(input.configId),
      tx.pure.address(input.counterparty),
      tx.pure.u64(input.ttlMs),
      tx.pure.vector('address', a.ids),
      tx.pure.vector('u64', a.amounts),
      tx.pure.vector('address', b.ids),
      tx.pure.vector('u64', b.amounts),
      input.hostEscrowId,
      tx.object(input.clockId || '0x6'),
    ],
  });
}

/** Create a USDC fee escrow for either side. */
export function buildCreateFeeEscrow(
  tx: Transaction,
  input: {
    policyId: string;
    policySharedVersion: string;
    key: string;
    cash: bigint;
    items: bigint;
    counterparty: string;
    fee: bigint;
    feeCoin?: any;
    usdcType?: string;
  },
) {
  return tx.moveCall({
    target: `${packageId()}::escrow::create_and_pay_shared_for`,
    typeArguments: [normalizeMoveType(input.usdcType || SETTLEMENT_REFS.usdcType)],
    arguments: [
      tx.sharedObjectRef({
        objectId: input.policyId,
        mutable: false,
        initialSharedVersion: input.policySharedVersion,
      }),
      tx.pure.string(input.key),
      tx.pure.u64(input.cash),
      tx.pure.u64(input.items),
      tx.pure.address(input.counterparty),
      input.feeCoin ?? tx.coin({ balance: input.fee, type: input.usdcType || SETTLEMENT_REFS.usdcType }),
    ],
  });
}

export function buildAttachGuestEscrow(
  tx: Transaction,
  input: { sessionId: string; sessionSharedVersion: string; escrowId: any },
) {
  return tx.moveCall({
    target: `${packageId()}::trade::attach_guest_escrow`,
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionSharedVersion),
      input.escrowId,
    ],
  });
}

export function buildDeposit(
  tx: Transaction,
  input: {
    sessionId: string;
    sessionSharedVersion: string;
    asset: SettlementAsset;
    clockId?: string;
  },
) {
  return tx.moveCall({
    target: `${packageId()}::trade::deposit`,
    typeArguments: [normalizeMoveType(input.asset.type)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionSharedVersion),
      tx.object(input.asset.objectId),
      tx.object(input.clockId || '0x6'),
    ],
  });
}

export function buildDepositCoin(
  tx: Transaction,
  input: {
    sessionId: string;
    sessionSharedVersion: string;
    coinId: string;
    type: string;
    slot: bigint;
    clockId?: string;
  },
) {
  return tx.moveCall({
    target: `${packageId()}::trade::deposit_coin`,
    typeArguments: [normalizeMoveType(input.type)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionSharedVersion),
      tx.object(input.coinId),
      tx.pure.u64(input.slot),
      tx.object(input.clockId || '0x6'),
    ],
  });
}

export function buildWithdraw(
  tx: Transaction,
  input: { sessionId: string; sessionSharedVersion: string; type: string; keySeq: bigint },
) {
  return tx.moveCall({
    target: `${packageId()}::trade::withdraw`,
    typeArguments: [normalizeMoveType(input.type)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionSharedVersion),
      tx.pure.u64(input.keySeq),
    ],
  });
}

export function buildSetReady(
  tx: Transaction,
  input: { sessionId: string; sessionSharedVersion: string; ready: boolean; clockId?: string },
) {
  return tx.moveCall({
    target: `${packageId()}::trade::set_ready`,
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionSharedVersion),
      tx.pure.bool(input.ready),
      tx.object(input.clockId || '0x6'),
    ],
  });
}

export function buildBeginSwap(
  tx: Transaction,
  input: { sessionId: string; sessionSharedVersion: string; clockId?: string },
) {
  return tx.moveCall({
    target: `${packageId()}::trade::begin_swap`,
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionSharedVersion),
      tx.object(input.clockId || '0x6'),
    ],
  });
}

export function buildTakeAndDeliver(
  tx: Transaction,
  input: {
    sessionId: string;
    sessionSharedVersion: string;
    ticket: any;
    side: number;
    keySeq: bigint;
    type: string;
  },
) {
  return tx.moveCall({
    target: `${packageId()}::trade::take_and_deliver`,
    typeArguments: [normalizeMoveType(input.type)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionSharedVersion),
      input.ticket,
      tx.pure.u8(input.side),
      tx.pure.u64(input.keySeq),
    ],
  });
}

export function buildSettle(
  tx: Transaction,
  input: {
    sessionId: string;
    sessionSharedVersion: string;
    ticket: any;
    configId: string;
    policyId: string;
    policySharedVersion: string;
    hostEscrowId: any;
    guestEscrowId: string;
    registryId: string;
    usdcType?: string;
    clockId?: string;
  },
) {
  return tx.moveCall({
    target: `${packageId()}::trade::settle`,
    typeArguments: [normalizeMoveType(input.usdcType || SETTLEMENT_REFS.usdcType)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionSharedVersion),
      input.ticket,
      tx.object(input.configId),
      tx.sharedObjectRef({
        objectId: input.policyId,
        mutable: false,
        initialSharedVersion: input.policySharedVersion,
      }),
      tx.object(input.hostEscrowId),
      tx.object(input.guestEscrowId),
      tx.object(input.registryId),
      tx.object(input.clockId || '0x6'),
    ],
  });
}

export function buildCancel(
  tx: Transaction,
  input: {
    sessionId: string;
    sessionSharedVersion: string;
    configId: string;
    hostEscrowId: any;
    guestEscrowId: string;
    usdcType?: string;
  },
) {
  return tx.moveCall({
    target: `${packageId()}::trade::cancel`,
    typeArguments: [normalizeMoveType(input.usdcType || SETTLEMENT_REFS.usdcType)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionSharedVersion),
      tx.object(input.configId),
      tx.object(input.hostEscrowId),
      tx.object(input.guestEscrowId),
    ],
  });
}

export function buildExpire(
  tx: Transaction,
  input: {
    sessionId: string;
    sessionSharedVersion: string;
    configId: string;
    hostEscrowId: any;
    guestEscrowId: string;
    usdcType?: string;
    clockId?: string;
  },
) {
  return tx.moveCall({
    target: `${packageId()}::trade::expire`,
    typeArguments: [normalizeMoveType(input.usdcType || SETTLEMENT_REFS.usdcType)],
    arguments: [
      sessionArg(tx, input.sessionId, input.sessionSharedVersion),
      tx.object(input.clockId || '0x6'),
      tx.object(input.configId),
      tx.object(input.hostEscrowId),
      tx.object(input.guestEscrowId),
    ],
  });
}


export function canonicalMode(): boolean {
  // New rooms use canonical settlement. `?legacy=1` is an explicit escape
  // hatch for testing old rooms; `?canonical=1` remains accepted.
  return new URLSearchParams(window.location.search).get('legacy') !== '1';
}

function itemList(items: TradeItem[]): SettlementAsset[] {
  return items.map((item) => ({
    objectId: item.objectId,
    type: item.type,
    name: item.name,
    coin: item.coin,
  }));
}

/** App-shaped wrapper for the host escrow. */
export function buildCanonicalHostEscrow(
  tx: Transaction,
  input: {
    policySharedVersion: string;
    cash: bigint;
    items: number;
    counterparty: string;
    feeCoin: any;
    key: string;
  },
) {
  return buildCreateFeeEscrow(tx, {
    policyId: SETTLEMENT_REFS.policyId,
    policySharedVersion: input.policySharedVersion,
    key: input.key,
    cash: input.cash,
    items: BigInt(input.items),
    counterparty: input.counterparty,
    fee: 0n,
    feeCoin: input.feeCoin,
  } as any);
}

/** App-shaped wrapper for the canonical session creation. */
export function buildCanonicalCreateSession(
  tx: Transaction,
  input: { taker: string; ttlMs: number; maker: TradeItem[]; takerItems: TradeItem[]; escrowId: any },
) {
  return buildCreateSession(tx, {
    configId: SETTLEMENT_REFS.configId,
    counterparty: input.taker,
    ttlMs: input.ttlMs,
    maker: itemList(input.maker),
    taker: itemList(input.takerItems),
    hostEscrowId: input.escrowId,
  });
}

export function buildCanonicalAttachGuestEscrow(
  tx: Transaction,
  input: { sessionId: string; sessionSharedVersion: string; escrowId: any },
) {
  return buildAttachGuestEscrow(tx, input);
}

export function buildCanonicalDeposit(
  tx: Transaction,
  input: { sessionId: string; sessionSharedVersion: string; item: TradeItem; slot: number },
) {
  const item = input.item;
  if (!item.coin) {
    return buildDeposit(tx, {
      sessionId: input.sessionId,
      sessionSharedVersion: input.sessionSharedVersion,
      asset: item,
    });
  }
  // Canonical deposit has a separate coin path. Using trade::deposit here
  // aborts with EAmountMismatch(16) because the expected amount is non-zero.
  const moveType = normalizeMoveType(item.type);
  const inner = moveType.match(/^0x2::coin::Coin<(.+)>$/)?.[1] ?? moveType;
  let coin: any;
  if (item.coin.fromBalance) {
    coin = tx.coin({ balance: BigInt(item.coin.amount), type: inner });
  } else {
    const source = inner === '0x2::sui::SUI' ? tx.gas : tx.object(item.objectId);
    [coin] = tx.splitCoins(source, [tx.pure.u64(item.coin.amount)]);
  }
  return tx.moveCall({
    target: `${packageId()}::trade::deposit_coin`,
    typeArguments: [inner],
    arguments: [
      tx.sharedObjectRef({
        objectId: input.sessionId,
        mutable: true,
        initialSharedVersion: input.sessionSharedVersion,
      }),
      coin,
      tx.pure.u64(input.slot),
      tx.object(SETTLEMENT_REFS.clockId || '0x6'),
    ],
  });
}

export function buildCanonicalSetReady(
  tx: Transaction,
  input: { sessionId: string; sessionSharedVersion: string; ready: boolean },
) {
  return buildSetReady(tx, input);
}

export function buildCanonicalSettle(
  tx: Transaction,
  input: {
    sessionId: string;
    sessionSharedVersion: string;
    ticket: any;
    policySharedVersion: string;
    hostEscrowId: any;
    guestEscrowId: string;
  },
) {
  return buildSettle(tx, {
    sessionId: input.sessionId,
    sessionSharedVersion: input.sessionSharedVersion,
    ticket: input.ticket,
    configId: SETTLEMENT_REFS.configId,
    policyId: SETTLEMENT_REFS.policyId,
    policySharedVersion: input.policySharedVersion,
    hostEscrowId: input.hostEscrowId,
    guestEscrowId: input.guestEscrowId,
    registryId: SETTLEMENT_REFS.agentRegistryId,
  });
}

/** Canonical recovery: cancel/expire both escrows, then withdraw the signer's items. */
export function buildCanonicalRecover(
  tx: Transaction,
  session: SessionData,
  address: string,
  hostEscrow: string,
  guestEscrow: string | null,
  sessionSharedVersion: string,
): 'cancel' | 'expire' | 'withdraw' {
  const side = session.initiator === address ? 'a' : session.counterparty === address ? 'b' : null;
  if (!side) throw new Error('You are not a participant in this Terminus session.');
  const items = side === 'a' ? session.offerA : session.offerB;
  const now = Date.now();
  const sessionArg = () =>
    tx.sharedObjectRef({
      objectId: session.id,
      mutable: true,
      initialSharedVersion: sessionSharedVersion,
    });
  let action: 'cancel' | 'expire' | 'withdraw';

  if (session.status === 0 && now < session.deadlineMs) {
    if (!guestEscrow) throw new Error('Guest fee escrow is not attached.');
    buildCancel(tx, {
      sessionId: session.id,
      sessionSharedVersion,
      configId: SETTLEMENT_REFS.configId,
      hostEscrowId: hostEscrow,
      guestEscrowId: guestEscrow,
    });
    action = 'cancel';
  } else if ((session.status === 0 || session.status === 1) && now >= session.deadlineMs) {
    if (!guestEscrow) throw new Error('Guest fee escrow is not attached.');
    buildExpire(tx, {
      sessionId: session.id,
      sessionSharedVersion,
      configId: SETTLEMENT_REFS.configId,
      hostEscrowId: hostEscrow,
      guestEscrowId: guestEscrow,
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
      target: `${packageId()}::trade::withdraw`,
      typeArguments: [normalizeMoveType(item.itemType)],
      arguments: [sessionArg(), tx.pure.u64(item.keySeq)],
    });
  }
  return action;
}
