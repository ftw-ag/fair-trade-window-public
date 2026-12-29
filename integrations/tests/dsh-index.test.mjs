import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../scripts/build-dsh-plugin-index.mjs', import.meta.url), 'utf8');

test('DSH plugin index generator pins a public git commit and uses format 1', () => {
  assert.match(source, /format: 1/);
  assert.match(source, /type: 'git'/);
  assert.match(source, /commit: options\.commit/);
  assert.match(source, /path: 'integrations\/deepseek-harness\/ftw-mcp'/);
  assert.match(source, /engines:\s*\{\s*dsh: manifest\.engines\.dsh/);
});
