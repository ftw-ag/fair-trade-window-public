// Creates one listing from the maker test wallet for the cart test.
import { readFileSync, writeFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { CLOCK_ID, PACKAGE_ID, TEST_NFT_TYPE, USDC_COIN_TYPE } from '../src/config.ts';

const wallets = JSON.parse(readFileSync(new URL('./.e2e-wallets.json', import.meta.url)));
const maker = wallets.find((w) => w.role === 'maker');
const signer = Ed25519Keypair.fromSecretKey(maker.secret);
const address = signer.toSuiAddress();
const client = new SuiGrpcClient({ network: 'testnet', baseUrl: 'https://fullnode.testnet.sui.io:443' });

async function run(tx, label) {
  const res = await client.signAndExecuteTransaction({ transaction: tx, signer });
  const full = await client.waitForTransaction({
    digest: res.Transaction.digest,
    include: { effects: true, objectTypes: true },
  });
  if (full.$kind !== 'Transaction') throw new Error(`${label} failed`);
  return full.Transaction;
}

const mint = new Transaction();
mint.moveCall({
  target: `${PACKAGE_ID}::test_nft::mint`,
  arguments: [mint.pure.string(`Cart Maker Item ${Date.now() % 10000}`), mint.pure.string('https://placehold.co/600x600/0f172a/22d3ee/png?text=CART+MAKER')],
});
const minted = await run(mint, 'mint');
const nftId = Object.entries(minted.objectTypes ?? {}).find(([, type]) => String(type).endsWith('::test_nft::TestNFT'))?.[0];
if (!nftId) throw new Error('nft not found');
console.log('nft', nftId);

const list = new Transaction();
list.moveCall({
  target: `${PACKAGE_ID}::market::list`,
  typeArguments: [USDC_COIN_TYPE, TEST_NFT_TYPE],
  arguments: [list.object(nftId), list.pure.u64(1_000_000), list.pure.u64(7 * 86_400_000), list.object(CLOCK_ID)],
});
const listed = await run(list, 'list');
const listingId = Object.entries(listed.objectTypes ?? {}).find(([, type]) => String(type).includes('::market::Listing'))?.[0];
console.log('listing', listingId);
writeFileSync(new URL('./.cart-fixture.json', import.meta.url), JSON.stringify({ nftId, listingId, address }, null, 2));
