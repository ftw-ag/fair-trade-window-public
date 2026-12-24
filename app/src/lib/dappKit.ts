import { createDAppKit } from '@mysten/dapp-kit-react';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { registerEnokiWallets } from '@mysten/enoki';
import { SUI_NETWORK, SUI_RPC_URL } from '../config';

const client = new SuiGrpcClient({
  network: SUI_NETWORK,
  baseUrl: SUI_RPC_URL,
});

export const dAppKit = createDAppKit({
  networks: [SUI_NETWORK],
  slushWalletConfig: { appName: 'FTW.AG' },
  createClient: () => client,
});

const env = (import.meta as any).env ?? {};
const redirectUrl = env.VITE_ENOKI_REDIRECT_URL || (typeof window !== 'undefined' ? `${window.location.origin}/` : undefined);
const provider = (clientId: string, extraParams?: Record<string, string>) => ({ clientId, ...(redirectUrl ? { redirectUrl } : {}), ...(extraParams ? { extraParams } : {}) });
const providers = {
  ...(env.VITE_ENOKI_GOOGLE_CLIENT_ID ? { google: provider(env.VITE_ENOKI_GOOGLE_CLIENT_ID, { prompt: 'select_account' }) } : {}),
  ...(env.VITE_ENOKI_FACEBOOK_CLIENT_ID ? { facebook: provider(env.VITE_ENOKI_FACEBOOK_CLIENT_ID) } : {}),
  ...(env.VITE_ENOKI_TWITCH_CLIENT_ID ? { twitch: provider(env.VITE_ENOKI_TWITCH_CLIENT_ID) } : {}),
};

const enokiApiKey = String(env.VITE_ENOKI_API_KEY || '');
if (enokiApiKey.startsWith('enoki_public_') && Object.keys(providers).length) {
  registerEnokiWallets({
    apiKey: enokiApiKey,
    clients: [client],
    getCurrentNetwork: () => SUI_NETWORK,
    providers,
  });
}

declare module '@mysten/dapp-kit-react' {
  interface Register {
    dAppKit: typeof dAppKit;
  }
}
