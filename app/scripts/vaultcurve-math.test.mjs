import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VAULTCURVE_CURVE_SUPPLY,
  formatRaw,
  formatShares,
  formatSui,
  nextMinimumBid,
  normalizeVault,
  parseDecimalToRaw,
  parseVaultType,
  priceMultipleForSold,
  raisePercentForSold,
  quoteVaultBuy,
  quoteVaultSell,
  validateVaultPayoutSplit,
  validateVaultProvenance,
  vaultCurveProgressBps,
} from '../src/lib/vaultcurveMath.ts';

const initial = {
  phase: 0,
  virtualBase: 1_600_000_000_000_000n,
  virtualQuote: 2_000_000_000_000n,
  curveBase: VAULTCURVE_CURVE_SUPPLY,
  curveQuote: 0n,
};

test('a 1 SUI buy matches the agent SDK quote', () => {
  const quote = quoteVaultBuy(initial, 1_000_000_000n);
  assert.equal(quote.baseOut, 791_608_153_963n);
  assert.equal(quote.fee, 10_000_000n);
  assert.equal(quote.creatorFee, 5_000_000n);
  assert.equal(quote.protocolFee, 5_000_000n);
  assert.equal(quote.refund, 0n);
  assert.equal(quote.newCurveBase, initial.curveBase - quote.baseOut);
  assert.equal(quote.newCurveQuote, 990_000_000n);
});

test('selling the bought shares mirrors the SDK quote', () => {
  const buy = quoteVaultBuy(initial, 1_000_000_000n);
  const afterBuy = { ...initial, ...{
    virtualBase: buy.newVirtualBase,
    virtualQuote: buy.newVirtualQuote,
    curveBase: buy.newCurveBase,
    curveQuote: buy.newCurveQuote,
  } };
  const sell = quoteVaultSell(afterBuy, buy.baseOut);
  assert.equal(sell.payout, 980_099_999n);
  assert.ok(sell.payout < 1_000_000_000n, 'fees are charged on both sides');
});

test('a large buy clamps to the remaining curve inventory and refunds the excess', () => {
  const quote = quoteVaultBuy(initial, 3_000_000_000_000n);
  assert.equal(quote.baseOut, VAULTCURVE_CURVE_SUPPLY);
  assert.ok(quote.gross < quote.quoteIn, 'excess SUI is refunded');
  assert.equal(quote.refund, quote.quoteIn - quote.gross);
  assert.equal(quote.newCurveBase, 0n);
});

test('a buy on a closed curve is rejected', () => {
  assert.throws(() => quoteVaultBuy({ ...initial, phase: 1 }, 1_000_000_000n), /closed/i);
});

test('the next auction bid is b_min first and then a 5 percent increase', () => {
  const base = {
    ...initial,
    id: '0x1',
    type: '',
    nftType: '',
    shareType: '',
    name: '',
    imageUrl: '',
    assetDescription: '',
    provenanceUrl: '',
    payouts: [],
    creator: '',
    nftId: '',
    sequence: 0,
    targetRaiseMist: 0n,
    bMinMist: 1_000_000_000_000n,
    treasuryShares: 0n,
    retiredShares: 0n,
    auctionHighBid: 0n,
    auctionEndMs: 0n,
    auctionHighBidder: null,
    auctionEscrowMist: 0n,
    redemptionQuoteMist: 0n,
    redemptionSupply: 0n,
    poolId: null,
    shareIsCoinA: false,
    creatorRaiseBps: 5_000n,
    cetusTickSpacing: 200,
    createdAtMs: 0n,
    deadlineMs: 0n,
    completedMs: 0n,
  };
  assert.equal(nextMinimumBid(base), 1_000_000_000_000n);
  assert.equal(nextMinimumBid({ ...base, auctionHighBid: 1_000_000_000_000n }), 1_050_000_000_000n);
});

test('parses Vault<Nft, Share> type arguments including nested generics', () => {
  assert.deepEqual(
    parseVaultType('0xabc::vault_curve::Vault<0x2::nft::Nft<0x2::sui::SUI>, 0xdef::share::Share>'),
    { nftType: '0x2::nft::Nft<0x2::sui::SUI>', shareType: '0xdef::share::Share' },
  );
});

