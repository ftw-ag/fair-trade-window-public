import { SUI_GRAPHQL_URL } from '../config';
import { MARKET_PACKAGE_ID, USDC_COIN_TYPE } from '../config';
import { normalizeMoveType, suiClient } from './sui';

const GQL = SUI_GRAPHQL_URL;

export const MARKET_COIN = normalizeMoveType(USDC_COIN_TYPE);

export type Listing = {
  id: string;
  maker: string;
  itemId: string;
  itemType: string;
  coinType: string;
  price: bigint;
  expiresMs: number;
  name: string;
  image?: string;
};

async function gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await fetch(GQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(json.errors?.[0]?.message ?? 'GraphQL error');
  return json.data as T;
}

/**
 * Open listings, read from `Listed` events and filtered by object state.
 * Event types keep the market module's original package id across upgrades.
 */
export async function fetchListings(): Promise<Listing[]> {
  const type = `${MARKET_PACKAGE_ID}::market::Listed`;
  const data = await gql<{ events: { nodes: { contents: { json: any } }[] } }>(
    `query($type: String!) { events(filter: { type: $type }, last: 50) { nodes { contents { json } } } }`,
    { type },
  );
  const rows = (data.events?.nodes ?? []).map((node) => node.contents?.json).filter(Boolean);
  const byId = new Map(rows.map((row) => [String(row.listing), row]));
  const ids = [...byId.keys()];

  const out: Listing[] = [];
  for (const id of ids) {
    try {
      const obj: any = await suiClient.getObject({ objectId: id, include: { json: true } });
      const json = obj.object?.json;
      if (!json?.open || Number(json.expires_ms) < Date.now()) continue;
      const itemId = typeof json.item === 'string' ? json.item : json.item?.id;
      if (!itemId) continue;
      let name = `${itemId.slice(0, 6)}…${itemId.slice(-4)}`;
      let image: string | undefined;
      try {
        const item: any = await suiClient.getObject({
          objectId: itemId,
          include: { json: true, display: true },
        });
        name = item.object?.display?.data?.name ?? item.object?.json?.name ?? name;
        image = item.object?.display?.data?.image_url ?? item.object?.json?.image_url ?? undefined;
      } catch {
        /* item may have moved */
      }
      // The object is generic (phantom T); the currency lives on the event.
      const coinType = normalizeMoveType(String(byId.get(id)?.coin_type));
      if (coinType !== MARKET_COIN) continue;
      out.push({
        id,
        maker: String(json.maker),
        itemId,
        itemType: normalizeMoveType(String(json.item_type)),
        coinType,
        price: BigInt(json.price),
        expiresMs: Number(json.expires_ms),
        name,
        image,
      });
    } catch {
      /* listing gone or unreadable */
    }
  }
  return out.sort((a, b) => (a.price < b.price ? -1 : a.price > b.price ? 1 : 0));
}


/** All USDC coins for a wallet, across pagination. */
export async function fetchPaymentCoins(
  owner: string,
): Promise<{ objectId: string; balance: bigint }[]> {
  const rows: { objectId: string; balance: bigint }[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page += 1) {
    const res: any = await suiClient.listCoins({
      owner,
      coinType: USDC_COIN_TYPE,
      limit: 50,
      cursor,
    });
    for (const coin of res?.objects ?? []) {
      try {
        let balance: bigint;
        if (coin.balance !== undefined) {
          balance = BigInt(coin.balance);
        } else {
          const obj: any = await suiClient.getObject({
            objectId: coin.objectId,
            include: { json: true },
          });
          balance = BigInt(obj.object?.json?.balance ?? 0);
        }
        rows.push({ objectId: String(coin.objectId), balance });
      } catch {
        /* skip coin */
      }
    }
    if (!res?.hasNextPage || !res.cursor) break;
    cursor = res.cursor;
  }
  return rows;
}

/** USDC coin object with at least `min` units, or null. */
export async function fetchPaymentCoin(
  owner: string,
  min: bigint,
): Promise<string | null> {
  const rows = await fetchPaymentCoins(owner);
  return rows.find((row) => row.balance >= min)?.objectId ?? null;
}
