/**
 * Register the Object Display V2 for TestNFT.
 *
 * Display V2 is the current standard: the display for a type lives at a
 * deterministic derived address under the global registry (0xd), so RPCs and
 * wallets resolve it without scanning events. Legacy V1 displays are still
 * resolvable through GraphQL, but wallets (Slush included) read V2.
 *
 * Run this once after every publish, with the Publisher object created by that
 * publish:
 *
 *   SUI_PRIVATE_KEY=suiprivkey1... node scripts/setup-display.mjs <packageId> <publisherId>
 *
 * The key must own the Publisher. On testnet that is the CLI key that published
 * the package, not the browser wallet.
 */
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';

const [PACKAGE_ID, PUBLISHER_ID] = process.argv.slice(2);
if (!PACKAGE_ID || !PUBLISHER_ID) {
  console.error('usage: SUI_PRIVATE_KEY=... node scripts/setup-display.mjs <packageId> <publisherId>');
  process.exit(1);
}
const secret = process.env.SUI_PRIVATE_KEY;
if (!secret) {
  console.error('SUI_PRIVATE_KEY is required (suiprivkey1...)');
  process.exit(1);
}

const REGISTRY_ID = '0xd';
const NFT_TYPE = `${PACKAGE_ID}::test_nft::TestNFT`;
const FIELDS = [
  ['name', '{name}'],
  ['image_url', '{image_url}'],
  ['description', 'FTW.AG test NFT'],
];

const client = new SuiGrpcClient({
  network: 'testnet',
  baseUrl: 'https://fullnode.testnet.sui.io:443',
});
const signer = Ed25519Keypair.fromSecretKey(secret);

const tx = new Transaction();
const [display, cap] = tx.moveCall({
  target: '0x2::display_registry::new_with_publisher',
  typeArguments: [NFT_TYPE],
  arguments: [tx.object(REGISTRY_ID), tx.object(PUBLISHER_ID)],
});
for (const [key, value] of FIELDS) {
  tx.moveCall({
    target: '0x2::display_registry::set',
    typeArguments: [NFT_TYPE],
    arguments: [display, cap, tx.pure.string(key), tx.pure.string(value)],
  });
}
tx.moveCall({
  target: '0x2::display_registry::share',
  typeArguments: [NFT_TYPE],
  arguments: [display],
});
tx.transferObjects([cap], signer.toSuiAddress());

const res = await client.signAndExecuteTransaction({
  signer,
  transaction: tx,
  include: { effects: true },
});
const status = res.effects?.status ?? res.Transaction?.effects?.status ?? null;
console.log('digest', res.digest ?? res.Transaction?.digest);
console.log('status', JSON.stringify(status));
if (!status?.success) process.exit(1);
console.log('display v2 registered for', NFT_TYPE);
