import test from 'node:test';
import assert from 'node:assert/strict';
import { safeImageUrl } from '../src/lib/safeUrl.ts';

test('keeps https images', () => {
  assert.equal(safeImageUrl('https://example.com/a.png'), 'https://example.com/a.png');
});

test('upgrades public http images', () => {
  assert.equal(safeImageUrl('http://example.com/a.png'), 'https://example.com/a.png');
});

test('allows raster data images', () => {
  assert.equal(safeImageUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
});

test('rejects javascript and svg data URLs', () => {
  assert.equal(safeImageUrl('javascript:alert(1)'), '');
  assert.equal(safeImageUrl('data:image/svg+xml,<svg onload=alert(1)>'), '');
});
