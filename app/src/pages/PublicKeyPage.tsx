import { useState } from 'react';
import { IS_MAINNET } from '../config';
import { parseSerializedSignature } from '@mysten/sui/cryptography';
import { toBase64 } from '@mysten/sui/utils';
import { Ed25519PublicKey } from '@mysten/sui/keypairs/ed25519';
import { useWallet } from '../lib/wallet';
import { signatureDomain } from '../lib/agentCanonical';
import { copyText } from '../lib/clipboard';

export default function PublicKeyPage() {
  const { wallets, account, connect, connectTestWallet, connecting, disconnect, signPersonalMessage } = useWallet();
  const [result, setResult] = useState<{ address: string; publicKey: string; scheme: string; derived: string; message: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function useAnotherWallet() {
    try { await disconnect(); } catch {}
    try { window.localStorage.clear(); } catch {}
    try { window.sessionStorage.clear(); } catch {}
    window.location.replace('/pubkey?fresh=1');
  }

  async function derive() {
    if (!account?.address || busy) return;
    setBusy(true);
    setError('');
    try {
      const message = `${signatureDomain('ftw-multisig-member')}:${account.address.toLowerCase()}`;
      const { signature } = await signPersonalMessage(new TextEncoder().encode(message));
      const parsed: any = parseSerializedSignature(signature);
      if (!parsed?.publicKey) throw new Error('Wallet returned a multisig or passkey signature without a single public key.');
      const publicKey = toBase64(parsed.publicKey);
      const derived = String(parsed.signatureScheme).toUpperCase() === 'ED25519' ? new Ed25519PublicKey(parsed.publicKey).toSuiAddress() : '';
      setResult({ address: account.address, publicKey, scheme: String(parsed.signatureScheme), derived, message });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app ui-classic">
      <main className="wrap" style={{ padding: '64px 20px', maxWidth: 680 }}>
        <p className="eyebrow">MULTISIG UTILITY</p>
        <h1>Export public key</h1>
        <p className="hint">Connect the wallet, sign one fixed non-transaction message, and copy the public key. Never share the seed phrase.</p>

        {!account ? (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 20 }}>
            {!IS_MAINNET && <button className="btn primary" onClick={() => connectTestWallet()} disabled={connecting}>Use test wallet</button>}
            {wallets.map((item) => (
              <button key={item.name} className="btn secondary" onClick={() => void connect(item)} disabled={connecting}>{item.name}</button>
            ))}
          </div>
        ) : (
          <>
            <p className="hint" style={{ marginTop: 18 }}>Connected: <span className="mono">{account.address}</span></p>
            <button className="btn ghost" onClick={() => void useAnotherWallet()} style={{ marginBottom: 12 }}>Use another wallet</button>
            <p className="hint">Message to sign:</p>
            <pre className="mono" style={{ padding: 12, border: '1px solid var(--line)', borderRadius: 8, whiteSpace: 'pre-wrap' }}>{`${signatureDomain('ftw-multisig-member')}:${account.address.toLowerCase()}`}</pre>
            <button className="btn primary" onClick={() => void derive()} disabled={busy}>{busy ? 'Waiting for wallet…' : 'Sign and show public key'}</button>
          </>
        )}

        {error && <p className="hint" style={{ color: 'var(--red)', marginTop: 16 }}>{error}</p>}

        {result && (
          <section style={{ marginTop: 24, padding: 16, border: '1px solid var(--line)', borderRadius: 10 }}>
            <p className="eyebrow">RESULT</p>
            <p className="hint">Address</p>
            <p className="mono" style={{ wordBreak: 'break-all' }}>{result.address}</p>
            <p className="hint">Scheme</p>
            <p className="mono">{result.scheme}</p>
            <p className="hint">Public key (base64)</p>
            <p className="mono" style={{ wordBreak: 'break-all' }}>{result.publicKey}</p>
            <p className="hint">Derived address</p>
            <p className="mono" style={{ wordBreak: 'break-all' }}>{result.derived || 'Not an Ed25519 wallet'}</p>
            <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              <button className="btn secondary" onClick={() => void copyText(result.publicKey)}>Copy public key</button>
              <button className="btn ghost" onClick={() => void copyText(result.address)}>Copy address</button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
