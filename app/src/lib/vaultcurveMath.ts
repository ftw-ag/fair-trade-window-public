/**
 * Pure VaultCurve v1 math and object parsing. No browser or chain imports so
 * the same functions can be exercised by the client test suite.
 */

export const VAULTCURVE_TOTAL_SUPPLY = 1_000_000_000_000_000n;
export const VAULTCURVE_CURVE_SUPPLY = 800_000_000_000_000n;
export const VAULTCURVE_TREASURY_SUPPLY = 200_000_000_000_000n;
export const VAULTCURVE_CURVE_FEE_BPS = 100n;
export const VAULTCURVE_BPS = 10_000n;
export const VAULTCURVE_CREATOR_SHARE_BPS = 5_000n;
export const VAULTCURVE_MIN_TARGET_RAISE_MIST = 40_000_000_000n;
export const VAULTCURVE_MIN_DEADLINE_MS = 7 * 24 * 60 * 60 * 1000;
export const VAULTCURVE_MAX_DEADLINE_MS = 365 * 24 * 60 * 60 * 1000;
export const VAULTCURVE_AUCTION_DURATION_MS = 72 * 60 * 60 * 1000;
export const VAULTCURVE_AUCTION_EXTENSION_MS = 60 * 60 * 1000;
export const VAULTCURVE_BID_INCREMENT_BPS = 500n;
export const VAULTCURVE_ROUNDING_TOLERANCE = 1_000_000_000n;
export const VAULTCURVE_DEFAULT_AUCTION_DURATION_MS = 72n * 60n * 60n * 1000n;
export const VAULTCURVE_DEFAULT_CREATOR_RAISE_BPS = 5_000n;
export const VAULTCURVE_DEFAULT_TICK_SPACING = 200;

export const VAULTCURVE_PHASE = {
  curve: 0,
  graduated: 1,
  unwound: 2,
  lp: 3,
  settled: 4,
} as const;

export type VaultCurveState = {
  phase: number;
  virtualBase: bigint;
  virtualQuote: bigint;
  curveBase: bigint;
  curveQuote: bigint;
};

export type VaultCurveVault = VaultCurveState & {
  id: string;
  type: string;
  packageId: string;
  registryId: string;
  nftType: string;
  shareType: string;
  name: string;
  imageUrl: string;
  creator: string;
  nftId: string;
  sequence: number;
  targetRaiseMist: bigint;
  bMinMist: bigint;
  treasuryShares: bigint;
  retiredShares: bigint;
  auctionHighBid: bigint;
  auctionEndMs: bigint;
  auctionDurationMs: bigint;
  auctionHighBidder: string | null;
  auctionEscrowMist: bigint;
  redemptionQuoteMist: bigint;
  redemptionSupply: bigint;
  poolId: string | null;
  shareIsCoinA: boolean;
  creatorRaiseBps: bigint;
  cetusTickSpacing: number;
  createdAtMs: bigint;
  deadlineMs: bigint;
  completedMs: bigint;
};

export type VaultCurveBuyQuote = {
  side: 'buy';
  quoteIn: bigint;
  baseOut: bigint;
  gross: bigint;
  fee: bigint;
  creatorFee: bigint;
  protocolFee: bigint;
  refund: bigint;
  newVirtualBase: bigint;
  newVirtualQuote: bigint;
  newCurveBase: bigint;
  newCurveQuote: bigint;
};

export type VaultCurveSellQuote = {
  side: 'sell';
  baseIn: bigint;
  gross: bigint;
  fee: bigint;
  creatorFee: bigint;
  protocolFee: bigint;
  payout: bigint;
  newVirtualBase: bigint;
  newVirtualQuote: bigint;
  newCurveBase: bigint;
  newCurveQuote: bigint;
};

function uint(value: unknown, fallback = 0n): bigint {
  try {
    if (value === undefined || value === null || value === '') return fallback;
    return BigInt(String(value));
  } catch {
    return fallback;
  }
}

function optionOf(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return value[0] === undefined || value[0] === null ? null : String(value[0]);
  if (typeof value === 'string') return value || null;
  const record = value as Record<string, any>;
  if (record.vec !== undefined) return optionOf(record.vec);
  if (record.fields?.vec !== undefined) return optionOf(record.fields.vec);
  return null;
}

function field(json: Record<string, any>, ...names: string[]): unknown {
  for (const name of names) {
    if (json?.[name] !== undefined) return json[name];
  }
  return undefined;
}

export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new Error('Division by zero.');
  return (a + b - 1n) / b;
}

export function feeAmount(amount: bigint, feeBps = VAULTCURVE_CURVE_FEE_BPS): bigint {
  return ceilDiv(amount * feeBps, VAULTCURVE_BPS);
}

function grossForNet(netAmount: bigint, feeBps = VAULTCURVE_CURVE_FEE_BPS): bigint {
  return ceilDiv(netAmount * VAULTCURVE_BPS, VAULTCURVE_BPS - feeBps);
}

