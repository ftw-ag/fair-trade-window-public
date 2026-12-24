import { useEffect, useState } from 'react';
import './passport.css';

type Auth = {
  attestationHash: string;
  attestation: {
    authenticator: string;
    method: string;
    certificationNumber: string;
    grade: string;
    gradingCompany?: string;
    authenticatedAt: number;
    expiresAt?: number | null;
    notes?: string;
    evidence?: { sha256: string; type: string }[];
  };
  status: 'trusted' | 'self-attested' | 'expired';
};
type Custody = {
  attestationHash: string;
  status: 'trusted' | 'self-attested' | 'expired';
  attestation: {
    custodian: string;
    custodianName: string;
    locationRef: string;
    insuredValueUsdc: string;
    receivedAt: number;
    redemptionTermsHash: string;
    notes?: string;
  };
};
type Receipt = {
  receiptHash: string;
  receipt: { source: string; orderId: string; itemNumber: string; seller: string; buyer: string; purchasedAt: number; amount: string; currency: string };
};
type Lineage = {
  lineageHash: string;
  parentPassportHash: string;
  lineage: { relationship: string; createdAt: number; notes?: string };
};
type PassportResponse = {
  passportHash: string;
  owner: string;
  createdAt: number;
  passport: {
    item: Record<string, string>;
    images: { sha256: string; role: string }[];
    createdAt: number;
  };
  authentications: Auth[];
  custody?: Custody[];
  receipts?: Receipt[];
  lineage?: Lineage[];
};

const short = (v: string) => v.length > 16 ? `${v.slice(0, 8)}…${v.slice(-6)}` : v;
const API = 'https://ftw-agent-intents.onrender.com';

