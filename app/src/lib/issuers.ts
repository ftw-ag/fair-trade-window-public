import {
  DEBEN_ADMIN_CAP_ID,
  DEBEN_CONFIG_ID,
  DEBEN_FEE_ID,
  DEBEN_POLICY_ID,
  DEBEN_PUBLISHER_ID,
  DEBEN_UPGRADE_CAP_ID,
  FTW_PACKAGES,
  PACKAGE_ID,
  PACKAGE_ORIGINAL_ID,
} from '../config';
import { CLIENT_ISSUERS } from '../clientRegistry';
import { BEAST_PACKAGE, BEAST_PACKAGE_LEGACY } from './beasts';

export type Issuer = {
  slug: string;
  name: string;
  packageId: string;
  originalId: string;
  configId: string;
  feeId: string;
  adminCapId: string;
  policyId: string;
  publisherId: string;
  upgradeCapId: string;
  projectUrl: string;
  /** Display names for this issuer's on-chain brand identifiers. */
  collections?: Record<string, string>;
};

export const FTW_ISSUER: Issuer = {
  slug: 'ftw',
  name: 'FTW.AG',
  packageId: PACKAGE_ID,
  originalId: PACKAGE_ORIGINAL_ID,
  configId: DEBEN_CONFIG_ID,
  feeId: DEBEN_FEE_ID,
  adminCapId: DEBEN_ADMIN_CAP_ID,
  policyId: DEBEN_POLICY_ID,
  publisherId: DEBEN_PUBLISHER_ID,
  upgradeCapId: DEBEN_UPGRADE_CAP_ID,
  projectUrl: 'https://ftw.ag',
  collections: {
    copper: 'Copper Deben',
    silver: 'Silver Deben',
    gold: 'Gold Deben',
    graded: 'Graded',
  },
};

const KEY = 'ftw:issuers';
let cache: Issuer[] | null = null;

export function loadIssuers(): Issuer[] {
  if (cache) return cache;
  try {
    const stored = JSON.parse(window.localStorage.getItem(KEY) ?? '[]');
    const extra: Issuer[] = Array.isArray(stored) ? stored : [];
    const all = [FTW_ISSUER, ...CLIENT_ISSUERS, ...extra];
    cache = all.filter(
      (row, index) =>
        all.findIndex((entry) => entry.packageId.toLowerCase() === row.packageId.toLowerCase()) === index,
    );
    return cache;
  } catch {
    cache = [FTW_ISSUER, ...CLIENT_ISSUERS];
    return cache;
  }
}

export function isGenericTestNft(type: string): boolean {
  return /::test_nft::TestNFT$/.test(type);
}

export function issuerForType(type: string): {
  name: string;
  verified: boolean;
  ftw: boolean;
  collections?: Record<string, string>;
  generic?: boolean;
} {
  if (isGenericTestNft(type)) {
    return {
      name: 'Generic NFT',
      verified: false,
      ftw: false,
      generic: true,
      collections: { generic: 'Generic' },
    };
  }
  const pkg = type.split('::')[0].toLowerCase();
  if (pkg === BEAST_PACKAGE || pkg === BEAST_PACKAGE_LEGACY) {
    return { name: 'Aetherlings', verified: false, ftw: false };
  }
  if (FTW_PACKAGES.has(pkg)) {
    return {
      name: FTW_ISSUER.name,
      verified: true,
      ftw: true,
      collections: FTW_ISSUER.collections,
    };
  }
  const client = loadIssuers().find((row) => row.packageId.toLowerCase() === pkg);
  return client
    ? { name: client.name, verified: true, ftw: false, collections: client.collections }
    : { name: 'Unknown issuer', verified: false, ftw: false };
}

export function isVerifiedIssuer(type: string): boolean {
  return issuerForType(type).verified;
}

/** Current collections only: clean Deben notes under the active package or a
 * registered client package. Excludes legacy TestNFTs and old package versions. */
export function isCurrentCollection(type: string): boolean {
  if (!/::deben_auth::Note$/.test(type)) return false;
  const pkg = type.split('::')[0].toLowerCase();
  if (FTW_PACKAGES.has(pkg)) return true;
  return loadIssuers().some(
    (row) => row.packageId.toLowerCase() === pkg || row.originalId.toLowerCase() === pkg,
  );
}

export function addIssuer(issuer: Issuer) {
  const all = loadIssuers().filter((row) => row.packageId !== issuer.packageId);
  window.localStorage.setItem(KEY, JSON.stringify(all.filter((row) => row.slug !== 'ftw')));
  cache = null;
}
