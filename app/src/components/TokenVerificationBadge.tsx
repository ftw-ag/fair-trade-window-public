import { useState } from 'react';
import type { TokenVerification } from '../lib/verifiedTokens';
import TokenVerificationGuide from './TokenVerificationGuide';

export default function TokenVerificationBadge({ verification, className = '' }: { verification: TokenVerification; className?: string }) {
  const [open, setOpen] = useState(false);
  const label = verification.verified
    ? 'Exact coin type is on the published FTW token registry.'
    : 'This exact coin type is not on the published FTW token registry.';

  if (!verification.verified) {
    return (
      <span className={`token-verification unverified${className ? ` ${className}` : ''}`} title={label}>
        {verification.label}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        className={`token-verification verified token-verification-trigger${className ? ` ${className}` : ''}`}
        aria-label="FTW recognized token. View verification details."
        aria-haspopup="dialog"
        aria-expanded={open}
        title={label}
        onClick={() => setOpen(true)}
      >
        <img className="token-verification-seal" src="/brand/ftw-recognized-seal.png?v=20261225-security-mark" alt="" width={20} height={20} />
      </button>
      {open && <TokenVerificationGuide verification={verification} onClose={() => setOpen(false)} />}
    </>
  );
}
