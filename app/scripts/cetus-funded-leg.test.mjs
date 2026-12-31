import assert from 'node:assert/strict';
import test from 'node:test';
import { Transaction } from '@mysten/sui/transactions';
import {
  CETUS_FUNDED_MARKETS,
  CETUS_PACKAGE_ID,
  SUI_COIN_TYPE,
  buildCetusFundedCoin,
  integerSqrt,
  resolveCetusFund,
  spotPriceSuiPerToken,
  sqrtPriceLimitForSlippage,
} from '../src/lib/cetusSwap.ts';

const SENDER = `0x${'d'.repeat(64)}`;
const market = CETUS_FUNDED_MARKETS[0];

function fundedItem(overrides = {}) {
  return {
    objectId: `0x${'0'.repeat(64)}`,
    type: `0x2::coin::Coin<${market.tokenType}>`,
    name: '1 USDT',
    coin: {
      amount: '1000000',
      decimals: 6,
      fund: {
        venue: 'cetus',
        market: market.id,
        poolId: market.poolId,
        inputType: SUI_COIN_TYPE,
        maxIn: '300000000',
        slippageBps: 100,
        ...overrides,
      },
    },
  };
}

function pureU64(entry) {
  return entry.value.Pure.reduce((sum, byte, index) => sum + BigInt(byte) * (1n << (8n * BigInt(index))), 0n);
}

test('every curated Cetus market is a SUI pair with sane metadata', () => {
  assert.ok(CETUS_FUNDED_MARKETS.length >= 2);
  const ids = new Set();
  for (const item of CETUS_FUNDED_MARKETS) {
    assert.ok(!ids.has(item.id));
    ids.add(item.id);
    assert.match(item.poolId, /^0x[0-9a-f]{64}$/);
    assert.match(item.tokenType, /^0x[0-9a-f]{64}::[a-z0-9_]+::[A-Z0-9_]+$/);
    assert.ok(item.decimals >= 0 && item.decimals <= 18);
    assert.ok(item.feeRate > 0n && item.feeRate <= 100_000n);
    assert.ok(item.poolId !== SUI_COIN_TYPE);
  }
});

test('a funding term must match the curated market, token, and input', () => {
  const resolved = resolveCetusFund(fundedItem());
  assert.equal(resolved.market.id, market.id);
  assert.equal(resolved.amountOut, 1_000_000n);
  assert.equal(resolved.maxIn, 300_000_000n);
  assert.equal(resolved.slippageBps, 100);

  for (const [label, item] of [
    ['unknown market', fundedItem({ market: 'not-a-market' })],
    ['wrong pool', fundedItem({ poolId: `0x${'a'.repeat(64)}` })],
    ['wrong input token', fundedItem({ inputType: '0x2::sui::NOTSUI' })],
    ['zero cap', fundedItem({ maxIn: '0' })],
    ['bad cap', fundedItem({ maxIn: '-1' })],
    ['zero slippage', fundedItem({ slippageBps: 0 })],
    ['too much slippage', fundedItem({ slippageBps: 5001 })],
    ['fractional slippage', fundedItem({ slippageBps: 1.5 })],
  ]) {
    assert.throws(() => resolveCetusFund(item), undefined, label);
  }
  assert.throws(() => resolveCetusFund({
    ...fundedItem(),
    type: `0x2::coin::Coin<0x${'b'.repeat(64)}::other::OTHER>`,
  }), /does not match/);
  assert.throws(() => resolveCetusFund({
    ...fundedItem(),
    coin: { ...fundedItem().coin, amount: '0' },
  }), /positive/);
});

test('the slippage guard is a Q64 sqrt price cap and rounds safely', () => {
  assert.equal(integerSqrt(0n), 0n);
  assert.equal(integerSqrt(1n), 1n);
  assert.equal(integerSqrt(15n), 3n);
  assert.equal(integerSqrt(16n), 4n);
  assert.equal(integerSqrt(17n), 4n);
  for (const value of [3n, 25n, 1_000_000n, 123_456_789_012_345n]) {
    const root = integerSqrt(value);
    assert.ok(root * root <= value && (root + 1n) * (root + 1n) > value);
  }
  const current = 20_018_857_700_472_006_756n;
  const limit = sqrtPriceLimitForSlippage(current, 100);
  assert.ok(limit > current);
  assert.ok(limit < current * 2n);
  assert.throws(() => sqrtPriceLimitForSlippage(current, 0));
  assert.throws(() => sqrtPriceLimitForSlippage(0n, 100));
  assert.throws(() => sqrtPriceLimitForSlippage(current, 5_001));
});

test('spot price comes from the pool sqrt price and token decimals', () => {
  const price = spotPriceSuiPerToken(873_337_614_312_792_032_362n, 6);
  assert.ok(price > 2.2 && price < 2.3, `unexpected USDC test spot ${price}`);
  const nineDecimal = spotPriceSuiPerToken(3_352_491_015_051_807_990n, 9);
  assert.ok(nineDecimal > 0.03 && nineDecimal < 0.04, `unexpected CETUS spot ${nineDecimal}`);
});

test('the deposit PTB swaps exactly the leg amount with a SUI cap and price limit', () => {
  const tx = new Transaction();
  buildCetusFundedCoin(tx, {
    item: fundedItem(),
    poolSqrtPrice: 307_874_539_360_458_913_610n,
    sender: SENDER,
  });
  const data = JSON.parse(tx.serialize());
  const calls = data.transactions.filter((entry) => entry.kind === 'MoveCall');
  assert.equal(calls.length, 8);
  const flash = calls.find((entry) => entry.target.endsWith('::pool::flash_swap'));
  const repay = calls.find((entry) => entry.target.endsWith('::pool::repay_flash_swap'));
  assert.ok(flash && repay);
  assert.equal(flash.target, `${CETUS_PACKAGE_ID}::pool::flash_swap`);
  assert.deepEqual(flash.typeArguments, [market.tokenType, SUI_COIN_TYPE]);
  assert.deepEqual(repay.typeArguments, [market.tokenType, SUI_COIN_TYPE]);

  const gasSplit = data.transactions.find((entry) => entry.kind === 'SplitCoins' && entry.coin.kind === 'GasCoin');
  assert.ok(gasSplit, 'the SUI cap comes from the gas coin');
  assert.equal(pureU64(gasSplit.amounts[0]), 300_000_000n);

  const exactSplit = data.transactions.filter((entry) => entry.kind === 'SplitCoins')
    .find((entry) => entry.coin.kind === 'NestedResult' && entry.amounts[0]?.kind === 'Input');
  assert.ok(exactSplit, 'the exact token amount is split off the swap output');
  assert.equal(pureU64(exactSplit.amounts[0]), 1_000_000n);

  const paySplit = data.transactions.filter((entry) => entry.kind === 'SplitCoins')
    .find((entry) => entry.coin.kind === 'NestedResult' && entry.amounts[0]?.kind === 'NestedResult');
  assert.ok(paySplit, 'the actual SUI pay amount is dynamic');
  const paySource = paySplit.amounts[0];
  assert.equal(data.transactions[paySource.index].target, `${CETUS_PACKAGE_ID}::pool::swap_pay_amount`);

  const transfer = data.transactions.find((entry) => entry.kind === 'TransferObjects');
  assert.ok(transfer, 'the unused SUI cap remainder returns to the sender');
  assert.equal(transfer.objects[0].kind, 'NestedResult');
});
