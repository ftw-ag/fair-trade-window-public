import { SUI_GRAPHQL_URL } from '../config';
import type { Transaction } from '@mysten/sui/transactions';
import { normalizeMoveType, normalizeOwned, suiClient } from './sui';

export type KioskItem = {
  objectId: string;
  itemType: string;
  kioskId: string;
  capId: string;
  name: string;
  image?: string;
  locked: boolean;
  royaltyBps?: number;
};

function idFromBcs(bcs: Record<string, number> | undefined): string | null {
  if (!bcs) return null;
  const keys = Object.keys(bcs).sort((a, b) => Number(a) - Number(b));
  if (keys.length !== 32) return null;
  return `0x${keys.map((key) => Number(bcs[key]).toString(16).padStart(2, '0')).join('')}`;
}

/** Items held inside the wallet's kiosk(s). Plain owned objects are not here. */
async function fetchRoyaltyBps(itemType: string): Promise<number | null> {
  try {
    const type = `0x2::transfer_policy::TransferPolicyCreated<${normalizeMoveType(itemType)}>`;
    const res = await fetch(SUI_GRAPHQL_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: 'query($t:String!){events(filter:{type:$t},last:1){nodes{contents{json}}}}',
        variables: { t: type },
      }),
    });
    const body: any = await res.json();
    const policyId = body.data?.events?.nodes?.[0]?.contents?.json?.id;
    if (!policyId) return null;
    const fields: any = await suiClient.listDynamicFields({ parentId: String(policyId) });
    const field = (fields.dynamicFields ?? []).find((entry: any) =>
      String(entry.valueType ?? '').endsWith('::royalty::Config'),
    );
    if (!field) return null;
    const obj: any = await suiClient.getObject({
      objectId: field.fieldId,
      include: { json: true },
    });
    const bps = Number(obj.object?.json?.value?.bps);
    return Number.isFinite(bps) ? bps : null;
  } catch {
    return null;
  }
}

export async function fetchKioskItems(address: string, includeRoyalty = true): Promise<KioskItem[]> {
  const royaltyCache = new Map<string, number | null>();
  const caps: any = await suiClient.listOwnedObjects({
    owner: address,
    type: '0x2::kiosk::KioskOwnerCap',
    include: { json: true },
  });
  const out: KioskItem[] = [];
  for (const cap of caps.objects ?? []) {
    const capId = String(cap.objectId);
    const kioskId = cap.json?.for ? String(cap.json.for) : null;
    if (!kioskId) continue;
    const fields: any = await suiClient.listDynamicFields({ parentId: kioskId });
    const locked = new Set<string>();
    for (const field of fields.dynamicFields ?? []) {
      if (String(field.name?.type ?? '').endsWith('::kiosk::Lock')) {
        const id = idFromBcs(field.name?.bcs);
        if (id) locked.add(id);
      }
    }
    for (const field of fields.dynamicFields ?? []) {
      if (field.$kind !== 'DynamicObject') continue;
      const itemType = normalizeMoveType(String(field.valueType ?? ''));
      const objectId = idFromBcs(field.name?.bcs);
      if (!objectId) continue;
      try {
        const meta: any = await suiClient.getObject({
          objectId,
          include: { json: true, display: true },
        });
        const normalized = normalizeOwned({
          ...(meta.object ?? {}),
          objectId: String(meta.object?.objectId ?? objectId),
          type: String(meta.object?.type ?? itemType),
        });
        const name = normalized.name || `${objectId.slice(0, 8)}…`;
        const image = normalized.image || undefined;
        if (includeRoyalty && !royaltyCache.has(itemType)) {
          royaltyCache.set(itemType, await fetchRoyaltyBps(itemType));
        }
        const royaltyBps = includeRoyalty ? (royaltyCache.get(itemType) ?? undefined) : undefined;
        out.push({
          objectId,
          itemType,
          kioskId,
          capId,
          name: String(name),
          image,
          locked: locked.has(objectId),
          royaltyBps: royaltyBps ?? undefined,
        });
      } catch {
        /* skip unreadable item */
      }
    }
  }
  return out;
}

export function buildKioskTake(
  tx: Transaction,
  kioskId: string,
  capId: string,
  itemId: string,
  itemType: string,
  address: string,
) {
  const item = tx.moveCall({
    target: '0x2::kiosk::take',
    typeArguments: [normalizeMoveType(itemType)],
    arguments: [tx.object(kioskId), tx.object(capId), tx.pure.id(itemId)],
  });
  tx.transferObjects([item], address);
}
