import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const marketplace = JSON.parse(
  readFileSync(new URL('../../app/public/.well-known/claude-marketplace.json', import.meta.url), 'utf8'),
);

test('Claude marketplace points at the public FTW.AG plugin repository', () => {
  assert.equal(marketplace.name, 'ftw-ag');
  assert.equal(marketplace.plugins.length, 1);
  const plugin = marketplace.plugins[0];
  assert.equal(plugin.name, 'ftw-offer-desk');
  assert.equal(plugin.source.source, 'github');
  assert.equal(plugin.source.repo, 'ftw-ag/ftw-offer-desk');
  assert.equal(plugin.source.ref, 'main');
  assert.equal(plugin.category, 'finance');
});
