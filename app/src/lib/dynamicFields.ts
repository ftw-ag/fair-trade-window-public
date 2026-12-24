import { SUI_GRAPHQL_URL } from '../config';
import { safeImageUrl } from './safeUrl';
const GQL_URL = SUI_GRAPHQL_URL;

export type BundleContent = {
  nameType: string;
  valueType: string;
  valueAddress: string | null;
  name: string;
  image?: string;
};

/**
 * Children of a bundle are dynamic fields whose value is an object. GraphQL
 * exposes them through the `contents` wrapper:
 *   contents.type.repr = 0x2::dynamic_field::Field<0x2::object::ID, <pkg>::test_nft::TestNFT>
 *   contents.json.value = { id, name, image_url }
 */
const NFT_MARKER = '::test_nft::TestNFT';

type BundleFieldPage = {
  items: BundleContent[];
  hasNextPage: boolean;
  endCursor: string | null;
};

async function queryOnce(objectId: string, after: string | null): Promise<BundleFieldPage | null> {
  try {
    const res = await fetch(GQL_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: `query($id: SuiAddress!, $after: String) {
          object(address: $id) {
            dynamicFields(first: 30, after: $after) {
              pageInfo { hasNextPage endCursor }
              nodes {
                name { type { repr } json }
                contents { type { repr } json }
              }
            }
          }
        }`,
        variables: { id: objectId, after },
      }),
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    if (json?.errors?.length) return null;
    const connection = json?.data?.object?.dynamicFields;
    if (!connection) return null;
    const nodes = connection.nodes ?? [];
    const items = nodes
      .map((node: any) => {
        const valueType: string = node?.contents?.type?.repr ?? '';
        const value = node?.contents?.json?.value ?? {};
        const key = typeof node?.name?.json === 'string' ? node.name.json : null;
        return {
          nameType: node?.name?.type?.repr ?? '',
          valueType,
          valueAddress: typeof value?.id === 'string' ? value.id : key,
          name: typeof value?.name === 'string' ? value.name : '',
          image: safeImageUrl(value?.image_url) || undefined,
        };
      })
      .filter((entry: BundleContent) => entry.valueType.includes(NFT_MARKER));
    return {
      items,
      hasNextPage: Boolean(connection.pageInfo?.hasNextPage),
      endCursor: connection.pageInfo?.endCursor ?? null,
    };
  } catch {
    return null;
  }
}

/** The public GraphQL endpoint drops bursts, so retry once on failure. */
export async function fetchBundleContents(objectId: string): Promise<BundleContent[]> {
  if (!objectId || objectId === `0x${'0'.repeat(64)}`) return [];
  const out: BundleContent[] = [];
  let after: string | null = null;
  // GraphQL returns 30 dynamic fields per page. A bundle has no contract-level
  // size constant, so keep reading until the connection is exhausted. 40 pages
  // (1,200 fields) is a defensive ceiling for a malformed repeating cursor.
  for (let page = 0; page < 40; page++) {
    let result: BundleFieldPage | null = null;
    for (let attempt = 0; attempt < 2 && !result; attempt++) {
      result = await queryOnce(objectId, after);
      if (!result) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
    if (!result) return out;
    out.push(...result.items);
    if (!result.hasNextPage || !result.endCursor || result.endCursor === after) return out;
    after = result.endCursor;
  }
  return out;
}

/** Counts for many objects, a few at a time so the endpoint does not throttle. */
export async function fetchBundleCounts(ids: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const queue = [...ids];
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length > 0) {
      const next = queue.shift()!;
      out[next] = (await fetchBundleContents(next)).length;
    }
  });
  await Promise.all(workers);
  return out;
}

export type SessionEscrows = { host: string | null; guest: string | null };

/** Escrow IDs attached to a Terminus v2 session. */
export async function fetchSessionEscrows(sessionId: string, attempts = 6): Promise<SessionEscrows> {
  const empty: SessionEscrows = { host: null, guest: null };
  if (!sessionId) return empty;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const result = await fetchSessionEscrowsOnce(sessionId);
    // Settlement needs both sides. A partial indexer view is not enough.
    if (result.host && result.guest) return result;
    await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
  }
  return empty;
}

async function fetchSessionEscrowsOnce(sessionId: string): Promise<SessionEscrows> {
  const empty: SessionEscrows = { host: null, guest: null };
  try {
    const res = await fetch(GQL_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: `query($id: SuiAddress!) {
          object(address: $id) {
            dynamicFields(first: 50) {
              nodes {
                name { type { repr } }
                contents { type { repr } json }
              }
            }
          }
        }`,
        variables: { id: sessionId },
      }),
    });
    if (!res.ok) return empty;
    const json: any = await res.json();
    const nodes = json?.data?.object?.dynamicFields?.nodes ?? [];
    const out = { ...empty };
    for (const node of nodes) {
      const repr = String(node?.name?.type?.repr ?? '');
      const raw = node?.contents?.json;
      const value =
        typeof raw === 'string'
          ? raw
          : typeof raw?.value === 'string'
            ? raw.value
            : typeof raw?.id === 'string'
              ? raw.id
              : null;
      if (!value) continue;
      if (repr.includes('GuestEscrowKey')) out.guest = value;
      else if (repr.includes('EscrowKey')) out.host = value;
    }
    return out;
  } catch {
    return empty;
  }
}
