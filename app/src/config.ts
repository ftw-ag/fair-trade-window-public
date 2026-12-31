import suiNetworks from '../shared/sui-networks.json';
// Deployment config. Defaults point at FTW's clean collection; every value can
// be overridden per client deployment with VITE_* environment variables.
const env = ((import.meta as any).env ?? {}) as Record<string, string | undefined>;
const pick = (key: string, fallback: string) => env[key] || fallback;

export type SuiNetwork = 'testnet' | 'mainnet';
export const SUI_NETWORK: SuiNetwork = env.VITE_SUI_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
export const IS_MAINNET = SUI_NETWORK === 'mainnet';
export const SUI_CHAIN_ID = `sui:${SUI_NETWORK}`;
export const SUI_NETWORK_LABEL = SUI_NETWORK === 'mainnet' ? 'Sui mainnet' : 'Sui testnet';

const NETWORK_DEFAULTS = suiNetworks as Record<SuiNetwork, { rpc: string; graphql: string; explorer: string; usdc: string; faucet: string; usdcFaucet: string }>;
const NETWORK_DEFAULT = NETWORK_DEFAULTS[SUI_NETWORK];
export const SUI_RPC_URL = pick('VITE_SUI_RPC_URL', NETWORK_DEFAULT.rpc);
export const SUI_GRAPHQL_URL = pick('VITE_SUI_GRAPHQL_URL', NETWORK_DEFAULT.graphql);

// Calls target the newest package version; types keep the original package id.
export const PACKAGE_ID = pick(
  'VITE_PACKAGE_ID',
  '0x598b5d72f39b9ca7517bd105c490e48db6871bd7714e048b5fd5c3bc68a8c1e4',
);

export const TRADE_PACKAGE_ID =
  '0x3f208e320dcf9c7c6b26c937ef7db43d17e2857c7e8e5df9967df9428f25ac5d';

// Cetus CLMM testnet objects pinned by milli::cetus_migration.
export const CETUS_GLOBAL_CONFIG_ID =
  '0xc6273f844b4bc258952c4e477697aa12c918c8e08106fac6b934811298c9820a';
export const CETUS_POOLS_ID =
  '0x20a086e6fa0741b3ca77d033a65faf0871349b986ddbdde6fa1d85d78a5f4222';

// Type origin for objects first published in the canonical trade package.
export const TRADE_ORIGINAL_ID =
  '0xcdb93506679e6a48424dec777adf437dd7359820f8cfe17633d4e9d608406a53';

export const GENERIC_NFT_TYPE = `${TRADE_ORIGINAL_ID}::test_nft::TestNFT`;

export const DEBEN_CONFIG_ID = pick(
  'VITE_DEBEN_CONFIG_ID',
  '0x3d15e068a7e3dafac11dd7d7655214f9ad473982e96cc281e2e6cc9867c34e3c',
);

export const DEBEN_FEE_ID = pick(
  'VITE_DEBEN_FEE_ID',
  '0xf9fa932d322322ecdd5b8ed7deba94dd0c6008a07eabc2b58e8aae0c0d26b476',
);

// Read from the MintFee object if the authority ever changes it.
export const DEBEN_MINT_FEE_MIST = 0n;

export const DEBEN_PUBLISHER_ID = pick(
  'VITE_DEBEN_PUBLISHER_ID',
  '0x1cb72fc6a65a502d462f6149adb9f1f6da12b846e2269fe75d1357ccd1025105',
);

export const DEBEN_ADMIN_CAP_ID = pick(
  'VITE_DEBEN_ADMIN_CAP_ID',
  '0xc04e697f0aeb2646f14044c263743b2ddcb59098aeb622758635eb186c1f0156',
);

export const DEBEN_UPGRADE_CAP_ID = pick(
  'VITE_DEBEN_UPGRADE_CAP_ID',
  '0x0172d2da85b258fbcfd0ce33664d75b3ba39e2fcf79b0ff92620216f7a167186',
);

export const DEBEN_POLICY_ID = pick(
  'VITE_DEBEN_POLICY_ID',
  '0x94c6e4b1494d9403ba6b5e1276fd551062ba4cf29ae99f8116a468f00fcdc393',
);
export const PACKAGE_ORIGINAL_ID = pick(
  'VITE_PACKAGE_ORIGINAL_ID',
  '0xf90c2460595893e85683eae1d9a18bdc6f93a03e597fbe359dfb996e92995232',
);

// Every FTW package version that can define an item type. A clone has its own
// package id, so this set is the provenance check.
export const FTW_PACKAGES = new Set([
  '0x2cf02734bbe889e5f400d872ffca87935ba86cfeebff40001415215ee0d9154d',
  PACKAGE_ORIGINAL_ID,
  PACKAGE_ID,
  '0x525416bed2d498a7abe285c2817d778d40f79c6898255b24dab45e8919e95134', // v8: deben
  '0x157a9d45d056ed62eac7a6aa10adcb7e21c7e78cf1cb1c7c6a28842ddc30e7a2', // security v13 trade
  '0x89b6717fb3d0eca3b9dc4348836e7baebf7b281d484337f7f4d8980e0946b217', // security v13 trade upgrade
  '0x5ebc4aba87f50053adf2fd4334e09c19a699bac4abe09f3b389f32c8f6c050e9', // security v14 explicit escrow
  '0xcdb93506679e6a48424dec777adf437dd7359820f8cfe17633d4e9d608406a53', // canonical settlement
  '0xf70061df3fc797892003f5fab4ebbebfd4d43b41af2e10a9a976a93011e8b372', // v9
  '0xc663497fdba62ca420478187a8c8a8442bbefb9309a76f77cf254bedb6c9cff5', // v10
  '0x71cda6589c9a25f586b040629403a5a7f0985376b10773d653625416c5863fb7', // clean v5
  PACKAGE_ID,
]);

