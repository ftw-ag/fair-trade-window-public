import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const PORT = Number(process.env.DARK_THEME_PORT ?? 4179);
const BASE = process.env.A11Y_BASE_URL ?? `http://127.0.0.1:${PORT}`;
let server;
let browser;
let failures = 0;
let fundedSecret = null;
try {
  const wallets = JSON.parse(readFileSync(new URL('../../scripts/.e2e-wallets.json', import.meta.url), 'utf8'));
  fundedSecret = wallets.find((wallet) => wallet.role === 'maker')?.secret ?? null;
} catch {}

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
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const violations = results.violations.filter((violation) => violation.id === 'color-contrast');
  if (violations.length === 0) console.log(`PASS  ${label}: WCAG AA color contrast`);
  for (const violation of violations) {
    for (const node of violation.nodes) {
      failures += 1;
      console.error(`FAIL ${label} contrast: ${node.target.join(' ')}`);
      console.error(`     ${node.failureSummary?.split('\n').slice(1, 3).join(' ')}`);
    }
  }
}

async function useTestWallet(page) {
  await page.getByRole('button', { name: 'Use test wallet', exact: true }).click();
  await page.locator('.mobile-tabbar button').first().waitFor({ timeout: 30_000 });
  const consent = page.getByRole('button', { name: 'Essential only', exact: true });
  if (await consent.count()) await consent.click();
}

async function openMenu(page) {
  await page.locator('.account-trigger').click();
  await page.locator('.account-appearance-row--dark').waitFor({ timeout: 5_000 });
}

