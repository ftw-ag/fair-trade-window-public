import { Transaction } from '@mysten/sui/transactions';
import type { CetusFundTerms, TradeItem } from './types';

/**
 * Cetus CLMM settlement funding leg.
 *
 * Every supported market is a SUI pair whose pool puts the token in coin A
 * and SUI in coin B. A deposit that uses this module requests exactly the
 * session's token amount, pays at most the agreed SUI cap, and stops if the
 * pool price would move beyond the agreed slippage guard.
 */
export const SUI_COIN_TYPE = '0x2::sui::SUI';
export const CETUS_PACKAGE_ID =
  '0x5372d555ac734e272659136c2a0cd3227f9b92de67c80dc11250307268af2db8';
export const CETUS_GLOBAL_CONFIG_ID =
  '0xc6273f844b4bc258952c4e477697aa12c918c8e08106fac6b934811298c9820a';
export const CETUS_CLOCK_ID = '0x6';
/** Cetus `tick_math::max_sqrt_price()`. */
export const CETUS_MAX_SQRT_PRICE = 79226673515401279992447579055n;
export const CETUS_SQRT_PRICE_SCALE = 1n << 64n;
export const MAX_FUND_SLIPPAGE_BPS = 5_000;
export const MIN_FUND_SLIPPAGE_BPS = 1;

export type CetusMarket = {
  id: string;
  symbol: string;
  name: string;
  /** Human-readable warning shown in the picker when the token is a test token. */
  note: string;
  tokenType: string;
  decimals: number;
  poolId: string;
  feeRate: bigint;
  tickSpacing: number;
};

/**
 * Testnet markets with enough SUI depth for a real settlement leg. The token
 * types are Cetus test tokens, not the canonical testnet USDC. New markets
 * must be added here so a room term can never point at an arbitrary pool.
 */
export const CETUS_FUNDED_MARKETS: CetusMarket[] = [
  {
    id: 'usdt-test',
    symbol: 'USDT',
    name: 'USDT (test)',
    note: 'Cetus test token',
    tokenType: '0x14a71d857b34677a7d57e0feb303df1adb515a37780645ab763d42ce8d1a5e48::usdt::USDT',
    decimals: 6,
    poolId: '0xb9ea1b16ec381ca94571eed2fbe0a7f668311587aedae6282c65fa382e17b883',
    feeRate: 4_000n,
    tickSpacing: 100,
  },
  {
    id: 'usdc-test',
    symbol: 'USDC',
    name: 'USDC (test)',
    note: 'Cetus test token',
    tokenType: '0x14a71d857b34677a7d57e0feb303df1adb515a37780645ab763d42ce8d1a5e48::usdc::USDC',
    decimals: 6,
    poolId: '0x2603c08065a848b719f5f465e40dbef485ec4fd9c967ebe83a7565269a74a2b2',
    feeRate: 2_500n,
    tickSpacing: 60,
  },
  {
    id: 'cetus-test',
    symbol: 'CETUS',
    name: 'Cetus Token',
    note: 'Cetus test token',
    tokenType: '0x14a71d857b34677a7d57e0feb303df1adb515a37780645ab763d42ce8d1a5e48::cetus::CETUS',
    decimals: 9,
    poolId: '0x1bdb12bc4bfbbf8eb538561eb5c7873ef4bc4a0b797e9af29ff53e9b8b4cad54',
    feeRate: 2_500n,
    tickSpacing: 60,
  },
  {
    id: 'wal-test',
    symbol: 'WAL',
    name: 'WAL Token',
    note: 'Cetus test token',
    tokenType: '0x8270feb7375eee355e64fdb69c50abb6b5f9393a722883c1cf45f8e26048810a::wal::WAL',
    decimals: 9,
    poolId: '0x67ad81d155aecddf8081a08cec3a39d01683f76820182b358dc1a4550130cd60',
    feeRate: 500n,
    tickSpacing: 10,
  },
  {
    id: 'deep-test',
    symbol: 'DEEP',
    name: 'DeepBook Token',
    note: 'Cetus test token',
    tokenType: '0x36dbef866a1d62bf7328989a10fb2f07d769f4ee587c0de4a0a256e57e0a58a8::deep::DEEP',
    decimals: 6,
    poolId: '0x3daac4fd77da5ea8023008552898c5f596b709d8381e540d6b375ef678055ec8',
    feeRate: 500n,
    tickSpacing: 10,
  },
  {
    id: 'hasui-test',
    symbol: 'haSUI',
    name: 'haSUI (test)',
    note: 'Cetus test token',
    tokenType: '0x14a71d857b34677a7d57e0feb303df1adb515a37780645ab763d42ce8d1a5e48::hasui::HASUI',
    decimals: 9,
    poolId: '0xd5fc5e4b2c2d1f18edb5b78530c94f8660c2c8dc443fc687890b81f6863bcf79',
    feeRate: 100n,
    tickSpacing: 2,
  },
];

