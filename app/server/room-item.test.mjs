import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeRoomItem, normalizeRoomItems, safeRoomItemImage } from './room-item.mjs';

const usdc = {
  objectId: '0x' + '1'.repeat(64),
  type: '0x2::coin::Coin<0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC>',
  name: '5 USDC',
  coin: { amount: '5000000', decimals: 6, fromBalance: true },
};

test('normalizes valid NFT and coin items and preserves supported fields', () => {
  assert.deepEqual(normalizeRoomItem({ objectId: '0x' + '2'.repeat(64), type: '0x2::test::Item', name: 'Item', brand: 'FTW', bundle: 2 }), {
    objectId: '0x' + '2'.repeat(64), type: '0x2::test::Item', name: 'Item', brand: 'FTW', bundle: 2,
  });
  assert.deepEqual(normalizeRoomItem(usdc), usdc);
});

test('rejects malformed coin amounts and other invalid coin fields', () => {
  for (const amount of ['x', '-1', '1.5', '01a', '9'.repeat(21)]) {
    assert.equal(normalizeRoomItem({ ...usdc, coin: { ...usdc.coin, amount } }), null, amount);
  }
  assert.equal(normalizeRoomItem({ ...usdc, coin: { ...usdc.coin, decimals: 1.5 } }), null);
  assert.equal(normalizeRoomItem({ ...usdc, coin: { ...usdc.coin, fromBalance: 'yes' } }), null);
});

test('drops unknown fields and unsafe image URLs instead of trusting them', () => {
  const item = normalizeRoomItem({ ...usdc, image: 'javascript:alert(1)', extra: { trusted: true }, coin: { ...usdc.coin, extra: true } });
  assert.ok(item);
  assert.equal(item.extra, undefined);
  assert.equal(item.image, undefined);
  assert.deepEqual(item.coin, { amount: '5000000', decimals: 6, fromBalance: true });
  assert.equal(safeRoomItemImage('https://example.com/item.png'), 'https://example.com/item.png');
  assert.equal(safeRoomItemImage('data:image/svg+xml;base64,PHN2Zz4='), '');
});

test('accepts an empty list for clearing an offer and rejects duplicate or oversized lists', () => {
  assert.deepEqual(normalizeRoomItems([], 9), []);
  assert.equal(normalizeRoomItems([usdc, { ...usdc, objectId: usdc.objectId.toUpperCase(), name: 'dupe' }], 9), null);
  assert.equal(normalizeRoomItems(Array.from({ length: 10 }, (_, i) => ({ ...usdc, objectId: '0x' + i.toString(16) })), 9), null);
});

const FUND = {
  venue: 'cetus',
  market: 'usdt-test',
  poolId: '0x' + 'a'.repeat(64),
  inputType: '0x2::sui::SUI',
  maxIn: '300000000',
  slippageBps: 100,
};
const funded = {
  ...usdc,
  name: '1 USDT',
  coin: { amount: '1000000', decimals: 6, fund: FUND },
};

test('normalizes Cetus-funded token leg terms as room terms', () => {
  const item = normalizeRoomItem(funded);
  assert.deepEqual(item.coin, {
    amount: '1000000',
    decimals: 6,
    fund: { ...FUND, market: 'usdt-test' },
  });
  assert.deepEqual(
    normalizeRoomItem({ ...funded, coin: { ...funded.coin, fund: { ...FUND, market: 'USDT-TEST', poolId: FUND.poolId.toUpperCase().replace('0X', '0x') } } }).coin.fund,
    { ...FUND, market: 'usdt-test', poolId: FUND.poolId },
  );
});

test('rejects invalid Cetus funding guards and unknown fields stay dropped', () => {
  for (const fund of [
    { ...FUND, venue: 'deepbook' },
    { ...FUND, market: 'bad market' },
    { ...FUND, poolId: '0x1234' },
    { ...FUND, inputType: '0x2::sui::SUI ' },
    { ...FUND, maxIn: '0' },
    { ...FUND, maxIn: '-1' },
    { ...FUND, maxIn: '9'.repeat(21) },
    { ...FUND, slippageBps: 0 },
    { ...FUND, slippageBps: 5001 },
    { ...FUND, slippageBps: 1.5 },
    [],
  ]) {
    assert.equal(normalizeRoomItem({ ...funded, coin: { ...funded.coin, fund } }), null, JSON.stringify(fund));
  }
  const item = normalizeRoomItem({ ...funded, coin: { ...funded.coin, fund: { ...FUND, extra: 'drop me' }, extra: true } });
  assert.equal(item.coin.fund.extra, undefined);
  assert.equal(item.coin.extra, undefined);
});
