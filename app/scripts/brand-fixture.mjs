// Mints a fourth copper, sells the first three for 0.25 USDC each, then the
// fourth (unsold) should show the copper brand median.
import { readFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { CLOCK_ID, DEBEN_CONFIG_ID, PACKAGE_ID, USDC_COIN_TYPE } from '../src/config.ts';

const PRICE = 250_000n;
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

const notes = [];
let cursor = null;
for (let page = 0; page < 12; page++) {
  const r = await client.listOwnedObjects({ owner: maker.toSuiAddress(), limit: 50, cursor, include: { json: true } });
  for (const o of r.objects ?? []) if (o.json?.brand === 'copper') notes.push(o);
  cursor = r.cursor;
  if (!r.hasNextPage) break;
}
notes.sort((a, b) => Number(a.json.serial) - Number(b.json.serial));
console.log('copper notes', notes.map((n) => n.json.serial).join(','));

// Fourth copper, unsold.
const mint = new Transaction();
mint.moveCall({
  target: `${PACKAGE_ID}::deben::mint`,
  arguments: [mint.object(DEBEN_CONFIG_ID), mint.pure.string('copper'), mint.pure.string('Copper Deben'), mint.pure.string('https://images.unsplash.com/photo-1610375461246-83df859d849d?w=800'), mint.object(CLOCK_ID)],
});
await run(mint, maker);
console.log('minted fourth');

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
    typeArguments: [USDC_COIN_TYPE, note.type],
    arguments: [list.object(note.objectId), list.pure.u64(PRICE), list.pure.u64(3_600_000), list.object(CLOCK_ID)],
  });
  const listed = await run(list, maker);
  const event = listed.events?.find((e) => String(e.eventType ?? e.type).endsWith('::market::Listed'));
  const listing = event?.json?.listing;
  console.log('listed', note.json.serial, listing);

  const take = new Transaction();
  const [payment] = take.splitCoins(take.object(usdc), [take.pure.u64(PRICE)]);
  take.moveCall({
    target: `${PACKAGE_ID}::market::take`,
    typeArguments: [USDC_COIN_TYPE, note.type],
    arguments: [take.object(listing), payment, take.object(CLOCK_ID)],
  });
  await run(take, taker);
  console.log('sold', note.json.serial);
}
