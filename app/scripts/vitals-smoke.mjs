import { chromium } from 'playwright';

const BASE = (process.env.VITALS_BASE_URL || 'https://ftw.ag').replace(/\/$/, '');
const pages = (process.env.VITALS_PATHS || '/,/privacy,/terms').split(',').map((path) => path.trim()).filter(Boolean);
const browser = await chromium.launch({ headless: true });
const results = [];
for (const viewport of [{ name: 'mobile', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }]) {
  const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
  await page.addInitScript(() => {
    window.__ftwVitals = { lcp: 0, cls: 0 };
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.__ftwVitals.lcp = Math.max(window.__ftwVitals.lcp, entry.startTime);
      }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__ftwVitals.cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch {}
  });
  for (const path of pages) {
    await page.goto(BASE + path, { waitUntil: 'networkidle', timeout: 45_000 });
    await page.waitForTimeout(800);
    const metrics = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const paints = Object.fromEntries(performance.getEntriesByType('paint').map((entry) => [entry.name, entry.startTime]));
      return {
        fcp: Math.round(paints['first-contentful-paint'] || 0),
        ttfb: Math.round(nav.responseStart || 0),
        lcp: Math.round(window.__ftwVitals?.lcp || 0),
        cls: Number((window.__ftwVitals?.cls || 0).toFixed(4)),
        domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
      };
    });
    results.push({ viewport: viewport.name, path, ...metrics });
  }
  await page.close();
}
await browser.close();
console.log(JSON.stringify(results, null, 2));
// FCP is diagnostic only; LCP and CLS are the Core Web Vitals gates here.
const bad = results.filter((row) => row.lcp > 2500 || row.cls > 0.1);
if (bad.length) {
  console.error(`Core Web Vitals thresholds exceeded on ${bad.length} page(s).`);
  process.exit(1);
}
