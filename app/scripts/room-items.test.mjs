import assert from 'node:assert/strict';
import test from 'node:test';
import { sameOfferItems } from '../src/lib/roomItems.ts';

const nft = {
  objectId: '0x' + '1'.repeat(64),
  type: '0xabc::test_nft::TestNFT',
  name: 'Item',
};

test('acknowledges a basket after the server drops presentation-only fields', () => {
  const sent = [{ ...nft, name: 'Item ', image: '', brand: undefined, bundle: 0 }];
  const echo = [{ objectId: nft.objectId, type: nft.type, name: 'Item', bundle: 0 }];
  assert.notEqual(JSON.stringify(sent), JSON.stringify(echo));
  assert.equal(sameOfferItems(sent, echo), true);
});

test('uses object identity and coin terms, not dictionary key order', () => {
  const coin = {
    objectId: '0x' + '0'.repeat(64),
    type: '0x2::coin::Coin<0xabc::usdc::USDC>',
    name: '6 USDC',
    coin: { amount: '6000000', decimals: 6, fromBalance: true },
  };
  assert.equal(sameOfferItems([nft, coin], [
    { name: 'Item', type: nft.type, objectId: nft.objectId },
    { name: '6 USDC', type: coin.type, objectId: coin.objectId, coin: { decimals: 6, amount: '6000000' } },
  ]), true);
});

test('does not acknowledge a changed asset, order, or coin amount', () => {
  assert.equal(sameOfferItems([nft], [{ ...nft, objectId: '0x' + '2'.repeat(64) }]), false);
  assert.equal(sameOfferItems([nft, nft], [nft]), false);
  assert.equal(sameOfferItems([nft], [{ ...nft, type: '0xabc::other::Item' }]), false);
  const coin = {
    objectId: '0x' + '0'.repeat(64),
    type: '0x2::coin::Coin<0xabc::usdc::USDC>',
    name: '6 USDC',
    coin: { amount: '6000000', decimals: 6 },
  };
  assert.equal(sameOfferItems([coin], [{ ...coin, coin: { ...coin.coin, amount: '7000000' } }]), false);
  assert.equal(sameOfferItems([coin], [{ ...coin, coin: undefined }]), false);
});
