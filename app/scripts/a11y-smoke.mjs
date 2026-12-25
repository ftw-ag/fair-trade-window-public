import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const PORT = Number(process.env.A11Y_PORT ?? 4174);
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

try {
  if (!process.env.A11Y_BASE_URL) {
    server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT)], {
      stdio: 'ignore',
      detached: false,
    });
    await waitForServer(BASE);
  }

  const browser = await chromium.launch({
    channel: process.env.A11Y_BROWSER_CHANNEL || undefined,
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await context.newPage();
  let failures = 0;
  for (const path of ['/', '/trust', '/docs', '/ward']) {
    await page.goto(BASE + path, { waitUntil: 'networkidle', timeout: 60_000 });
    await page.waitForTimeout(500);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const blocking = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    if (results.violations.length === 0) {
      console.log(`a11y: no WCAG A/AA violations on ${path}`);
    } else {
      for (const violation of results.violations) {
        console.log(`\n[${violation.impact}] ${violation.id}: ${violation.help} (${path})`);
        for (const node of violation.nodes.slice(0, 5)) console.log(`  ${node.target.join(' ')}`);
      }
    }
    failures += blocking.length;
  }
  await browser.close();
  if (failures > 0) {
    console.error(`\na11y: ${failures} serious/critical violation(s)`);
    process.exit(1);
  }
  console.log('a11y: no serious/critical violations');
} finally {
  if (server) server.kill('SIGTERM');
}
