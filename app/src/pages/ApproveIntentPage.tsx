import { useMemo, useState } from 'react';
import { IS_MAINNET } from '../config';
import { useWallet } from '../lib/wallet';
import { intentMessage } from '../lib/agentCanonical';

const REGISTRY = 'https://ftw-agent-intents.onrender.com';

type Draft = { version: 1; kind: 'barter' | 'ask' | 'bid'; give: Array<{ objectId: string; type: string; amount?: string }>; want: Record<string, string>; expiresMs: number; origin?: string };

function decodeDraft(): Draft | null {
  try {
    const raw = window.location.hash.replace(/^#/, '');
    if (!raw) return null;
    const padded = raw.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (raw.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch { return null; }
}

const short = (value: string, head = 8, tail = 6) => value.length > head + tail ? `${value.slice(0, head)}…${value.slice(-tail)}` : value;

export default function ApproveIntentPage() {
  const { account, connectTestWallet, signPersonalMessage } = useWallet();
  const draft = useMemo(decodeDraft, []);
  const [state, setState] = useState<'idle' | 'signing' | 'published' | 'error'>('idle');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function publish() {
    if (!draft || !account?.address) return;
    setState('signing'); setError(null);
    try {
      const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16))).map((byte) => byte.toString(16).padStart(2, '0')).join('');
      const intent = {
        ...draft,
        version: 1 as const,
        origin: draft.origin || window.location.origin,
        signer: String(account.address).toLowerCase(),
        nonce,
        createdAt: Date.now(),
      };
      if (intent.expiresMs <= Date.now()) throw new Error('This draft has expired. Ask the agent for a fresh one.');
      const message = intentMessage(intent);
      const { signature } = await signPersonalMessage(new TextEncoder().encode(message));
      const response = await fetch(`${REGISTRY}/v1/intents`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ intent, signature }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || `publish ${response.status}`);
      setResult(body.id); setState('published');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'publish failed'); setState('error');
    }
  }

  if (!draft) return <div className="app ui-classic approve-page"><main className="approve-card surface"><p className="eyebrow">Agent approval</p><h1>Invalid approval link.</h1><p className="hint">The draft is missing or malformed. Ask the agent for a new draft.</p><a className="btn gold" href="/agents">Return to control tower</a></main></div>;

  return (
    <div className="app ui-classic approve-page">
      <a className="skip-link" href="#approve-main">Skip to content</a>
      <header className="agent-top">
        <a className="brand" href="/">FTW<span>.AG</span></a>
        <span className="net">SUI TESTNET</span>
        <span className="agent-kicker">OPERATOR · INTENT APPROVAL</span>
        <a className="agent-back" href="/agents">← Control tower</a>
      </header>
      <main id="approve-main" className="approve-card surface">
        <p className="eyebrow">Agent requested a signature</p>
        <h1>Review and publish.</h1>
        <p className="hint">The agent drafted this intent. Nothing moves until you sign. The MCP server never sees your key.</p>
        <div className="approve-grid">
          <div><span>Kind</span><strong>{draft.kind}</strong></div>
          <div><span>Expires</span><strong>{new Date(draft.expiresMs).toLocaleString()}</strong></div>
          <div><span>Gives</span><strong>{draft.give.map((item) => `${short(item.objectId)} · ${item.amount || 'whole object'}`).join(', ')}</strong></div>
          <div><span>Wants</span><strong>{draft.want.objectId ? short(draft.want.objectId) : draft.want.type || `${draft.want.price} ${draft.want.coinType || ''}`}</strong></div>
        </div>
        <pre className="approve-json">{JSON.stringify(draft, null, 2)}</pre>
        {!account && !IS_MAINNET && <button type="button" className="btn gold" onClick={() => connectTestWallet()}>Connect wallet</button>}
        {account && state !== 'published' && <button type="button" className="btn gold" onClick={() => void publish()} disabled={state === 'signing'}>{state === 'signing' ? 'Signing…' : 'Sign & publish intent'}</button>}
        {account && <p className="approve-address">signing as <span className="mono">{account.address}</span></p>}
        {error && <p className="agent-banner" role="alert">{error}</p>}
        {state === 'published' && result && <div className="approve-success"><p className="eyebrow">Published</p><p className="mono">{result}</p><a className="btn ghost" href={`/agents`}>View in control tower</a></div>}
      </main>
    </div>
  );
}
