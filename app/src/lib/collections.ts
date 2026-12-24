import { issuerForType } from './issuers';

/** Human names for on-chain brand identifiers. The contract stores `copper`,
 * not `Copper Deben`; display names live in the issuer/client config. */
export function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function collectionDisplay(type: string, brand?: string): {
  issuer: string;
  collection: string;
  label: string;
} {
  const issuer = issuerForType(type);
  if (issuer.generic) {
    return { issuer: 'Testnet NFT', collection: 'Generic', label: 'Testnet NFT · Generic' };
  }
  const key = String(brand ?? '').toLowerCase();
  const collection =
    issuer.collections?.[key] ?? (brand ? titleCase(brand) : 'Collection');
  const issuerLabel = issuer.ftw ? 'FTW MINT' : issuer.name;
  return {
    issuer: issuerLabel,
    collection,
    label: `${issuerLabel} · ${collection}`,
  };
}
