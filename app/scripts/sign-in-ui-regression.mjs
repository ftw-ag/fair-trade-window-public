import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const PORT = Number(process.env.SIGN_IN_PORT ?? 4177);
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
    try { if ((await fetch(url)).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function signInResponse(page) {
  return page.waitForResponse((response) => {
    try { return new URL(response.url()).pathname === '/api/sign-in' && response.request().method() === 'POST'; } catch { return false; }
  }, { timeout: 30_000 });
}

async function holdFirstSignIn(page) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let held = false;
  await page.route('**/api/sign-in', async (route) => {
    if (!held) {
      held = true;
      await gate;
    }
    await route.continue();
  });
  return release;
}

async function contrast(page, selector, label) {
  const results = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const violations = results.violations.filter((violation) => violation.id === 'color-contrast');
  const count = violations.reduce((total, violation) => total + violation.nodes.length, 0);
  check(count === 0, `${label}: WCAG AA color contrast`);
}

async function dismissConsent(page) {
  const consent = page.getByRole('button', { name: 'Essential only', exact: true });
  if (await consent.count()) await consent.click();
}

async function useTestWallet(page) {
  await dismissConsent(page);
  await page.getByRole('button', { name: 'Use test wallet', exact: true }).first().click({ timeout: 30_000 });
}

async function proof(page) {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((entry) => entry.startsWith('ftw-ag:signin:v1:'));
    return key ? JSON.parse(localStorage.getItem(key) || 'null') : null;
  });
}

try {
  if (!process.env.A11Y_BASE_URL) {
    server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT)], { stdio: 'ignore', detached: false });
    await waitForServer(BASE);
  }
  browser = await chromium.launch({ channel: process.env.A11Y_BROWSER_CHANNEL || undefined, headless: true });

  const context = await browser.newContext({ viewport: { width: 1380, height: 1000 }, locale: 'en-US', colorScheme: 'light' });
  const page = await context.newPage();
  const errors = [];
  const signInResponses = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('response', (response) => {
    try { if (new URL(response.url()).pathname === '/api/sign-in') signInResponses.push(response.status()); } catch {}
  });
  const releaseSignIn = await holdFirstSignIn(page);
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const firstSignIn = signInResponse(page);
  await useTestWallet(page);

  await page.waitForSelector('.wallet-signin-status', { timeout: 30_000 });
  const statusText = await page.locator('.wallet-signin-status').innerText();
  check(Boolean(statusText.trim()), 'the app shows a minimal wallet sign-in waiting state');
  check(
    await page.locator('.signin-gate, .signin-card, #signin-title, .signin-terms, .signin-button, .signin-note').count() === 0,
    'the signature request is not rendered on the FTW page',
  );
  check(
    !/Terms Version|Terms of Service|blockchain transaction|cost any gas/i.test(statusText),
    'the Terms acknowledgment and no-gas message stay inside the wallet prompt',
  );
  check(await page.locator('.desktop-dock').count() === 0, 'app navigation waits for the wallet signature');
  await contrast(page, '.wallet-signin-status', 'light wallet sign-in waiting state');

  releaseSignIn();
  const firstResponse = await firstSignIn;
  check(firstResponse.status() === 200, 'the server verifies the wallet signature');
  await page.locator('.desktop-dock').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForSelector('.wallet-signin-status', { state: 'detached', timeout: 30_000 });
  const stored = await proof(page);
  check(Boolean(stored?.signature && stored?.message), 'the verified sign-in proof is cached');
  check(stored?.message?.startsWith(`${new URL(BASE).host} wants you to sign in with your Sui account:`), 'the wallet signs the domain-bound sign-in message');
  check(stored?.message?.includes('Terms Version: 2026-12-10'), 'the wallet message binds the terms version');
  check(stored?.message?.includes('This request will not trigger a blockchain transaction or cost any gas fees.'), 'the wallet message includes the no-gas statement');
  check(stored?.message?.includes('Terms of Service') && stored?.message?.includes('Privacy Policy'), 'the wallet message includes the Terms and Privacy acknowledgment');

  const responsesAfterFirst = signInResponses.length;
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.locator('.desktop-dock').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(500);
  check(signInResponses.length === responsesAfterFirst, 'a valid cached proof skips the wallet prompt on reload');
  check(await page.locator('.wallet-signin-status').count() === 0, 'reload does not show a sign-in waiting state');

  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((entry) => entry.startsWith('ftw-ag:signin:v1:'));
    if (!key) return;
    const value = JSON.parse(localStorage.getItem(key));
    value.termsVersion = '2020-01-01';
    localStorage.setItem(key, JSON.stringify(value));
  });
  const reSignIn = signInResponse(page);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  const reSignResponse = await reSignIn;
  check(reSignResponse.status() === 200, 'stale terms reopen the wallet signature prompt automatically');
  await page.locator('.desktop-dock').waitFor({ state: 'visible', timeout: 30_000 });
  check((await proof(page))?.termsVersion === '2026-12-10', 'the refreshed proof uses the current terms version');

  await page.locator('.account-trigger').click();
  await page.waitForSelector('.account-panel', { timeout: 10_000 });
  await page.locator('.account-logout').click();
  await page.waitForTimeout(600);
  check((await proof(page)) === null, 'logout clears the cached sign-in proof');
  check(errors.length === 0, 'the desktop sign-in flow produces no page errors');
  await context.close();

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'en-US',
    colorScheme: 'dark',
  });
  await mobile.addInitScript(() => window.localStorage.setItem('ftw-ag:theme', 'dark'));
  const mobilePage = await mobile.newPage();
  const mobileErrors = [];
  mobilePage.on('pageerror', (error) => mobileErrors.push(String(error)));
  const releaseMobileSignIn = await holdFirstSignIn(mobilePage);
  await mobilePage.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const mobileSignIn = signInResponse(mobilePage);
  await useTestWallet(mobilePage);
  await mobilePage.waitForSelector('.wallet-signin-status', { timeout: 30_000 });
  check(await mobilePage.locator('.signin-gate, .signin-card, #signin-title, .signin-terms').count() === 0, 'mobile uses the wallet prompt rather than a custom signature card');
  check(await mobilePage.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), 'mobile sign-in has no horizontal overflow');
  await contrast(mobilePage, '.wallet-signin-status', 'dark mobile wallet sign-in waiting state');
  releaseMobileSignIn();
  const mobileResponse = await mobileSignIn;
  check(mobileResponse.status() === 200, 'mobile wallet sign-in is verified');
  await mobilePage.locator('.mobile-tabbar').waitFor({ state: 'visible', timeout: 30_000 });
  check(mobileErrors.length === 0, 'the mobile sign-in flow produces no page errors');
  await mobile.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.kill();
}

if (failures > 0) {
  console.error(`sign-in UI regression: ${failures} failed`);
  process.exit(1);
}
console.log('sign-in UI regression: passed');
