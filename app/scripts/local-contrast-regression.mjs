import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const PORT = Number(process.env.LOCAL_A11Y_PORT ?? 4175);
const BASE = process.env.A11Y_BASE_URL ?? `http://127.0.0.1:${PORT}`;
let server;

async function waitForServer(url, timeoutMs = 60_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

/*
 * /local renders outside .app. The ordinary light-theme selectors are scoped
 * to `.app`, so this fixture guards the local-window contract directly:
 * white fields need dark values/placeholder, preview facts need white type,
 * and local readable labels stay at 12px (compact uppercase badges at 11px).
 */
const FIXTURE = `
<main class="local-page">
  <header class="local-header">
    <a href="/" class="local-brand">FTW<span>.AG</span></a>
    <a href="/" class="local-exit">Close</a>
  </header>
  <div class="local-intro">
    <p class="eyebrow">LOCAL MODE</p>
    <h1>Trade face to face.</h1>
    <p>Host a trade, or join with a room code.</p>
  </div>
  <div class="local-pairing">
    <div class="local-card"><span class="local-step">HOST</span><button class="btn primary">Host a trade</button></div>
    <div class="local-or">OR</div>
    <div class="local-card"><span class="local-step">JOIN</span><form class="local-join"><input class="input mono" placeholder="ROOM CODE" aria-label="Local pairing code" /><button class="btn primary">Join</button></form></div>
  </div>
</main>
<div class="local-mode">
  <div class="local-swap-screen">
    <header class="local-swap-top">
      <span class="local-swap-wordmark">FTW<span>.AG</span></span>
      <span class="local-swap-mode">LOCAL TRADE</span>
      <button class="local-swap-end">End</button>
    </header>
    <div class="local-swap-peer">Trading with <b>0x1234567890abcdef</b></div>
    <section class="local-swap-hero">
      <div class="local-swap-label">THEIR OFFER</div>
      <div class="local-swap-grid one">
        <button type="button" class="local-swap-item">
          <span class="local-swap-item-fallback">AB</span>
          <strong id="local-item-name">E2E Maker MXW1MLTD</strong>
          <small>1000 base units</small>
        </button>
      </div>
    </section>
    <section class="local-swap-you">
      <div class="local-swap-you-head">
        <span>YOU OFFER</span>
        <button type="button" class="local-swap-room-code mono">ABCDEF123456</button>
      </div>
      <div class="local-swap-tray">
        <div class="local-swap-thumb-wrap">
          <button type="button" class="local-swap-thumb"><span>AB</span><small>E2E Maker MXW1MLTD</small></button>
          <button type="button" class="local-swap-remove">×</button>
        </div>
        <button type="button" class="local-swap-empty has-items">+ Add</button>
      </div>
    </section>
    <div class="local-swap-actions">
      <div class="actions"><button class="btn primary">Accept</button></div>
      <p class="hint accept-status">Neither side has accepted yet.</p>
    </div>
    <div class="local-swap-waiting" style="display:none" aria-hidden="true"><strong>Waiting for their offer</strong><span>Their items will appear here.</span></div>
  </div>

  <div class="modal-backdrop">
    <div class="modal" role="dialog" aria-modal="true" aria-label="Local item preview">
      <button class="modal-close" aria-label="Close preview">×</button>
      <div class="preview-img preview-empty">EM</div>
      <h2>E2E Maker MXW1MLTD</h2>
      <p class="hint">Testnet NFT · Generic</p>
      <div class="preview-facts">
        <span><b>Brand</b> Testnet NFT</span>
        <span><b>Collection</b> Generic</span>
      </div>
      <p class="hint mono">0x1191976acbf2bbd9322dc74e71fc2b4b259fbdcacdb6f24dc2c6e5e6dca7a718</p>
    </div>
  </div>

  <div class="mobile-sheet-backdrop local-inventory-backdrop">
    <div class="mobile-item-sheet local-inventory">
      <header>
        <div><p class="eyebrow">YOUR INVENTORY</p><h2>Your inventory</h2></div>
        <button class="btn ghost small">Done</button>
      </header>
      <p class="hint">0/9 in the offer · tap to add or remove</p>
      <button type="button" class="btn ghost small open-market-toggle" aria-pressed="false">Verified only</button>
      <div class="inventory-grid">
        <button type="button" class="slot filled">
          <span class="slot-img">TN</span>
          <span class="slot-name">E2E Maker MXW1MLTD</span>
        </button>
      </div>
      <div class="token-lines">
        <div class="token-lines-head"><span>Tokens 1</span><button type="button" class="token-hide">Hide</button></div>
        <article class="trade-token-card">
          <div class="token-card-name">
            <strong>SUI</strong><small>Sui</small>
            <span class="token-verification verified">Recognized token</span>
          </div>
          <div class="token-card-balance-row">
            <span class="token-card-balance"><strong>0.997541</strong><span>available</span></span>
          </div>
          <div class="trade-token-add">
            <input class="input mono" placeholder="0.00" aria-label="SUI amount" />
            <button type="button" class="btn secondary small" disabled>Add</button>
          </div>
        </article>
      </div>
    </div>
  </div>
</div>
<div class="bundle-contents">
  <div class="bundle-flag">Bundle · 1 item</div>
  <div class="hint bundle-title">Contents</div>
  <div class="bundle-row">
    <span class="bundle-child-art" aria-hidden="true">CM</span>
    <span class="bundle-child-main">
      <span class="bundle-row-name">cat meme</span>
      <span class="bundle-child-meta">
        test_nft::TestNFT · <button type="button" class="bundle-child-address" title="Copy full object address"><span class="bundle-child-address-value">0x9b1a000000000000000000000000000000000000000000000000000000000344</span> <span class="bundle-child-copy">Copy</span></button>
      </span>
    </span>
    <span class="bundle-actions"><a class="hint bundle-explorer-link" href="#" aria-label="Open cat meme on Sui explorer">Open ↗</a></span>
  </div>
</div>
<div class="app" id="leave-control-fixture">
  <button type="button" class="btn secondary small room-topbar-leave">← Leave room</button>
</div>
<div class="app" id="mobile-sheet-fixture">
  <div class="mobile-item-sheet">
    <header>
      <div><p class="eyebrow">YOUR INVENTORY</p><h2>Your inventory</h2></div>
      <button type="button" class="btn ghost small">Done</button>
    </header>
    <p class="hint">0/9 in the offer · tap to add or remove</p>
    <button type="button" class="btn ghost small open-market-toggle">Verified only</button>
    <div class="grid inventory-grid picker-grid">
      <button type="button" class="slot filled"><span class="slot-name">Contrast fixture NFT</span></button>
    </div>
    <div class="token-lines">
      <div class="token-lines-head"><span>Tokens 1</span><button type="button" class="token-hide">Hide</button></div>
      <article class="trade-token-card">
        <div class="token-card-name"><strong>SUI</strong><small>Sui</small><span class="token-verification">Recognized token</span></div>
        <div class="token-card-balance-row"><span class="token-card-balance"><strong>1.00</strong><span>available</span></span></div>
        <div class="trade-token-add"><input class="input mono" placeholder="0.00" aria-label="SUI amount" /><button type="button" class="btn secondary small" disabled>Add</button></div>
      </article>
    </div>
  </div>
</div>
<section class="settlement-proof ok" id="proof-ok-fixture">
  <strong>Verified on chain</strong>
  <span>On-chain session, settlement transaction, checkpoint, and receipt verified.</span>
  <small>Do not release any off-chain asset from a screenshot. Require this on-chain proof.</small>
  <a href="#">Settlement tx</a>
</section>
<section class="settlement-proof warn" id="proof-warn-fixture">
  <strong>Proof not verified</strong>
  <span>The on-chain session does not match this receipt.</span>
  <small>Do not release any off-chain asset from a screenshot. Require this on-chain proof.</small>
  <a href="#">Retry verification</a>
</section>`;

function parseColor(value) {
  const match = String(value).match(/rgba?\(([^)]+)\)/);
  if (!match) throw new Error(`Unsupported colour: ${value}`);
  const parts = match[1].split(/[\s,/]+/).map(Number);
  return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
}

