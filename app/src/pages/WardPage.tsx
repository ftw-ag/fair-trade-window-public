import './docs.css';
import './ward.css';

type Seal = {
  numeral: string;
  name: string;
  body: string;
  source: string;
};

const SEALS: Seal[] = [
  {
    numeral: 'I',
    name: 'The Name',
    body: 'A wallet signs the transaction; that signer becomes the maker. The counterparty is named at creation, and every deposit or withdrawal resolves to this address pair.',
    source: 'create_session · side_of · transaction sender',
  },
  {
    numeral: 'II',
    name: 'The Basket',
    body: 'Both sides commit exact object IDs, Move types and amounts: one to nine entries per basket. The expected basket is stored at creation, and duplicates are rejected across both sides.',
    source: 'build_expected · assert_unique · assert_no_cross_overlap',
  },
  {
    numeral: 'III',
    name: 'The Price',
    body: 'The contract quotes the fee from the live FeePolicy and the actual cash and item counts. The fee payer, amount and recipient are fixed with the session.',
    source: 'fees::quote · fee_amount · fee_payer',
  },
  {
    numeral: 'IV',
    name: 'The Twin Keys',
    body: 'Readiness belongs to each side. Both must declare ready after their basket is complete; the session then locks. Each new deposit or withdrawal resets that side’s readiness.',
    source: 'set_ready · a_ready · b_ready',
  },
  {
    numeral: 'V',
    name: 'The Passing Ticket',
    body: 'begin_swap creates a SettlementTicket. The ticket carries no copy, store, drop or key ability; delivery decrements a count and settle consumes the ticket by value.',
    source: 'SettlementTicket · consume_ticket · settle',
  },
  {
    numeral: 'VI',
    name: 'The Together Step',
    body: 'settle completes only when both remaining counts are zero and both offer lists are empty. The delivery calls and settle share one Sui programmable transaction block: all commit, or all revert.',
    source: 'settle · programmable transaction block',
  },
  {
    numeral: 'VII',
    name: 'The Return Door',
    body: 'Either participant can cancel an open session. A locked session requires both approvals. After the deadline any caller can expire it; each owner withdraws its own deposit.',
    source: 'cancel · approve_cancel · expire · withdraw',
  },
  {
    numeral: 'VIII',
    name: 'The Clock',
    body: 'Time-to-live is positive and at most seven days. Every deadline check reads Sui’s Clock; expiry is permissionless once the deadline passes.',
    source: 'MAX_TTL_MS · assert_ttl · expire',
  },
  {
    numeral: 'IX',
    name: 'The Record',
    body: 'settle mints two TradeReceipts. Each binds the session, role, counterparty, item counts and settlement time to its owner. The receipt is evidence; legal title and venue admission belong to the institution behind the asset.',
    source: 'TradeReceipt · settle',
  },
];

const OUTER = [
  {
    name: 'The Room',
    body: 'The room server moves offers and presence. Wallets keep keys, the session holds deposits, and signatures authorize every action.',
  },
  {
    name: 'The Gate',
    body: 'Fee and configuration changes travel through timelocks. The settlement-v3 candidate places upgrades behind a 48-hour delay and an additive-only policy.',
  },
  {
    name: 'The Issuer',
    body: 'A ticket or membership is only as real as the issuer’s acceptance. The protocol moves the credential object; the issuer’s ledger holds the admission decision.',
  },
  {
    name: 'The Evidence',
    body: 'Testnet only. The external Move audit, live rehearsal and key ceremony remain the formal proof gates. This page is a symbol, not an audit.',
  },
];

const NODES = SEALS.map((_, index) => {
  const angle = -Math.PI / 2 + (index * Math.PI * 2) / SEALS.length;
  return {
    x: 320 + 228 * Math.cos(angle),
    y: 320 + 228 * Math.sin(angle),
  };
});

function WardSigil() {
  return (
    <figure className="ward-figure">
      <svg className="ward-sigil" viewBox="0 0 640 640" role="img" aria-labelledby="ward-sigil-title ward-sigil-desc">
        <title id="ward-sigil-title">The Nine-Seal Ward</title>
        <desc id="ward-sigil-desc">A circular ward: nine numbered seals orbit a central window within a geometric shield.</desc>
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <circle className="ward-ring ward-ring-outer" cx="320" cy="320" r="304" />
          <g className="ward-orbit">
            <circle className="ward-orbit-line" cx="320" cy="320" r="283" />
          </g>
          <circle className="ward-ring ward-ring-inner" cx="320" cy="320" r="167" />
          <path className="ward-shield" d="M320 54 L506 116 L546 318 L494 492 L320 594 L146 492 L94 318 L134 116 Z" />
          <path className="ward-window" d="M258 372 V280 A62 62 0 0 1 382 280 V372 Z" />
          <path className="ward-window-line" d="M320 222 V372" />
          <circle className="ward-eye" cx="320" cy="287" r="13" />
          <path className="ward-axis" d="M320 54 V144 M320 496 V594 M94 318 H152 M488 318 H546" />
          <g className="ward-core">
            <circle className="ward-core-ring" cx="320" cy="448" r="13" />
            <path className="ward-core-line" d="M282 448 H306 M334 448 H358" />
          </g>
        </g>
        <g>
          {NODES.map((node, index) => (
            <g key={index} className="ward-node">
              <circle cx={node.x} cy={node.y} r="24" />
              <text x={node.x} y={node.y + 5} textAnchor="middle">{index + 1}</text>
            </g>
          ))}
        </g>
      </svg>
      <figcaption>
        <span>Fig. W1</span> The Nine-Seal Ward — one symbol for nine enforcement points.
      </figcaption>
    </figure>
  );
}

