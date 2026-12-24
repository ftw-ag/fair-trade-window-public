// Fresh collection: mint 4 copper, sell 3 at 0.2 USDC, keep #4 unsold.
import { readFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { CLOCK_ID, DEBEN_CONFIG_ID, DEBEN_FEE_ID, PACKAGE_ID, USDC_COIN_TYPE } from '../src/config.ts';

const NOTE_TYPE = `${PACKAGE_ID}::deben::Note`;
const PRICE = 200_000n;
const wallets = JSON.parse(readFileSync(new URL('./.e2e-wallets.json', import.meta.url)));
const maker = Ed25519Keypair.fromSecretKey(wallets.find((w) => w.role === 'maker').secret);
const taker = Ed25519Keypair.fromSecretKey(wallets.find((w) => w.role === 'taker').secret);
const client = new SuiGrpcClient({ network: 'testnet', baseUrl: 'https://fullnode.testnet.sui.io:443' });

async function run(tx, signer) {
  const res = await client.signAndExecuteTransaction({ transaction: tx, signer });
  const full = await client.waitForTransaction({ digest: res.Transaction.digest, include: { effects: true, events: true } });
  if (full.$kind !== 'Transaction') throw new Error('tx failed');
  return full.Transaction;
}

const IMAGE = 'https://images.unsplash.com/photo-1610375461246-83df859d849d?w=800';
for (let i = 0; i < 4; i++) {
  const tx = new Transaction();
  const [payment] = tx.splitCoins(tx.gas, [tx.pure.u64(0)]);
  tx.moveCall({
    target: `${PACKAGE_ID}::deben::mint_with_fee`,
    arguments: [tx.object(DEBEN_CONFIG_ID), tx.object(DEBEN_FEE_ID), tx.pure.string('copper'), tx.pure.string('Copper Deben'), tx.pure.string(IMAGE), payment, tx.object(CLOCK_ID)],
  });
  const full = await run(tx, maker);
  const ev = full.events?.find((e) => String(e.eventType).endsWith('::deben::Minted'));
  console.log('minted', ev?.json?.serial, ev?.json?.note);
}

const notes = [];
let cursor = null;
for (let p = 0; p < 12; p++) {
  const r = await client.listOwnedObjects({ owner: maker.toSuiAddress(), limit: 50, cursor, include: { json: true } });
  for (const o of r.objects ?? []) if (o.type === NOTE_TYPE) notes.push(o);
  cursor = r.cursor;
  if (!r.hasNextPage) break;
}
notes.sort((a, b) => Number(a.json.serial) - Number(b.json.serial));

const usdc = await (async () => {
  const coins = await client.listCoins({ owner: taker.toSuiAddress(), coinType: USDC_COIN_TYPE, limit: 5 });
  for (const coin of coins.objects ?? []) {
    const o = await client.getObject({ objectId: coin.objectId, include: { json: true } });
    if (BigInt(o.object?.json?.balance ?? 0) >= PRICE) return coin.objectId;
  }
  throw new Error('no USDC');
})();

for (const note of notes.slice(0, 3)) {
  const list = new Transaction();
  list.moveCall({
    target: `${PACKAGE_ID}::market::list`,
    typeArguments: [USDC_COIN_TYPE, NOTE_TYPE],
    arguments: [list.object(note.objectId), list.pure.u64(PRICE), list.pure.u64(3_600_000), list.object(CLOCK_ID)],
  });
  const listed = await run(list, maker);
  const listing = listed.events?.find((e) => String(e.eventType).endsWith('::market::Listed'))?.json?.listing;
  const take = new Transaction();
  const [payment] = take.splitCoins(take.object(usdc), [take.pure.u64(PRICE)]);
  take.moveCall({
    target: `${PACKAGE_ID}::market::take`,
    typeArguments: [USDC_COIN_TYPE, NOTE_TYPE],
    arguments: [take.object(listing), payment, take.object(CLOCK_ID)],
  });
  await run(take, taker);
  console.log('sold', note.json.serial);
}
console.log('unsold', notes[3]?.objectId, 'serial', notes[3]?.json?.serial);
