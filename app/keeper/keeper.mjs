/**
 * FTW Solana? No: FTW Sui auto-settle keeper.
 *
 * Separate process from the room coordinator. It never holds user funds and
 * can only submit the permissionless settlement path after a Terminus session
 * is LOCKED. If it is offline, either participant can settle manually.
 *
 * Required:
 *   ROOM_URL
 *   KEEPER_SECRET
 *   KEEPER_SECRET_KEY   (suiprivkey...)
 *
 * Optional:
 *   SUI_NETWORK=testnet
 *   SUI_RPC_URL
 *   V2_PACKAGE_ID
 *   V2_CONFIG_ID
 *   KEEPER_POLL_MS=8000
 */
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';

const ROOM_URL = (process.env.ROOM_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
const SECRET = process.env.KEEPER_SECRET || '';
const SECRET_KEY = process.env.KEEPER_SECRET_KEY || '';
const NETWORK = process.env.SUI_NETWORK || 'testnet';
const RPC_URL = process.env.SUI_RPC_URL || 'https://fullnode.testnet.sui.io:443';
const PACKAGE_ID = process.env.V2_PACKAGE_ID || '0x8b7794616d0f3d23c4b31f007bf8933768c936c441e3a8c8d5f1ba9312e31746';
const CONFIG_ID = process.env.V2_CONFIG_ID || '0xa48328e08d0941fc8eaabe215014d39e67d49076641db1258d62fbffd3058b3c';
const CLOCK_ID = '0x6';
const USDC = '0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC';
const POLL_MS = Number(process.env.KEEPER_POLL_MS || 8000);

if (!SECRET || !SECRET_KEY) {
  console.error('[keeper] KEEPER_SECRET and KEEPER_SECRET_KEY are required.');
  process.exit(1);
}

const signer = Ed25519Keypair.fromSecretKey(SECRET_KEY);
const client = new SuiGrpcClient({ network: NETWORK, baseUrl: RPC_URL });
const inFlight = new Set();

function normalizeType(type) {
  return String(type).replace(/(?:0x)?[0-9a-fA-F]{32,64}/g, (match) => {
    const hex = match.replace(/^0x/i, '').padStart(64, '0');
    return `0x${hex}`;
  });
}

async function sharedVersion(objectId) {
  const result = await client.getObject({ objectId, include: { json: true } });
  return String(result.object?.owner?.Shared?.initialSharedVersion ?? '');
}

async function reportDone(sessionId, digest) {
  const response = await fetch(`${ROOM_URL}/keeper/done`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-keeper-secret': SECRET },
    body: JSON.stringify({ sessionId, digest }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`room done rejected: ${response.status}`);
}

async function settle(row) {
  const result = await client.getObject({ objectId: row.sessionId, include: { json: true } });
  const session = result.object?.json;
  if (!session) return;
  const status = Number(session.status);
  if (status === 3) return;
  if (status !== 1 || !session.a_ready || !session.b_ready) return;
  if (Number(session.deadline_ms) && Date.now() >= Number(session.deadline_ms)) return;

  const version = await sharedVersion(row.sessionId);
  if (!version) throw new Error('session shared version missing');

  const tx = new Transaction();
  const sessionRef = tx.sharedObjectRef({
    objectId: row.sessionId,
    mutable: true,
    initialSharedVersion: version,
  });
  const ticket = tx.moveCall({
    target: `${PACKAGE_ID}::session::begin_swap`,
    typeArguments: [normalizeType(USDC)],
    arguments: [sessionRef, tx.object(CLOCK_ID)],
  });
  for (const [side, refs] of [
    [0, session.offer_a?.items ?? []],
    [1, session.offer_b?.items ?? []],
  ]) {
    for (const ref of refs) {
      tx.moveCall({
        target: `${PACKAGE_ID}::session::take_and_deliver`,
        typeArguments: [normalizeType(USDC), normalizeType(ref.item_type)],
        arguments: [
          tx.sharedObjectRef({
            objectId: row.sessionId,
            mutable: true,
            initialSharedVersion: version,
          }),
          ticket,
          tx.pure.u8(side),
          tx.pure.u64(BigInt(ref.key_seq)),
        ],
      });
    }
  }
  tx.moveCall({
    target: `${PACKAGE_ID}::session::settle`,
    typeArguments: [normalizeType(USDC)],
    arguments: [
      tx.sharedObjectRef({
        objectId: row.sessionId,
        mutable: true,
        initialSharedVersion: version,
      }),
      ticket,
      tx.object(CONFIG_ID),
      tx.object(CLOCK_ID),
    ],
  });

  const executed = await client.signAndExecuteTransaction({
    signer,
    transaction: tx,
    include: { effects: true, events: true, objectTypes: true },
  });
  if (executed?.$kind !== 'Transaction') throw new Error(`settle failed: ${JSON.stringify(executed)}`);
  const full = await client.waitForTransaction({
    digest: executed.Transaction.digest,
    include: { effects: true, events: true, objectTypes: true },
  });
  if (full?.$kind !== 'Transaction') throw new Error('settle confirmation missing');
  if (full.Transaction.effects?.status?.success === false) {
    throw new Error(full.Transaction.effects.status.error || 'settle reverted');
  }
  await reportDone(row.sessionId, executed.Transaction.digest);
  console.log(`[keeper] settled ${row.sessionId} · ${executed.Transaction.digest}`);
}

async function poll() {
  let rows = [];
  try {
    const response = await fetch(`${ROOM_URL}/keeper/sessions`, {
      headers: { 'x-keeper-secret': SECRET },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return;
    rows = (await response.json()).sessions ?? [];
  } catch (error) {
    console.error('[keeper] room poll failed:', error instanceof Error ? error.message : error);
    return;
  }
  for (const row of rows) {
    if (!row.sessionId || inFlight.has(row.sessionId)) continue;
    inFlight.add(row.sessionId);
    settle(row)
      .catch((error) => {
        console.error(`[keeper] ${row.sessionId}:`, error instanceof Error ? error.message : error);
      })
      .finally(() => inFlight.delete(row.sessionId));
  }
}

console.log(`[keeper] ${signer.toSuiAddress()} · ${NETWORK} · ${ROOM_URL}`);
void poll();
setInterval(() => { void poll(); }, POLL_MS);