export function normalizeMoveType(value: string): string {
  return String(value || '').trim().toLowerCase().replace(/0x([0-9a-f]+)/g, (_, hex: string) =>
    `0x${hex.padStart(64, '0')}`,
  );
}

export function cetusMarketById(id: string): CetusMarket | undefined {
  return CETUS_FUNDED_MARKETS.find((market) => market.id === id);
}

function coinInnerType(item: Pick<TradeItem, 'type'>): string {
  return item.type.match(/^0x2::coin::Coin<(.+)>$/i)?.[1] ?? '';
}

/** Validate that a room item's funding term resolves to one curated market. */
export function resolveCetusFund(item: Pick<TradeItem, 'type' | 'coin'>): {
  market: CetusMarket;
  fund: CetusFundTerms;
  amountOut: bigint;
  maxIn: bigint;
  slippageBps: number;
} {
  const coin = item.coin;
  const fund = coin?.fund;
  if (!coin || !fund) throw new Error('This token leg is not Cetus-funded.');
  const market = cetusMarketById(fund.market);
  if (!market) throw new Error(`Unsupported Cetus market: ${fund.market}.`);
  if (normalizeMoveType(fund.venue) !== 'cetus') throw new Error('Only Cetus-funded legs are supported.');
  if (normalizeMoveType(fund.inputType) !== normalizeMoveType(SUI_COIN_TYPE)) {
    throw new Error('Cetus funding supports SUI as the input token.');
  }
  if (normalizeMoveType(fund.poolId) !== normalizeMoveType(market.poolId)) {
    throw new Error('The Cetus pool in these terms does not match the curated market.');
  }
  if (normalizeMoveType(coinInnerType(item)) !== normalizeMoveType(market.tokenType)) {
    throw new Error('The token leg type does not match the selected Cetus market.');
  }
  if (!/^\d{1,20}$/.test(coin.amount)) throw new Error('The Cetus-funded token amount is invalid.');
  if (!/^\d{1,20}$/.test(fund.maxIn)) throw new Error('The Cetus SUI cap is invalid.');
  const amountOut = BigInt(coin.amount);
  const maxIn = BigInt(fund.maxIn);
  if (amountOut <= 0n) throw new Error('The Cetus-funded token amount must be positive.');
  if (maxIn <= 0n) throw new Error('The Cetus SUI cap must be positive.');
  const slippageBps = Number(fund.slippageBps);
  if (
    !Number.isInteger(slippageBps)
    || slippageBps < MIN_FUND_SLIPPAGE_BPS
    || slippageBps > MAX_FUND_SLIPPAGE_BPS
  ) {
    throw new Error(`The Cetus slippage guard must be between ${MIN_FUND_SLIPPAGE_BPS} and ${MAX_FUND_SLIPPAGE_BPS} bps.`);
  }
  return { market, fund, amountOut, maxIn, slippageBps };
}

export function integerSqrt(value: bigint): bigint {
  if (value < 0n) throw new Error('Cannot take the square root of a negative number.');
  if (value < 2n) return value;
  let x = 1n << BigInt((value.toString(2).length + 1) >> 1);
  while (true) {
    const next = (x + value / x) >> 1n;
    if (next >= x) return x;
    x = next;
  }
}

/**
 * sqrt price limit for buying token A with SUI B. The price (B per A) may rise
 * by at most `slippageBps`; the sqrt price rises by sqrt(1 + slippage).
 */
