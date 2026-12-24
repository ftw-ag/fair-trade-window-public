import { SUI_GRAPHQL_URL } from '../config';
import { TRADE_ORIGINAL_ID, TRADE_PACKAGE_ID } from '../config';
import { SETTLEMENT_PACKAGE_ID } from './settlementSdk';
import { V2_PACKAGE_ID, V2_LEGACY_PACKAGE_IDS } from './settlementV2Sdk';

const GQL = SUI_GRAPHQL_URL;

export type SessionSummary = {
  id: string;
  initiator: string;
  counterparty: string;
  createdMs: number;
  deadlineMs: number;
  packageId: string;
};

const V2_PACKAGES = new Set([V2_PACKAGE_ID, ...V2_LEGACY_PACKAGE_IDS]);
const EVENT_PACKAGES = [...new Set([
  SETTLEMENT_PACKAGE_ID,
  TRADE_PACKAGE_ID,
  TRADE_ORIGINAL_ID,
  ...V2_PACKAGES,
])];

async function eventsFor(packageId: string): Promise<SessionSummary[]> {
  const module = V2_PACKAGES.has(packageId) ? 'session' : 'events';
  const type = `${packageId}::${module}::SessionCreated`;
  const res = await fetch(GQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `query($type: String!) {
        events(filter: { type: $type }, last: 50) {
          nodes { contents { json } }
        }
      }`,
      variables: { type },
    }),
  });
  const body: any = await res.json();
  if (!res.ok || body.errors) throw new Error(body.errors?.[0]?.message ?? 'GraphQL error');
  return (body.data?.events?.nodes ?? [])
    .map((row: any) => row?.contents?.json)
    .filter(Boolean)
    .map((row: any) => ({
      id: String(row.session_id ?? ''),
      initiator: String(row.initiator ?? row.maker ?? ''),
      counterparty: String(row.counterparty ?? ''),
      createdMs: Number(row.created_ms ?? 0),
      deadlineMs: Number(row.deadline_ms ?? 0),
      packageId,
    }))
    .filter((row: SessionSummary) => Boolean(row.id));
}

/** On-chain session discovery for wallets whose room metadata was lost. */
export async function fetchMySessions(address: string): Promise<SessionSummary[]> {
  const target = address.toLowerCase();
  const rows: SessionSummary[] = [];
  const seen = new Set<string>();
  for (const packageId of EVENT_PACKAGES) {
    try {
      for (const row of await eventsFor(packageId)) {
        if (row.initiator.toLowerCase() !== target && row.counterparty.toLowerCase() !== target) continue;
        const key = row.id.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(row);
      }
    } catch {
      /* one package/index can be unavailable; keep the others */
    }
  }
  return rows.sort((a, b) => (b.createdMs || b.deadlineMs) - (a.createdMs || a.deadlineMs)).slice(0, 12);
}
