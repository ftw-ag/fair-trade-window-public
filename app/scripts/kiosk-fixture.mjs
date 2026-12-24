// Creates a Kiosk + KioskOwnerCap for a test wallet, mints a TestNFT, and
// places it inside. Writes scripts/.kiosk-fixture.json for the adapter tests.
import { readFileSync, writeFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { PACKAGE_ID, TEST_NFT_TYPE } from '../src/config.ts';

const wallets = JSON.parse(readFileSync(new URL('./.e2e-wallets.json', import.meta.url)));
const role = process.argv[2] ?? 'maker';
const policyId = process.argv[3] ?? null;
const wallet = wallets.find((w) => w.role === role);
if (!wallet) throw new Error(`no wallet ${role}`);
const signer = Ed25519Keypair.fromSecretKey(wallet.secret);
const address = signer.toSuiAddress();
const client = new SuiGrpcClient({ network: 'testnet', baseUrl: 'https://fullnode.testnet.sui.io:443' });

async function run(tx, label) {
  const res = await client.signAndExecuteTransaction({ transaction: tx, signer });
  if (res.$kind !== 'Transaction') throw new Error(`${label}: ${JSON.stringify(res)}`);
  const full = await client.waitForTransaction({
    digest: res.Transaction.digest,
    include: { effects: true, objectTypes: true },
  });
  if (full.$kind !== 'Transaction') throw new Error(`${label} failed`);
  return full.Transaction;
}

function created(tx, predicate) {
  for (const [id, type] of Object.entries(tx.objectTypes ?? {})) {
    if (predicate(String(type))) return String(id);
  }
  return null;
}

console.log('address', address);

// 1. Kiosk + cap
{
  const tx = new Transaction();
  const [kiosk, cap] = tx.moveCall({ target: '0x2::kiosk::new' });
  tx.transferObjects([kiosk, cap], address);
  const done = await run(tx, 'kiosk::new');
  const kioskId = created(done, (t) => t.includes('::kiosk::Kiosk') && !t.includes('OwnerCap'));
  const capId = created(done, (t) => t.includes('::kiosk::KioskOwnerCap'));
  console.log('kiosk', kioskId, 'cap', capId);
  if (!kioskId || !capId) throw new Error('kiosk ids not found');

  // 2. mint an item
  const mint = new Transaction();
  mint.moveCall({
    target: `${PACKAGE_ID}::test_nft::mint`,
    arguments: [mint.pure.string(`Kiosk Item ${Date.now() % 10000}`), mint.pure.string('https://placehold.co/600x600/0f172a/22d3ee/png?text=KIOSK')],
  });
  const minted = await run(mint, 'mint');
  const nftId = created(minted, (t) => t.endsWith('::test_nft::TestNFT'));
  console.log('nft', nftId);
  if (!nftId) throw new Error('nft id not found');

  // 3. put it in the kiosk: locked via the policy when one is supplied
  const place = new Transaction();
  const target = policyId ? '0x2::kiosk::lock' : '0x2::kiosk::place';
  const args = policyId
    ? [place.object(kioskId), place.object(capId), place.object(policyId), place.object(nftId)]
    : [place.object(kioskId), place.object(capId), place.object(nftId)];
  place.moveCall({ target, typeArguments: [TEST_NFT_TYPE], arguments: args });
  await run(place, policyId ? 'lock' : 'place');

  writeFileSync(
    new URL('./.kiosk-fixture.json', import.meta.url),
    JSON.stringify({ role, address, kioskId, capId, nftId, policyId, locked: Boolean(policyId) }, null, 2),
  );
  console.log('fixture written');
}
