import { SUI_GRAPHQL_URL } from '../config';
import { FEE_POLICY_ID } from '../config';
import { suiClient } from './sui';

export type FeeRule = {
  cashBps: number;
  perItem: bigint;
  minFee: bigint;
  maxFee: bigint;
  enabled: boolean;
};

export type FeePolicyView = {
  default: FeeRule;
  version: number;
  coinType: string;
  initialSharedVersion: string;
  overrides: Record<string, FeeRule>;
};

let cache: { at: number; value: FeePolicyView } | null = null;
const cacheById = new Map<string, { at: number; value: FeePolicyView }>();

/** USDC base units. The V2 policy charges the minimum as a base fee. */
const CASH_THRESHOLD = 500_000_000n;

export async function fetchFeePolicyFor(
  policyId: string,
  force = false,
  legacyDefaults = false,
): Promise<FeePolicyView> {
  const hit = force ? null : cacheById.get(policyId) ?? (policyId === FEE_POLICY_ID ? cache : null);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const res: any = await suiClient.getObject({ objectId: policyId, include: { json: true } });
  const json = res?.object?.json ?? {};
  const d = json.default ?? {};
  let overrides: Record<string, FeeRule> = legacyDefaults
    ? {
        barter: { cashBps: 0, perItem: 0n, minFee: 250000n, maxFee: 2000000000000n, enabled: true },
        slab: { cashBps: 150, perItem: 500000n, minFee: 500000n, maxFee: 50000000n, enabled: true },
        sns: { cashBps: 150, perItem: 500000n, minFee: 500000n, maxFee: 50000000n, enabled: true },
      }
    : {};
  if (legacyDefaults) {
    try {
      const events = await fetch(SUI_GRAPHQL_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: `query { events(last: 100) { nodes { contents { type { repr } json } } } }` }),
      });
      const body: any = await events.json();
      for (const node of body?.data?.events?.nodes ?? []) {
        const repr = String(node?.contents?.type?.repr ?? '');
        if (!repr.includes('::fees::FeeChanged')) continue;
        const row: any = node?.contents?.json ?? {};
        if (!row.key) continue;
        overrides[String(row.key)] = {
          cashBps: Number(row.cash_bps ?? 0),
          perItem: BigInt(row.per_item ?? 0),
          minFee: BigInt(row.min_fee ?? 0),
          maxFee: BigInt(row.max_fee ?? 0),
          enabled: Boolean(row.enabled ?? true),
        };
      }
    } catch {
      overrides = {};
    }
  }
  const value: FeePolicyView = {
    default: {
      cashBps: Number(d.cash_bps ?? 150),
      perItem: BigInt(d.per_item ?? 5000),
      minFee: BigInt(d.min_fee ?? 250000),
      maxFee: BigInt(d.max_fee ?? 2000000000000),
      enabled: Boolean(d.enabled ?? true),
    },
    version: Number(json.version ?? 1),
    coinType: String(json.coin_type ?? 'usdc'),
    initialSharedVersion: String((res?.object?.owner as any)?.Shared?.initialSharedVersion ?? ''),
    overrides,
  };
  const entry = { at: Date.now(), value };
  if (policyId === FEE_POLICY_ID) cache = entry;
  cacheById.set(policyId, entry);
  return value;
}

export async function fetchFeePolicy(force = false): Promise<FeePolicyView> {
  return fetchFeePolicyFor(FEE_POLICY_ID, force, true);
}

/** USDC base units. */
export function quoteFee(rule: FeeRule, cash: bigint, items: number): bigint {
  if (!rule.enabled) return 0n;
  const cashFee = cash > CASH_THRESHOLD ? ((cash - CASH_THRESHOLD) * BigInt(rule.cashBps)) / 10000n : 0n;
  const itemFee = rule.perItem * BigInt(items);
  const total = rule.minFee + cashFee + itemFee;
  return rule.maxFee > 0n && total > rule.maxFee ? rule.maxFee : total;
}

export function ruleFor(policy: FeePolicyView, key: string): FeeRule {
  return policy.overrides[key] ?? policy.default;
}
