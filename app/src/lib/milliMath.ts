/** Pure math for the FTW Labs launch page. Mirrors milli::launch. */

export const MILLI_TOTAL_SUPPLY_RAW = 1_000_000_000_000_000n;
export const MILLI_CURVE_SUPPLY_RAW = 800_000_000_000_000n;
export const MILLI_LP_RESERVE_RAW = 200_000_000_000_000n;
export const MILLI_TOTAL_SUPPLY_HUMAN = 1_000_000n;
export const MILLI_INITIAL_VIRTUAL_BASE = 1_066_666_666_666_666n;
export const MILLI_INITIAL_VIRTUAL_QUOTE = 13_333_333_334n;
export const MILLI_FLOOR_VIRTUAL_BASE = 266_666_666_666_666n;
export const MILLI_FEE_BPS = 100n;
export const MILLI_CREATOR_SHARE_BPS = 5_000n;
export const MILLI_BPS = 10_000n;
export const MILLI_TOKEN_DECIMALS = 9;
export const MILLI_SUI_DECIMALS = 9;

export type MilliMarketState = {
  virtualBase: bigint;
  virtualQuote: bigint;
  curveBase: bigint;
  curveQuote: bigint;
  phase: number;
};

type BuyQuote = {
  baseOut: bigint;
  quoteGross: bigint;
  fee: bigint;
  newVirtualBase: bigint;
  newVirtualQuote: bigint;
  finishesCurve: boolean;
};

type SellQuote = {
  quoteGross: bigint;
  fee: bigint;
  netQuote: bigint;
  newVirtualBase: bigint;
  newVirtualQuote: bigint;
};

export function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error('division by a non-positive denominator');
  return (numerator + denominator - 1n) / denominator;
}

export function milliFeeAmount(amount: bigint, feeBps = MILLI_FEE_BPS): bigint {
  return ceilDiv(amount * feeBps, MILLI_BPS);
}

export function grossForNet(netAmount: bigint, feeBps = MILLI_FEE_BPS): bigint {
  return ceilDiv(netAmount * MILLI_BPS, MILLI_BPS - feeBps);
}

export function quoteMilliBuy(
  market: Pick<MilliMarketState, 'virtualBase' | 'virtualQuote' | 'curveBase'>,
  quoteIn: bigint,
  feeBps = MILLI_FEE_BPS,
): BuyQuote {
  if (quoteIn <= 0n) throw new Error('Enter a SUI amount.');
  if (market.curveBase <= 0n) throw new Error('The curve is complete.');

  const fullFee = milliFeeAmount(quoteIn, feeBps);
  const fullNet = quoteIn - fullFee;
  if (fullNet <= 0n) throw new Error('Amount is too small.');

  const k = market.virtualBase * market.virtualQuote;
  const targetVirtualBase = market.virtualBase - market.curveBase;
  if (targetVirtualBase <= 0n) throw new Error('Invalid curve state.');
  const targetVirtualQuote = ceilDiv(k, targetVirtualBase);
  const drainCost = targetVirtualQuote - market.virtualQuote;

  if (fullNet >= drainCost) {
    const gross = grossForNet(drainCost, feeBps);
    const fee = milliFeeAmount(gross, feeBps);
    return {
      baseOut: market.curveBase,
      quoteGross: gross,
      fee,
      newVirtualBase: targetVirtualBase,
      newVirtualQuote: market.virtualQuote + (gross - fee),
      finishesCurve: true,
    };
  }

  const newVirtualQuote = market.virtualQuote + fullNet;
  const newVirtualBase = ceilDiv(k, newVirtualQuote);
  return {
    baseOut: market.virtualBase - newVirtualBase,
    quoteGross: quoteIn,
    fee: fullFee,
    newVirtualBase,
    newVirtualQuote,
    finishesCurve: false,
  };
}

