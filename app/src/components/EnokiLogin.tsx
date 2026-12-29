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
          {provider === 'google' && (
            <span className="google-g" aria-hidden="true">
              <svg viewBox="0 0 48 48" focusable="false" aria-hidden="true">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65Z" />
                <path fill="#FBBC05" d="M10.53 28.59A14.4 14.4 0 0 1 9.5 24c0-1.6.36-3.14 1.03-4.59l-7.98-6.19A24 24 0 0 0 0 24c0 4.1 1.44 7.82 2.55 10.78l7.98-6.19Z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z" />
              </svg>
            </span>
          )}
          {LABELS[provider] || `Continue with ${provider}`}
        </button>
      ))}
      <small>No wallet or seed phrase. Created with zkLogin. By continuing, you agree to our <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.</small>
    </div>
  );
}
