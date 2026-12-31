import { useEffect, useState } from 'react';
import SiteFooter from '../components/SiteFooter';
import './docs.css';

const NAV = [
  {
    group: 'Start here',
    items: [
      ['overview', 'Overview'],
      ['quickstart', 'Quickstart'],
    ],
  },
  {
    group: 'Trading',
    items: [
      ['offers', 'Offers & counteroffers'],
      ['trade-window', 'Trade Window'],
      ['settlement', 'Atomic settlement'],
      ['fees', 'Fees & limits'],
    ],
  },
  {
    group: 'Protocol',
    items: [
      ['tokens', 'Token registry'],
      ['security', 'Security & risks'],
    ],
  },
  {
    group: 'Build',
    items: [
      ['agents', 'Agents & MCP'],
      ['developers', 'Developer resources'],
    ],
  },
  {
    group: 'Resources',
    items: [
      ['paper', 'White paper'],
      ['links', 'Official links'],
      ['legal', 'Legal'],
    ],
  },
];

const OFFICIAL_LINKS = [
  ['GitHub', 'https://github.com/ftw-ag', 'Code, releases and integrations'],
  ['X', 'https://x.com/fairtradewindow', 'Protocol updates and announcements'],
  ['Telegram', 'https://t.me/ftw_ag', 'Community and protocol updates'],
  ['Public source', 'https://github.com/ftw-ag/fair-trade-window-public', 'MIT-licensed testnet source'],
] as const;

