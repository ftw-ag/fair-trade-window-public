import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const INDEXER = 'https://ftw-ag-indexer.onrender.com';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));

function metaPolicy() {
  const match = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
  assert.ok(match, 'index.html CSP meta is present');
  return match[1];
}

function headerPolicies() {
  return vercel.headers.flatMap((group) =>
    group.headers
      .filter((header) => header.key.toLowerCase() === 'content-security-policy')
      .map((header) => header.value),
  );
}

function connectSources(policy) {
  return (policy.match(/(?:^|;\s*)connect-src\s+([^;]+)/)?.[1] ?? '').split(/\s+/).filter(Boolean);
}

function allowsIndexer(policy) {
  return connectSources(policy).some((source) => source === INDEXER);
}

test('both CSP delivery paths allow the production tape and reputation indexer', () => {
  assert.ok(allowsIndexer(metaPolicy()), 'index.html meta allows the indexer');
  const policies = headerPolicies();
  assert.ok(policies.length > 0, 'vercel.json has a CSP response header');
  for (const policy of policies) {
    assert.ok(allowsIndexer(policy), 'the Vercel CSP header allows the indexer');
  }
});
