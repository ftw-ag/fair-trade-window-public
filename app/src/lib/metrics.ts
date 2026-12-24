import { SUI_GRAPHQL_URL } from '../config';
import { PACKAGE_ORIGINAL_ID } from '../config';

const GQL = SUI_GRAPHQL_URL;
const MAX_PAGES = 10;

export type Flywheel = {
  total: number;
  wallets: number;
  last7: number;
  repeatPairs: number;
  lastAt: number | null;
};

/**
 * The one number that matters: Terminus settlements, not offers.
 * Counts `events::SwapExecuted` only — listings and bids never
 * enter this metric.
 */
export async function fetchFlywheel(): Promise<Flywheel> {
  const wallets = new Set<string>();
  const pairs = new Map<string, number>();
  let total = 0;
  let last7 = 0;
  let lastAt: number | null = null;
  let before: string | null = null;
  const now = Date.now();

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await fetch(GQL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: `query($type: String!, $before: String) {
          events(filter: { type: $type }, last: 50, before: $before) {
            pageInfo { hasPreviousPage startCursor }
            nodes { contents { json } }
          }
        }`,
        variables: { type: `${PACKAGE_ORIGINAL_ID}::events::SwapExecuted`, before },
      }),
    });
    const body: any = await res.json();
    if (!res.ok || body.errors) throw new Error(body.errors?.[0]?.message ?? 'GraphQL error');
    const nodes = body.data?.events?.nodes ?? [];
    for (const node of nodes) {
      const json = node.contents?.json;
      if (!json) continue;
      total += 1;
      const a = String(json.initiator);
      const b = String(json.counterparty);
      wallets.add(a);
      wallets.add(b);
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      pairs.set(key, (pairs.get(key) ?? 0) + 1);
      const at = Number(json.executed_ms);
      if (now - at <= 7 * 86_400_000) last7 += 1;
      if (lastAt === null || at > lastAt) lastAt = at;
    }
    const info: any = body.data?.events?.pageInfo;
    if (!info?.hasPreviousPage || !info.startCursor || nodes.length === 0) break;
    before = info.startCursor;
  }

  let repeatPairs = 0;
  for (const count of pairs.values()) if (count > 1) repeatPairs += 1;

  return { total, wallets: wallets.size, last7, repeatPairs, lastAt };
}