export function sqrtPriceLimitForSlippage(currentSqrtPrice: bigint, slippageBps: number): bigint {
  if (currentSqrtPrice <= 0n) throw new Error('The Cetus pool price is unavailable.');
  if (!Number.isInteger(slippageBps) || slippageBps < MIN_FUND_SLIPPAGE_BPS || slippageBps > MAX_FUND_SLIPPAGE_BPS) {
    throw new Error('The Cetus slippage guard is out of range.');
  }
  const limit = integerSqrt(
    (currentSqrtPrice * currentSqrtPrice * BigInt(10_000 + slippageBps)) / 10_000n,
  );
  if (limit <= currentSqrtPrice) throw new Error('The Cetus price guard is too tight.');
  return limit > CETUS_MAX_SQRT_PRICE ? CETUS_MAX_SQRT_PRICE : limit;
}

/** Spot price of one token in SUI from the pool's Q64 sqrt price. */
export function spotPriceSuiPerToken(currentSqrtPrice: bigint, tokenDecimals: number): number {
  if (currentSqrtPrice <= 0n) return 0;
  const ratio = Number(currentSqrtPrice) / Number(CETUS_SQRT_PRICE_SCALE);
  const raw = ratio * ratio;
  return raw * 10 ** (tokenDecimals - 9);
}

/**
 * Append a Cetus flash swap to a PTB and return a Coin of exactly the leg's
 * token amount. The SUI cap coin remainder is returned to the sender. The
 * caller deposits the returned coin (or transfers it, as in the smoke test).
 */
export function buildCetusFundedCoin(
  tx: Transaction,
  input: {
    item: Pick<TradeItem, 'type' | 'coin'>;
    poolSqrtPrice: bigint;
    sender: string;
  },
) {
  const { market, amountOut, maxIn, slippageBps } = resolveCetusFund(input.item);
  const priceLimit = sqrtPriceLimitForSlippage(input.poolSqrtPrice, slippageBps);
  const typeArguments = [market.tokenType, SUI_COIN_TYPE];
  const base = {
    packageId: CETUS_PACKAGE_ID,
    poolId: market.poolId,
    configId: CETUS_GLOBAL_CONFIG_ID,
    clockId: CETUS_CLOCK_ID,
  };

  const [suiCap] = tx.splitCoins(tx.gas, [tx.pure.u64(maxIn)]);
  const [tokenOut, zeroSui, receipt] = tx.moveCall({
    target: `${base.packageId}::pool::flash_swap`,
    typeArguments,
    arguments: [
      tx.object(base.configId),
      tx.object(base.poolId),
      tx.pure.bool(false),
      tx.pure.bool(false),
      tx.pure.u64(amountOut),
      tx.pure.u128(priceLimit),
      tx.object(base.clockId),
    ],
  });
  const [payAmount] = tx.moveCall({
    target: `${base.packageId}::pool::swap_pay_amount`,
    typeArguments,
    arguments: [receipt],
  });
  const [payCoin] = tx.splitCoins(suiCap, [payAmount]);
  const [payBalance] = tx.moveCall({
    target: '0x2::coin::into_balance',
    typeArguments: [SUI_COIN_TYPE],
    arguments: [payCoin],
  });
  tx.moveCall({
    target: '0x2::balance::destroy_zero',
    typeArguments: [SUI_COIN_TYPE],
    arguments: [zeroSui],
  });
  const [zeroToken] = tx.moveCall({
    target: '0x2::balance::zero',
    typeArguments: [market.tokenType],
    arguments: [],
  });
  tx.moveCall({
    target: `${base.packageId}::pool::repay_flash_swap`,
    typeArguments,
    arguments: [
      tx.object(base.configId),
      tx.object(base.poolId),
      zeroToken,
      payBalance,
      receipt,
    ],
  });
  const [tokenCoin] = tx.moveCall({
    target: '0x2::coin::from_balance',
    typeArguments: [market.tokenType],
    arguments: [tokenOut],
  });
  const [exactCoin] = tx.splitCoins(tokenCoin, [tx.pure.u64(amountOut)]);
  tx.moveCall({
    target: '0x2::coin::destroy_zero',
    typeArguments: [market.tokenType],
    arguments: [tokenCoin],
  });
  tx.transferObjects([suiCap], input.sender);
  return exactCoin;
}
