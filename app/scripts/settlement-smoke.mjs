/**
 * Live testnet smoke test for the deployed canonical settlement package.
 * Creates a session + both FeeEscrows, then cancels and refunds.
 * Throwaway test wallets only; reads scripts/.e2e-wallets.json.
 */
import { readFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';

const PKG = '0xc14edc5c4f3891bff2eccf8deac58a58123622c93f6bd0293a790f784c6b44bd';
const CONFIG = '0x3bc4a4445ecd219d799f1ea48429e46dd891126f73de31345f49e5d87ef080b6';
const POLICY = '0x01cf4e6640189bdd8fd21f89d41d609d42c4b9936027dc8eb622fd66feb4286f';
const CLOCK = '0x6';
const USDC = '0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC';
const TTL = 60 * 60 * 1000;

const client = new SuiGrpcClient({ network: 'testnet', baseUrl: 'https://fullnode.testnet.sui.io:443' });
const wallets = JSON.parse(readFileSync('scripts/.e2e-wallets.json', 'utf8'));
const maker = Ed25519Keypair.fromSecretKey(wallets.find((w) => w.role === 'maker').secret);
const taker = Ed25519Keypair.fromSecretKey(wallets.find((w) => w.role === 'taker').secret);
const assert = (ok, msg) => { if (!ok) throw new Error(`ASSERT: ${msg}`); console.log(`ok  ${msg}`); };

async function exec(kp, tx, label) {
  const res = await client.signAndExecuteTransaction({
    signer: kp,
    transaction: tx,
    include: { effects: true, events: true, objectTypes: true },
  });
  if (res?.$kind !== 'Transaction') throw new Error(`${label}: ${JSON.stringify(res?.FailedTransaction?.status ?? res)}`);
  const full = await client.waitForTransaction({
    digest: res.Transaction.digest,
    include: { effects: true, events: true, objectTypes: true },
  });
  if (full?.$kind !== 'Transaction') throw new Error(`${label}: resolution failed`);
  const status = full.Transaction.effects?.status;
  if (status && status.success === false) throw new Error(`${label}: ${status.error}`);
  return full.Transaction;
}

async function sharedVersion(id) {
  const row = await client.getObject({ objectId: id, include: { json: true } });
  return String(row.object?.owner?.Shared?.initialSharedVersion ?? '');
}

const policyVersion = await sharedVersion(POLICY);
assert(Boolean(policyVersion), 'canonical FeePolicy is shared');

// Host escrow + session.
const host = new Transaction();
const hostEscrow = host.moveCall({
  target: `${PKG}::escrow::create_and_pay_shared_for`,
  typeArguments: [USDC],
  arguments: [
    host.sharedObjectRef({ objectId: POLICY, mutable: false, initialSharedVersion: policyVersion }),
    host.pure.string('barter'),
    host.pure.u64(0),
    host.pure.u64(1),
    host.pure.address(taker.toSuiAddress()),
    host.coin({ balance: 100_000n, type: USDC }),
  ],
});
host.moveCall({
  target: `${PKG}::trade::create_session`,
  arguments: [
    host.object(CONFIG),
    host.pure.address(taker.toSuiAddress()),
    host.pure.u64(TTL),
    host.pure.vector('address', [maker.toSuiAddress()]),
    host.pure.vector('u64', [0n]),
    host.pure.vector('address', [taker.toSuiAddress()]),
    host.pure.vector('u64', [0n]),
    hostEscrow,
    host.object(CLOCK),
  ],
});
const opened = await exec(maker, host, 'create session + host escrow');
const sessionId = Object.entries(opened.objectTypes ?? {}).find(([, t]) => String(t).endsWith('::trade::TradeSession'))?.[0];
const hostEscrowId = Object.entries(opened.objectTypes ?? {}).find(([, t]) => String(t).includes('::escrow::FeeEscrow<'))?.[0];
assert(Boolean(sessionId), 'session created');
assert(Boolean(hostEscrowId), 'host escrow created');
console.log('session', sessionId, 'host escrow', hostEscrowId);

// Guest escrow + attach.
const guest = new Transaction();
const guestEscrow = guest.moveCall({
  target: `${PKG}::escrow::create_and_pay_shared_for`,
  typeArguments: [USDC],
  arguments: [
    guest.sharedObjectRef({ objectId: POLICY, mutable: false, initialSharedVersion: policyVersion }),
    guest.pure.string('barter'),
    guest.pure.u64(0),
    guest.pure.u64(1),
    guest.pure.address(maker.toSuiAddress()),
    guest.coin({ balance: 100_000n, type: USDC }),
  ],
});
guest.moveCall({
  target: `${PKG}::trade::attach_guest_escrow`,
  arguments: [
    guest.sharedObjectRef({ objectId: sessionId, mutable: true, initialSharedVersion: await sharedVersion(sessionId) }),
    guestEscrow,
  ],
});
const attached = await exec(taker, guest, 'guest escrow + attach');
const guestEscrowId = Object.entries(attached.objectTypes ?? {}).find(([, t]) => String(t).includes('::escrow::FeeEscrow<'))?.[0];
assert(Boolean(guestEscrowId), 'guest escrow created');
console.log('guest escrow', guestEscrowId);

// Cancel and refund both escrows.
const cancel = new Transaction();
cancel.moveCall({
  target: `${PKG}::trade::cancel`,
  typeArguments: [USDC],
  arguments: [
    cancel.sharedObjectRef({ objectId: sessionId, mutable: true, initialSharedVersion: await sharedVersion(sessionId) }),
    cancel.object(CONFIG),
    cancel.object(hostEscrowId),
    cancel.object(guestEscrowId),
  ],
});
await exec(maker, cancel, 'cancel + refund');
const after = await client.getObject({ objectId: sessionId, include: { json: true } });
assert(Number(after.object?.json?.status) === 4, 'session is cancelled');
console.log('\ncanonical smoke: PASS');
