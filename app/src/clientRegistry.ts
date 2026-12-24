import type { Issuer } from './lib/issuers';

// Registered client packages. In production this is an on-chain or server-side
// registry; for now it is the app's verified issuer list.
export const CLIENT_ISSUERS: Issuer[] = [
  {
    slug: 'ftw-game-items',
    name: 'FTW Game Items',
    packageId: '0x5a615bfd434ca66931c2d849d139edd4b47909d6df52096e5d785df54f943e0f',
    originalId: '0x5a615bfd434ca66931c2d849d139edd4b47909d6df52096e5d785df54f943e0f',
    configId: '',
    feeId: '',
    adminCapId: '',
    policyId: '',
    publisherId: '',
    upgradeCapId: '',
    projectUrl: 'https://ftw.ag',
    collections: {},
  },
];