export function parseDecimalToRaw(value: string, decimals = 9): bigint {
  const text = String(value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) throw new Error('Enter a positive decimal amount.');
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > decimals) throw new Error(`Use at most ${decimals} decimal places.`);
  return BigInt(whole || '0') * 10n ** BigInt(decimals)
    + BigInt(`${fraction}${'0'.repeat(decimals)}`.slice(0, decimals) || '0');
}

export function formatRaw(value: bigint, places = 4, decimals = 9): string {
  const raw = value < 0n ? -value : value;
  const unit = 10n ** BigInt(decimals);
  const whole = raw / unit;
  const fraction = (raw % unit).toString().padStart(decimals, '0').slice(0, places);
  const trimmed = fraction.replace(/0+$/, '');
  return `${value < 0n ? '-' : ''}${whole.toLocaleString('en-US')}${trimmed ? `.${trimmed}` : ''}`;
}

/** A plain, comma-free decimal string suitable for an input value. */
export function rawToDecimal(value: bigint, decimals = 9): string {
  const item = value < 0n ? -value : value;
  const unit = 10n ** BigInt(decimals);
  const whole = item / unit;
  const fraction = (item % unit).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${value < 0n ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

export function formatSui(value: bigint, places = 4): string {
  return formatRaw(value, places);
}

export function formatShares(value: bigint, places = 2): string {
  return formatRaw(value, places);
}

export function parseVaultType(type: string): { nftType: string; shareType: string } {
  const marker = '::vault_curve::Vault<';
  const start = type.indexOf(marker);
  if (start < 0) return { nftType: '', shareType: '' };
  const body = type.slice(start + marker.length, type.lastIndexOf('>'));
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of body) {
    if (char === '<') depth += 1;
    if (char === '>') depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return { nftType: parts[0] || '', shareType: parts[1] || '' };
}

export function normalizeVault(object: any): VaultCurveVault {
  const json = object?.json ?? object?.content?.fields ?? object?.fields ?? {};
  const type = String(object?.type ?? object?.objType ?? object?.content?.type ?? '');
  const types = parseVaultType(type);
  return {
    id: String(object?.objectId ?? object?.id ?? json.id ?? ''),
    type,
    packageId: type.includes('::vault_curve::Vault<')
      ? type.slice(0, type.indexOf('::vault_curve::Vault<'))
      : '',
    registryId: '',
    ...types,
    name: String(json.name ?? ''),
    imageUrl: String(json.image_url ?? ''),
    creator: String(json.creator ?? ''),
    nftId: String(json.nft_id ?? ''),
    sequence: Number(json.sequence ?? 0),
    phase: Number(json.phase ?? 0),
    targetRaiseMist: uint(field(json, 'target_raise')),
    bMinMist: uint(field(json, 'b_min')),
    virtualBase: uint(field(json, 'virtual_base')),
    virtualQuote: uint(field(json, 'virtual_quote')),
    curveBase: uint(field(json, 'curve')),
    curveQuote: uint(field(json, 'quote')),
    treasuryShares: uint(field(json, 'treasury')),
    retiredShares: uint(field(json, 'retired')),
    auctionHighBid: uint(field(json, 'auction_high_bid')),
    auctionEndMs: uint(field(json, 'auction_end_ms')),
    auctionDurationMs: uint(field(json, 'auction_duration_ms'), VAULTCURVE_DEFAULT_AUCTION_DURATION_MS),
    auctionHighBidder: optionOf(field(json, 'auction_high_bidder')),
    auctionEscrowMist: uint(field(json, 'buyout_escrow')),
    redemptionQuoteMist: uint(field(json, 'redemption_quote')),
    redemptionSupply: uint(field(json, 'redemption_supply')),
    poolId: optionOf(field(json, 'pool_id')),
    shareIsCoinA: Boolean(json.share_is_coin_a),
    creatorRaiseBps: uint(field(json, 'creator_raise_bps'), VAULTCURVE_DEFAULT_CREATOR_RAISE_BPS),
    cetusTickSpacing: Number(json.tick_spacing ?? VAULTCURVE_DEFAULT_TICK_SPACING),
    createdAtMs: uint(field(json, 'created_ms')),
    deadlineMs: uint(field(json, 'deadline_ms')),
    completedMs: uint(field(json, 'completed_ms')),
  };
}

/** Quote a SUI buy. Mirrors vault_curve::compute_buy, including the clamp. */
export function quoteVaultBuy(vault: VaultCurveState, quoteInMist: bigint): VaultCurveBuyQuote {
  if (vault.phase !== 0) throw new Error('The curve is closed.');
  if (quoteInMist <= 0n) throw new Error('Enter an amount above zero.');
  const vb = vault.virtualBase;
  const vq = vault.virtualQuote;
  const curveBase = vault.curveBase;
  const fullFee = feeAmount(quoteInMist);
  const fullNet = quoteInMist - fullFee;
  if (fullNet <= 0n) throw new Error('The amount is too small after fees.');
  const k = vb * vq;
  const targetVb = vb - curveBase;
  const targetVq = ceilDiv(k, targetVb);
  const drainCost = targetVq - vq;

  let baseOut: bigint;
  let gross: bigint;
  let fee: bigint;
  let newVb: bigint;
  let newVq: bigint;
  if (fullNet >= drainCost) {
    gross = grossForNet(drainCost);
    if (gross > quoteInMist) throw new Error('Refund not available. Increase the buy amount.');
    fee = feeAmount(gross);
    baseOut = curveBase;
    newVb = targetVb;
    newVq = vq + gross - fee;
  } else {
    gross = quoteInMist;
    fee = fullFee;
    newVb = ceilDiv(k, vq + fullNet);
    baseOut = vb - newVb;
    newVq = vq + fullNet;
  }
  const creatorFee = (fee * VAULTCURVE_CREATOR_SHARE_BPS) / VAULTCURVE_BPS;
  return {
    side: 'buy',
    quoteIn: quoteInMist,
    baseOut,
    gross,
    fee,
    creatorFee,
    protocolFee: fee - creatorFee,
    refund: quoteInMist - gross,
    newVirtualBase: newVb,
    newVirtualQuote: newVq,
    newCurveBase: curveBase - baseOut,
    newCurveQuote: vault.curveQuote + gross - fee,
  };
}

/** Quote a share sell. Mirrors vault_curve::quote_sell. */
export function quoteVaultSell(vault: VaultCurveState, baseInRaw: bigint): VaultCurveSellQuote {
  if (vault.phase !== 0) throw new Error('The curve is closed.');
  if (baseInRaw <= 0n) throw new Error('Enter an amount above zero.');
  if (vault.curveBase + baseInRaw > VAULTCURVE_CURVE_SUPPLY) throw new Error('The amount exceeds the curve inventory.');
  const k = vault.virtualBase * vault.virtualQuote;
  const newVb = vault.virtualBase + baseInRaw;
  const newVq = ceilDiv(k, newVb);
  const gross = vault.virtualQuote - newVq;
  const fee = feeAmount(gross);
  if (fee >= gross) throw new Error('The payout is too small after fees.');
  const creatorFee = (fee * VAULTCURVE_CREATOR_SHARE_BPS) / VAULTCURVE_BPS;
  return {
    side: 'sell',
    baseIn: baseInRaw,
    gross,
    fee,
    creatorFee,
    protocolFee: fee - creatorFee,
    payout: gross - fee,
    newVirtualBase: newVb,
    newVirtualQuote: newVq,
    newCurveBase: vault.curveBase + baseInRaw,
    newCurveQuote: vault.curveQuote - gross,
  };
}

/** How much of the 800,000-share curve has been sold, in basis points. */
export function vaultCurveProgressBps(vault: VaultCurveState): number {
  const sold = VAULTCURVE_CURVE_SUPPLY - vault.curveBase;
  if (sold <= 0n) return 0;
  if (sold >= VAULTCURVE_CURVE_SUPPLY) return 10_000;
  return Number((sold * 10_000n) / VAULTCURVE_CURVE_SUPPLY);
}

/** The next bid the auction will accept, or b_min when there is no bid yet. */
export function nextMinimumBid(vault: VaultCurveVault): bigint {
  if (vault.auctionHighBid === 0n) return vault.bMinMist;
  return ceilDiv(vault.auctionHighBid * (VAULTCURVE_BPS + VAULTCURVE_BID_INCREMENT_BPS), VAULTCURVE_BPS);
}

/** Minimum payout for a trade using a slippage tolerance in basis points. */
export function applySlippage(amount: bigint, slippageBps: bigint): bigint {
  return (amount * (VAULTCURVE_BPS - slippageBps)) / VAULTCURVE_BPS;
}

export function phaseLabel(phase: number): string {
  if (phase === 0) return 'On the curve';
  if (phase === 1) return 'Curve complete';
  if (phase === 2) return 'Unwound';
  if (phase === 3) return 'Cetus LP';
  return 'Settled';
}

/** Raise progress for a percentage of the bonding curve sold. */
export function raisePercentForSold(soldPercent: number): number {
  const s = Math.min(100, Math.max(0, soldPercent)) / 100;
  return Math.min(100, Math.max(0, (100 * 0.5 * s) / (1 - 0.5 * s)));
}

/** Marginal share price multiple: 1x at the start, 4x at sellout. */
export function priceMultipleForSold(soldPercent: number): number {
  const s = Math.min(100, Math.max(0, soldPercent)) / 100;
  return 1 / (1 - 0.5 * s) ** 2;
}
