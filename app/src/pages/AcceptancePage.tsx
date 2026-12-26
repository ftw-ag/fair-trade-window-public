import { useEffect, useMemo, useState } from 'react';
import { IS_MAINNET } from '../config';
import { useWallet } from '../lib/wallet';
import { signatureDomain } from '../lib/agentCanonical';
import EnokiLogin from '../components/EnokiLogin';
import { isEnokiWallet } from '@mysten/enoki';
import { walletBrandClass } from '../lib/walletBrand';
import './window.css';

type Acceptance = { schema: string; intentId: string; acceptor: string; createdAt: number; expiresMs: number; origin?: string };
function canonical(value: any): string {
  if (value === null) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}
function readAcceptance(): Acceptance | null {
  try {
    const raw = window.location.hash.replace(/^#/, '');
    if (!raw) return null;
    const bytes = Uint8Array.from(atob(raw.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch { return null; }
}

export default function AcceptancePage() {
  const acceptance = useMemo(readAcceptance, []);
  const { account, wallets, connect, connectTestWallet, signPersonalMessage } = useWallet();
  const [status, setStatus] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [terms, setTerms] = useState<any>(null);

  useEffect(() => {
    if (!acceptance) return;
    let live = true;
    fetch(`https://ftw-agent-intents.onrender.com/v1/intents/${acceptance.intentId}`)
      .then((res) => res.json())
      .then((body) => { if (live && body?.intent) setTerms(body.intent); })
      .catch(() => {});
    return () => { live = false; };
  }, [acceptance]);

  async function signAcceptance() {
    if (!acceptance) return;
    setBusy(true); setStatus('');
    try {
      if (!account?.address) throw new Error('Connect a wallet first.');
      if (account.address.toLowerCase() !== acceptance.acceptor.toLowerCase()) throw new Error('Connect the wallet named in this acceptance.');
      const signedAcceptance = { ...acceptance, origin: acceptance.origin || window.location.origin };
      const message = `${signatureDomain('ftw-intent-accept')}:${canonical(signedAcceptance)}`;
      const signed = await signPersonalMessage(new TextEncoder().encode(message));
      const res = await fetch(`/ftw-intents/${signedAcceptance.intentId}/accept`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ acceptor: signedAcceptance.acceptor, signature: signed.signature, createdAt: signedAcceptance.createdAt, expiresMs: signedAcceptance.expiresMs, origin: signedAcceptance.origin }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Acceptance failed.');
      setDone(true); setStatus('Acceptance recorded. No gas spent.');
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  return (
    <main className="window-page acceptance-page">
      <header className="window-nav"><a href="/" className="window-brand">FTW<span>.AG</span><small>ACCEPT OFFER</small></a><a href="/">← Trade</a></header>
      <section>
        <p className="window-eyebrow">WALLET APPROVAL</p>
        <h1>Accept this offer.<br /><em>Nothing moves yet.</em></h1>
        <p className="window-sub">Signing records your acceptance in the offer registry. It does not open a trade window or move funds.</p>
        {!acceptance ? <p className="window-note">This approval link is missing its acceptance data.</p> : (
          <div className="window-agent-sheet" style={{ marginTop: 22 }}>
            <div className="window-sheet-terms">
              <div><span>Offer</span><strong className="mono">{acceptance.intentId.slice(0, 12)}…</strong></div>
              <div><span>Acceptor</span><strong className="mono">{acceptance.acceptor.slice(0, 10)}…</strong></div>
              <div><span>Expires</span><strong>{new Date(acceptance.expiresMs).toLocaleString()}</strong></div>
            </div>
            {terms ? (
              <div className="window-sheet-terms">
                <div><span>Kind</span><strong>{terms.kind}</strong></div>
                <div><span>Owner</span><strong className="mono">{String(terms.signer || '').slice(0, 10)}…</strong></div>
                <div><span>Gives</span><strong>{(terms.give || []).map((item: any) => `${String(item.objectId || '').slice(0, 8)}…${item.amount ? ` · ${item.amount}` : ''}`).join(', ') || '—'}</strong></div>
                <div><span>Wants</span><strong>{terms.want?.objectId ? `${String(terms.want.objectId).slice(0, 8)}…` : terms.want?.type ? terms.want.type.split('::').pop() : terms.want?.price ? `${terms.want.price} ${terms.want.coinType || ''}` : '—'}</strong></div>
              </div>
            ) : <p className="window-note">Loading full offer terms…</p>}
            {!account && <div className="window-connect"><span>Connect the acceptor wallet.</span>{wallets.filter((w) => !isEnokiWallet(w)).slice(0, 2).map((wallet: any) => <button key={wallet.name} className={`window-sign wallet-connect ${walletBrandClass(wallet.name)}`} onClick={() => void connect(wallet)}>Connect {wallet.name}</button>)}{!IS_MAINNET && <button className="window-sign test-wallet-cta" onClick={() => connectTestWallet()}>Use test wallet</button>}<EnokiLogin compact /></div>}
            {!done && <button className="window-sign" disabled={!account || busy} onClick={signAcceptance}>{busy ? 'Signing…' : 'Accept and sign · no gas'}</button>}
            {status && <p className="window-note" role="status">{status}</p>}
            {done && <div className="window-connect"><a className="window-sign" href="/">Continue to the trade page →</a><a className="window-info" href="/" style={{ textAlign: 'center', textDecoration: 'none' }}>Back to Offers</a></div>}
          </div>
        )}
      </section>
    </main>
  );
}
