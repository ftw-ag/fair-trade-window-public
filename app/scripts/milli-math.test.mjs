import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MILLI_CURVE_SUPPLY_RAW,
  MILLI_INITIAL_VIRTUAL_BASE,
  MILLI_INITIAL_VIRTUAL_QUOTE,
  formatMist,
  milliFdvMist,
  milliTicker,
  parseDecimalToRaw,
  quoteMilliBuy,
  quoteMilliSell,
  rawToDecimal,
} from '../src/lib/milliMath.ts';

const initial = {
  virtualBase: MILLI_INITIAL_VIRTUAL_BASE,
  virtualQuote: MILLI_INITIAL_VIRTUAL_QUOTE,
  curveBase: MILLI_CURVE_SUPPLY_RAW,
};

test('initial fully diluted value is 12.5 SUI', () => {
  assert.equal(formatMist(milliFdvMist(initial), 2), '12.50');
});

test('quotes match the executed testnet buy', () => {
  const quote = quoteMilliBuy(initial, 50_000_000n);
  assert.equal(quote.baseOut, 3_945_352_877_245n);
  assert.equal(quote.fee, 500_000n);
  assert.equal(quote.newVirtualBase, 1_062_721_313_789_421n);
  assert.equal(quote.newVirtualQuote, 13_382_833_334n);
});

test('quotes match the executed testnet sell', () => {
  const afterBuy = {
    virtualBase: 1_062_721_313_789_421n,
    virtualQuote: 13_382_833_334n,
    curveBase: 796_054_647_122_755n,
  };
  const quote = quoteMilliSell(afterBuy, 1_972_676_438_622n);
  assert.equal(quote.quoteGross, 24_795_857n);
  assert.equal(quote.fee, 247_959n);
  assert.equal(quote.netQuote, 24_547_898n);
  assert.equal(quote.newVirtualBase, 1_064_693_990_228_043n);
  assert.equal(quote.newVirtualQuote, 13_358_037_477n);
});

test('a large buy clamps at the curve inventory and reports that it finishes the curve', () => {
  const quote = quoteMilliBuy(initial, 100_000_000_000_000n);
  assert.equal(quote.baseOut, MILLI_CURVE_SUPPLY_RAW);
  assert.equal(quote.finishesCurve, true);
  assert.ok(quote.quoteGross < 100_000_000_000_000n);
});

test('human decimal parsing is exact and does not use floats', () => {
  assert.equal(parseDecimalToRaw('0.10', 9), 100_000_000n);
  assert.equal(parseDecimalToRaw('7,861.627416042', 9), 7_861_627_416_042n);
  assert.equal(rawToDecimal(7_861_627_416_042n, 9, 9), '7861.627416042');
});

test('tickers stay printable, uppercase, and bounded', () => {
  assert.equal(milliTicker('MILLI TEST 7559'), 'MILLITES');
  assert.equal(milliTicker('Capy #1234'), 'CAPY1234');
  assert.equal(milliTicker('1234'), 'M1234');
  assert.equal(milliTicker('🐍🐍🐍'), 'MILLI');
});
