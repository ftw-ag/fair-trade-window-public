import { useSignIn } from '../lib/signIn';

/**
 * A small waiting state while the wallet's own signature prompt is
 * open. The signature request and Terms acknowledgment live in the wallet, not
 * here. If the request is rejected, this offers a manual retry.
 */
export default function WalletSignInStatus() {
  const { signing, error, signIn } = useSignIn();

  return (
    <section className="wallet-signin-status" aria-live="polite" aria-label="Wallet sign-in status">
      {error ? (
        <>
          <p role="alert">{error}</p>
          <button type="button" className="wallet-signin-retry" onClick={() => void signIn()} disabled={signing}>
            Open wallet again
          </button>
        </>
      ) : (
        <p>{signing ? 'Check your wallet to complete sign-in.' : 'Opening your wallet…'}</p>
      )}
    </section>
  );
}
