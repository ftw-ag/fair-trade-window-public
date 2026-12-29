import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../scripts/build-dsh-plugin-index.mjs', import.meta.url), 'utf8');
const published = JSON.parse(readFileSync(new URL('../../app/public/.well-known/dsh-plugin-index.json', import.meta.url), 'utf8'));

test('DSH plugin index generator pins a public git commit and uses format 1', () => {
  assert.match(source, /format: 1/);
  assert.match(source, /type: 'git'/);
  assert.match(source, /commit: options\.commit/);
  assert.match(source, /path: 'integrations\/deepseek-harness\/ftw-mcp'/);
  assert.match(source, /engines:\s*\{\s*dsh: manifest\.engines\.dsh/);
});

test('published DSH index points at the public plugin directory', () => {
  assert.equal(published.format, 1);
  assert.equal(published.plugins.length, 1);
  const plugin = published.plugins[0];
  assert.equal(plugin.name, '@ftw-ag/dsh-ftw-mcp');
  assert.equal(plugin.versions.length, 1);
  const version = plugin.versions[0];
  assert.match(version.source.commit, /^[0-9a-f]{40}$/);
  assert.equal(version.source.path, 'integrations/deepseek-harness/ftw-mcp');
  assert.equal(plugin.homepage, 'https://ftw.ag/agents');
});
