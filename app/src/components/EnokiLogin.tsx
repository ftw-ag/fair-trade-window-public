import { useCurrentAccount, useDAppKit, useWallets } from '@mysten/dapp-kit-react';
import { getWalletMetadata, isEnokiWallet, type AuthProvider, type EnokiWallet } from '@mysten/enoki';

const LABELS: Record<string, string> = {
  google: 'Continue with Google',
  facebook: 'Continue with Facebook',
  twitch: 'Continue with Twitch',
};

export default function EnokiLogin({ compact = false }: { compact?: boolean }) {
  const account = useCurrentAccount();
  const kit = useDAppKit();
  const wallets = useWallets().filter(isEnokiWallet) as unknown as EnokiWallet[];
  if (account || wallets.length === 0) return null;

  const byProvider = new Map<AuthProvider, EnokiWallet>();
  for (const wallet of wallets) {
    const provider = getWalletMetadata(wallet as any)?.provider;
    if (provider) byProvider.set(provider, wallet);
  }

  return (
    <div className={`enoki-login${compact ? ' compact' : ''}`} aria-label="Sign in without a wallet">
      {[...byProvider.entries()].map(([provider, wallet]) => (
        <button
          key={provider}
          type="button"
          className={`btn enoki-button enoki-${provider}`}
          onClick={() => void kit.connectWallet({ wallet: wallet as any })}
        >
          {provider === 'google' && <span className="google-g" aria-hidden="true">G</span>}
          {LABELS[provider] || `Continue with ${provider}`}
        </button>
      ))}
      <small>No wallet or seed phrase. Created with zkLogin. By continuing, you agree to our <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.</small>
    </div>
  );
}
