import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = Number(process.env.WALLET_POPUP_PORT ?? 4176);
const BASE = process.env.A11Y_BASE_URL ?? `http://127.0.0.1:${PORT}`;
let server;
let browser;
let failures = 0;

function check(condition, message) {
  if (condition) console.log(`PASS  ${message}`);
  else {
    failures += 1;
    console.error(`FAIL  ${message}`);
  }
}

async function waitForServer(url, timeoutMs = 60_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function openBlankPopup(page) {
  const popupPromise = page.context().waitForEvent('page');
  await page.evaluate(() => { window.open('about:blank', '_blank'); });
  const popup = await popupPromise;
  await popup.waitForURL('**/wallet-handoff.html', { timeout: 10_000 });
  return popup;
}

try {
  if (!process.env.A11Y_BASE_URL) {
    server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT)], {
      stdio: 'ignore',
      detached: false,
    });
    await waitForServer(BASE);
  }

  browser = await chromium.launch({
    channel: process.env.A11Y_BROWSER_CHANNEL || undefined,
    headless: true,
  });

  // Normal case: the wallet uses about:blank first; the tab must show our
  // handoff page, not the browser New Tab/search-history page. If Back is used
  // from the wallet page, the handoff closes itself and returns to the trade.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto(`${BASE}/local`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForFunction(() => window.__ftwWalletPopupHandoff === true, { timeout: 30_000 });
  check(await page.evaluate(() => window.__ftwWalletPopupHandoff === true), 'blank wallet popups use the same-origin handoff guard');
  const startUrl = page.url();

  const popup = await openBlankPopup(page);
  check((await popup.locator('h1').innerText()).includes('Opening your wallet'), 'handoff page replaces the browser blank/New Tab page');
  check(await popup.evaluate(() => localStorage.getItem('ftw-wallet-return-url')) === startUrl, 'handoff remembers the current trade URL');
  await popup.goto(`${BASE}/404.html`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  const closed = popup.waitForEvent('close', { timeout: 10_000 });
  await popup.goBack({ waitUntil: 'domcontentloaded', timeout: 10_000 }).catch(() => {});
  await closed.catch(() => {});
  check(popup.isClosed(), 'Back from the wallet page closes the temporary popup');
  check(page.url() === startUrl, 'the room tab stays on its original URL after the wallet popup closes');

  // Some mobile browsers refuse window.close(). The handoff must still give a
  // clear route to the trade rather than leaving an inert blank/search page.
  const blockedContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await blockedContext.addInitScript(() => { window.close = () => {}; });
  const blockedPage = await blockedContext.newPage();
  await blockedPage.goto(`${BASE}/local`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await blockedPage.waitForFunction(() => window.__ftwWalletPopupHandoff === true, { timeout: 30_000 });
  const blockedPopup = await openBlankPopup(blockedPage);
  await blockedPopup.goto(`${BASE}/404.html`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await blockedPopup.goBack({ waitUntil: 'domcontentloaded', timeout: 10_000 }).catch(() => {});
  await blockedPopup.locator('#handoff-return').waitFor({ state: 'visible', timeout: 5_000 });
  check(await blockedPopup.locator('#handoff-return').isVisible(), 'blocked window.close still reveals the return fallback');
  check(await blockedPopup.locator('#handoff-link').getAttribute('href') === blockedPage.url(), 'return fallback links to the original trade URL');

  await context.close();
  await blockedContext.close();
} finally {
  if (browser) await browser.close();
  if (server) server.kill('SIGTERM');
}

if (failures) {
  console.error(`wallet popup: ${failures} failure(s)`);
  process.exit(1);
}
console.log('wallet popup: mobile wallet handoff regression passed');
