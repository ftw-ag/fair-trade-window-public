import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const PORT = Number(process.env.MOBILE_TAB_PORT ?? 4178);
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

async function scan(page, label) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const violations = results.violations.filter((violation) => violation.id === 'color-contrast');
  if (violations.length === 0) console.log(`PASS  ${label}: WCAG AA color contrast`);
  for (const violation of violations) {
    for (const node of violation.nodes) {
      failures += 1;
      console.error(`FAIL ${label} contrast: ${node.target.join(' ')}`);
      console.error(`     ${node.failureSummary?.split('\n').slice(1, 3).join(' ')}`);
    }
  }
  const other = results.violations.filter((violation) => violation.id !== 'color-contrast');
  for (const violation of other) {
    failures += 1;
    console.error(`FAIL ${label} axe ${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
  }
}

try {
  if (!process.env.A11Y_BASE_URL) {
    server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT)], { stdio: 'ignore', detached: false });
    await waitForServer(BASE);
  }
  browser = await chromium.launch({ channel: process.env.A11Y_BROWSER_CHANNEL || undefined, headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: 'load', timeout: 60_000 });
  await page.getByRole('button', { name: 'Use test wallet', exact: true }).click();
  await page.locator('.mobile-tabbar button').first().waitFor({ timeout: 30_000 });
  const consent = page.getByRole('button', { name: 'Essential only', exact: true });
  if (await consent.count()) await consent.click();

  const tabNames = (await page.locator('.mobile-tabbar button').allTextContents()).map((text) => text.trim());
  check(['OTC', 'Inventory', 'Messages'].every((name) => tabNames.includes(name)), `mobile bottom tabs: ${tabNames.join(', ')}`);
  if (!tabNames.includes('Labs')) console.log('SKIP  mobile Labs tab: not present in this build');
  check(await page.locator('.mobile-tabbar').evaluate((nav) => nav.parentElement === document.body), 'mobile tab bar is a body portal (outside #root)');

  for (const name of ['OTC', 'Inventory', 'Labs', 'Messages']) {
    if (!tabNames.includes(name)) {
      console.log(`SKIP  mobile ${name} tab: not present in this build`);
      continue;
    }
    await page.locator('.mobile-tabbar button').filter({ hasText: name }).first().click();
    await page.waitForTimeout(900);
    const colors = await page.locator('.mobile-tabbar button').evaluateAll((buttons) => buttons.map((button) => {
      const style = getComputedStyle(button);
      return { label: button.innerText.trim(), on: button.classList.contains('on'), color: style.color, fill: style.webkitTextFillColor };
    }));
    const active = colors.filter((row) => row.on);
    const inactive = colors.filter((row) => !row.on);
    check(active.length === 1 && active[0].label === name, `${name} tab is the single active tab`);
    check(inactive.every((row) => row.color !== active[0]?.color), `${name}: active and inactive tab labels are visually distinct`);
    check(colors.every((row) => row.color === row.fill), `${name}: tab label color and text-fill are consistent`);
    await scan(page, `${name} tab`);
  }

  if (/^https:\/\/(?:www\.)?ftw\.ag$/.test(new URL(BASE).origin)) {
    // Open the exact mobile inventory sheet from a live room. This is a
    // separate surface from the tab screens and has its own dark chrome.
    await page.locator('.mobile-tabbar button').filter({ hasText: 'OTC' }).first().click();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Create trade', exact: true }).click();
    const signIn = page.getByRole('button', { name: 'Sign in to room', exact: true });
    if (await signIn.count()) await signIn.first().click();
    await page.getByRole('button', { name: '+ Add item', exact: true }).waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: '+ Add item', exact: true }).click();
    await page.locator('.mobile-item-sheet').waitFor({ timeout: 15_000 });
    await scan(page, 'Mobile inventory sheet chrome');
    const sheetFixture = await page.evaluate(() => {
      const sheet = document.querySelector('.mobile-item-sheet');
      if (!sheet) return null;
      const grid = sheet.querySelector('.inventory-grid') || sheet;
      grid.insertAdjacentHTML('beforeend', '<button type="button" class="slot filled"><span class="slot-name">Contrast fixture NFT</span></button>');
      const tokenCard = '<article class="trade-token-card"><div class="token-card-name"><strong>SUI</strong><small>Sui</small><span class="token-verification">Recognized token</span></div><div class="trade-token-balance-row"><span class="trade-token-balance"><strong>1.00</strong><span>available</span></span></div><div class="trade-token-add"><input class="input mono" placeholder="0.00" aria-label="SUI amount" /><button type="button" class="btn secondary small" disabled>Add</button></div></article>';
      sheet.insertAdjacentHTML('beforeend', `<div class="trade-token-grid">${tokenCard.repeat(4)}</div>`);
      const slot = sheet.querySelector('.slot.filled');
      if (slot) for (let index = 1; index < 9; index += 1) slot.parentElement.appendChild(slot.cloneNode(true));
      const token = sheet.querySelector('.trade-token-card');
      const tokenGrid = sheet.querySelector('.trade-token-grid');
      return slot && token ? {
        slotBg: getComputedStyle(slot).backgroundColor,
        tokenBg: getComputedStyle(token).backgroundColor,
        sheetOverflow: sheet.scrollWidth - sheet.clientWidth,
        gridOverflow: tokenGrid.scrollWidth - tokenGrid.clientWidth,
        gridRightOverflow: tokenGrid.getBoundingClientRect().right - sheet.getBoundingClientRect().right,
      } : null;
    });
    check(sheetFixture?.slotBg === 'rgb(255, 255, 255)', `mobile inventory sheet: slot card is white (${sheetFixture?.slotBg})`);
    check(sheetFixture?.tokenBg === 'rgb(255, 255, 255)', `mobile inventory sheet: token card is white (${sheetFixture?.tokenBg})`);
    check((sheetFixture?.sheetOverflow ?? 999) <= 1, `mobile inventory sheet: no horizontal overflow (${sheetFixture?.sheetOverflow}px)`);
    check((sheetFixture?.gridOverflow ?? 999) <= 1 && (sheetFixture?.gridRightOverflow ?? 999) <= 1, 'mobile inventory sheet: 4-token grid fits inside the sheet');
    await scan(page, 'Mobile inventory sheet cards');
    const sticky = await page.evaluate(async () => {
      const sheet = document.querySelector('.mobile-item-sheet');
      sheet.style.scrollBehavior = 'auto';
      sheet.scrollTop = 240;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const sheetRect = sheet.getBoundingClientRect();
      const headerRect = sheet.querySelector('header').getBoundingClientRect();
      return { scrollTop: sheet.scrollTop, gap: headerRect.top - sheetRect.top };
    });
    check(sticky.scrollTop >= 100, `mobile inventory sheet scrolled far enough for sticky check (${sticky.scrollTop}px)`);
    check(sticky.gap <= 1, `mobile inventory sheet sticky header covers the top edge (gap ${sticky.gap.toFixed(1)}px)`);
  }
  await context.close();
} finally {
  if (browser) await browser.close();
  if (server) server.kill('SIGTERM');
}

if (failures) {
  console.error(`mobile tabs contrast: ${failures} failure(s)`);
  process.exit(1);
}
console.log('mobile tabs contrast: passed');
