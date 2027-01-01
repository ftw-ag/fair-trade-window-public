export type CurveFillSide = 'buy' | 'sell';

export type CurveFill = {
  vaultId: string;
  trader: string;
  side: CurveFillSide;
  baseAmount: bigint;
  quoteGross: bigint;
  feeAmount: bigint;
  shares: number;
  suiGross: number;
  feeSui: number;
  pricePerThousand: number;
  atMs: number;
};

export type CurveFillSummary = {
  count: number;
  firstPrice: number;
  lastPrice: number;
  changePct: number;
  totalSui: number;
  totalShares: number;
  buyCount: number;
  sellCount: number;
};

export type FetchedCurveFills = {
  fills: CurveFill[];
  truncated: boolean;
  scanned: number;
};

const RAW_UNIT = 1_000_000_000;
const PRICE_SCALE = 1_000_000;

function normalizeId(value: unknown): string {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return '';
  return raw.startsWith('0x') ? raw : `0x${raw}`;
}

function toBigInt(value: unknown): bigint | null {
  try {
    if (typeof value === 'bigint') return value;
    if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? BigInt(Math.trunc(value)) : null;
    if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  } catch {}
  return null;
}

function toTimestamp(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(String(value ?? ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function toBoolean(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function eventJson(raw: unknown): Record<string, any> | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, any>;
  const json = value.contents && typeof value.contents === 'object' ? value.contents.json : undefined;
  return json && typeof json === 'object' ? json as Record<string, any> : value;
}

/** Price in SUI for 1,000 shares, computed from the raw Trade event amounts. */
export function pricePerThousandFromRaw(baseAmount: bigint, quoteGross: bigint): number {
  if (baseAmount <= 0n || quoteGross <= 0n) return 0;
  const scaled = (quoteGross * 1000n * BigInt(PRICE_SCALE)) / baseAmount;
  return Number(scaled) / PRICE_SCALE;
}

export function parseVaultCurveFill(raw: unknown, vaultId?: string): CurveFill | null {
  const payload = eventJson(raw);
  if (!payload) return null;
  const wanted = vaultId ? normalizeId(vaultId) : '';
  const vault = normalizeId(payload.vault_id ?? payload.vaultId);
  if (wanted && vault !== wanted) return null;

  const baseAmount = toBigInt(payload.base_amount ?? payload.baseAmount);
  const quoteGross = toBigInt(payload.quote_gross ?? payload.quoteGross);
  const feeAmount = toBigInt(payload.fee_amount ?? payload.feeAmount) ?? 0n;
  const atMs = toTimestamp(payload.at_ms ?? payload.atMs);
  if (baseAmount === null || baseAmount <= 0n || quoteGross === null || quoteGross <= 0n || atMs === null) return null;

  const pricePerThousand = pricePerThousandFromRaw(baseAmount, quoteGross);
  if (!(pricePerThousand > 0)) return null;

  return {
    vaultId: vault,
    trader: String(payload.trader ?? ''),
    side: toBoolean(payload.is_buy ?? payload.isBuy) ? 'buy' : 'sell',
    baseAmount,
    quoteGross,
    feeAmount,
    shares: Number(baseAmount) / RAW_UNIT,
    suiGross: Number(quoteGross) / RAW_UNIT,
    feeSui: Number(feeAmount) / RAW_UNIT,
    pricePerThousand,
    atMs,
  };
}

/** Normalize, filter to one vault, and order the trades by their on-chain time. */
export function parseVaultCurveFills(rawEvents: unknown[], vaultId?: string): CurveFill[] {
  const rows: Array<{ fill: CurveFill; order: number }> = [];
  rawEvents.forEach((raw, order) => {
    const fill = parseVaultCurveFill(raw, vaultId);
    if (fill) rows.push({ fill, order });
  });
  rows.sort((left, right) => left.fill.atMs - right.fill.atMs || left.order - right.order);
  return rows.map((row) => row.fill);
}

export function summarizeCurveFills(fills: CurveFill[]): CurveFillSummary {
  if (fills.length === 0) {
    return { count: 0, firstPrice: 0, lastPrice: 0, changePct: 0, totalSui: 0, totalShares: 0, buyCount: 0, sellCount: 0 };
  }
  let totalSui = 0;
  let totalShares = 0;
  let buyCount = 0;
  let sellCount = 0;
  for (const fill of fills) {
    totalSui += fill.suiGross;
    totalShares += fill.shares;
    if (fill.side === 'buy') buyCount += 1;
    else sellCount += 1;
  }
  const firstPrice = fills[0].pricePerThousand;
  const lastPrice = fills[fills.length - 1].pricePerThousand;
  const changePct = fills.length > 1 && firstPrice > 0 ? ((lastPrice - firstPrice) / firstPrice) * 100 : 0;
  return { count: fills.length, firstPrice, lastPrice, changePct, totalSui, totalShares, buyCount, sellCount };
}

/**
 * Read every Traded event for a package, newest first, then keep the fills for
 * one vault. The public GraphQL endpoint has no vault-id event filter, so this
 * scans a bounded number of the latest events and paginates backward.
 */
export async function fetchVaultCurveFills(
  graphqlUrl: string,
  packageId: string,
  vaultId: string,
  options: { pageSize?: number; maxEvents?: number; fetcher?: typeof fetch } = {},
): Promise<FetchedCurveFills> {
  const packageType = normalizeId(packageId);
  const wantedVault = normalizeId(vaultId);
  if (!graphqlUrl || !packageType || !wantedVault) return { fills: [], truncated: false, scanned: 0 };

  const pageSize = Math.min(50, Math.max(1, Math.trunc(options.pageSize ?? 50)));
  const maxEvents = Math.max(pageSize, Math.trunc(options.maxEvents ?? 1000));
  const doFetch = options.fetcher ?? fetch;
  const type = `${packageType}::vault_curve::Traded`;
  const query = 'query($type:String!,$first:Int!,$before:String){events(filter:{type:$type},last:$first,before:$before){pageInfo{hasPreviousPage startCursor} nodes{contents{json}}}}';

  const pages: unknown[][] = [];
  const seenCursors = new Set<string>();
  let before: string | null = null;
  let scanned = 0;
  let truncated = false;

  for (;;) {
    const response = await doFetch(graphqlUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables: { type, first: pageSize, before } }),
    });
    const body: any = await response.json().catch(() => ({}));
    if (!response.ok || body.errors?.length) {
      throw new Error(String(body.errors?.[0]?.message ?? `VaultCurve fills query failed (${response.status}).`));
    }
    const connection = body.data?.events ?? {};
    const nodes: unknown[] = Array.isArray(connection.nodes) ? connection.nodes : [];
    pages.push(nodes);
    scanned += nodes.length;
    const pageInfo = connection.pageInfo ?? {};
    if (!pageInfo.hasPreviousPage) break;
    if (scanned >= maxEvents) {
      truncated = true;
      break;
    }
    const cursor = pageInfo.startCursor ? String(pageInfo.startCursor) : '';
    if (nodes.length === 0 || !cursor || seenCursors.has(cursor)) break;
    seenCursors.add(cursor);
    before = cursor;
  }

  // Pages arrive newest-first; flatten them oldest-first so fills with the
  // same clock timestamp keep their on-chain order.
  const rows = pages.reverse().flat();
  return { fills: parseVaultCurveFills(rows, wantedVault), truncated, scanned };
}