export default function DocsPage() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Documentation — FTW.AG';
    return () => {
      document.title = previousTitle;
    };
  }, []);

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
        <a className="docs-brand" href="/">
          FTW<span>.AG</span>
          <small>DOCS</small>
        </a>
        <nav className="docs-tabs" aria-label="Documentation sections">
          <a className="on" href="/docs">Documentation</a>
          <a href="/agents">Agents</a>
          <a href="/docs/ftw-protocol-white-paper-v0.6.pdf" target="_blank" rel="noreferrer">White paper ↗</a>
        </nav>
        <div className="docs-header-actions">
          <a className="docs-header-link" href="https://github.com/ftw-ag" target="_blank" rel="noreferrer">GitHub ↗</a>
          <a className="docs-header-link" href="https://x.com/fairtradewindow" target="_blank" rel="noreferrer">X ↗</a>
          <a className="docs-header-link" href="https://t.me/ftw_ag" target="_blank" rel="noreferrer">Telegram ↗</a>
          <button className="docs-menu-toggle" type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>Sections</button>
        </div>
      </header>

      <div className={`docs-layout${open ? ' nav-open' : ''}`}>
        <aside className="docs-nav" aria-label="Docs navigation">
          <div className="docs-version">SUI TESTNET · PRE-AUDIT</div>
          {NAV.map((group) => (
            <section key={group.group}>
              <h2>{group.group}</h2>
              {group.items.map(([id, label]) => (
                <a key={id} href={`#${id}`} onClick={() => setOpen(false)}>{label}</a>
              ))}
            </section>
          ))}
          <div className="docs-nav-foot">
            <a href="https://github.com/ftw-ag" target="_blank" rel="noreferrer">GitHub ↗</a>
            <a href="https://x.com/fairtradewindow" target="_blank" rel="noreferrer">X ↗</a>
            <a href="https://t.me/ftw_ag" target="_blank" rel="noreferrer">Telegram ↗</a>
          </div>
        </aside>

        <article className="docs-body">
          <p className="docs-kicker">PROTOCOL DOCUMENTATION</p>
          <h1>FTW Docs</h1>
          <p className="docs-lede">Peer-to-peer offers and atomic settlement for unique assets and tokens on Sui testnet.</p>
          <div className="docs-meta">
            <span>Sui Testnet</span>
            <span>Non-custodial</span>
            <span>Pre-audit</span>
            <span>No token</span>
          </div>
          <div className="docs-callout">
            <strong>Testnet only.</strong> Use test assets. The external audit is not complete, and no record is legal title or a guarantee of value.
          </div>

          <section id="overview">
            <h2>Overview</h2>
            <p>FTW.AG is a non-custodial venue for trading unique assets and tokens. A maker signs an offer, a counterparty responds, and both wallets confirm one Trade Window. The Sui settlement contract then moves both baskets together or neither.</p>
            <div className="docs-grid">
              <div><span>01</span><strong>Sign an offer</strong><p>State what you give, what you want and when the offer expires.</p></div>
              <div><span>02</span><strong>Share or find</strong><p>Publish a link or browse signed offers in the Book.</p></div>
              <div><span>03</span><strong>Build a Trade Window</strong><p>Both wallets confirm the same assets and settlement terms.</p></div>
              <div><span>04</span><strong>Settle</strong><p>The contract moves both baskets atomically on Sui.</p></div>
            </div>
          </section>

          <section id="quickstart">
            <h2>Quickstart</h2>
            <ol>
              <li>Open <a href="/">ftw.ag</a> and connect a Sui wallet, continue with Google through zkLogin, or use a test wallet on testnet.</li>
              <li>Choose the items you own. You may add one token leg, or fund that leg from SUI through Cetus in a Terminus v2 room.</li>
              <li>Enter the assets you want in return and set an expiry, then sign the offer. Signing is free.</li>
              <li>Share the offer link or find a matching offer in the Book. Counter it or claim it.</li>
              <li>Both sides verify the basket in the Trade Window and sign the session terms.</li>
              <li>Complete the required deposits and settlement signatures. The result appears in the settlement tape.</li>
            </ol>
            <p className="docs-note">A new zkLogin account needs test SUI before it can accept or settle. Test funds are available from the demo flow or public testnet faucets.</p>
          </section>

          <section id="offers">
            <h2>Offers &amp; counteroffers</h2>
            <p>An offer is a wallet-signed, off-chain message. It records what each side gives and wants, plus an expiry. Publishing an offer reserves nothing, does not open a Trade Window and does not move assets.</p>
            <p>The Book displays live signed offers and their shareable cards. A claim or recorded acceptance expresses interest; it is not settlement and does not guarantee that the counterparty will complete a trade.</p>
            <ul>
              <li>Changing the terms requires a new wallet signature.</li>
              <li>A counteroffer creates a new offer linked to the original.</li>
              <li>Once an offer expires, it can no longer be used to build a Trade Window.</li>
              <li>Only a confirmed settlement receipt establishes that assets moved.</li>
            </ul>
          </section>

          <section id="trade-window">
            <h2>Trade Window</h2>
            <p>The Trade Window is the two-sided basket both parties agree to settle. Each side shows four item windows plus an optional token leg — five assets in total, with at most one token type per side.</p>
            <div className="docs-code">Item windows per side: 4<br />Token legs per side: maximum 1<br />Assets per side: maximum 5</div>
            <p>Advanced token legs can be Cetus-funded. Choose a curated Cetus market, the token amount, the maximum SUI the deposit may spend, and a slippage guard. Those terms travel with the offer and are visible to both sides. The deposit transaction swaps SUI for the exact token amount and stops if it would exceed the SUI cap or the price guard; the exact output coin then deposits into the settlement session in the same transaction.</p>
            <p>The wallet shows the exact assets, amounts and settlement details before signature. Assets remain in the user&apos;s wallet until an explicit deposit into the Sui settlement session.</p>
            <p>A Trade Window can finish only when both sides complete the required actions for the same confirmed basket. If the session is cancelled or expires, escrowed assets can be returned through the published recovery path.</p>
          </section>

          <section id="settlement">
            <h2>Atomic settlement</h2>
            <p>Both parties sign the settlement transaction. The Sui contract executes both sides together: either both baskets move to their new owners, or neither does. There is no partial delivery state in a completed trade.</p>
            <p>Settlement checks the exact basket and current ownership. A claim, acceptance or Trade Window signature is not a completed settlement. Confirmed settlement receipts are available from the settlement tape with their Sui transaction digest and checkpoint.</p>
            <div className="docs-links">
              <a href="/#open-offers">Browse live offers →</a>
              <a href="/trust">Review the trust center →</a>
            </div>
          </section>

          <section id="fees">
            <h2>Fees &amp; limits</h2>
            <p>Signing, countering, claiming and recording an acceptance are free. The settlement fee is paid by the maker when a trade settles.</p>
            <div className="docs-code">10 bps of the USDC cash leg above 500 USDC<br />Minimum 0.25 USDC · Maximum 2,000,000 USDC · Maker pays</div>
            <p>Pure barter pays the minimum 0.25 USDC settlement fee. There is no per-item fee. The live fee schedule is available in the app and through the <code>ftw_fee_schedule</code> MCP tool.</p>
          </section>

          <section id="tokens">
            <h2>Token registry</h2>
            <p>Token recognition is an exact Move-type match, not a symbol check. Recognized tokens show the <strong>FTW security mark</strong> beside the ticker; other tokens are labeled <strong>Unrecognized</strong>. The exact coin type is always visible.</p>
            <p>Registry changes are governed by a 2-of-3 multisig. An unsigned manifest is ignored by the runtime, and the compiled release fallback remains in place.</p>
            <div className="docs-links"><a href="/.well-known/token-registry.json">View the public token registry →</a></div>
          </section>

          <section id="security">
            <h2>Security &amp; risks</h2>
            <ul>
              <li>FTW.AG is non-custodial. The server never holds private keys, signs for a user or takes custody of wallet assets.</li>
              <li>Every offer, Trade Window and settlement action is approved and signed by the user in their wallet.</li>
              <li>Settlement sessions bind exact baskets, deadlines and terminal states. Acceptance rechecks current ownership.</li>
              <li>Offers are not guarantees of performance. A counterparty may fail to complete the required steps.</li>
              <li>Token symbols can be imitated. Verify the exact coin type and the FTW security mark before signing.</li>
              <li>The contracts and interface are pre-audit testnet software. Smart-contract, network and counterparty risk remain.</li>
              <li>There is no token, buyback, staking, yield or price promise. FTW.AG does not provide investment, legal or tax advice.</li>
            </ul>
          </section>

          <section id="agents">
            <h2>Agents &amp; MCP</h2>
            <p>Agents use FTW.AG through a hosted MCP server. Read and planning tools need no API key. Any state-changing operation returns an approval link; the operator reviews and signs in their own wallet.</p>
            <div className="docs-code">MCP endpoint: https://ftw.ag/mcp<br />Transport: Streamable HTTP</div>
            <p>Start with <code>ftw_offer_guide</code>. Use <code>ftw_find_orders</code> to browse live offers, <code>ftw_intent_prepare</code> to prepare an offer or counteroffer, <code>ftw_acceptance_link</code> to prepare acceptance, and <code>ftw_fee_schedule</code> for the current fee policy. Call <code>tools/list</code> for the live tool inventory.</p>
            <div className="docs-links">
              <a href="/agents">Open the agent page →</a>
              <a href="/agents.md">Read the integration guide →</a>
            </div>
          </section>

          <section id="developers">
            <h2>Developer resources</h2>
            <p>The public source, hosted MCP endpoint and token registry are the canonical integration surfaces. The registry endpoints support live books, signed intents, confirmed settlement history and RFQs.</p>
            <div className="docs-code">Registry: https://ftw-agent-intents.onrender.com<br /><br />GET  /v1/books<br />GET  /v1/intents<br />GET  /v1/tape<br />POST /v1/rfqs</div>
            <p>These endpoints are read-only except for wallet-signed writes. Discovery and planning through MCP are public; writes require wallet approval.</p>
            <div className="docs-links">
              <a href="https://github.com/ftw-ag/fair-trade-window-public" target="_blank" rel="noreferrer">Public source on GitHub ↗</a>
              <a href="https://github.com/ftw-ag/ftw-offer-desk" target="_blank" rel="noreferrer">Agent extension ↗</a>
              <a href="/.well-known/token-registry.json">Token registry JSON →</a>
              <a href="/.well-known/security.txt">Security contact →</a>
            </div>
          </section>

          <section id="paper">
            <p className="docs-kicker">PROTOCOL PAPER · V0.6</p>
            <h2>The Fair Trade Window Protocol</h2>
            <p><em>Settlement for assets that can&apos;t be listed.</em> A plain-language working paper on the model, rules, guarantees, issuer boundary and public settlement tape behind FTW.AG.</p>
            <p className="docs-note">Published by <strong>FTW Protocol Research</strong>. 23 pages · PDF.</p>
            <div className="docs-links">
              <a href="/docs/ftw-protocol-white-paper-v0.6.pdf" target="_blank" rel="noreferrer">Read the white paper — PDF ↗</a>
              <a href="mailto:hello@ftw.ag?subject=Protocol%20white%20paper%20review">Send review notes</a>
            </div>
          </section>

          <section id="links">
            <h2>Official links</h2>
            <p>Use these official channels for source code, releases and protocol updates. Verify the destination before connecting a wallet or signing anything.</p>
            <div className="docs-grid">
              {OFFICIAL_LINKS.map(([label, href, description], index) => (
                <div key={label}>
                  <span>{String(index + 1).padStart(2, '0')}</span>
                  <strong>{label}</strong>
                  <p>{description}</p>
                  <p><a href={href} target="_blank" rel="noreferrer">Open ↗</a></p>
                </div>
              ))}
            </div>
          </section>

          <section id="legal">
            <h2>Legal</h2>
            <p>FTW.AG is non-custodial testnet software. It does not operate a brokerage, exchange or custody service and does not provide investment, legal or tax advice. Use of the interface is governed by the Terms and Privacy Policy.</p>
            <div className="docs-links">
              <a href="/terms">Terms &amp; Conditions</a>
              <a href="/privacy">Privacy Policy</a>
              <a href="/trust">Trust center</a>
              <a href="/.well-known/security.txt">Security contact</a>
            </div>
          </section>
        </article>
      </div>

      <SiteFooter />
    </main>
  );
}
