import { chromium } from 'playwright';

const BASE = (process.env.LINK_BASE_URL || 'https://ftw.ag').replace(/\/$/, '');
const MAX_PAGES = Math.max(1, Number(process.env.LINK_MAX_PAGES || 80));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const queue = ['/', '/privacy', '/terms', '/trust'];
const seen = new Set();
const results = [];
while (queue.length && seen.size < MAX_PAGES) {
  const path = queue.shift();
  if (!path || seen.has(path)) continue;
  seen.add(path);
  try {
    const seed = await page.request.get(BASE + path, { timeout: 30_000 });
    results.push({ from: 'seed', href: path, status: seed.status(), url: BASE + path });
    if (!seed.ok()) continue;
    await page.goto(BASE + path, { waitUntil: 'networkidle', timeout: 45_000 });
    const links = await page.locator('a[href]').evaluateAll((anchors) => [...new Set(anchors.map((a) => a.getAttribute('href')).filter(Boolean))]);
    for (const href of links) {
      if (href.startsWith('#') || /^(mailto:|tel:|javascript:|data:)/i.test(href)) continue;
      const resolved = new URL(href, BASE + path);
      if (resolved.origin !== new URL(BASE).origin) {
        results.push({ from: path, href, status: 'external', url: resolved.href });
        continue;
      }
      const target = resolved.pathname + resolved.search;
      const response = await page.request.get(resolved.href, { timeout: 30_000 });
      results.push({ from: path, href, status: response.status(), url: resolved.href });
      if (response.ok() && !seen.has(target)) queue.push(target);
    }
  } catch (error) {
    results.push({ from: path, href: path, status: 'error', error: String(error?.message || error) });
  }
}
await browser.close();
const broken = results.filter((row) => row.status === 'error' || (typeof row.status === 'number' && row.status >= 400));
console.log(JSON.stringify({ base: BASE, pages: seen.size, links: results.length, broken: broken.length, failures: broken }, null, 2));
if (broken.length) process.exit(1);
