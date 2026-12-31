import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const rewrites = config.rewrites ?? [];

test('Vercel serves the SPA for tokenization and trade deep links', () => {
  for (const source of ['/vaultcurve', '/vaultcurve/:path*', '/labs', '/labs/launch/:id', '/trade']) {
    assert.ok(
      rewrites.some((rule) => rule.source === source && rule.destination === '/index.html'),
      `missing SPA rewrite for ${source}`,
    );
  }
});
