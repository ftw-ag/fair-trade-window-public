import { SuinsClient, SuinsTransaction } from '@mysten/suins';
import { Transaction } from '@mysten/sui/transactions';
import { SUI_NETWORK } from '../config';
import { suiClient } from './sui';

export const suinsClient = new SuinsClient({ client: suiClient as any, network: SUI_NETWORK });

export type ParentName = {
  objectId: string;
  type: string;
  name: string;
};

/** SuiNS parent NFTs owned by the wallet (registration or subdomain). */
export async function fetchParentNames(owner: string): Promise<ParentName[]> {
  const out: ParentName[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 12; page += 1) {
    const res: any = await suiClient.listOwnedObjects({
      owner,
      limit: 50,
      cursor,
      include: { json: true },
    });
    for (const obj of res.objects ?? []) {
      const type = String(obj.type ?? '');
      if (!/::(suins::SuinsRegistration|subdomains::SubDomainRegistration)$/.test(type)) continue;
      const json = obj.json ?? {};
      out.push({
        objectId: String(obj.objectId),
        type,
        name: String(json.name ?? json.domain ?? ''),
      });
    }
    if (!res.hasNextPage || !res.cursor) break;
    cursor = res.cursor;
  }
  return out;
}

/** Build a PTB that creates a leaf subname under a parent NFT. */
export function buildLeafSubname(
  tx: Transaction,
  parentNft: string,
  name: string,
  targetAddress: string,
) {
  const suins = new SuinsTransaction(suinsClient, tx);
  suins.createLeafSubName({ parentNft, name, targetAddress });
  return tx;
}
