/** Live testnet: canonical two-NFT settlement with escrows and agent registry. */
import { readFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';

const PKG = '0xc14edc5c4f3891bff2eccf8deac58a58123622c93f6bd0293a790f784c6b44bd';
const CONFIG = '0x3bc4a4445ecd219d799f1ea48429e46dd891126f73de31345f49e5d87ef080b6';
const POLICY = '0x01cf4e6640189bdd8fd21f89d41d609d42c4b9936027dc8eb622fd66feb4286f';
const AGENTS = '0x38180888480f175d6c2d5c205aab05a5c7f4f1702ee236a7249eccad56109b75';
const CLOCK = '0x6';
const USDC = '0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC';
const TTL = 60 * 60 * 1000;

const client = new SuiGrpcClient({ network: 'testnet', baseUrl: 'https://fullnode.testnet.sui.io:443' });
const wallets = JSON.parse(readFileSync('scripts/.e2e-wallets.json', 'utf8'));
const maker = Ed25519Keypair.fromSecretKey(wallets.find((w) => w.role === 'maker').secret);
const taker = Ed25519Keypair.fromSecretKey(wallets.find((w) => w.role === 'taker').secret);
const assert = (ok, msg) => { if (!ok) throw new Error(`ASSERT: ${msg}`); console.log(`ok  ${msg}`); };

async function exec(kp, tx, label) {
  const res = await client.signAndExecuteTransaction({ signer: kp, transaction: tx, include: { effects: true, events: true, objectTypes: true } });
  if (res?.$kind !== 'Transaction') throw new Error(`${label}: ${JSON.stringify(res?.FailedTransaction?.status ?? res)}`);
  const full = await client.waitForTransaction({ digest: res.Transaction.digest, include: { effects: true, events: true, objectTypes: true } });
  if (full?.$kind !== 'Transaction') throw new Error(`${label}: resolution failed`);
  const status = full.Transaction.effects?.status;
  if (status && status.success === false) throw new Error(`${label}: ${status.error}`);
  return full.Transaction;
}

async function sharedVersion(id) {
  const row = await client.getObject({ objectId: id, include: { json: true } });
  return String(row.object?.owner?.Shared?.initialSharedVersion ?? '');
}

async function nft(owner) {
  const listed = await client.listOwnedObjects({ owner, limit: 200, include: { json: true } });
  const row = (listed.objects ?? []).find((o) => String(o.type).endsWith('::test_nft::TestNFT'));
  if (!row) throw new Error(`no TestNFT for ${owner}`);
  return { id: row.objectId, type: String(row.type) };
}

const [makerNft, takerNft] = [await nft(maker.toSuiAddress()), await nft(taker.toSuiAddress())];
const policyVersion = await sharedVersion(POLICY);
const agentsVersion = await sharedVersion(AGENTS);
console.log('maker nft', makerNft.id, '\ntaker nft', takerNft.id);

// Host escrow + session.
const host = new Transaction();
const hostEscrow = host.moveCall({
  target: `${PKG}::escrow::create_and_pay_shared_for`,
  typeArguments: [USDC],
  arguments: [
    host.sharedObjectRef({ objectId: POLICY, mutable: false, initialSharedVersion: policyVersion }),
    host.pure.string('barter'), host.pure.u64(0), host.pure.u64(1),
    host.pure.address(taker.toSuiAddress()),
    host.coin({ balance: 100_000n, type: USDC }),
  ],
});
host.moveCall({
  target: `${PKG}::trade::create_session`,
  arguments: [
    host.object(CONFIG), host.pure.address(taker.toSuiAddress()), host.pure.u64(TTL),
    host.pure.vector('address', [makerNft.id]), host.pure.vector('u64', [0n]),
    host.pure.vector('address', [takerNft.id]), host.pure.vector('u64', [0n]),
    hostEscrow, host.object(CLOCK),
  ],
});
const opened = await exec(maker, host, 'create session');
const sessionId = Object.entries(opened.objectTypes ?? {}).find(([, t]) => String(t).endsWith('::trade::TradeSession'))?.[0];
const hostEscrowId = Object.entries(opened.objectTypes ?? {}).find(([, t]) => String(t).includes('::escrow::FeeEscrow<'))?.[0];
assert(Boolean(sessionId && hostEscrowId), 'session and host escrow created');

// Guest escrow + attach.
const guest = new Transaction();
const guestEscrow = guest.moveCall({
  target: `${PKG}::escrow::create_and_pay_shared_for`,
  typeArguments: [USDC],
  arguments: [
    guest.sharedObjectRef({ objectId: POLICY, mutable: false, initialSharedVersion: policyVersion }),
    guest.pure.string('barter'), guest.pure.u64(0), guest.pure.u64(1),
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
const attached = await exec(taker, guest, 'guest escrow');
const guestEscrowId = Object.entries(attached.objectTypes ?? {}).find(([, t]) => String(t).includes('::escrow::FeeEscrow<'))?.[0];
assert(Boolean(guestEscrowId), 'guest escrow attached');

// Deposits.
for (const [kp, item, label] of [[taker, takerNft, 'guest deposit'], [maker, makerNft, 'host deposit']]) {
  const tx = new Transaction();
  tx.moveCall({
    target: `${PKG}::trade::deposit`,
    typeArguments: [item.type],
    arguments: [
      tx.sharedObjectRef({ objectId: sessionId, mutable: true, initialSharedVersion: await sharedVersion(sessionId) }),
      tx.object(item.id),
      tx.object(CLOCK),
    ],
  });
  await exec(kp, tx, label);
}

// Both ready.
for (const [kp, label] of [[taker, 'guest ready'], [maker, 'host ready']]) {
  const tx = new Transaction();
  tx.moveCall({
    target: `${PKG}::trade::set_ready`,
    arguments: [
      tx.sharedObjectRef({ objectId: sessionId, mutable: true, initialSharedVersion: await sharedVersion(sessionId) }),
      tx.pure.bool(true),
      tx.object(CLOCK),
    ],
  });
  await exec(kp, tx, label);
}

// Begin, deliver both, settle.
const settleTx = new Transaction();
const ticket = settleTx.moveCall({
  target: `${PKG}::trade::begin_swap`,
  arguments: [
    settleTx.sharedObjectRef({ objectId: sessionId, mutable: true, initialSharedVersion: await sharedVersion(sessionId) }),
    settleTx.object(CLOCK),
  ],
});
for (const [side, item] of [[0, makerNft], [1, takerNft]]) {
  settleTx.moveCall({
    target: `${PKG}::trade::take_and_deliver`,
    typeArguments: [item.type],
    arguments: [
      settleTx.sharedObjectRef({ objectId: sessionId, mutable: true, initialSharedVersion: await sharedVersion(sessionId) }),
      ticket, settleTx.pure.u8(side), settleTx.pure.u64(0n),
    ],
  });
}
settleTx.moveCall({
  target: `${PKG}::trade::settle`,
  typeArguments: [USDC],
  arguments: [
    settleTx.sharedObjectRef({ objectId: sessionId, mutable: true, initialSharedVersion: await sharedVersion(sessionId) }),
    ticket, settleTx.object(CONFIG),
    settleTx.sharedObjectRef({ objectId: POLICY, mutable: false, initialSharedVersion: policyVersion }),
    settleTx.object(hostEscrowId), settleTx.object(guestEscrowId),
    settleTx.sharedObjectRef({ objectId: AGENTS, mutable: true, initialSharedVersion: agentsVersion }),
    settleTx.object(CLOCK),
  ],
});
await exec(maker, settleTx, 'settle');

const after = await client.getObject({ objectId: sessionId, include: { json: true } });
assert(Number(after.object?.json?.status) === 3, 'session completed');
const nftAfter = await client.getObject({ objectId: makerNft.id, include: { json: true } });
assert(nftAfter.object?.owner?.AddressOwner === taker.toSuiAddress(), 'maker NFT delivered to guest');
console.log('\ncanonical settlement: PASS');
