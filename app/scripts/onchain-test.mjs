/**
 * Real testnet settlement test: two fresh wallets, two minted test NFTs,
 * one TradeSession, atomic delivery. This proves the Move path the app uses.
 */
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { getFaucetHost, requestSuiFromFaucetV3 } from '@mysten/sui/faucet';

const PACKAGE_ID = '0x080c54118a91b04855b5d483f6e354784c8f9ac16bf532cc716d58b615ef68ac';
const PROTOCOL_CONFIG_ID = '0x05e97f946801f5e9420c644ab8622b70b07b39ee0a3a1cfab99f9809a743f8d6';
const CLOCK_ID = '0x6';
const NFT_TYPE = `${PACKAGE_ID}::test_nft::TestNFT`;

const client = new SuiGrpcClient({
  network: 'testnet',
  baseUrl: 'https://fullnode.testnet.sui.io:443',
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERT: ${msg}`);
  console.log(`ok  ${msg}`);
};

async function fund(kp) {
  const address = kp.toSuiAddress();
  console.log(`funding ${address}…`);
  await requestSuiFromFaucetV3({ host: getFaucetHost('testnet'), recipient: address });
  for (let i = 0; i < 30; i++) {
    const bal = await client.getBalance({ owner: address });
    if (BigInt(bal.balance?.balance ?? 0) > 0n) return;
    await sleep(1000);
  }
  throw new Error(`faucet did not fund ${address}`);
}

async function exec(kp, tx, label) {
  const res = await client.signAndExecuteTransaction({
    signer: kp,
    transaction: tx,
    include: { effects: true, events: true, objectTypes: true },
  });
  if (res?.$kind !== 'Transaction') {
    throw new Error(`${label} failed: ${JSON.stringify(res?.FailedTransaction?.status ?? res)}`);
  }
  const digest = res.Transaction.digest;
  const full = await client.waitForTransaction({
    digest,
    include: { effects: true, events: true, objectTypes: true },
  });
  if (full?.$kind !== 'Transaction') {
    throw new Error(`${label} failed: ${JSON.stringify(full?.FailedTransaction?.status ?? full)}`);
  }
  return full.Transaction;
}

async function mint(kp) {
  const tx = new Transaction();
  tx.moveCall({
    target: `${PACKAGE_ID}::test_nft::mint`,
    arguments: [
      tx.pure.string(`Trade Test ${Math.floor(Date.now() / 1000) % 100000}`),
      tx.pure.string(''),
    ],
  });
  const txObj = await exec(kp, tx, 'mint');
  const id = Object.entries(txObj.objectTypes ?? {}).find(([, t]) =>
    String(t).endsWith('::test_nft::TestNFT'),
  )?.[0];
  if (!id) throw new Error('minted NFT id not found');
  return id;
}

const maker = Ed25519Keypair.generate();
const taker = Ed25519Keypair.generate();
console.log(`maker ${maker.toSuiAddress()}`);
console.log(`taker ${taker.toSuiAddress()}`);

await fund(maker);
await fund(taker);
const makerNft = await mint(maker);
const takerNft = await mint(taker);
assert(!!makerNft && !!takerNft, 'both wallets minted a test NFT');

const create = new Transaction();
const fee = create.moveCall({ target: '0x2::coin::zero', typeArguments: ['0x2::sui::SUI'] });
create.moveCall({
  target: `${PACKAGE_ID}::trade::create_session`,
  arguments: [
    create.object(PROTOCOL_CONFIG_ID),
    create.pure.address(taker.toSuiAddress()),
    create.pure.u64(3_600_000),
    fee,
    create.object(CLOCK_ID),
  ],
});
const created = await exec(maker, create, 'create session');
const event = (created.events ?? []).find((e) =>
  String(e.eventType ?? e.type).endsWith('::trade::SessionCreated'),
);
const sessionId =
  event?.json?.session_id ??
  Object.entries(created.objectTypes ?? {}).find(([, t]) =>
    String(t).endsWith('::trade::TradeSession'),
  )?.[0];
if (!sessionId) throw new Error('session id not found');
console.log(`session ${sessionId}`);

const depA = new Transaction();
depA.moveCall({
  target: `${PACKAGE_ID}::trade::deposit`,
  typeArguments: [NFT_TYPE],
  arguments: [depA.object(sessionId), depA.object(makerNft), depA.object(CLOCK_ID)],
});
await exec(maker, depA, 'maker deposit');

const depB = new Transaction();
depB.moveCall({
  target: `${PACKAGE_ID}::trade::deposit`,
  typeArguments: [NFT_TYPE],
  arguments: [depB.object(sessionId), depB.object(takerNft), depB.object(CLOCK_ID)],
});
await exec(taker, depB, 'taker deposit');

for (const [kp, label] of [
  [maker, 'maker ready'],
  [taker, 'taker ready'],
]) {
  const ready = new Transaction();
  ready.moveCall({
    target: `${PACKAGE_ID}::trade::set_ready`,
    arguments: [ready.object(sessionId), ready.pure.bool(true), ready.object(CLOCK_ID)],
  });
  await exec(kp, ready, label);
}

const settle = new Transaction();
const ticket = settle.moveCall({
  target: `${PACKAGE_ID}::trade::begin_swap`,
  arguments: [settle.object(sessionId), settle.object(CLOCK_ID)],
});
settle.moveCall({
  target: `${PACKAGE_ID}::trade::take_and_deliver`,
  typeArguments: [NFT_TYPE],
  arguments: [settle.object(sessionId), ticket, settle.pure.u8(0), settle.pure.u64(0)],
});
settle.moveCall({
  target: `${PACKAGE_ID}::trade::take_and_deliver`,
  typeArguments: [NFT_TYPE],
  arguments: [settle.object(sessionId), ticket, settle.pure.u8(1), settle.pure.u64(0)],
});
settle.moveCall({
  target: `${PACKAGE_ID}::trade::settle`,
  arguments: [
    settle.object(sessionId),
    ticket,
    settle.object(PROTOCOL_CONFIG_ID),
    settle.object(CLOCK_ID),
  ],
});
await exec(maker, settle, 'settle');

const session = await client.getObject({ objectId: sessionId, include: { json: true } });
const status = Number(session.object?.json?.status);
assert(status === 3, `session completed (status ${status})`);

const nftA = await client.getObject({ objectId: makerNft, include: { json: true } });
const nftB = await client.getObject({ objectId: takerNft, include: { json: true } });
const owner = (o) => o.object?.owner?.AddressOwner;
assert(owner(nftA) === taker.toSuiAddress(), 'maker NFT delivered to taker');
assert(owner(nftB) === maker.toSuiAddress(), 'taker NFT delivered to maker');

console.log('\non-chain settlement: PASS');
process.exit(0);