try {
  if (!process.env.A11Y_BASE_URL) {
    server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT)], { stdio: 'ignore', detached: false });
    await waitForServer(BASE);
  }
  browser = await chromium.launch({ channel: process.env.A11Y_BROWSER_CHANNEL || undefined, headless: true });

  // The boot script must resolve Auto before React mounts (no light flash).
  const systemContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'en-US', colorScheme: 'dark' });
  const systemPage = await systemContext.newPage();
  await systemPage.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  check(await systemPage.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'device Dark applies before first render on a fresh visit');
  for (const path of ['/docs', '/trust']) {
    await systemPage.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await systemPage.waitForTimeout(350);
    await scan(systemPage, `dark ${path}`);
  }
  await systemContext.close();

  const localContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'en-US', colorScheme: 'dark' });
  const localPage = await localContext.newPage();
  await localPage.goto(BASE + '/local', { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await localPage.waitForTimeout(350);
  await scan(localPage, 'dark Local Mode pairing');
  await localContext.close();

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'en-US', colorScheme: 'light' });
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: 'load', timeout: 60_000 });
  check(await page.evaluate(() => document.documentElement.dataset.theme) === 'light', 'fresh light-device session starts in light');
  await useTestWallet(page);

  await openMenu(page);
  const menuFacts = await page.evaluate(() => {
    const row = document.querySelector('.account-appearance-row--dark');
    const toggle = row?.querySelector('.appearance-switch');
    const sleepyRow = document.querySelector('.account-appearance-row--sleepy');
    const sleepyToggle = sleepyRow?.querySelector('.appearance-switch');
    const language = sleepyRow?.nextElementSibling;
    return {
      label: toggle?.getAttribute('aria-label'),
      role: toggle?.getAttribute('role'),
      checked: toggle?.getAttribute('aria-checked'),
      controls: document.querySelectorAll('.account-appearance-row .appearance-switch').length,
      text: row?.textContent?.replace(/\s+/g, ' ').trim(),
      sleepyLabel: sleepyToggle?.getAttribute('aria-label'),
      sleepyRole: sleepyToggle?.getAttribute('role'),
      sleepyChecked: sleepyToggle?.getAttribute('aria-checked'),
      sleepyText: sleepyRow?.textContent?.replace(/\s+/g, ' ').trim(),
      darkNextIsSleepy: row?.nextElementSibling?.classList.contains('account-appearance-row--sleepy') ?? false,
      nextIsLanguage: language?.classList.contains('account-language-row') ?? false,
    };
  });
  check(menuFacts.label === 'Dark mode' && menuFacts.role === 'switch', 'appearance has an accessible Dark mode switch');
  check(menuFacts.sleepyLabel === 'Sleepy mode' && menuFacts.sleepyRole === 'switch', 'appearance has an accessible Sleepy mode switch');
  check(menuFacts.controls === 2 && menuFacts.text === 'Dark mode' && menuFacts.sleepyText?.includes('Sleepy mode'), 'appearance exposes Light/Dark and Sleepy independently');
  check(menuFacts.checked === 'false', 'Dark mode switch is off in a fresh light session');
  check(menuFacts.sleepyChecked === 'false', 'Sleepy mode is off in a fresh session');
  check(menuFacts.darkNextIsSleepy, 'Sleepy mode sits below Dark mode');
  check(menuFacts.nextIsLanguage, 'Sleepy mode sits directly above the language picker');
  await scan(page, 'light account menu');
  await page.locator('.appearance-switch.is-dark').click();
  check(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'turning on Dark mode switches documentElement to dark');
  check(await page.evaluate(() => localStorage.getItem('ftw-ag:theme')) === 'dark', 'Dark preference is saved to localStorage');
  check(await page.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgb(16, 18, 20)', 'dark page background uses the neutral charcoal palette');
  const triggerColors = await page.locator('.account-trigger').evaluate((trigger) => {
    const style = getComputedStyle(trigger);
    return { background: style.backgroundColor, color: style.color };
  });
  check(['rgb(32, 37, 42)', 'rgb(43, 50, 57)'].includes(triggerColors.background), 'dark account trigger uses a charcoal surface, not gold');
  check(triggerColors.color === 'rgb(244, 241, 232)', 'dark account trigger uses warm-white ink');
  check(await page.locator('.appearance-switch.is-dark').getAttribute('aria-checked') === 'true', 'Dark mode switch reads on when selected');
  await scan(page, 'dark account menu');
  await page.locator('.account-trigger').click();

  for (const name of ['OTC', 'Inventory', 'Labs', 'Messages']) {
    const tab = page.locator('.mobile-tabbar button').filter({ hasText: name }).first();
    if (!(await tab.count())) {
      console.log(`SKIP  dark ${name} tab: not present in this build`);
      continue;
    }
    await tab.click();
    await page.waitForTimeout(650);
    await scan(page, `dark ${name} tab`);
  }

  await page.reload({ waitUntil: 'load', timeout: 60_000 });
  check(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'saved Dark preference survives reload');
  await page.locator('.mobile-tabbar button').first().waitFor({ timeout: 30_000 });
  await openMenu(page);
  check(await page.locator('.appearance-switch.is-dark').getAttribute('aria-checked') === 'true', 'Dark mode switch stays on after reload');

  // Sleepy is a separate axis: it layers over whichever theme is active.
  await page.locator('.appearance-switch.is-sleepy').click();
  check(await page.evaluate(() => document.documentElement.dataset.sleepy) === 'true', 'turning on Sleepy mode sets the document axis');
  check(await page.evaluate(() => localStorage.getItem('ftw-ag:sleepy')) === 'true', 'Sleepy preference is saved to localStorage');
  check(await page.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgb(13, 10, 7)', 'dark Sleepy uses the deep warm night palette');
  check(await page.locator('.appearance-switch.is-sleepy').getAttribute('aria-checked') === 'true', 'Sleepy mode switch reads on when selected');
  check(await page.locator('.appearance-switch.is-dark').getAttribute('aria-checked') === 'true', 'Sleepy mode leaves Dark mode on');
  await page.reload({ waitUntil: 'load', timeout: 60_000 });
  await page.locator('.mobile-tabbar button').first().waitFor({ timeout: 30_000 });
  check(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark' && await page.evaluate(() => document.documentElement.dataset.sleepy) === 'true', 'Dark and Sleepy preferences both survive reload');
  await openMenu(page);
  await page.locator('.appearance-switch.is-dark').click();
  check(await page.evaluate(() => document.documentElement.dataset.theme) === 'light', 'turning off Dark mode switches back to light');
  check(await page.evaluate(() => document.documentElement.dataset.sleepy) === 'true', 'Sleepy mode stays on when Dark mode is turned off');
  check(await page.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgb(242, 234, 220)', 'light Sleepy uses the warm parchment palette');
  await page.locator('.appearance-switch.is-sleepy').click();
  check(await page.evaluate(() => document.documentElement.dataset.sleepy) === 'false', 'turning off Sleepy mode clears the document axis');
  check(await page.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgb(255, 255, 255)', 'turning off Sleepy returns to the standard light palette');
  await page.reload({ waitUntil: 'load', timeout: 60_000 });
  check(await page.evaluate(() => document.documentElement.dataset.theme) === 'light', 'saved Light preference survives reload');
  check(await page.evaluate(() => document.documentElement.dataset.sleepy) === 'false', 'saved Sleepy preference survives reload');
  await context.close();

  if (fundedSecret) {
    const desktopContext = await browser.newContext({ viewport: { width: 1668, height: 798 }, locale: 'en-US', colorScheme: 'dark' });
    await desktopContext.addInitScript((secret) => {
      try {
        localStorage.setItem('ftw-ag:test-wallet:v1', secret);
        localStorage.setItem('ftw-ag:test-wallets:v1', JSON.stringify([secret]));
      } catch {}
    }, fundedSecret);
    const desktopPage = await desktopContext.newPage();
    await desktopPage.goto(BASE, { waitUntil: 'load', timeout: 60_000 });
    await desktopPage.waitForTimeout(700);
    const use = desktopPage.getByRole('button', { name: 'Use test wallet', exact: true });
    if (await use.count()) await use.click();
    await desktopPage.waitForTimeout(700);
    const consent = desktopPage.getByRole('button', { name: 'Essential only', exact: true });
    if (await consent.count()) await consent.click();
    await desktopPage.locator('button:visible, a:visible').filter({ hasText: /^Inventory$/ }).first().click();
    await desktopPage.locator('.collection-token-card').first().waitFor({ timeout: 30_000 });
    await desktopPage.waitForTimeout(400);
    const tokenBackground = await desktopPage.locator('.collection-token-card').first().evaluate((card) => getComputedStyle(card).backgroundImage);
    check(tokenBackground.includes('rgb(24, 28, 32)'), 'dark desktop token card uses the charcoal surface gradient');
    check(!tokenBackground.includes('rgb(255, 255, 255)'), 'dark desktop token card has no white gradient stop');
    await scan(desktopPage, 'dark desktop Inventory token cards');
    const sealButton = desktopPage.locator('.collection-token-card .token-verification.verified').first();
    const sealFacts = await sealButton.evaluate((button) => ({
      tag: button.tagName,
      text: button.innerText.trim(),
      label: button.getAttribute('aria-label'),
    }));
    check(sealFacts.tag === 'BUTTON' && sealFacts.text === '', 'verified token badge is a seal-only button');
    check(sealFacts.label === 'FTW recognized token. View verification details.', 'seal button names the verification explainer');
    const sealSize = await sealButton.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const mark = button.querySelector('img')?.getBoundingClientRect();
      return { width: box.width, height: box.height, mark: mark?.width ?? 0 };
    });
    check(sealSize.width <= 24 && sealSize.height <= 24 && sealSize.mark <= 16, 'verified token seal stays at ticker-text scale');
    await sealButton.click();
    const guide = desktopPage.getByRole('dialog', { name: 'We verified this token' });
    await guide.waitFor({ timeout: 5_000 });
    const guideText = await guide.innerText();
    check(await guide.locator('.token-verification-guide-seal').isVisible(), 'verification guide includes the seal');
    await desktopPage.waitForFunction(() => {
      const image = document.querySelector('.token-verification-guide-seal');
      return image && image.complete && image.naturalWidth >= 192;
    }, null, { timeout: 5_000 });
    check(await guide.locator('.token-verification-guide-seal').evaluate((image) => image.complete && image.naturalWidth >= 192), 'verification guide seal artwork loads');
    const sealZoom = guide.locator('.token-verification-guide-seal-button');
    check(await sealZoom.getAttribute('aria-expanded') === 'false', 'verification guide seal is a closed zoom control');
    await sealZoom.click();
    await desktopPage.waitForFunction(() => {
      const image = document.querySelector('.token-verification-guide-seal');
      return image && image.complete && image.naturalWidth >= 512;
    }, null, { timeout: 5_000 });
    const zoomedSeal = await guide.locator('.token-verification-guide-seal').evaluate((image) => {
      const box = image.getBoundingClientRect();
      return { width: box.width, height: box.height, naturalWidth: image.naturalWidth };
    });
    check(zoomedSeal.width >= 200 && zoomedSeal.height >= 200 && zoomedSeal.naturalWidth >= 512, 'verification seal expands to the high-resolution inspection view');
    check(await sealZoom.getAttribute('aria-expanded') === 'true', 'enlarged verification seal reports expanded state');
    await scan(desktopPage, 'dark verification guide with enlarged seal');
    await sealZoom.click();
    await desktopPage.waitForFunction(() => {
      const image = document.querySelector('.token-verification-guide-seal');
      return image && image.complete && image.naturalWidth === 192;
    }, null, { timeout: 5_000 });
    const restoredSealWidth = await guide.locator('.token-verification-guide-seal').evaluate((image) => image.getBoundingClientRect().width);
    check(restoredSealWidth <= 56.5, 'verification seal returns to the compact guide size');
    check(guideText.includes('0x2::sui::SUI'), 'verification guide shows the exact matched coin type');
    check(guideText.includes('We verified this token.'), 'verification guide has the punchy verified headline');
    check(guideText.includes('Identity verified — not a safety guarantee.'), 'verification guide states the non-guarantee');
    await scan(desktopPage, 'dark token verification guide');
    await desktopPage.keyboard.press('Escape');
    await guide.waitFor({ state: 'detached', timeout: 5_000 });
    check(await desktopPage.evaluate(() => document.activeElement?.classList.contains('token-verification-trigger')), 'closing the guide restores focus to the seal');
    await desktopContext.close();
  } else {
    console.log('SKIP  dark desktop Inventory token cards (no local e2e wallet file)');
  }

  if (/^https:\/\/(?:www\.)?ftw\.ag$/.test(new URL(BASE).origin)) {
    const roomContext = await browser.newContext({ viewport: { width: 1668, height: 798 }, locale: 'en-US', colorScheme: 'dark' });
    const roomPage = await roomContext.newPage();
    await roomPage.goto(BASE, { waitUntil: 'load', timeout: 60_000 });
    await roomPage.waitForTimeout(700);
    await roomPage.getByRole('button', { name: 'Use test wallet', exact: true }).click();
    await roomPage.locator('.account-trigger').waitFor({ timeout: 30_000 });
    const consent = roomPage.getByRole('button', { name: 'Essential only', exact: true });
    if (await consent.count()) await consent.click();
    await roomPage.getByRole('button', { name: 'Create trade', exact: true }).click();
    await roomPage.waitForTimeout(500);
    const signIn = roomPage.getByRole('button', { name: 'Sign in to room', exact: true });
    if (await signIn.count()) await signIn.click();
    const bell = roomPage.locator('.room-topbar-sound');
    await bell.waitFor({ timeout: 30_000 });
    const bellStroke = await bell.locator('path').first().evaluate((path) => getComputedStyle(path).stroke);
    check(bellStroke === 'rgb(244, 241, 232)', 'dark room sound bell uses the light theme stroke');
    await scan(roomPage, 'dark room topbar with sound bell');
    const savedRoomSession = await roomPage.evaluate(() => {
      const local = Object.keys(localStorage).find((key) => key.startsWith('ftw-ag:room-session:'));
      const tab = Object.keys(sessionStorage).find((key) => key.startsWith('ftw-ag:room-session:'));
      return { token: local ? localStorage.getItem(local) : null, tabOnly: Boolean(tab) && !local };
    });
    check(Boolean(savedRoomSession.token) && !savedRoomSession.tabOnly, 'room session is stored on the device, not tab-only');
    if (savedRoomSession.token) {
      const payload = JSON.parse(Buffer.from(savedRoomSession.token.split('.')[0], 'base64url').toString());
      const hours = (Number(payload.e) - Date.now()) / 3_600_000;
      check(hours > 167 && hours <= 168.1, 'room session token expires about seven days from issue');
    }
    const roomUrl = roomPage.url();
    await roomPage.close();
    const reopenedRoom = await roomContext.newPage();
    await reopenedRoom.goto(roomUrl, { waitUntil: 'load', timeout: 60_000 });
    await reopenedRoom.locator('.room-topbar-sound').waitFor({ timeout: 30_000 });
    check(true, 'room session survives closing and reopening the tab without another sign-in');
    await roomContext.close();
  } else {
    console.log('SKIP  dark room sound bell (live room server only)');
  }
} finally {
  await browser?.close();
  if (server) server.kill('SIGTERM');
}

if (failures) {
  console.error(`dark theme: ${failures} failure(s)`);
  process.exit(1);
}
console.log('dark theme: passed');
