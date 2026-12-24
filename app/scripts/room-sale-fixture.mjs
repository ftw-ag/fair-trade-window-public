// Settles a USDC-for-NFT Terminus session (a sale in barter form).
import { readFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { CLOCK_ID, PACKAGE_ID, PROTOCOL_CONFIG_ID, TEST_NFT_TYPE, USDC_COIN_TYPE } from '../src/config.ts';

const PRICE = 1_000_000n;
const wallets = JSON.parse(readFileSync(new URL('./.e2e-wallets.json', import.meta.url)));
const buyer = Ed25519Keypair.fromSecretKey(wallets.find((w) => w.role === 'maker').secret);
const seller = Ed25519Keypair.fromSecretKey(wallets.find((w) => w.role === 'taker').secret);
const client = new SuiGrpcClient({ network: 'testnet', baseUrl: 'https://fullnode.testnet.sui.io:443' });

async function run(tx, signer, label) {
  const res = await client.signAndExecuteTransaction({ transaction: tx, signer });
  const full = await client.waitForTransaction({
    digest: res.Transaction.digest,
    include: { effects: true, events: true, objectTypes: true },
  });
  if (full.$kind !== 'Transaction') throw new Error(`${label} failed`);
  return full.Transaction;
}

const usdc = await (async () => {
  const coins = await client.listCoins({ owner: buyer.toSuiAddress(), coinType: USDC_COIN_TYPE, limit: 5 });
  for (const coin of coins.objects ?? []) {
    const o = await client.getObject({ objectId: coin.objectId, include: { json: true } });
    if (BigInt(o.object?.json?.balance ?? 0) >= PRICE) return coin.objectId;
  }
  throw new Error('no USDC coin');
})();
const nft = await (async () => {
  const owned = await client.listOwnedObjects({ owner: seller.toSuiAddress(), type: TEST_NFT_TYPE, limit: 1 });
  if (!owned.objects?.length) throw new Error('no NFT');
  return owned.objects[0].objectId;
})();
console.log('usdc', usdc, 'nft', nft);

const create = new Transaction();
const fee = create.moveCall({ target: '0x2::coin::zero', typeArguments: ['0x2::sui::SUI'] });
create.moveCall({
  target: `${PACKAGE_ID}::trade::create_session`,
  arguments: [
    create.object(PROTOCOL_CONFIG_ID),
    create.pure.address(seller.toSuiAddress()),
    create.pure.u64(3_600_000),
    create.pure.vector('address', [usdc]),
    create.pure.vector('u64', [Number(PRICE)]),
    create.pure.vector('address', [nft]),
    create.pure.vector('u64', [0]),
    fee,
    create.object(CLOCK_ID),
  ],
});
const created = await run(create, buyer, 'create');
const sessionId =
  created.events?.find((e) => String(e.eventType ?? e.type).endsWith('::trade::SessionCreated'))?.json?.session_id ??
  (created.objectTypes
    ? Object.entries(created.objectTypes).find(([, t]) => String(t).endsWith('::trade::TradeSession'))?.[0]
    : undefined);
if (!sessionId) throw new Error('session id not found');
console.log('session', sessionId);

const depositBuyer = new Transaction();
const [pay] = depositBuyer.splitCoins(depositBuyer.object(usdc), [depositBuyer.pure.u64(PRICE)]);
depositBuyer.moveCall({
  target: `${PACKAGE_ID}::trade::deposit_coin`,
  typeArguments: [USDC_COIN_TYPE],
  arguments: [depositBuyer.object(sessionId), pay, depositBuyer.pure.u64(0), depositBuyer.object(CLOCK_ID)],
});
depositBuyer.moveCall({
  target: `${PACKAGE_ID}::trade::set_ready`,
  arguments: [depositBuyer.object(sessionId), depositBuyer.pure.bool(true), depositBuyer.object(CLOCK_ID)],
});
await run(depositBuyer, buyer, 'buyer deposit');

const depositSeller = new Transaction();
depositSeller.moveCall({
  target: `${PACKAGE_ID}::trade::deposit`,
  typeArguments: [TEST_NFT_TYPE],
  arguments: [depositSeller.object(sessionId), depositSeller.object(nft), depositSeller.object(CLOCK_ID)],
});
depositSeller.moveCall({
  target: `${PACKAGE_ID}::trade::set_ready`,
  arguments: [depositSeller.object(sessionId), depositSeller.pure.bool(true), depositSeller.object(CLOCK_ID)],
});
await run(depositSeller, seller, 'seller deposit');

const sessionObj = await client.getObject({ objectId: sessionId, include: { json: true } });
const a = sessionObj.object?.json?.offer_a?.items ?? [];
const b = sessionObj.object?.json?.offer_b?.items ?? [];
console.log('items a', a.length, 'b', b.length);

const settle = new Transaction();
const ticket = settle.moveCall({ target: `${PACKAGE_ID}::trade::begin_swap`, arguments: [settle.object(sessionId), settle.object(CLOCK_ID)] });
for (const [side, refs] of [[0, a], [1, b]]) {
  for (const ref of refs) {
    settle.moveCall({
      target: `${PACKAGE_ID}::trade::take_and_deliver`,
      typeArguments: [ref.item_type.startsWith('0x') ? ref.item_type : `0x${ref.item_type}`],
      arguments: [settle.object(sessionId), ticket, settle.pure.u8(side), settle.pure.u64(ref.key_seq)],
    });
  }
}
settle.moveCall({
  target: `${PACKAGE_ID}::trade::settle`,
  arguments: [settle.object(sessionId), ticket, settle.object(PROTOCOL_CONFIG_ID), settle.object(CLOCK_ID)],
});
const settled = await run(settle, buyer, 'settle');
console.log('settled', settled.digest, 'nft', nft);
