import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';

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

async function contrast(page, selector, label) {
  const results = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const violations = results.violations.filter((violation) => violation.id === 'color-contrast');
  const count = violations.reduce((total, violation) => total + violation.nodes.length, 0);
  check(count === 0, `${label}: WCAG AA color contrast`);
}

async function useTestWallet(context, secret) {
  await context.addInitScript(({ secret }) => {
    window.localStorage.setItem('ftw-ag:test-wallet:v1', secret);
    window.localStorage.setItem('ftw-ag:test-wallets:v1', JSON.stringify([secret]));
    window.localStorage.setItem('ftw-ag:signin-qa', '1');
  }, { secret });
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
  const secret = Ed25519Keypair.generate().getSecretKey();
  const context = await browser.newContext({ viewport: { width: 1380, height: 1000 }, locale: 'en-US', colorScheme: 'light' });
  await useTestWallet(context, secret);
  const page = await context.newPage();
  const errors = [];
  const signInResponses = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('response', (response) => { if (response.url().includes('/api/sign-in')) signInResponses.push(response.status()); });
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForSelector('.signin-gate', { timeout: 30_000 });
  check(await page.locator('.signin-gate').count() === 1, 'wallet connect opens the sign-in gate first');
  check(await page.locator('#signin-title').innerText() === 'Sign in to FTW.AG', 'sign-in gate names the product');
  check((await page.locator('.signin-term a, .signin-terms a').evaluateAll((links) => links.map((link) => link.getAttribute('href')))).join(',') === '/terms,/privacy', 'terms and privacy links are present');
  check((await page.locator('.signin-note').innerText()).includes('will not trigger a blockchain transaction or cost any gas fees'), 'sign-in copy states no transaction and no gas');
  check(await page.locator('.mobile-tabbar').count() === 0, 'app navigation is hidden until sign-in');
  await contrast(page, '.signin-card', 'light sign-in gate');
  await page.locator('.signin-button').click();
  await page.waitForSelector('.signin-gate', { state: 'detached', timeout: 30_000 });
  check(signInResponses.includes(200), 'the server verifies the wallet signature');
  const stored = await proof(page);
  check(Boolean(stored?.signature && stored?.message), 'the verified sign-in proof is cached');
  check(stored?.message?.includes('Terms Version: 2026-12-10'), 'the signed message binds the terms version');
  check(stored?.message?.includes('This request will not trigger a blockchain transaction or cost any gas fees.'), 'the signed message includes the no-gas statement');
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(900);
  check(await page.locator('.signin-gate').count() === 0, 'the sign-in cache survives a reload');
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((entry) => entry.startsWith('ftw-ag:signin:v1:'));
    if (!key) return;
    const value = JSON.parse(localStorage.getItem(key));
    value.termsVersion = '2020-01-01';
    localStorage.setItem(key, JSON.stringify(value));
  });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForSelector('.signin-gate', { timeout: 15_000 });
  check(await page.locator('.signin-gate').count() === 1, 'stale terms version requires a new signature');
  await page.locator('.signin-button').click();
  await page.waitForSelector('.signin-gate', { state: 'detached', timeout: 30_000 });
  await page.locator('.account-trigger').click();
  await page.waitForSelector('.account-panel', { timeout: 10_000 });
  await page.locator('.account-logout').click();
  await page.waitForTimeout(600);
  check((await proof(page)) === null, 'logout clears the cached sign-in proof');
  check(errors.length === 0, 'the sign-in flow produces no page errors');
  await context.close();

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', colorScheme: 'dark' });
  await useTestWallet(mobile, secret);
  await mobile.addInitScript(() => window.localStorage.setItem('ftw-ag:theme', 'dark'));
  const mobilePage = await mobile.newPage();
  await mobilePage.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await mobilePage.waitForSelector('.signin-gate', { timeout: 30_000 });
  check(await mobilePage.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), 'mobile sign-in has no horizontal overflow');
  await contrast(mobilePage, '.signin-card', 'dark mobile sign-in gate');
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
