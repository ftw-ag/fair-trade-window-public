import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const APP = process.env.RESILIENCE_APP_URL || 'http://127.0.0.1:4173';
const ROOM = process.env.RESILIENCE_ROOM_URL || 'http://127.0.0.1:8787';
const wallet = JSON.parse(readFileSync('scripts/.e2e-wallets.json', 'utf8')).find((w) => w.role === 'maker');
const failures = [];
const check = (ok, label, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
};

async function waitFor(url, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(url)).ok) return; } catch {}
    await sleep(300);
  }
  throw new Error(`timeout waiting for ${url}`);
}

let roomServer;
try {
  try { await waitFor(`${ROOM}/health`, 1000); }
  catch {
    roomServer = spawn(process.execPath, ['server/room.mjs'], { stdio: 'ignore' });
    await waitFor(`${ROOM}/health`);
  }
  await waitFor(APP);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });

  async function pageWithWallet(blockPattern) {
    const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    if (blockPattern) await context.route(blockPattern, (route) => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript((secret) => localStorage.setItem('ftw-ag:test-wallet:v1', secret), wallet.secret);
    await page.goto(`${APP}/?ui=pro`, { waitUntil: 'networkidle', timeout: 60_000 }).catch(() => {});
    await page.getByRole('button', { name: /test wallet/i }).click();
    await page.waitForTimeout(1200);
    return { context, page, errors };
  }

  const indexer = await pageWithWallet('https://ftw-ag-indexer.onrender.com/**');
  check(indexer.errors.length === 0, 'indexer outage does not crash the UI', indexer.errors[0] ?? 'no page errors');
  await indexer.context.close();

  const rpc = await pageWithWallet('https://fullnode.testnet.sui.io/**');
  check(rpc.errors.length === 0, 'RPC outage does not crash the UI', rpc.errors[0] ?? 'no page errors');
  await rpc.context.close();

  const offline = await pageWithWallet();
  const signIn = offline.page.getByRole('button', { name: /Sign in to room/i });
  for (let i = 0; i < 40 && !(await signIn.count()); i += 1) await offline.page.waitForTimeout(250);
  if (await signIn.count()) await signIn.click();
  await offline.page.waitForTimeout(1500);
  const create = offline.page.getByTestId('create-room');
  for (let i = 0; i < 20 && await create.isDisabled(); i += 1) await offline.page.waitForTimeout(250);
  if (!(await create.isDisabled())) await create.click();
  await offline.page.waitForTimeout(1200);
  await offline.context.setOffline(true);
  await offline.page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await offline.page.waitForTimeout(500);
  const body = await offline.page.locator('body').innerText();
  check(offline.errors.length === 0, 'network loss after room does not crash the UI', offline.errors[0] ?? 'no page errors');
  check(/offline|disconnect|error|unavailable|room server/i.test(body), 'network loss surfaces a user-visible state');
  await offline.context.close();
  await browser.close();
} finally {
  roomServer?.kill('SIGTERM');
}

if (failures.length) {
  console.error(`\n${failures.length} resilience check(s) failed`);
  process.exit(1);
}
console.log('\nresilience smoke: passed');
