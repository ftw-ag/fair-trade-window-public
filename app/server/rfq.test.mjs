import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanRfq } from './rfq.mjs';

const base = {
  side: 'sell',
  assetId: '0x' + 'a'.repeat(64),
  quantity: '1000',
  priceUsdc: '1.25',
  settlementDate: Date.now() + 3 * 24 * 60 * 60 * 1000,
};

test('accepts a valid invite-only RFQ', () => {
  const out = cleanRfq({ ...base, issuer: '0x' + 'b'.repeat(64), note: 'Block A' });
  assert.equal(out.side, 'sell');
  assert.equal(out.quantity, '1000');
  assert.equal(out.note, 'Block A');
});

test('rejects an invalid side', () => assert.throws(() => cleanRfq({ ...base, side: 'hold' })));
test('rejects a non-object asset', () => assert.throws(() => cleanRfq({ ...base, assetId: 'USDC' })));
test('rejects zero quantity', () => assert.throws(() => cleanRfq({ ...base, quantity: '0' })));
test('rejects a zero price', () => assert.throws(() => cleanRfq({ ...base, priceUsdc: '0' })));
test('rejects a past date', () => assert.throws(() => cleanRfq({ ...base, settlementDate: Date.now() - 1 })));
test('rejects a bad issuer', () => assert.throws(() => cleanRfq({ ...base, issuer: 'issuer' })));
