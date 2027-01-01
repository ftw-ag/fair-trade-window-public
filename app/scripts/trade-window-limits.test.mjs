import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ASSETS_PER_SIDE,
  MAX_ITEM_SLOTS,
  canAddItem,
  canAddToken,
  itemCount,
  itemObjectIds,
  tokenCount,
  windowCounts,
} from '../src/lib/tradeWindowLimits.ts';

const item = (id) => ({ objectId: `item-${id}`, type: '0x2::example::Nft' });
const token = { objectId: 'token', type: '0x2::coin::Coin<0x2::sui::SUI>', coin: { amount: '1000' } };
const items = (count) => Array.from({ length: count }, (_, index) => item(index));

test('a side has four item windows and a separate token leg', () => {
  assert.equal(MAX_ITEM_SLOTS, 4);
  assert.equal(MAX_ASSETS_PER_SIDE, 5);
  assert.equal(itemCount(items(4)), 4);
  assert.equal(tokenCount(items(4)), 0);
  assert.equal(itemCount([...items(4), token]), 4);
  assert.equal(tokenCount([...items(4), token]), 1);
});

test('the fifth item is rejected even without a token', () => {
  assert.equal(canAddItem(items(3)), true);
  assert.equal(canAddItem(items(4)), false);
  const five = windowCounts(items(5));
  assert.equal(five.items, 5);
  assert.ok(five.items > MAX_ITEM_SLOTS);
  assert.equal(five.total, 5);
});

test('a token fills the fifth asset without replacing an item window', () => {
  assert.equal(canAddToken(items(4)), true);
  const side = [...items(4), token];
  assert.equal(canAddItem(side), false);
  assert.equal(canAddToken(side), false);
  assert.equal(itemCount(side), 4);
  assert.equal(tokenCount(side), 1);
  assert.deepEqual(windowCounts(side), { items: 4, tokenLegs: 1, total: 5 });
});

test('a side can never hold two token legs or more than five assets', () => {
  const side = [...items(3), token];
  assert.equal(canAddToken(side), false);
  assert.equal(canAddItem(side), true);
  const full = [...side, item('fourth')];
  assert.equal(full.length, 5);
  assert.equal(canAddItem(full), false);
  assert.equal(canAddToken(full), false);
  assert.ok(tokenCount(side) <= 1);
  assert.ok(full.length <= MAX_ASSETS_PER_SIDE);
});

test('removing an item or the token frees only the matching slot', () => {
  const side = [...items(4), token];
  const noToken = side.filter((asset) => !asset.coin);
  assert.equal(canAddToken(noToken), true);
  assert.equal(canAddItem(noToken), false);
  const noItem = side.filter((asset) => asset.coin);
  assert.equal(canAddItem(noItem), true);
  assert.equal(tokenCount(noItem), 1);
});

test('the item picker counts item windows separately from the token leg', () => {
  const side = [...items(3), token];
  assert.deepEqual(itemObjectIds(side), ['item-0', 'item-1', 'item-2']);
  assert.equal(itemObjectIds(side).length, itemCount(side));
  assert.ok(itemObjectIds(side).length < MAX_ITEM_SLOTS);
  assert.equal(canAddItem(side), true);
});
