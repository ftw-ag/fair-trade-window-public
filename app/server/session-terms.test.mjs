import test from 'node:test';
import assert from 'node:assert/strict';
import { compareSideTerms } from './session-terms.mjs';

const usdc = '0x2::coin::Coin<0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC>';
const nftId = '0xabc';
const coinId = `0x${'0'.repeat(64)}`;

test('matches normalized types and coin amounts on one side', () => {
  assert.equal(compareSideTerms(
    [
      { objectId: nftId, type: '0xabc::nft::Nft', name: 'A' },
      { objectId: coinId, type: usdc, name: 'USDC', coin: { amount: '1000000', decimals: 6 } },
    ],
    [
      { addr: '0x0000000000000000000000000000000000000000000000000000000000000abc', item_type: '0x0000000000000000000000000000000000000000000000000000000000000abc::nft::Nft', amount: '0' },
      { addr: coinId, item_type: usdc, amount: '1000000' },
    ],
  ), true);
});

test('rejects a changed coin amount', () => {
  assert.equal(compareSideTerms(
    [{ objectId: coinId, type: usdc, name: 'USDC', coin: { amount: '1000000', decimals: 6 } }],
    [{ addr: coinId, item_type: usdc, amount: '2000000' }],
  ), false);
});

test('rejects a changed item type', () => {
  assert.equal(compareSideTerms(
    [{ objectId: nftId, type: '0xabc::nft::A', name: 'A' }],
    [{ addr: nftId, item_type: '0xabc::nft::B', amount: '0' }],
  ), false);
});

test('rejects missing coin metadata when the session expects a coin', () => {
  assert.equal(compareSideTerms(
    [{ objectId: coinId, type: usdc, name: 'USDC' }],
    [{ addr: coinId, item_type: usdc, amount: '1000000' }],
  ), false);
});

test('rejects a substituted object of the same type', () => {
  assert.equal(compareSideTerms(
    [{ objectId: nftId, type: '0xabc::nft::A', name: 'A' }],
    [{ addr: '0xdef', item_type: '0xabc::nft::A', amount: '0' }],
  ), false);
});