export default function ItemPassportPage() {
  const hash = window.location.pathname.match(/^\/passport\/([0-9a-f]{64})$/)?.[1] || '';
  const [data, setData] = useState<PassportResponse | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!hash) { setError('Passport hash missing.'); return; }
    fetch(`${API}/v1/items/passports/${hash}`)
      .then(async (res) => { if (!res.ok) throw new Error((await res.json()).error || 'Passport not found.'); return res.json(); })
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [hash]);

  if (error) return <main className="passport-page"><div className="passport-shell"><p className="eyebrow">ITEM PASSPORT</p><h1>Not found.</h1><p>{error}</p><a href="/">Back to FTW.AG</a></div></main>;
  if (!data) return <main className="passport-page"><div className="passport-shell"><p className="eyebrow">ITEM PASSPORT</p><p>Loading signed record…</p></div></main>;

  const item = data.passport.item;
  const trusted = data.authentications.filter((a) => a.status === 'trusted').length;

  return (
    <main className="passport-page">
      <header className="passport-nav"><a href="/" className="legal-brand">FTW<span>.AG</span><small>ITEM PASSPORT</small></a><a href="/">← Trade</a></header>
      <div className="passport-shell">
        <p className="eyebrow">SIGNED PHYSICAL-ITEM RECORD · TESTNET</p>
        <div className="passport-title"><div><h1>{item.name || 'Unnamed item'}</h1><p>{[item.setName, item.cardNumber, item.language, item.year].filter(Boolean).join(' · ')}</p></div><span className={`passport-badge ${trusted ? 'trusted' : 'self'}`}>{trusted ? 'AUTHENTICATED' : 'SELF-ATTESTED'}</span></div>

        <section className="passport-grid">
          <div><span>Grade</span><strong>{item.grade || '—'}</strong></div>
          <div><span>Grading company</span><strong>{item.gradingCompany || '—'}</strong></div>
          <div><span>Certification</span><strong className="mono">{item.certificationNumber || '—'}</strong></div>
          <div><span>Serial</span><strong className="mono">{item.serialNumber || '—'}</strong></div>
          <div><span>Owner</span><strong className="mono">{short(data.owner)}</strong></div>
          <div><span>Created</span><strong>{new Date(data.passport.createdAt).toLocaleString()}</strong></div>
        </section>

        <section className="passport-section">
          <h2>Authentication record</h2>
          {data.authentications.length === 0 ? <p className="hint">No authentication attestation yet. This record is only a signed passport.</p> : data.authentications.map((auth) => (
            <article className="passport-auth" key={auth.attestationHash}>
              <div className="passport-auth-head"><strong>{auth.attestation.gradingCompany || auth.attestation.method}</strong><span className={`passport-badge ${auth.status}`}>{auth.status}</span></div>
              <div className="passport-grid">
                <div><span>Grade</span><strong>{auth.attestation.grade}</strong></div>
                <div><span>Certification</span><strong className="mono">{auth.attestation.certificationNumber}</strong></div>
                <div><span>Authenticator</span><strong className="mono">{short(auth.attestation.authenticator)}</strong></div>
                <div><span>Authenticated</span><strong>{new Date(auth.attestation.authenticatedAt).toLocaleString()}</strong></div>
              </div>
              {auth.attestation.notes && <p>{auth.attestation.notes}</p>}
              <small className="mono">attestation {short(auth.attestationHash)}</small>
            </article>
          ))}
        </section>

        <section className="passport-section">
          <h2>Custody attestation</h2>
          {!data.custody?.length ? <p className="hint">No custodian attestation yet. This passport does not prove the physical item is held.</p> : data.custody.map((c) => (
            <article className="passport-auth" key={c.attestationHash}>
              <div className="passport-auth-head"><strong>{c.attestation.custodianName}</strong><span className={`passport-badge ${c.status}`}>{c.status}</span></div>
              <div className="passport-grid">
                <div><span>Custodian</span><strong className="mono">{short(c.attestation.custodian)}</strong></div>
                <div><span>Location reference</span><strong>{c.attestation.locationRef}</strong></div>
                <div><span>Insured value</span><strong>{c.attestation.insuredValueUsdc} USDC</strong></div>
                <div><span>Received</span><strong>{new Date(c.attestation.receivedAt).toLocaleString()}</strong></div>
              </div>
              <small className="mono">terms {short(c.attestation.redemptionTermsHash)}</small>
            </article>
          ))}
        </section>

        <section className="passport-section">
          <h2>Source receipts</h2>
          {!data.receipts?.length ? <p className="hint">No external purchase receipt attached.</p> : data.receipts.map((r) => (
            <article className="passport-auth" key={r.receiptHash}>
              <div className="passport-auth-head"><strong>{r.receipt.source} · {r.receipt.orderId}</strong><span className="passport-badge self-attested">SELF-ATTESTED</span></div>
              <div className="passport-grid">
                <div><span>Item number</span><strong className="mono">{r.receipt.itemNumber || '—'}</strong></div>
                <div><span>Seller</span><strong>{r.receipt.seller || '—'}</strong></div>
                <div><span>Purchase amount</span><strong>{r.receipt.amount} {r.receipt.currency}</strong></div>
                <div><span>Purchased</span><strong>{new Date(r.receipt.purchasedAt).toLocaleDateString()}</strong></div>
              </div>
              <small className="mono">buyer-signed {short(r.receiptHash)}</small>
            </article>
          ))}
        </section>

        <section className="passport-section">
          <h2>Provenance parent</h2>
          {!data.lineage?.length ? <p className="hint">No parent passport linked yet.</p> : data.lineage.map((l) => (
            <div className="passport-auth" key={l.lineageHash}>
              <div className="passport-auth-head"><strong>{l.lineage.relationship}</strong><span className="passport-badge self-attested">SIGNED LINK</span></div>
              <p><a href={`/passport/${l.parentPassportHash}`}>Previous passport {short(l.parentPassportHash)} →</a></p>
              <small className="mono">linked {new Date(l.lineage.createdAt).toLocaleDateString()}</small>
            </div>
          ))}
        </section>

        <section className="passport-section">
          <h2>Image evidence</h2>
          <div className="passport-images">{data.passport.images.map((image) => <div key={image.sha256}><img src={`${API}/v1/items/images/${image.sha256}`} alt={`${image.role} evidence`} loading="lazy" /><span>{image.role}</span><code>{short(image.sha256)}</code></div>)}</div>
        </section>

        <section className="passport-section passport-hash"><span>Passport hash</span><code>{data.passportHash}</code><a href={`${API}/v1/items/passports/${data.passportHash}`} target="_blank" rel="noreferrer">Raw JSON ↗</a></section>

        <div className="passport-boundary"><strong>What this proves</strong><p>A wallet signed this passport and an authenticator signed an attestation. It is evidence, not legal title, custody, insurance, or a guarantee of authenticity. Verify the certification number with the grading company.</p></div>
      </div>
    </main>
  );
}