test('normalizes a vault object json for the UI', () => {
  const vault = normalizeVault({
    objectId: `0x${'1'.repeat(64)}`,
    type: '0xa::vault_curve::Vault<0xb::nft::Nft, 0xc::share::Share>',
    json: {
      name: 'Test Vault',
      image_url: 'https://example.com/vault.png',
      creator: `0x${'2'.repeat(64)}`,
      nft_id: `0x${'3'.repeat(64)}`,
      phase: 0,
      target_raise: '2000000000000',
      b_min: '1000000000000',
      virtual_base: '1600000000000000',
      virtual_quote: '2000000000000',
      curve: '800000000000000',
      quote: '0',
      treasury: '200000000000000',
      retired: '0',
      auction_high_bid: '0',
      auction_end_ms: '0',
      auction_high_bidder: { vec: [] },
      buyout_escrow: '0',
      redemption_quote: '0',
      redemption_supply: '0',
      pool_id: { vec: [] },
      share_is_coin_a: false,
      created_ms: '1000',
      deadline_ms: '2000',
      completed_ms: '0',
    },
  });
  assert.equal(vault.name, 'Test Vault');
  assert.equal(vault.phase, 0);
  assert.equal(vault.targetRaiseMist, 2_000_000_000_000n);
  assert.equal(vault.curveBase, 800_000_000_000_000n);
  assert.equal(vault.auctionHighBidder, null);
  assert.equal(vault.poolId, null);
  assert.equal(vault.nftType, '0xb::nft::Nft');
  assert.equal(vault.shareType, '0xc::share::Share');
  assert.equal(vault.assetDescription, '');
  assert.deepEqual(vault.payouts, []);
});

test('normalizes v3 provenance and payout recipients from nested object json', () => {
  const payoutA = `0x${'7'.repeat(64)}`;
  const payoutB = `0x${'8'.repeat(64)}`;
  const vault = normalizeVault({
    objectId: `0x${'1'.repeat(64)}`,
    type: `0xd::vault_curve::Vault<0xb::nft::Nft, 0xc::share::Share>`,
    json: {
      name: 'Asset split',
      asset: {
        fields: {
          description: 'Shares in one rare object.',
          provenance_url: 'https://example.com/provenance',
          payouts: {
            contents: [
              { fields: { recipient: payoutA, bps: '7000' } },
              { recipient: payoutB, bps: '3000' },
            ],
          },
        },
      },
    },
  });
  assert.equal(vault.assetDescription, 'Shares in one rare object.');
  assert.equal(vault.provenanceUrl, 'https://example.com/provenance');
  assert.deepEqual(vault.payouts, [
    { recipient: payoutA, bps: 7_000n },
    { recipient: payoutB, bps: 3_000n },
  ]);
});

test('payout and provenance validation mirrors the v3 contract guards', () => {
  const a = `0x${'7'.repeat(64)}`;
  const b = `0x${'8'.repeat(64)}`;
  assert.deepEqual(validateVaultPayoutSplit([a, b], [7_000n, 3_000n]), {
    recipients: [a, b],
    bps: [7_000n, 3_000n],
  });
  assert.throws(() => validateVaultPayoutSplit([], []), /between 1 and 5/i);
  assert.throws(() => validateVaultPayoutSplit([a, a], [5_000n, 5_000n]), /only once/i);
  assert.throws(() => validateVaultPayoutSplit([a], [9_000n]), /100%/i);
  assert.throws(() => validateVaultPayoutSplit([a], [0n]), /positive share/i);
  assert.deepEqual(
    validateVaultProvenance(' Shares in one asset. ', ' https://example.com/docs '),
    { description: 'Shares in one asset.', provenanceUrl: 'https://example.com/docs' },
  );
  assert.throws(() => validateVaultProvenance('', 'https://example.com'), /describe/i);
  assert.throws(() => validateVaultProvenance('Asset', ''), /provenance/i);
});

test('formats raw amounts and progress', () => {
  assert.equal(parseDecimalToRaw('1.25', 9), 1_250_000_000n);
  assert.equal(formatRaw(1_000_000_000n, 4), '1');
  assert.equal(formatSui(990_000_000n, 4), '0.99');
  assert.equal(formatShares(791_608_153_963n, 2), '791.6');
  assert.equal(vaultCurveProgressBps(initial), 0);
  assert.equal(vaultCurveProgressBps({ ...initial, curveBase: 400_000_000_000_000n }), 5_000);
});

test('raise curve chart points follow the bonding curve', () => {
  assert.equal(raisePercentForSold(0), 0);
  assert.ok(Math.abs(raisePercentForSold(50) - 33.3333333333) < 1e-6);
  assert.equal(raisePercentForSold(100), 100);
  assert.equal(raisePercentForSold(-10), 0);
  assert.equal(raisePercentForSold(140), 100);
  assert.equal(priceMultipleForSold(0), 1);
  assert.ok(Math.abs(priceMultipleForSold(50) - 1.7777777778) < 1e-6);
  assert.equal(priceMultipleForSold(100), 4);
});
