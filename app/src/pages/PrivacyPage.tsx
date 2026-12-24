const CONTACT = 'hello@ftw.ag';

export default function PrivacyPage() {
  return (
    <main className="legal-page">
      <header className="legal-head">
        <a className="legal-brand" href="/">FTW<span>.AG</span><small>Fair Trade Window</small></a>
        <a className="legal-back" href="/">← Back to FTW.AG</a>
      </header>
      <article className="legal-body">
        <p className="eyebrow">PRIVACY · TESTNET</p>
        <h1>Privacy Policy</h1>
        <p className="legal-meta">Last updated: 24 December 2026 · Contact: <a href={`mailto:${CONTACT}`}>{CONTACT}</a></p>
        <p className="legal-lede">FTW.AG is a non-custodial interface for signed offers and atomic settlement on Sui. We do not take custody of your assets. This policy explains the data the interface and registry process.</p>

        <h2>1. Data we process</h2>
        <ul>
          <li><strong>Wallet and public-chain data:</strong> wallet address, public key, signed messages, transactions, object IDs, balances and settlement receipts. Blockchain data is public and permanent.</li>
          <li><strong>Offer data:</strong> what you offer, what you ask for, expiry, privacy setting, signatures, claims and acceptance records.</li>
          <li><strong>Room and message data:</strong> messages, room membership and attachment metadata needed to operate a trade room.</li>
          <li><strong>Technical data:</strong> IP address, user agent, timestamps, error logs, rate-limit counters and security events.</li>
          <li><strong>Local device data:</strong> test-wallet secrets, locale, consent choice, UI preferences and, if you allow analytics, a random analytics ID stored in your browser. Test-wallet secrets stay on your device and are testnet-only.</li>
          <li><strong>Push data:</strong> if you enable notifications, a browser push subscription and wallet address.</li>
          <li><strong>Analytics:</strong> only if you accept analytics, we use Vercel Analytics for aggregate page usage and our own first-party event log for the testnet funnel: page view, wallet connected, room created or joined, and trade settled. The first-party log uses a random browser analytics ID and a coarse page label; it does not include your wallet address, message content, IP address or query string. We do not use analytics to identify you or sell your data.</li>
        </ul>

        <h2>2. Google Sign-In and zkLogin</h2>
        <p>When you choose <strong>Continue with Google</strong>, Google provides an OpenID Connect ID token containing a stable Google subject identifier, your email address, name and profile picture. Enoki processes that token to create a zkLogin salt and proof, and returns a Sui address and signing session to FTW. FTW does not receive your Google password.</p>
        <p>We use Google sign-in data only to authenticate you, create and recover your Sui address, display your account, prevent abuse and secure the service. We do not sell Google user data, use it for advertising, or use it to train generalized AI models. Our use and transfer to any other app of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
        <p>You can revoke FTW&apos;s Google access at <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">Google Account permissions</a>. Revoking access does not delete on-chain records.</p>

        <h2>3. Why we process it</h2>
        <ul>
          <li>To create, sign, publish, match and settle offers.</li>
          <li>To operate rooms, notifications and support.</li>
          <li>To prevent abuse, fraud, spam and rate-limit violations.</li>
          <li>To maintain security, debug failures and improve the interface.</li>
          <li>To comply with applicable law and lawful requests.</li>
        </ul>

        <h2>4. What is public</h2>
        <p>Wallet addresses, signed offers, claims, acceptances and settled transactions may be visible on Sui and through the FTW offer index. Do not include private information in an offer, message, item name or image.</p>

        <h2>5. Sharing and processors</h2>
        <p>We use service providers for hosting, content delivery, storage, RPC access and notifications. Current categories include Vercel (frontend/CDN/analytics), Render (registry and room services), Sui RPC providers, Walrus storage for social card images, and browser push services. We do not sell personal data. We may disclose data when required by law or to protect the service and its users.</p>

        <h2>6. Retention</h2>
        <p>Offer, claim, acceptance, receipt and audit records may be retained while needed to operate the service and demonstrate settlement. Chat and room data is retained for a limited operational period. Logs and rate-limit data are retained for security and abuse prevention. Blockchain data cannot be deleted by us.</p>

        <h2>7. Your choices and rights</h2>
        <p>You can decline analytics without losing core functionality. You can disconnect your wallet, clear local browser storage, disable push notifications and request access, correction or deletion of off-chain data by contacting <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. Rights vary by jurisdiction. We may need to verify a request.</p>

        <h2>8. Security</h2>
        <p>We use signed messages, ownership checks, rate limits and access controls. No system is perfectly secure. You are responsible for your wallet, keys, device and the accuracy of the offers you sign.</p>

        <h2>9. Children and international use</h2>
        <p>The service is not directed to children under 18. FTW.AG is testnet software. Access may be restricted in jurisdictions where the service cannot lawfully operate.</p>

        <h2>10. Changes</h2>
        <p>We may update this policy as the service moves from testnet to production. Material changes will be posted on this page with a new date.</p>

        <h2>11. Contact</h2>
        <p>Privacy and support: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. Security reports: <a href="/.well-known/security.txt">security.txt</a>.</p>
      </article>
    </main>
  );
}
