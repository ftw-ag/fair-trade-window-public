import { useWallet } from '../lib/wallet';
import { shortAddress } from '../lib/sui';

export default function RecoveryPage() {
  const { account, disconnect, wallet } = useWallet();

  async function signOut() {
    await disconnect();
    window.location.href = '/';
  }

  return (
    <main className="legal-page">
      <header className="legal-head">
        <a className="legal-brand" href="/">FTW<span>.AG</span><small>FAIR TRADE WINDOW</small></a>
        <a className="legal-back" href="/">← Back to FTW.AG</a>
      </header>
      <article className="legal-body">
        <p className="eyebrow">ACCOUNT RECOVERY</p>
        <h1>Your Google is the key.</h1>
        <p className="legal-lede">There is no seed phrase. Your Sui address is derived from your Google login and the Enoki session for this app.</p>

        <h2>To recover</h2>
        <ol>
          <li>Sign out below if you are still signed in.</li>
          <li>Choose <strong>Continue with Google</strong>.</li>
          <li>Use the same Google account you used originally.</li>
        </ol>
        <p>Enoki will recreate the same Sui address. You do not need a seed phrase or a private key.</p>

        <h2>Switching accounts</h2>
        <p>Sign out first. The Google chooser is requested explicitly, so you can choose a different account instead of silently reusing the last one.</p>

        <h2>What cannot be recovered</h2>
        <ul>
          <li>Access to a Google account you no longer control.</li>
          <li>A different Google account. It creates a different Sui address.</li>
          <li>An address from a different Enoki app. Salts are app-specific.</li>
        </ul>

        <h2>If the address looks different</h2>
        <p>You are probably on a different Google account, a different Enoki app, or a different browser profile. Sign out, then use the original Google account.</p>

        {account ? (
          <section className="recovery-account">
            <span>Currently signed in</span>
            <code>{shortAddress(account.address)}</code>
            <small>{String((wallet as any)?.name || 'Wallet')}</small>
            <button className="btn primary" type="button" onClick={() => void signOut()}>Sign out and switch account</button>
          </section>
        ) : (
          <p className="hint">You are signed out. Use Continue with Google on the home page to recover your address.</p>
        )}

        <p className="hint">FTW never sees your Google password. Enoki handles the OAuth flow and the zkLogin proof.</p>
      </article>
    </main>
  );
}
