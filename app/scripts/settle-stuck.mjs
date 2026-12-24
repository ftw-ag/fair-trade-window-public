import { readFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { CLOCK_ID, PACKAGE_ID, PROTOCOL_CONFIG_ID } from '../src/config.ts';

const SESSION = process.argv[2];
const wallets = JSON.parse(readFileSync(new URL('./.e2e-wallets.json', import.meta.url)));
const buyer = Ed25519Keypair.fromSecretKey(wallets.find((w) => w.role === 'maker').secret);
const normalize = (type) =>
  type.replace(/(^|[^0-9a-zA-Z])([0-9a-f]{64})(?![0-9a-zA-Z])/g, (_, pre, hex) => `${pre}0x${hex}`);
const client = new SuiGrpcClient({ network: 'testnet', baseUrl: 'https://fullnode.testnet.sui.io:443' });

async function run(tx, label) {
  const res = await client.signAndExecuteTransaction({ transaction: tx, signer: buyer });
  const full = await client.waitForTransaction({
    digest: res.Transaction.digest,
    include: { effects: true, events: true },
  });
  if (full.$kind !== 'Transaction') throw new Error(`${label} failed`);
  return full.Transaction;
}

const before = await client.getObject({ objectId: SESSION, include: { json: true } });
if (!before.object?.json?.a_ready) {
  const ready = new Transaction();
  ready.moveCall({
    target: `${PACKAGE_ID}::trade::set_ready`,
    arguments: [ready.object(SESSION), ready.pure.bool(true), ready.object(CLOCK_ID)],
  });
  await run(ready, 'ready');
  console.log('buyer ready');
}

const obj = await client.getObject({ objectId: SESSION, include: { json: true } });
const a = obj.object?.json?.offer_a?.items ?? [];
const b = obj.object?.json?.offer_b?.items ?? [];
console.log('items', a.length, b.length, 'status', obj.object?.json?.status);

const settle = new Transaction();
const ticket = settle.moveCall({ target: `${PACKAGE_ID}::trade::begin_swap`, arguments: [settle.object(SESSION), settle.object(CLOCK_ID)] });
for (const [side, refs] of [[0, a], [1, b]]) {
  for (const ref of refs) {
    settle.moveCall({
      target: `${PACKAGE_ID}::trade::take_and_deliver`,
      typeArguments: [normalize(ref.item_type)],
      arguments: [settle.object(SESSION), ticket, settle.pure.u8(side), settle.pure.u64(ref.key_seq)],
    });
  }
}
settle.moveCall({
  target: `${PACKAGE_ID}::trade::settle`,
  arguments: [settle.object(SESSION), ticket, settle.object(PROTOCOL_CONFIG_ID), settle.object(CLOCK_ID)],
});
const done = await run(settle, 'settle');
console.log('settled', done.digest);
const after = await client.getObject({ objectId: SESSION, include: { json: true } });
console.log('status after', after.object?.json?.status, 'nft', b[0]?.item_id);
