// Partner test: GameFun House brand, sword-skin notes, three sales + one unsold.
import { readFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { CLOCK_ID, DEBEN_CONFIG_ID, DEBEN_FEE_ID, PACKAGE_ID, USDC_COIN_TYPE } from '../src/config.ts';

const BRAND = 'gamefun house';
const NOTE_TYPE = `${PACKAGE_ID}::deben::Note`;
const PRICE = 20_000n;
const IMAGE = 'https://placehold.co/600x600/1e1b4b/a78bfa/png?text=GAMEFUN+SWORD+SKIN';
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

for (let i = 0; i < 4; i++) {
  const tx = new Transaction();
  const [payment] = tx.splitCoins(tx.gas, [tx.pure.u64(0)]);
  tx.moveCall({
    target: `${PACKAGE_ID}::deben::mint_with_fee`,
    arguments: [tx.object(DEBEN_CONFIG_ID), tx.object(DEBEN_FEE_ID), tx.pure.string(BRAND), tx.pure.string('GameFun Sword Skin'), tx.pure.string(IMAGE), payment, tx.object(CLOCK_ID)],
  });
  const full = await run(tx, maker);
  const ev = full.events?.find((e) => String(e.eventType).endsWith('::deben::Minted'));
  console.log('minted', ev?.json?.serial);
}

const notes = [];
let cursor = null;
for (let p = 0; p < 12; p++) {
  const r = await client.listOwnedObjects({ owner: maker.toSuiAddress(), limit: 50, cursor, include: { json: true } });
  for (const o of r.objects ?? []) if (o.type === NOTE_TYPE && o.json?.brand === BRAND) notes.push(o);
  cursor = r.cursor;
  if (!r.hasNextPage) break;
}
notes.sort((a, b) => Number(a.json.serial) - Number(b.json.serial));
console.log('notes', notes.map((n) => n.json.serial).join(','));

// Fund taker with a 0.25 USDC coin.
const makerUsdc = await client.listCoins({ owner: maker.toSuiAddress(), coinType: USDC_COIN_TYPE, limit: 10 });
const fund = new Transaction();
fund.transferObjects([fund.object(makerUsdc.objects.find((c) => c.objectId.startsWith('0x7f5937')).objectId)], taker.toSuiAddress());
await run(fund, maker);

const takerUsdc = await client.listCoins({ owner: taker.toSuiAddress(), coinType: USDC_COIN_TYPE, limit: 10 });
let usdc = null;
for (const coin of takerUsdc.objects ?? []) {
  const o = await client.getObject({ objectId: coin.objectId, include: { json: true } });
  if (BigInt(o.object?.json?.balance ?? 0) >= 100_000n) { usdc = coin.objectId; break; }
}
if (!usdc) throw new Error('no USDC');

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