export function quoteMilliSell(
  market: Pick<MilliMarketState, 'virtualBase' | 'virtualQuote' | 'curveBase'>,
  baseIn: bigint,
  feeBps = MILLI_FEE_BPS,
): SellQuote {
  if (baseIn <= 0n) throw new Error('Enter a token amount.');
  if (baseIn > MILLI_CURVE_SUPPLY_RAW - market.curveBase) throw new Error('More tokens than the curve has sold.');
  const k = market.virtualBase * market.virtualQuote;
  const newVirtualBase = market.virtualBase + baseIn;
  const newVirtualQuote = ceilDiv(k, newVirtualBase);
  if (newVirtualQuote >= market.virtualQuote) throw new Error('The curve cannot fill this sell.');
  const quoteGross = market.virtualQuote - newVirtualQuote;
  const fee = milliFeeAmount(quoteGross, feeBps);
  if (fee >= quoteGross) throw new Error('Amount is too small.');
  return {
    quoteGross,
    fee,
    netQuote: quoteGross - fee,
    newVirtualBase,
    newVirtualQuote,
  };
}

/** SUI per whole token, from the virtual reserves. */
export function milliPriceSui(market: Pick<MilliMarketState, 'virtualBase' | 'virtualQuote'>): number {
  if (market.virtualBase <= 0n) return 0;
  return Number(market.virtualQuote) / Number(market.virtualBase);
}

/** Fully diluted value in MIST: price × 1,000,000 whole tokens. */
export function milliFdvMist(market: Pick<MilliMarketState, 'virtualBase' | 'virtualQuote'>): bigint {
  if (market.virtualBase <= 0n) return 0n;
  return (market.virtualQuote * MILLI_TOTAL_SUPPLY_HUMAN * 1_000_000_000n) / market.virtualBase;
}

export function milliProgressBps(market: Pick<MilliMarketState, 'curveBase'>): number {
  if (market.curveBase <= 0n) return 10_000;
  const sold = MILLI_CURVE_SUPPLY_RAW - market.curveBase;
  if (sold <= 0n) return 0;
  return Number((sold * 10_000n) / MILLI_CURVE_SUPPLY_RAW);
}

export function milliTicker(name: string): string {
  let value = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  if (!value) value = 'LABS';
  if (/^\d/.test(value)) value = `M${value}`;
  return value.slice(0, 8).padEnd(3, 'X');
}

export function formatMist(mist: bigint, digits = 4): string {
  const sign = mist < 0n ? '-' : '';
  const absolute = mist < 0n ? -mist : mist;
  const scale = 10n ** BigInt(digits);
  const scaled = (absolute * scale) / 1_000_000_000n;
  const whole = scaled / scale;
  const frac = scaled % scale;
  const wholeText = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return digits > 0 ? `${sign}${wholeText}.${frac.toString().padStart(digits, '0')}` : `${sign}${wholeText}`;
}

export function formatMilliTokens(raw: bigint, digits = 2): string {
  const sign = raw < 0n ? '-' : '';
  const absolute = raw < 0n ? -raw : raw;
  const scale = 10n ** BigInt(MILLI_TOKEN_DECIMALS);
  const fracSize = 10n ** BigInt(digits);
  const whole = absolute / scale;
  const frac = digits > 0 ? (absolute % scale) / (scale / fracSize) : 0n;
  const wholeText = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return digits > 0 ? `${sign}${wholeText}.${frac.toString().padStart(digits, '0')}` : `${sign}${wholeText}`;
}

/** Parse a human decimal string to raw units without floating-point rounding. */
export function parseDecimalToRaw(input: string, decimals: number): bigint | null {
  const clean = input.trim().replace(/,/g, '');
  if (!/^\d*(?:\.\d*)?$/.test(clean) || clean === '' || clean === '.') return null;
  const [whole = '0', fraction = ''] = clean.split('.');
  if (fraction.length > decimals) return null;
  const digits = `${whole || '0'}${fraction.padEnd(decimals, '0')}`.replace(/^0+(?=\d)/, '');
  try {
    return BigInt(digits || '0');
  } catch {
    return null;
  }
}

export function rawToDecimal(raw: bigint, decimals: number, maxFraction = decimals): string {
  const sign = raw < 0n ? '-' : '';
  const absolute = raw < 0n ? -raw : raw;
  const scale = 10n ** BigInt(decimals);
  const whole = absolute / scale;
  const fraction = (absolute % scale).toString().padStart(decimals, '0').slice(0, maxFraction).replace(/0+$/, '');
  return `${sign}${whole}${fraction ? `.${fraction}` : ''}`;
}

export function shortAddress(value?: string): string {
  if (!value) return '';
  return value.length > 12 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
}
