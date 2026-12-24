import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWindowIntent } from '../src/lib/windowIntent.ts';
import { intentMessage } from '../src/lib/agentCanonical.ts';
import { validateIntent } from '../shared/intent.js';

function draft(origin = 'https://ftw.ag', parentId = null) {
  return {
    give: [{ objectId: `0x${'1'.repeat(64)}`, type: '0x2::test_nft::TestNFT', amount: '1' }],
    want: { coinType: '0x2::sui::SUI', price: '1000000' },
    signer: `0x${'2'.repeat(64)}`,
    expiresMs: Date.now() + 3_600_000,
    nonce: 'a'.repeat(32),
    createdAt: Date.now(),
    origin,
    parentId,
  };
}

test('browser offer carries its origin inside the signed intent', () => {
  const intent = buildWindowIntent(draft());
  assert.equal(intent.origin, 'https://ftw.ag');
  assert.match(intentMessage(intent), /"origin":"https:\/\/ftw\.ag"/);
  assert.doesNotThrow(() => validateIntent(intent));
});

test('origin is part of the signature message and counter keeps its parent links', () => {
  const parentId = 'a'.repeat(64);
  const first = buildWindowIntent(draft('https://ftw.ag'));
  const second = buildWindowIntent(draft('https://www.ftw.ag'));
  assert.notEqual(intentMessage(first), intentMessage(second));
  const counter = buildWindowIntent(draft('https://ftw.ag', parentId));
  assert.equal(counter.parentId, parentId);
  assert.equal(counter.counterOf, parentId);
});
