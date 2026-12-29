import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../deepseek-harness/ftw-mcp/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
const patch = readFileSync(new URL('cordis.patch.yml', root), 'utf8');
const en = JSON.parse(readFileSync(new URL('locale/en.json', root), 'utf8'));
const zh = JSON.parse(readFileSync(new URL('locale/zh-CN.json', root), 'utf8'));

test('declares a unique third-party bundle and the DSH patch', () => {
  assert.equal(manifest.name, '@ftw-ag/dsh-ftw-mcp');
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(manifest.engines.dsh, '^0.4.0-rc.1');
  assert.doesNotMatch(manifest.name, /^@deepseek/);
});

test('inserts the shipped MCP client at the production endpoint', () => {
  assert.match(patch, /id: ftw-offer-desk-mcp/);
  assert.match(patch, /name: '@deepseek-ai\/dsh-mcp-client'/);
  assert.match(patch, /serverName: ftw\n/);
  assert.match(patch, /transport: streamable-http\n/);
  assert.match(patch, /url: https:\/\/ftw\.ag\/mcp\n/);
  assert.match(patch, /failOnStartupError: false\n/);
  assert.match(patch, /toolLoading: on-demand\n/);
});

test('ships title, description, and icon resources', () => {
  for (const locale of [en, zh]) {
    assert.ok(locale.meta.title.length > 3);
    assert.ok(locale.meta.description.length > 40);
    assert.equal(locale.meta.detail, undefined);
  }
  assert.equal(manifest.exports['./icon'], './icon.png');
  assert.equal(manifest.exports['./locale/*.json'], './locale/*.json');
  assert.ok(manifest.files.includes('icon.png'));
  assert.ok(statSync(new URL('icon.png', root)).size < 256 * 1024);
});
