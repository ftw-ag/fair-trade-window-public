/** Check throwaway testnet wallets before the two-wallet RFQ DvP. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';

const USDC = '0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC';
const client = new SuiGrpcClient({ network: 'testnet', baseUrl: 'https://fullnode.testnet.sui.io:443' });
const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const wallets = JSON.parse(readFileSync(join(root, 'scripts/.e2e-wallets.json'), 'utf8'));
if (!Array.isArray(wallets) || wallets.length < 2) throw new Error('Need maker and taker wallets.');
for (const wallet of wallets) {
  const keypair = Ed25519Keypair.fromSecretKey(wallet.secret);
  if (keypair.toSuiAddress() !== wallet.address) throw new Error(`${wallet.role}: secret does not match address.`);
  const balances = await client.listBalances({ owner: wallet.address });
  const sui = balances.balances?.find((row) => String(row.coinType).endsWith('::sui::SUI'));
  const usdc = balances.balances?.find((row) => String(row.coinType) === USDC);
  console.log(`${wallet.role}  SUI ${Number(sui?.balance || 0) / 1e9}  USDC ${Number(usdc?.balance || 0) / 1e6}`);
}