export const GRADING_PACKAGE_ID =
  '0x3eb49b0bf20d2f55a02d3666d55bf62b2c6eab75b8a6f87deb777e220e615c8f';
export const GRADING_ORIGINAL_ID =
  '0x64ad49eb0c17dedaae02120629b94ac6289bf1d4e983a8b618d3f9653eb138dc';
export const SLAB_CONFIG_ID =
  '0x5056db19b4170e6108a2357b28a91e4c3f8610ed03a16a93c2d264e0b0c792c4';
export const SLAB2_ORIGINAL_ID =
  '0xad0ece300b7cf38f9516e4b7a18a5e858a11202274ac141cd3f227c9009921d5';
export const SLAB2_PACKAGE_ID =
  '0xa4ceb9c93172f40e46f276b5f44f442143da9bf608c777b7bda3deb84589d5df';
export const SLAB2_CONFIG_ID =
  '0xb99c12057d29de2312830bdce5e7838de7fb4fe4d915c723788e2da0cd496012';
export const GRADE_REGISTRY_ID =
  '0xedabefdc9e9079da2ba64e86d7a35564b7743b4ba15fc93b8300aba700cde72f';
export const GRADER_CAP_ID =
  '0x2c3a7abc9c214e026e4febe3002936b4e6169a02f03506b7183956985de22561';

export const SANDBOX_PACKAGE_ID =
  '0xf57d8d771fa0058d0b9ce7d20e62bc9662760a4136c20d60b1bd18532b7efd9d';

export const FEE_PACKAGE_ID =
  '0xa941ac3a2a1435e99f91b9821ad9ef6ea6d674fba8194a4bc38c1fe274137537';
export const FEE_POLICY_ID =
  '0x29fb8416a60d3d2003fa6c78357e85873415c07196b08d350258f07e46154b65';

export const AGENT_PACKAGE_ID =
  '0x586af5b05fdf6ff37c49c448ce17677c90b271d428037787fffb6d538810d4e0';
export const AGENT_REGISTRY_ID =
  '0x0dcaa415a5b45dcc0f7342aa91b183629bd1d6392eb6ab344348de3ee2068596';

export const SLAB_RENDER_BASE = pick(
  'VITE_SLAB_RENDER_BASE',
  'http://127.0.0.1:8791',
);

export const NETWORK = SUI_NETWORK;
export const BUILD_ID = 'ui-2026-10-26.3';
export const CLOCK_ID = '0x6';
// The protocol treasury receives fees; it is infrastructure, not a trader.
export const PROTOCOL_TREASURY =
  '0xa85d943f7940369f8bc6d8bf956e24a8eae88d682efd283c04ad2be7070f65d7';

export const PROTOCOL_CONFIG_ID = pick(
  'VITE_PROTOCOL_CONFIG_ID',
  '0x65ab15f0fca5f2aa1b1bcd3a04c3f51afc504b7603ee25248768f4cfa3cfb8c0',
);
export const FAUCET_URL = pick('VITE_FAUCET_URL', NETWORK_DEFAULT.faucet);
export const USDC_FAUCET_URL = pick('VITE_USDC_FAUCET_URL', NETWORK_DEFAULT.usdcFaucet);
export const TEST_NFT_TYPE = `${PACKAGE_ORIGINAL_ID}::test_nft::TestNFT`;

// `market` was first published in this package version, so its types and events
// keep this origin across upgrades (calls still target PACKAGE_ID).
export const MARKET_PACKAGE_ID = '0xf90c2460595893e85683eae1d9a18bdc6f93a03e597fbe359dfb996e92995232';


// `Cleared` (currency-tagged tape event) was introduced in v6.
export const CLEARED_PACKAGE_ID = '0xf90c2460595893e85683eae1d9a18bdc6f93a03e597fbe359dfb996e92995232';


// Shown in wallets when a mint has no image URL. Wallets need an absolute https URL.
export const DEFAULT_NFT_IMAGE =
  'https://placehold.co/600x600/0f172a/22d3ee/png?text=FTW.AG';

// Plain testnet NFTs are not FTW MINT. Give them their own neutral fallback.
export const GENERIC_NFT_IMAGE =
  'https://placehold.co/600x600/111827/a78bfa/png?text=TESTNET+NFT';
export const ZERO_ADDRESS =
  '0x0000000000000000000000000000000000000000000000000000000000000000';

export const EXPLORER_TX = (digest: string) =>
  `${NETWORK_DEFAULT.explorer}/txblock/${digest}`;
export const EXPLORER_OBJECT = (id: string) =>
  `${NETWORK_DEFAULT.explorer}/object/${id}`;

// Circle native USDC for the selected network.
export const USDC_COIN_TYPE = pick('VITE_USDC_COIN_TYPE', NETWORK_DEFAULT.usdc);