export default function WardPage() {
  return (
    <main className="docs-page ward-page">
      <a className="skip-link" href="#ward-main">Skip to content</a>
      <header className="docs-header">
        <a className="docs-brand" href="/">FTW<span>.AG</span><small>WARD</small></a>
        <nav className="docs-tabs" aria-label="Ward navigation">
          <a href="/docs">Documentation</a>
          <a href="/trust">Trust center</a>
          <a className="on" href="/ward">The Ward</a>
        </nav>
      </header>

      <article className="ward-content" id="ward-main">
        <header className="ward-hero">
          <div className="ward-hero-copy">
            <p className="ward-kicker">The Ward · Protocol guardian layer</p>
            <h1 className="ward-title">A shield<br />made of <em>constraints.</em></h1>
            <p className="ward-lede">Nine seals stand around the window. Each one is a promise the contract enforces: who may enter, what is bound, when it passes, and how every owner returns.</p>
            <p className="ward-status">Testnet · Pre-audit · settlement-v3 candidate</p>
          </div>
          <WardSigil />
        </header>

        <section className="ward-invocation" aria-labelledby="invocation-title">
          <p className="ward-kicker">The Invocation of the Window</p>
          <h2 id="invocation-title">Drawn in seven lines</h2>
          <blockquote>
            <p>Name the two hands.<br />
              Bind one basket.<br />
              Turn both keys.<br />
              Pass the ticket once.<br />
              Move both gifts together.<br />
              Let the deadline open the return.<br />
              Keep the receipt.</p>
          </blockquote>
          <p className="ward-small">The invocation is read, not executed. Its sentences map to the nine seals below.</p>
        </section>

        <section className="ward-section" id="seals" aria-labelledby="seals-title">
          <p className="ward-kicker">The Nine Seals</p>
          <h2 id="seals-title">How the shield is drawn</h2>
          <p className="ward-section-lede">Every seal is a rule from the protocol, not a promise about the world beyond it. The code is the ward; these names make the ward legible.</p>
          <div className="ward-seals">
            {SEALS.map((seal) => (
              <article key={seal.numeral} className="ward-seal">
                <div className="ward-seal-top">
                  <span className="ward-seal-numeral">{seal.numeral}</span>
                  <span className="ward-seal-mark" aria-hidden="true">✦</span>
                </div>
                <h3>{seal.name}</h3>
                <p>{seal.body}</p>
                <code>{seal.source}</code>
              </article>
            ))}
          </div>
        </section>

        <section className="ward-section" id="outer-wards" aria-labelledby="outer-title">
          <p className="ward-kicker">The Outer Ward</p>
          <h2 id="outer-title">Where the circle meets the world</h2>
          <div className="ward-outer-grid">
            {OUTER.map((ward) => (
              <article key={ward.name} className="ward-outer">
                <h3>{ward.name}</h3>
                <p>{ward.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="ward-honest" aria-labelledby="honest-title">
          <div>
            <p className="ward-kicker">The Honest Edge</p>
            <h2 id="honest-title">Proof is the strongest ward.</h2>
          </div>
          <div>
            <p>The Ward is a symbolic interface and a memory aid. It does not change luck, invoke spirits, or stand in for the independent audit. Its practical work is to make FTW’s real guarantees easy to see, test and improve.</p>
            <p>An issuer’s acceptance sits beyond the circle; an audit sits ahead of it. Both are named here so the visitor knows exactly which protection they have.</p>
          </div>
        </section>

        <section className="ward-check">
          <div>
            <p className="ward-kicker">Ward check</p>
            <h2>Read the seals back from the source</h2>
            <p>A small local check confirms that the invariants named above are still present in the settlement-v3 source. It is a smoke test, not a security proof.</p>
          </div>
          <div>
            <pre><code>node scripts/security/ward-check.mjs</code></pre>
            <div className="docs-links">
              <a href="/docs">Read the docs →</a>
              <a href="/trust">Read the trust model →</a>
            </div>
          </div>
        </section>
      </article>
    </main>
  );
}
