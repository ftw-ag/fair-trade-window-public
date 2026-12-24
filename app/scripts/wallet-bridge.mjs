/**
 * Local signing bridge for the browser E2E test.
 *
 * It holds two throwaway testnet keypairs and answers the mock wallet's
 * `signPersonalMessage` / `signAndExecuteTransaction` calls. Real transactions,
 * real testnet. Never used by the production app.
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { getFaucetHost, requestSuiFromFaucetV3 } from '@mysten/sui/faucet';

const PORT = Number(process.env.BRIDGE_PORT || 8790);
// Read the package from the app config so test NFTs always match the live app.
const CONFIG_TEXT = readFileSync(new URL('../src/config.ts', import.meta.url), 'utf8');
const PACKAGE_ID =
  CONFIG_TEXT.match(/export const PACKAGE_ID\s*=\s*pick\(\s*'VITE_PACKAGE_ID',\s*'([0-9a-fx]+)'/)?.[1] ??
  CONFIG_TEXT.match(/export const PACKAGE_ID\s*=\s*\n?\s*'([0-9a-fx]+)'/)?.[1];
if (!PACKAGE_ID) throw new Error('PACKAGE_ID not found in src/config.ts');
const CLOCK_ID = '0x6';
const NFT_TYPE = `${PACKAGE_ID}::test_nft::TestNFT`;

const client = new SuiGrpcClient({
  network: 'testnet',
  baseUrl: 'https://fullnode.testnet.sui.io:443',
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STORE = 'scripts/.e2e-wallets.json';
const accounts = [];
let ready = false;
let setupError = '';
let bridgeSessionId = '';

async function fund(kp) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await requestSuiFromFaucetV3({
        host: getFaucetHost('testnet'),
        recipient: kp.toSuiAddress(),
      });
      for (let i = 0; i < 30; i++) {
        const bal = await client.getBalance({ owner: kp.toSuiAddress() });
        if (BigInt(bal.balance?.balance ?? 0) > 0n) return;
        await sleep(1000);
      }
      throw new Error('faucet returned but balance is still zero');
    } catch (e) {
      lastError = e;
      console.log(`faucet attempt ${attempt + 1} failed: ${e instanceof Error ? e.message : e}`);
      if (attempt < 3) await sleep(30_000);
    }
  }
  throw lastError;
}

function loadStored() {
  try {
    const data = JSON.parse(readFileSync(STORE, 'utf8'));
    return data
      .map((row) => ({
        role: row.role,
        keypair: Ed25519Keypair.fromSecretKey(row.secret),
      }))
      .filter((row) => row.keypair);
  } catch {
    return [];
  }
}

function saveStoredFor(rows) {
  writeFileSync(
    STORE,
    JSON.stringify(rows.map((r) => ({ role: r.role, secret: r.keypair.getSecretKey() })), null, 2),
  );
}

function saveStored() {
  writeFileSync(
    STORE,
    JSON.stringify(
      accounts.map((a) => ({ role: a.role, secret: a.keypair.getSecretKey() })),
      null,
      2,
    ),
  );
}

async function exec(kp, tx) {
  const res = await client.signAndExecuteTransaction({
    signer: kp,
    transaction: tx,
    include: { effects: true, events: true, objectTypes: true },
  });
  if (res?.$kind !== 'Transaction') {
    throw new Error(JSON.stringify(res?.FailedTransaction?.status ?? res));
  }
  const status = res.Transaction?.effects?.status;
  if (status && status.success === false) {
    throw new Error(status.error ?? 'transaction failed');
  }
  const createdEvent = (res.Transaction?.events ?? []).find((e) =>
    String(e.eventType ?? e.type).endsWith('::trade::SessionCreated'),
  );
  if (createdEvent?.json?.session_id) bridgeSessionId = String(createdEvent.json.session_id);
  if (!bridgeSessionId) {
    const created = Object.entries(res.Transaction?.objectTypes ?? {}).find(([, t]) =>
      String(t).endsWith('::trade::TradeSession'),
    )?.[0];
    if (created) bridgeSessionId = created;
  }
  if (bridgeSessionId) {
    try {
      const s = await client.getObject({ objectId: bridgeSessionId, include: { json: true } });
      const j = s.object?.json;
      if (j) {
        console.log(
          'session state',
          'status', j.status,
          'a_ready', j.a_ready,
          'b_ready', j.b_ready,
          'a_items', (j.offer_a?.items ?? []).length,
          'b_items', (j.offer_b?.items ?? []).length,
        );
      }
    } catch (e) {
      console.log('session state unavailable:', e instanceof Error ? e.message : String(e));
    }
  }
  return res.Transaction;
}

async function mint(kp, name) {
  const tx = new Transaction();
  tx.moveCall({
    target: `${PACKAGE_ID}::test_nft::mint`,
    arguments: [tx.pure.string(name), tx.pure.string('')],
  });
  const out = await exec(kp, tx);
  const id = Object.entries(out.objectTypes ?? {}).find(([, t]) =>
    String(t).endsWith('::test_nft::TestNFT'),
  )?.[0];
  if (!id) throw new Error('minted NFT id not found');
  return id;
}

async function setup() {
  try {
    let stored = loadStored();
    if (stored.length !== 2) {
      console.log('bridge: generating test wallets…');
      stored = [
        { role: 'maker', keypair: Ed25519Keypair.generate() },
        { role: 'taker', keypair: Ed25519Keypair.generate() },
      ];
      saveStoredFor(stored);
    } else {
      console.log('bridge: reusing stored test wallets');
    }
    for (const row of stored) {
      const bal = await client.getBalance({ owner: row.keypair.toSuiAddress() });
      if (BigInt(bal.balance?.balance ?? 0) < 100_000_000n) {
        console.log(`bridge: funding ${row.role}…`);
        await fund(row.keypair);
      }
    }
    const maker = stored.find((r) => r.role === 'maker')?.keypair;
    const taker = stored.find((r) => r.role === 'taker')?.keypair;
    if (!maker || !taker) throw new Error('stored wallets incomplete');
    const runId = Date.now().toString(36).toUpperCase();
    const makerName = `E2E Maker ${runId}`;
    const takerName = `E2E Taker ${runId}`;
    const makerNft = await mint(maker, makerName);
    const takerNft = await mint(taker, takerName);
    accounts.push(
      { role: 'maker', address: maker.toSuiAddress(), keypair: maker, nftId: makerNft, nftName: makerName },
      { role: 'taker', address: taker.toSuiAddress(), keypair: taker, nftId: takerNft, nftName: takerName },
    );
    saveStored();
    ready = true;
    console.log('bridge: ready');
  } catch (e) {
    setupError = e instanceof Error ? e.message : String(e);
    console.error('bridge setup failed:', setupError);
  }
}

function findAccount(address) {
  const a = accounts.find((x) => x.address === address);
  if (!a) throw new Error(`unknown address ${address}`);
  return a;
}

function body(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};

function json(res, status, value) {
  res.writeHead(status, { ...cors, 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
}

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return;
  }
  try {
    if (req.method === 'GET' && req.url === '/health') {
      json(res, ready ? 200 : 503, { ok: ready, ready, accounts: accounts.length, setupError });
      return;
    }
    if (req.method === 'GET' && req.url === '/accounts') {
      if (!ready) return json(res, 503, { error: setupError || 'bridge not ready' });
      json(res, 200, {
        accounts: accounts.map((a) => ({
          role: a.role,
          address: a.address,
          nftId: a.nftId,
          nftName: a.nftName,
        })),
      });
      return;
    }
    if (req.method === 'GET' && req.url === '/nfts') {
      if (!ready) return json(res, 503, { error: setupError || 'bridge not ready' });
      const out = [];
      for (const a of accounts) {
        const obj = await client.getObject({ objectId: a.nftId, include: { json: true } });
        out.push({
          role: a.role,
          nftId: a.nftId,
          owner: obj.object?.owner?.AddressOwner ?? null,
        });
      }
      json(res, 200, { nfts: out });
      return;
    }
    if (req.method === 'POST' && req.url === '/sign-message') {
      const data = await body(req);
      const account = findAccount(data.address);
      const { signature } = await account.keypair.signPersonalMessage(
        Buffer.from(String(data.message || ''), 'base64'),
      );
      json(res, 200, { signature });
      return;
    }
    if (req.method === 'POST' && req.url === '/execute') {
      const data = await body(req);
      const account = findAccount(data.address);
      const tx = Transaction.from(data.txJson);
      const out = await exec(account.keypair, tx);
      json(res, 200, { digest: out.digest });
      return;
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    console.error('bridge request failed:', e);
    json(res, 400, { error: e instanceof Error ? e.message : String(e) });
  }
});

server.listen(PORT, () => {
  console.log(`wallet bridge on :${PORT}`);
  setup();
});
