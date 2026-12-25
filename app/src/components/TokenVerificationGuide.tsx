import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDialogA11y } from '../lib/useDialogA11y';
import type { TokenVerification } from '../lib/verifiedTokens';

export default function TokenVerificationGuide({ verification, onClose }: { verification: TokenVerification; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogA11y(dialogRef, onClose);
  const [sealZoomed, setSealZoomed] = useState(false);

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="We verified this token"
        className={`modal fee-guide token-verification-guide${sealZoomed ? ' is-seal-zoomed' : ''}`}
        onClick={(event) => event.stopPropagation()}
      >
        <button className="modal-close" data-autofocus onClick={onClose} aria-label="Close token verification guide">×</button>
        <div className="token-verification-guide-head">
          <button
            type="button"
            className="token-verification-guide-seal-button"
            aria-label={sealZoomed ? 'Show verification seal at normal size' : 'Inspect verification seal up close'}
            aria-expanded={sealZoomed}
            title={sealZoomed ? 'Show seal at normal size' : 'Inspect seal'}
            onClick={() => setSealZoomed((value) => !value)}
          >
            <img
              className="token-verification-guide-seal"
              src={sealZoomed
                ? '/brand/ftw-recognized-seal-large.png?v=20261225-security-mark'
                : '/brand/ftw-recognized-seal.png?v=20261225-security-mark'}
              alt=""
              width={sealZoomed ? 512 : 56}
              height={sealZoomed ? 512 : 56}
            />
            {!sealZoomed && (
              <span className="token-verification-guide-zoom-mark" aria-hidden="true">
                <svg viewBox="0 0 16 16" fill="none">
                  <circle cx="7" cy="7" r="4.25" stroke="currentColor" strokeWidth="1.4" />
                  <path d="m10.2 10.2 3 3M7 5v4M5 7h4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
              </span>
            )}
          </button>
          <div>
            <p className="eyebrow">FTW TOKEN REGISTRY</p>
            <h2>We verified this token.</h2>
          </div>
        </div>
        <p className="hint">We matched its exact coin type, issuer, metadata, and contract to FTW’s published token registry.</p>

        {verification.canonicalType && (
          <div className="token-verification-match">
            <span>Exact type matched</span>
            <code>{verification.canonicalType}</code>
          </div>
        )}

        <p className="token-verification-caveat">Identity verified — not a safety guarantee. Price, liquidity and issuer controls still need your own review.</p>

        <div className="token-verification-links">
          <a href="/docs#tokens">How token recognition works →</a>
        </div>
      </div>
    </div>,
    document.body,
  );
}
