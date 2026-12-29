import { useEffect, useState } from 'react';
import './docs.css';

const NAV = [
  { group: 'Getting started', items: [['overview', 'Overview'], ['quickstart', 'Quickstart'], ['settlement', 'Offers & settlement']] },
  { group: 'Trust & evidence', items: [['passport', 'Item passports'], ['authentication', 'Authentication'], ['custody', 'Custody'], ['receipts', 'Receipts & lineage']] },
  { group: 'Build', items: [['agents', 'Agents & MCP'], ['tokens', 'Token registry'], ['api', 'API reference']] },
  { group: 'Research', items: [['paper', 'Protocol paper']] },
  { group: 'Safety', items: [['security', 'Security model'], ['legal', 'Legal']] },
];

export default function DocsPage() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const go = () => {
      if (!window.location.hash) return;
      const id = decodeURIComponent(window.location.hash.slice(1));
      const target = document.getElementById(id);
      if (target) requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
    };
    go();
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, []);
  return (
    <main className="docs-page">
      <header className="docs-header">
        <a className="docs-brand" href="/">FTW<span>.AG</span><small>DOCS</small></a>
        <nav className="docs-tabs" aria-label="Documentation sections">
          <a className="on" href="/docs">Documentation</a>
          <a href="/agents">API reference</a>
          <a href="/docs/ftw-protocol-white-paper-v0.6.pdf" target="_blank" rel="noreferrer">White paper ↗</a>
        </nav>
        <button className="docs-menu-toggle" type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>Sections</button>
      </header>
      <div className={`docs-layout${open ? ' nav-open' : ''}`}>
        <aside className="docs-nav" aria-label="Docs navigation">
          <div className="docs-version">TESTNET · PRE-AUDIT</div>
          {NAV.map((group) => (
            <section key={group.group}>
              <h2>{group.group}</h2>
              {group.items.map(([id, label]) => <a key={id} href={`#${id}`} onClick={() => setOpen(false)}>{label}</a>)}
            </section>
          ))}
          <div className="docs-nav-foot"><a href="/trust">Trust center</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></div>
        </aside>
        <article className="docs-body">
          <p className="docs-kicker">GETTING STARTED</p>
          <h1>FTW Docs</h1>
          <p className="docs-lede">Non-custodial offers and atomic settlement for unique digital assets on Sui.</p>
          <div className="docs-callout"><strong>Testnet only.</strong> These docs describe the pre-audit interface. Do not use real funds or treat any record as legal title.</div>

          <section id="paper">
            <p className="docs-kicker">PROTOCOL PAPER · V0.6</p>
            <h2>The Fair Trade Window Protocol</h2>
            <p>Settlement for assets that can’t be listed. A plain-language working paper on the model, rules, guarantee, issuer boundary and public tape behind FTW.</p>
            <p className="docs-note">Published by <strong>FTW Protocol Research</strong>. Created and conceived by <strong>Frank Vanguard</strong>. 23 pages · PDF.</p>
            <div className="docs-links"><a href="/docs/ftw-protocol-white-paper-v0.6.pdf" target="_blank" rel="noreferrer">Read the paper — PDF ↗</a><a href="mailto:hello@ftw.ag?subject=Protocol%20white%20paper%20review">Send review notes</a><a href="https://t.me/ftw_ag" target="_blank" rel="noreferrer">Telegram: @ftw_ag ↗</a></div>
          </section>

          <section id="overview">
            <h2>Overview</h2>
            <p>FTW is a trade window. A maker posts a signed offer and shares it. A counterparty can claim it. Both sides then build and sign a Trade Window, deposit into a Sui session, and the contract settles both sides atomically or returns the assets.</p>
            <div className="docs-grid">
              <div><span>01</span><strong>Offer</strong><p>What you give, what you ask for, expiry.</p></div>
              <div><span>02</span><strong>Share</strong><p>A card and link another wallet can inspect.</p></div>
              <div><span>03</span><strong>Trade Window</strong><p>Both wallets add the same basket and sign the session.</p></div>
              <div><span>04</span><strong>Settle</strong><p>Both sides sign; the contract moves both or neither.</p></div>
            </div>
          </section>

          <section id="quickstart">
            <h2>Quickstart</h2>
            <ol>
              <li>Open <a href="/">ftw.ag</a> and connect a Sui wallet, or continue with Google through zkLogin.</li>
              <li>Choose an item or token you own.</li>
              <li>State what you want in return and set an expiry.</li>
              <li>Sign the offer. Publishing costs no gas.</li>
              <li>Share the offer card with a counterparty.</li>
              <li>Both wallets sign the trade window. The contract settles atomically.</li>
            </ol>
            <p className="docs-note">A new zkLogin account needs test SUI before it can accept or settle. Claim test funds from the demo flow or add test SUI.</p>
          </section>

          <section id="settlement">
            <h2>Offers &amp; settlement</h2>
            <p>An offer is an off-chain signed message. It reserves nothing, does not create a Trade Window and does not move funds. The Book lists those intents and their shareable cards. A claim and the owner’s acceptance only record interest in the Book.</p>
            <p>To settle, both sides build and sign a Trade Window and deposit into a Sui session. Assets stay in your wallet until you deposit. The current fee policy is published in the app:</p>
            <div className="docs-code">10 bps of the USDC cash leg above 500 USDC<br />minimum 0.25 USDC · cap 2,000,000 USDC · maker pays</div>
            <p>If either side does not complete the required actions, the session can be cancelled or expired and assets can be withdrawn. Settlement is atomic: both baskets move together or neither moves.</p>
            <div className="docs-links"><a href="/trust">Read the trust model →</a><a href="/#open-offers">Browse live offers →</a></div>
          </section>

          <section id="passport">
            <h2>Item passports</h2>
            <p>An ItemPassport is a wallet-signed record of a physical item. It separates the item’s identity from the trade.</p>
            <div className="docs-code">ftw.item-passport.v1<br />{ '{ item, images, owner, createdAt, nonce }' }</div>
            <p>The passport hash covers canonical JSON. Images are uploaded to Walrus; only their SHA-256 hashes belong in the passport.</p>
            <div className="docs-links"><a href="/passport/381358615632d74b6b435097b68de0133fb77648c8c8a575a1d7b20da38f4c17">Open a live passport →</a></div>
          </section>

          <section id="authentication">
            <h2>Authentication</h2>
            <p>An authenticator wallet signs a separate attestation containing the certification number, grade, method, and evidence hashes.</p>
            <div className="docs-grid two">
              <div><strong>Self-attested</strong><p>A valid signature from a wallet not on the reviewed authenticator allowlist.</p></div>
              <div><strong>Recognized authenticator</strong><p>The address is on the manually reviewed allowlist in the published config.</p></div>
            </div>
            <p className="docs-note">Authentication is evidence. It is not legal title, insurance, or a guarantee that the grading company endorses the token.</p>
          </section>

          <section id="custody">
            <h2>Custody</h2>
            <p>A custodian can sign a custody attestation describing who claims to hold the item, where it is referenced, insured value, and redemption-terms hash.</p>
            <p className="docs-note">Custody is a signed claim, not a vault audit or a legal bailment opinion. Verify the custodian independently.</p>
          </section>

          <section id="receipts">
            <h2>Receipts &amp; lineage</h2>
            <p>A buyer can attach an eBay purchase receipt as manual evidence. A child passport can link to a parent passport with a signed lineage record.</p>
            <div className="docs-code">ftw.external-receipt.v1<br />ftw.item-lineage.v1</div>
            <p>Receipts prove a buyer signed a description and evidence hash. They do not prove eBay verified the order or that the item shipped.</p>
          </section>

          <section id="agents">
            <h2>Agents &amp; MCP</h2>
            <p>FTW exposes an MCP endpoint for agents to discover offers, prepare trades, publish wallet-signed intents, and inspect evidence. The agent never holds keys and never signs for the user.</p>
            <div className="docs-code">https://ftw.ag/mcp</div>
            <p>Publishing still requires a user wallet signature. The MCP layer can prepare an approval link, not execute a trade on its own.</p>
            <div className="docs-links"><a href="/agents">Open the agent page →</a><a href="https://glama.ai/mcp/connectors/io.github.ftw-ag/ftw" target="_blank" rel="noreferrer">Glama MCP connector: health checks and tool quality ↗</a></div>
          </section>

          <section id="tokens">
            <h2>Token registry</h2>
            <p>Recognition is an exact Move-type allowlist, not a symbol check. Recognized tokens show the <strong>FTW security mark</strong> beside the ticker—press it for a quick verification summary—while other tokens are labeled <strong>Unrecognized</strong>. The full coin type is always exposed.</p>
            <p>A 2-of-3 multisig governs registry changes. An unsigned manifest is ignored by the runtime; the compiled release fallback remains.</p>
            <div className="docs-links"><a href="/.well-known/token-registry.json">View the public registry JSON →</a></div>
          </section>

          <section id="security">
            <h2>Security model</h2>
            <ul>
              <li>Assets remain in the wallet until an explicit settlement deposit.</li>
              <li>The server never holds user keys and never signs for a user.</li>
              <li>Acceptance rechecks current ownership, not a cached balance.</li>
              <li>Sessions have exact baskets, deadlines, and terminal states.</li>
              <li>Card uploads require the offer owner’s signature.</li>
              <li>Canaries and audit logs detect probing; they are not an attack.</li>
            </ul>
            <p className="docs-note">Testnet is not mainnet. The settlement package is pre-audit.</p>
          </section>

          <section id="legal">
            <h2>Legal</h2>
            <p>Use of FTW is governed by the Terms and Privacy Policy. The service is non-custodial and does not provide legal, tax, or investment advice.</p>
            <div className="docs-links"><a href="/terms">Terms &amp; Conditions</a><a href="/privacy">Privacy Policy</a><a href="/.well-known/security.txt">Security contact</a></div>
          </section>

          <section id="api">
            <h2>API reference</h2>
            <p>Registry endpoints cover offers, agent onboarding, item passports, image evidence, authentication, custody, receipts, lineage, and token recognition.</p>
            <div className="docs-code">GET  /health<br />GET  /v1/intents<br />GET  /v1/items/passports/:hash<br />GET  /v1/tokens/registry<br />POST /v1/items/images</div>
            <p>MCP tools are listed at <a href="/agents">/agents</a>. Discovery and planning are public; writes require a wallet signature.</p>
          </section>
        </article>
      </div>
    </main>
  );
}
