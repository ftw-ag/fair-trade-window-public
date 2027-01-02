import { SUI_NETWORK_LABEL } from '../config';
import { useSignIn } from '../lib/signIn';
import { shortAddress } from '../lib/sui';
import { useWallet } from '../lib/wallet';
import { SIGN_IN_TERMS_VERSION } from '../../shared/signInMessage.js';

export default function SignInGate() {
  const { account, wallet, disconnect } = useWallet();
  const { signing, error, signIn } = useSignIn();

  if (!account) return null;
  const host = window.location.host;

  return (
    <section className="signin-gate" aria-label="Wallet sign-in">
      <section className="signin-card" aria-labelledby="signin-title">
        <div className="signin-head">
          <img className="signin-mark" src="/brand/ftw-mark-nav-light.png?v=20261217" alt="" width={48} height={48} aria-hidden="true" />
          <div>
            <p className="signin-kicker">SIGNATURE REQUEST</p>
            <p className="signin-domain">{host}</p>
          </div>
        </div>

        <h1 id="signin-title">Sign in to FTW.AG</h1>
        <p className="signin-lede">
          Your wallet is connected. Sign a message to prove it is yours and continue.
        </p>

        <div className="signin-note">
          <span aria-hidden="true">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3 5 6v5c0 4.5 2.8 7.6 7 9 4.2-1.4 7-4.5 7-9V6z" />
              <path d="m9 12 2 2 4-4" />
            </svg>
          </span>
          <p>
            <strong>This is a signature, not a transaction.</strong>{' '}
            It will not trigger a blockchain transaction or cost any gas fees.
          </p>
        </div>

        <p className="signin-terms">
          By signing, you accept the FTW.AG{' '}
          <a href="/terms" target="_blank" rel="noreferrer">Terms of Service</a>{' '}
          and acknowledge the{' '}
          <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>.
        </p>

        {error && <p className="signin-error" role="alert">{error}</p>}

        <div className="signin-actions">
          <button type="button" className="signin-button" onClick={() => void signIn()} disabled={signing} aria-busy={signing}>
            {signing ? 'Check your wallet…' : 'Sign in with wallet'}
          </button>
          <button type="button" className="signin-secondary" onClick={() => void disconnect()} disabled={signing}>
            Use a different wallet
          </button>
        </div>

        <div className="signin-meta">
          <span>Connected wallet: <span className="mono">{shortAddress(account.address)}</span>{wallet?.name ? ` · ${String(wallet.name).replace(/^FTW\.AG\s+/, '')}` : ''}</span>
          <span>{SUI_NETWORK_LABEL} · Terms version {SIGN_IN_TERMS_VERSION}</span>
        </div>
      </section>
    </section>
  );
}
