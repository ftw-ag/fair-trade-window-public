const CONTACT = 'hello@ftw.ag';

export default function TermsPage() {
  return (
    <main className="legal-page">
      <header className="legal-head">
        <a className="legal-brand" href="/">FTW<span>.AG</span><small>Fair Trade Window</small></a>
        <a className="legal-back" href="/">← Back to FTW.AG</a>
      </header>
      <article className="legal-body">
        <p className="eyebrow">TERMS · TESTNET</p>
        <h1>Terms &amp; Conditions</h1>
        <p className="legal-meta">Last updated: 10 December 2026 · Contact: <a href={`mailto:${CONTACT}`}>{CONTACT}</a></p>
        <p className="legal-lede">These terms govern your use of the FTW.AG interface. FTW.AG is non-custodial software; it does not hold your assets or act as your broker, dealer, exchange, fiduciary or legal representative.</p>

        <h2>1. Eligibility</h2>
        <p>You must be at least 18 and legally able to enter into these terms. You may not use the service if you are subject to sanctions or if applicable law prohibits you from using it. Access may be geo-restricted or denied.</p>

        <h2>2. Testnet and risk</h2>
        <p>The current service is testnet software. Assets may have no value, may be reset, and may be lost through bugs, wallet errors, expired sessions or network failure. Do not use real funds or assets you cannot afford to lose. You are responsible for verifying the network and the assets before signing.</p>

        <h2>3. Google sign-in and zkLogin</h2>
        <p>You may sign in with Google through Enoki. Google and Enoki are third-party identity services; their terms and privacy policies apply to their portions of the flow. We receive a Google identifier, email, name and profile picture to create and recover your Sui address. FTW does not receive your Google password.</p>
        <p>There is no seed phrase. Your Sui address is derived from your Google login and the Enoki app salt. Using the same Google account and app restores the same address. If you lose access to that Google account, you may lose access to the wallet and its assets. You are responsible for securing your Google account.</p>

        <h2>4. Non-custodial settlement</h2>
        <p>Offers are signed messages. Assets remain in your wallet until you approve a settlement transaction. FTW.AG does not take custody; the Sui network executes settlement. A signed offer is not a guarantee that a counterparty will perform until settlement is final.</p>

        <h2>5. Offers, acceptance and rooms</h2>
        <p>You are responsible for the terms you publish, the counterparty you accept and the assets you deposit. Rooms are two-party execution spaces. Do not share private information in an offer or room. We may close, pause or restrict rooms for security, abuse or legal reasons.</p>

        <h2>6. Fees</h2>
        <p>The live settlement policy is published in the fee schedule. The current testnet default is 0.25 USDC plus 10 bps of the USDC cash leg above 500 USDC, capped at 2,000,000 USDC, paid by the maker. Fees may change through the published governance process. Signing an offer is free.</p>

        <h2>7. Prohibited conduct</h2>
        <ul>
          <li>Fraud, theft, money laundering, sanctions evasion or terrorist financing.</li>
          <li>Offering assets you do not own, or misrepresenting an asset, collection or authority.</li>
          <li>Abuse, spam, scraping, denial-of-service or attempts to bypass rate limits or access controls.</li>
          <li>Uploading unlawful, deceptive or infringing content.</li>
          <li>Using the service where it is prohibited by law.</li>
        </ul>

        <h2>8. No advice or warranty</h2>
        <p>The service is provided “as is” and “as available.” We do not provide financial, legal, tax or investment advice. We do not warrant uninterrupted operation, price accuracy, counterparty performance or fitness for a particular purpose, to the extent permitted by law.</p>

        <h2>9. Limitation of liability</h2>
        <p>To the maximum extent permitted by law, FTW.AG and its contributors are not liable for indirect, incidental, special, consequential or punitive losses, lost profits, lost assets or blockchain failures arising from your use of the service. Nothing in these terms excludes liability that cannot lawfully be excluded.</p>

        <h2>10. Changes and termination</h2>
        <p>We may update these terms, the interface, supported networks or access rules. Continued use after an update means you accept the updated terms. We may suspend access for security, legal or operational reasons.</p>

        <h2>11. Governing terms</h2>
        <p>The legal entity operating the production service and its governing law will be published here before mainnet. Until then, these terms describe the testnet interface and are subject to counsel review.</p>

        <h2>12. Contact</h2>
        <p>Questions: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. Security reports: <a href="/.well-known/security.txt">security.txt</a>.</p>
      </article>
    </main>
  );
}
