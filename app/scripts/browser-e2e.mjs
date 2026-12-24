/**
 * Headless browser proof of the whole flow.
 *
 * - two browser contexts: 1400x900 (laptop) and 390x844 (phone)
 * - a Wallet Standard mock backed by real testnet signing
 * - the real room server and real TradeSession transactions
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { SuiGrpcClient } from '@mysten/sui/grpc';

const APP = process.env.APP_URL || 'http://127.0.0.1:5173';
const BRIDGE = 'http://127.0.0.1:8790';
const cwd = process.cwd();

const children = [];
function start(cmd, args) {
  const child = spawn(cmd, args, { cwd, stdio: 'inherit' });
  children.push(child);
  return child;
}

async function waitFor(url, ms = 90_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error(`timeout waiting for ${url}`);
}

async function main() {
  mkdirSync('docs', { recursive: true });

  const external = process.env.E2E_EXTERNAL === '1';
  if (!external) {
    start(process.execPath, ['server/room.mjs']);
    start(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5173', '--strictPort']);
  }
  start(process.execPath, ['scripts/wallet-bridge.mjs']);

  await waitFor('http://127.0.0.1:8787/health');
  await waitFor(`${BRIDGE}/health`, 240_000);
  await waitFor(APP);

  const { accounts } = await (await fetch(`${BRIDGE}/accounts`)).json();
  const makerAcc = accounts.find((a) => a.role === 'maker');
  const takerAcc = accounts.find((a) => a.role === 'taker');
  if (!makerAcc || !takerAcc) throw new Error('bridge accounts missing');
  console.log(`maker ${makerAcc.address} (${makerAcc.nftName})`);
  console.log(`taker ${takerAcc.address} (${takerAcc.nftName})`);

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const makerCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await makerCtx.addInitScript(mockWallet, {
      address: makerAcc.address,
      name: 'Mock Maker',
      endpoint: BRIDGE,
    });
    const maker = await makerCtx.newPage();
    maker.on('pageerror', (e) => console.error('maker pageerror:', e.message));

    const takerCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 3,
    });
    await takerCtx.addInitScript(mockWallet, {
      address: takerAcc.address,
      name: 'Mock Taker',
      endpoint: BRIDGE,
    });
    const taker = await takerCtx.newPage();
    taker.on('pageerror', (e) => console.error('taker pageerror:', e.message));

    await maker.goto(APP);
    await maker.getByRole('button', { name: /Connect Mock Maker/ }).click();
    await maker.getByRole('button', { name: /Create a room/i }).click();
    const roomCode = maker.locator('.room-code').first();
    await roomCode.waitFor({ timeout: 30_000 });
    const code = (await roomCode.innerText()).trim().toUpperCase();
    if (!/^[A-F0-9]{6,}$/.test(code)) throw new Error(`room code missing: ${code}`);
    console.log(`room ${code}`);

    await taker.goto(`${APP}/?room=${code}`);
    await taker.getByRole('button', { name: /Connect Mock Taker/ }).click();
    await taker.getByRole('button', { name: 'Join' }).click();
    await maker.getByText(/Their offer/).waitFor();

    const makerNftId = makerAcc.nftId;
    const takerNftId = takerAcc.nftId;
    const slabId = process.env.E2E_SLAB_ID;
    if (!makerNftId || !takerNftId) throw new Error('bridge NFT ids missing');

    // Inventories page in 12s; open more pages until the fresh NFT is on screen.
    async function pick(page, objectId) {
      const sel = `[data-object-id="${objectId}"]`;
      await page.locator('.inventory-grid .slot').first().waitFor({ timeout: 60_000 });
      for (let i = 0; i < 15; i++) {
        if (await page.locator(sel).count()) break;
        const more = page.getByRole('button', { name: /Show \d+ more/ });
        if (!(await more.count())) {
          await page.waitForTimeout(400);
          continue;
        }
        const before = await page.locator('.inventory-grid .slot').count();
        await more.scrollIntoViewIfNeeded();
        await more.click({ force: true });
        await page
          .waitForFunction(
            (n) => document.querySelectorAll('.inventory-grid .slot').length > n,
            before,
            { timeout: 15_000 },
          )
          .catch(() => {});
      }
      await page.locator(sel).first().click({ timeout: 30_000 });
    }

    await pick(maker, slabId || makerNftId);
    await maker.locator('.token-select').selectOption('SUI');
    await maker.getByPlaceholder('SUI amount').fill('0.01');
    await maker.getByRole('button', { name: 'Add SUI' }).click();
    await pick(taker, takerNftId);

    await maker.getByRole('button', { name: 'Accept', exact: true }).click();
    await taker.getByRole('button', { name: 'Accept', exact: true }).click();
    await maker.getByRole('heading', { name: 'Are you sure?' }).waitFor();
    await maker.getByRole('button', { name: 'Accept', exact: true }).click();
    await taker.getByRole('button', { name: 'Accept', exact: true }).click();

    await maker.getByRole('button', { name: 'Open Terminus' }).click();
    try {
      await maker.getByRole('button', { name: 'Deposit to Terminus' }).waitFor({ timeout: 30_000 });
    } catch (e) {
      console.log('E2E OPEN ERROR', await maker.locator('.error').allTextContents());
      throw e;
    }
    await maker.getByRole('button', { name: 'Deposit to Terminus' }).click();
    await maker.getByRole('button', { name: 'Deposit to Terminus' }).waitFor({ state: 'hidden', timeout: 60_000 });
    await taker.getByRole('button', { name: /Deposit to Terminus \+ ready/ }).click();
    try {
      await taker.getByText(/You are deposited and ready/).waitFor({ timeout: 60_000 });
    } catch (e) {
      console.log('E2E ERROR', await taker.locator('.error').allTextContents());
      throw e;
    }
    await maker.getByRole('button', { name: 'Settle Terminus' }).click();
    try {
      await maker.getByRole('heading', { name: 'Trade complete', level: 2 }).waitFor({ timeout: 90_000 });
    } catch (e) {
      console.log('E2E SETTLE ERROR', await maker.locator('.error').allTextContents());
      throw e;
    }
    console.log('ok  browser trade reached Trade complete');

    const nfts = await (await fetch(`${BRIDGE}/nfts`)).json();
    const takerNft = nfts.nfts.find((n) => n.role === 'taker');
    if (takerNft?.owner !== makerAcc.address) throw new Error('taker NFT not delivered to maker');
    if (slabId) {
      const client = new SuiGrpcClient({
        network: 'testnet',
        baseUrl: 'https://fullnode.testnet.sui.io:443',
      });
      const slab = await client.getObject({ objectId: slabId });
      const owner = slab.object?.owner?.AddressOwner;
      if (owner !== takerAcc.address) throw new Error(`slab not delivered to taker: ${owner}`);
      console.log('ok  slab delivered to taker');
    } else {
      const makerNft = nfts.nfts.find((n) => n.role === 'maker');
      if (makerNft?.owner !== takerAcc.address) throw new Error('maker NFT not delivered to taker');
      console.log('ok  NFTs swapped between the two wallets');
    }

    await maker.screenshot({ path: 'docs/e2e-desktop-complete.png', fullPage: true });
    await taker.screenshot({ path: 'docs/e2e-mobile-complete.png', fullPage: true });
    console.log('\nbrowser e2e: PASS');
  } finally {
    await browser.close();
  }
}

/** Injected before the app loads. Registers one Wallet Standard wallet. */
function mockWallet({ address, name, endpoint }) {
  const account = {
    address,
    publicKey: new Uint8Array(32),
    chains: ['sui:testnet'],
    features: ['sui:signPersonalMessage', 'sui:signAndExecuteTransaction'],
  };
  const wallet = {
    name,
    version: '1.0.0',
    icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="%23000"/></svg>',
    chains: ['sui:testnet'],
    accounts: [account],
    features: {
      'standard:connect': {
        version: '1.0.0',
        connect: async () => ({ accounts: [account] }),
      },
      'standard:disconnect': {
        version: '1.0.0',
        disconnect: async () => {},
      },
      'sui:signPersonalMessage': {
        version: '1.0.0',
        signPersonalMessage: async ({ message }) => {
          const messageB64 = btoa(String.fromCharCode(...message));
          const res = await fetch(`${endpoint}/sign-message`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ address, message: messageB64 }),
          });
          const json = await res.json();
          if (!res.ok) throw new Error(json.error || 'sign failed');
          return { signature: json.signature };
        },
      },
      'sui:signAndExecuteTransaction': {
        version: '1.0.0',
        signAndExecuteTransaction: async ({ transaction }) => {
          const txJson = await transaction.toJSON();
          const res = await fetch(`${endpoint}/execute`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ address, txJson }),
          });
          const json = await res.json();
          if (!res.ok) throw new Error(json.error || 'execute failed');
          return { digest: json.digest };
        },
      },
    },
  };

  let registered = false;
  const register = () => {
    if (registered) return;
    registered = true;
    window.dispatchEvent(
      new CustomEvent('wallet-standard:register-wallet', {
        detail: (api) => api.register(wallet),
      }),
    );
  };
  window.addEventListener('wallet-standard:app-ready', register);
  setTimeout(register, 1000);
}

main()
  .then(() => {
    for (const child of children) child.kill('SIGTERM');
    process.exit(0);
  })
  .catch((e) => {
    console.error(e);
    for (const child of children) child.kill('SIGTERM');
    process.exit(1);
  });