function channel(value) {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance({ r, g, b }) {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(foreground, background) {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function settlementProofInk(page) {
  return page.evaluate(() => {
    const rows = [];
    for (const state of ['ok', 'warn']) {
      const box = document.getElementById(`proof-${state}-fixture`);
      const background = getComputedStyle(box).backgroundColor;
      for (const element of box.querySelectorAll('strong, span, small, a')) {
        const style = getComputedStyle(element);
        // Chromium paints the fill colour, not the legacy color property.
        // This is the value that went missing over the pale success panel.
        const fill = style.webkitTextFillColor && style.webkitTextFillColor !== 'rgba(0, 0, 0, 0)'
          ? style.webkitTextFillColor
          : style.color;
        rows.push({ state, tag: element.tagName.toLowerCase(), background, fill, color: style.color });
      }
    }
    return rows;
  });
}

function checkSettlementProofInk(rows, theme, failures) {
  for (const row of rows) {
    const ratio = contrast(parseColor(row.fill), parseColor(row.background));
    if (ratio < 4.5) {
      failures.push(`${theme} settlement-proof ${row.state} ${row.tag} contrast ${ratio.toFixed(2)} < 4.5 (${row.fill} on ${row.background})`);
    }
  }
}

try {
  if (!process.env.A11Y_BASE_URL) {
    server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT)], {
      stdio: 'ignore',
      detached: false,
    });
    await waitForServer(BASE);
  }

  const browser = await chromium.launch({ channel: process.env.A11Y_BROWSER_CHANNEL || undefined, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    // `load` waits for the stylesheet. `domcontentloaded` can race it on a
    // cold cache and make every computed color look like a blackout.
    await page.goto(BASE, { waitUntil: 'load', timeout: 60_000 });
    await page.evaluate((html) => { document.getElementById('root').innerHTML = html; }, FIXTURE);
    await page.evaluate(() => {
      const sheet = document.querySelector('#mobile-sheet-fixture .mobile-item-sheet');
      const tokenLines = sheet.querySelector('.token-lines');
      const tokenCard = tokenLines.querySelector('.trade-token-card');
      const tokenGrid = document.createElement('div');
      tokenGrid.className = 'trade-token-grid';
      for (let index = 0; index < 4; index += 1) tokenGrid.appendChild(tokenCard.cloneNode(true));
      tokenCard.replaceWith(tokenGrid);
      tokenLines.querySelector('.token-lines-head span').textContent = 'Tokens 4';
      const itemGrid = sheet.querySelector('.inventory-grid');
      const slot = itemGrid.querySelector('.slot');
      for (let index = 1; index < 24; index += 1) itemGrid.appendChild(slot.cloneNode(true));
    });
    await page.waitForTimeout(150);

    if (process.env.A11Y_SCREENSHOT) await page.screenshot({ path: process.env.A11Y_SCREENSHOT, fullPage: true });
    const results = await new AxeBuilder({ page })
      .include('#root')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const failures = [];
    for (const violation of results.violations) {
      failures.push(`axe ${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
      if (process.env.DEBUG_A11Y) console.log(JSON.stringify(violation.nodes.map((node) => ({ target: node.target, summary: node.failureSummary, html: node.html })), null, 2));
    }
    const previousTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await page.waitForTimeout(150);
    const darkResults = await new AxeBuilder({ page })
      .include('#root')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    for (const violation of darkResults.violations) {
      if (violation.id !== 'color-contrast') continue;
      failures.push(`dark axe ${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
      if (process.env.DEBUG_A11Y) console.log(JSON.stringify(violation.nodes.map((node) => ({ target: node.target, summary: node.failureSummary, html: node.html })), null, 2));
    }
    if (!darkResults.violations.some((violation) => violation.id === 'color-contrast')) {
      console.log('local contrast: dark local mode + mobile inventory sheet pass WCAG AA contrast');
    }
    checkSettlementProofInk(await settlementProofInk(page), 'dark', failures);
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, previousTheme);
    await page.waitForTimeout(100);
    checkSettlementProofInk(await settlementProofInk(page), previousTheme, failures);

    const values = await page.evaluate(() => {
      const get = (selector) => document.querySelector(selector);
      const input = get('.trade-token-add .input');
      const inputStyle = getComputedStyle(input);
      const placeholderStyle = getComputedStyle(input, '::placeholder');
      const facts = get('.preview-facts');
      const factsStyle = getComputedStyle(facts);
      const factText = get('.preview-facts span');
      const factLabel = get('.preview-facts b');
      const slot = get('.inventory-grid .slot');
      const bundle = get('.bundle-contents');
      const bundleStyle = getComputedStyle(bundle);
      const bundleMeta = get('.bundle-contents .bundle-child-meta');
      const bundleMetaStyle = getComputedStyle(bundleMeta);
      const bundleAddress = get('.bundle-contents .bundle-child-address');
      const bundleAddressStyle = getComputedStyle(bundleAddress);
      const bundleAddressValue = get('.bundle-contents .bundle-child-address-value');
      const bundleAddressValueStyle = getComputedStyle(bundleAddressValue);
      const leaveButton = get('#leave-control-fixture .room-topbar-leave');
      const leaveStyle = getComputedStyle(leaveButton);
      const mobileSheet = get('.mobile-item-sheet:not(.local-inventory)');
      const mobileSheetStyle = getComputedStyle(mobileSheet);
      const mobileSheetHeading = getComputedStyle(mobileSheet.querySelector('h2'));
      const mobileSheetHeadingFill = mobileSheet.querySelector('h2');
      const mobileSheetSlot = mobileSheet.querySelector('.inventory-grid .slot');
      const mobileSheetSlotStyle = getComputedStyle(mobileSheetSlot);
      const mobileSheetToken = mobileSheet.querySelector('.trade-token-card');
      const mobileSheetTokenStyle = getComputedStyle(mobileSheetToken);
      const disabledAdd = get('.trade-token-add .btn');
      const disabledStyle = getComputedStyle(disabledAdd);
      const fontSelectors = {
        'local page step': '.local-page .local-step',
        'local page or': '.local-page .local-or',
        'local page eyebrow': '.local-page .eyebrow',
        'local page exit': '.local-page .local-exit',
        'local swap badge': '.local-swap-mode',
        'local swap end': '.local-swap-end',
        'local swap item amount': '.local-swap-item small',
        'local swap waiting copy': '.local-swap-waiting span',
        'local swap room code': '.local-swap-room-code',
        'local swap status': '.local-swap-actions .hint',
        'local inventory eyebrow': '.local-inventory .eyebrow',
        'local inventory slot name': '.local-inventory .slot-name',
        'local token heading': '.local-inventory .token-lines-head',
        'local token name': '.local-inventory .token-card-name small',
        'local token verification': '.local-inventory .token-verification',
      };
      const fontSizes = {};
      for (const [name, selector] of Object.entries(fontSelectors)) {
        const element = get(selector);
        fontSizes[name] = element ? parseFloat(getComputedStyle(element).fontSize) : null;
      }
      return {
        inputTextColor: inputStyle.color,
        inputBackground: inputStyle.backgroundColor,
        inputFontSize: parseFloat(inputStyle.fontSize),
        placeholderColor: placeholderStyle.color,
        placeholderOpacity: Number(placeholderStyle.opacity),
        factsTextColor: getComputedStyle(factText).color,
        factsLabelColor: getComputedStyle(factLabel).color,
        factsBackground: factsStyle.backgroundColor,
        disabledColor: disabledStyle.color,
        disabledBackground: disabledStyle.backgroundColor,
        disabledOpacity: Number(disabledStyle.opacity),
        factsTextSize: parseFloat(getComputedStyle(factText).fontSize),
        factsLabelSize: parseFloat(getComputedStyle(factLabel).fontSize),
        bundleBackground: bundleStyle.backgroundColor,
        bundleMetaColor: bundleMetaStyle.color,
        bundleMetaFontSize: parseFloat(bundleMetaStyle.fontSize),
        bundleAddressColor: bundleAddressStyle.color,
        bundleAddressValueColor: bundleAddressValueStyle.color,
        bundleWhiteSpace: bundleMetaStyle.whiteSpace,
        bundleMetaOverflow: bundleMeta.scrollWidth - bundleMeta.clientWidth,
        bundleAddressText: bundleAddressValue.textContent,
        bundleAddressTag: bundleAddress.tagName,
        bundleRowOverflow: bundle.getBoundingClientRect().right - document.documentElement.clientWidth,
        leaveBorder: leaveStyle.borderTopColor,
        leaveBackground: leaveStyle.backgroundColor,
        leaveMinHeight: parseFloat(leaveStyle.minHeight),
        mobileSheetBackground: mobileSheetStyle.backgroundColor,
        mobileSheetHeadingColor: mobileSheetHeading.color,
        mobileSheetHeadingFill: getComputedStyle(mobileSheetHeadingFill).webkitTextFillColor,
        mobileSheetSlotBackground: mobileSheetSlotStyle.backgroundColor,
        mobileSheetTokenBackground: mobileSheetTokenStyle.backgroundColor,
        mobileSheetOverflow: mobileSheet.scrollWidth - mobileSheet.clientWidth,
        mobileTokenGridOverflow: mobileSheet.querySelector('.trade-token-grid').scrollWidth - mobileSheet.querySelector('.trade-token-grid').clientWidth,
        mobileTokenGridRight: mobileSheet.querySelector('.trade-token-grid').getBoundingClientRect().right - mobileSheet.getBoundingClientRect().right,
        slotOverflow: slot.scrollHeight - slot.clientHeight,
        fontSizes,
      };
    });

    if (process.env.DEBUG_A11Y) console.log('address aria', await page.locator('.bundle-child-address').ariaSnapshot());
    const inputBg = parseColor(values.inputBackground);
    const inputColor = parseColor(values.inputTextColor);
    const placeholder = parseColor(values.placeholderColor);
    const factsBg = parseColor(values.factsBackground);
    const factsText = parseColor(values.factsTextColor);
    const factsLabel = parseColor(values.factsLabelColor);
    const disabledFg = parseColor(values.disabledColor);
    const disabledBg = parseColor(values.disabledBackground);
    await page.evaluate(() => { const local = document.querySelector('.local-mode'); if (local) local.style.display = 'none'; });
    const sticky = await page.evaluate(async () => {
      const sheet = document.querySelector('#mobile-sheet-fixture .mobile-item-sheet');
      sheet.style.scrollBehavior = 'auto';
      sheet.scrollTop = 240;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const sheetRect = sheet.getBoundingClientRect();
      const headerRect = sheet.querySelector('header').getBoundingClientRect();
      return { scrollTop: sheet.scrollTop, gap: headerRect.top - sheetRect.top, scrollHeight: sheet.scrollHeight, clientHeight: sheet.clientHeight, overflowY: getComputedStyle(sheet).overflowY, maxHeight: getComputedStyle(sheet).maxHeight };
    });
    if (sticky.scrollTop < 100) failures.push(`mobile inventory sheet did not scroll for the sticky check (${sticky.scrollTop}px of ${sticky.scrollHeight}px / ${sticky.clientHeight}px, overflow ${sticky.overflowY}, max ${sticky.maxHeight})`);
    if (sticky.gap > 1) failures.push(`mobile inventory sheet header leaves a ${sticky.gap.toFixed(1)}px gap above it when scrolled`);
    await page.hover('#leave-control-fixture .room-topbar-leave');
    await page.waitForTimeout(100);
    const leaveHover = await page.locator('#leave-control-fixture .room-topbar-leave').evaluate((element) => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, border: style.borderTopColor };
    });
    if (parseColor(values.leaveBorder).a !== 0) failures.push('leave-room control still has a visible resting border');
    if (parseColor(values.leaveBackground).a !== 0) failures.push('leave-room control still has a resting background box');
    if (parseColor(leaveHover.border).a !== 0) failures.push('leave-room hover puts the border box back');
    if (leaveHover.background === values.leaveBackground) failures.push('leave-room hover does not highlight');
    if (values.leaveMinHeight < 32) failures.push(`leave-room tap target ${values.leaveMinHeight}px < 32px`);
    if (values.mobileSheetBackground !== 'rgb(13, 19, 26)') failures.push('mobile inventory sheet background is not the intended dark surface');
    if (values.mobileSheetHeadingColor !== 'rgb(255, 255, 255)' || values.mobileSheetHeadingFill !== 'rgb(255, 255, 255)') failures.push('mobile inventory sheet heading is not white');
    if (values.mobileSheetSlotBackground !== 'rgb(255, 255, 255)') failures.push('mobile inventory sheet slot card is not white');
    if (values.mobileSheetTokenBackground !== 'rgb(255, 255, 255)') failures.push('mobile inventory sheet token card is not white');
    if (values.mobileSheetOverflow > 1) failures.push(`mobile inventory sheet overflows horizontally by ${values.mobileSheetOverflow}px`);
    if (values.mobileTokenGridOverflow > 1) failures.push(`mobile token grid overflows horizontally by ${values.mobileTokenGridOverflow}px`);
    if (values.mobileTokenGridRight > 1) failures.push(`mobile token grid extends ${values.mobileTokenGridRight}px beyond the sheet`);
    const bundleBg = parseColor(values.bundleBackground);
    const bundleMeta = parseColor(values.bundleMetaColor);
    const bundleAddress = parseColor(values.bundleAddressValueColor);
    const disabledText = {
      r: disabledFg.r * values.disabledOpacity + disabledBg.r * (1 - values.disabledOpacity),
      g: disabledFg.g * values.disabledOpacity + disabledBg.g * (1 - values.disabledOpacity),
      b: disabledFg.b * values.disabledOpacity + disabledBg.b * (1 - values.disabledOpacity),
    };
    const blendedPlaceholder = {
      r: placeholder.r * values.placeholderOpacity + inputBg.r * (1 - values.placeholderOpacity),
      g: placeholder.g * values.placeholderOpacity + inputBg.g * (1 - values.placeholderOpacity),
      b: placeholder.b * values.placeholderOpacity + inputBg.b * (1 - values.placeholderOpacity),
    };
    const ratios = {
      input: contrast(inputColor, inputBg),
      placeholder: contrast(blendedPlaceholder, inputBg),
      facts: contrast(factsText, factsBg),
      factsLabel: contrast(factsLabel, factsBg),
      disabled: contrast(disabledText, disabledBg),
      bundleMeta: contrast(bundleMeta, bundleBg),
      bundleAddress: contrast(bundleAddress, bundleBg),
    };

    console.log(`local contrast: input ${ratios.input.toFixed(2)}:1, placeholder ${ratios.placeholder.toFixed(2)}:1, facts ${ratios.facts.toFixed(2)}:1, disabled ${ratios.disabled.toFixed(2)}:1, bundle ${ratios.bundleAddress.toFixed(2)}:1`);
    for (const [name, ratio] of Object.entries(ratios)) {
      if (ratio < 4.5) failures.push(`${name} contrast ${ratio.toFixed(2)} < 4.5`);
    }
    if (values.inputFontSize < 12) failures.push(`token input font ${values.inputFontSize}px < 12px`);
    if (values.factsTextSize < 12) failures.push(`preview fact text ${values.factsTextSize}px < 12px`);
    if (values.factsLabelSize < 12) failures.push(`preview fact label ${values.factsLabelSize}px < 12px`);
    const checkedFonts = Object.entries(values.fontSizes);
    for (const [name, size] of checkedFonts) {
      if (size == null) failures.push(`${name} fixture is missing`);
      else if (size < 12) failures.push(`${name} font ${size}px < 12px`);
    }
    if (values.slotOverflow > 1) failures.push(`local inventory item slot overflows by ${values.slotOverflow}px`);
    if (values.bundleMetaFontSize < 12) failures.push(`bundle metadata font ${values.bundleMetaFontSize}px < 12px`);
    if (values.bundleWhiteSpace === 'nowrap') failures.push('bundle metadata still forces nowrap');
    if (values.bundleMetaOverflow > 1) failures.push(`bundle metadata is clipped by ${values.bundleMetaOverflow}px`);
    if (values.bundleRowOverflow > 1) failures.push(`bundle row overflows the viewport by ${values.bundleRowOverflow}px`);
    if (values.bundleAddressTag !== 'BUTTON') failures.push('bundle address is not a copyable button');
    if (values.bundleAddressText !== '0x9b1a000000000000000000000000000000000000000000000000000000000344') failures.push('bundle address is shortened instead of shown in full');
    const bundleAddressName = await page.locator('.bundle-child-address').ariaSnapshot();
    if (!bundleAddressName.includes('0x9b1a') || !bundleAddressName.toLowerCase().includes('copy')) failures.push('bundle address button accessible name does not include the full address and Copy');

    if (failures.length) {
      for (const failure of failures) console.error(`FAIL ${failure}`);
      console.error(`local contrast: ${failures.length} failure(s)`);
      process.exitCode = 1;
    } else {
      console.log(`local contrast: ${checkedFonts.length} local labels >= 12px; item slot fits`);
    }
  } finally {
    await browser.close();
  }
} finally {
  if (server) server.kill('SIGTERM');
}
