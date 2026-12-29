import { IS_MAINNET, SUI_NETWORK_LABEL } from '../config';
import SiteFooter from '../components/SiteFooter';

type Props = { onBack: () => void };

const UPDATED = '20 December 2026';

const AUTHORITIES = [
  { role: 'Settlement v2 admin', address: '0x448c…0d0a', holder: '2-of-3 multisig', can: 'Set admin, treasury and protocol settings', limit: 'Fee and config timelocks active; legacy A-12 path remains enabled' },
  { role: 'Settlement upgrade', address: '0x448c…0d0a', holder: '2-of-3 multisig', can: 'Replace settlement code', limit: 'Additive-only UpgradeCap; upgrade delay is candidate-only' },
  { role: 'Room coordinator', address: 'ftw-ag-room.onrender.com', holder: 'Operator', can: 'Coordinate room presence and messaging', limit: 'No custody, signing or settlement authority; availability risk remains' },
];

export default function TrustPage({ onBack }: Props) {
  return (
    <div className="app ui-classic">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="trust-nav">
        <button type="button" className="brand trust-brand" onClick={onBack}>FTW<span>.AG</span></button>
        <span className="net">{SUI_NETWORK_LABEL.toUpperCase()}</span>
        <button type="button" className="btn ghost small" onClick={onBack}>Back to app</button>
      </header>

      <main id="main-content" className="trust-page">
        <header className="trust-hero surface">
          <div className="trust-kicker">
            <span className="badge">{IS_MAINNET ? 'Mainnet' : 'Testnet'}</span>
            <span className="badge">Pre-audit</span>
            <span className="badge">Tokenless</span>
          </div>
          <p className="eyebrow">Trust Center</p>
          <h1>{IS_MAINNET ? 'Mainnet status.' : 'Testnet status.'}</h1>
          <p className="hint">FTW is a two-party settlement protocol on {SUI_NETWORK_LABEL}. This page records the current status.</p>
          <p className="trust-updated">Last updated {UPDATED}</p>
        </header>

        <section className="trust-section" aria-labelledby="status-title">
          <div className="trust-section-head"><p className="eyebrow">01 · Status</p><h2 id="status-title">Current readiness</h2></div>
          <div className="trust-table-wrap surface">
            <table className="trust-table">
              <thead><tr><th scope="col">Control</th><th scope="col">Status</th><th scope="col">Meaning</th></tr></thead>
              <tbody>
                <tr><td>Network</td><td><span className="badge good">{SUI_NETWORK_LABEL}</span></td><td>{IS_MAINNET ? 'Mainnet assets.' : 'Testnet only. Test assets.'}</td></tr>
                <tr><td>Contracts</td><td><span className="badge">Settlement v2</span></td><td>Fresh 14 December deployment with multisig-owned settlement authority.</td></tr>
                <tr><td>External audit</td><td><span className="badge warn">Pending</span></td><td>External audit report pending. Treat the code as pre-audit.</td></tr>
                <tr><td>Admin keys</td><td><span className="badge warn">Mixed</span></td><td>New settlement authority is 2-of-3 multisig. Legacy and auxiliary caps remain under review.</td></tr>
                <tr><td>Legacy packages</td><td><span className="badge warn">Recovery only</span></td><td>Old settlement packages remain callable for recovery. New rooms use the fresh package.</td></tr>
                <tr><td>Token</td><td><span className="badge">Tokenless</span></td><td>Tokenless settlement. No SAFT or investment product.</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="trust-section" aria-labelledby="security-title">
          <div className="trust-section-head"><p className="eyebrow">02 · Security model</p><h2 id="security-title">What the contract does</h2></div>
          <div className="trust-grid">
            <article className="trust-card surface"><h3>Atomic settlement</h3><p>Both baskets, both cash legs and both fees execute atomically.</p></article>
            <article className="trust-card surface"><h3>Session-scoped escrow</h3><p>Session escrow holds assets only while a room is live. Your wallet remains the source.</p></article>
            <article className="trust-card surface"><h3>Exact commitments</h3><p>The room commits to the item set before deposit. Settlement checks the exact basket.</p></article>
            <article className="trust-card surface"><h3>Recovery paths</h3><p>Cancel, expiry and withdrawal paths return escrowed items directly to their owner.</p></article>
          </div>
          <p className="trust-note">These are design properties. An audit opinion is pending.</p>
        </section>

        <section className="trust-section" aria-labelledby="authority-title">
          <div className="trust-section-head"><p className="eyebrow">03 · Authority</p><h2 id="authority-title">Authority register</h2></div>
          <div className="trust-table-wrap surface">
            <table className="trust-table">
              <thead><tr><th scope="col">Role / holder</th><th scope="col">Can</th><th scope="col">Boundary</th></tr></thead>
              <tbody>
                {AUTHORITIES.map((row) => (
                  <tr key={row.role}>
                    <td>{row.role}<br /><span className="mono trust-address">{row.address}</span><br /><span className="hint">{row.holder}</span></td>
                    <td>{row.can}</td>
                    <td>{row.limit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="trust-note">These are {SUI_NETWORK_LABEL} deployment authorities. They operate the settlement contracts and room coordinator, not the assets in your wallet.</p>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
