import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { copyText } from '../lib/clipboard';
import { useDialogA11y } from '../lib/useDialogA11y';
import { tokenVerification, useTokenRecognition } from '../lib/verifiedTokens';
import TokenIcon from './TokenIcon';
import TokenVerificationBadge from './TokenVerificationBadge';

export type TokenInspectData = {
  type: string;
  symbol: string;
  name: string;
  decimals?: number;
  amount?: string;
  currencyId?: string;
  usd?: string;
};

export default function TokenInspectModal({ token, onClose }: { token: TokenInspectData; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useTokenRecognition();
  useDialogA11y(ref, onClose);
  const inner = token.type.match(/Coin<(.+)>/)?.[1] ?? token.type;
  const verification = tokenVerification(inner);

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={`${token.symbol} token details`} className="modal token-inspect-modal" onClick={(event) => event.stopPropagation()}>
        <button className="modal-close" data-autofocus onClick={onClose} aria-label="Close token details">×</button>
        <div className="token-inspect-title">
          <TokenIcon symbol={token.symbol} verified={verification.verified} />
          <div><p className="eyebrow">TOKEN CHECK</p><h2>{token.symbol}</h2><p>{token.name}</p></div>
          <TokenVerificationBadge verification={verification} />
        </div>
        <div className="token-detail-grid">
          <div className="wide"><span>Full coin type</span><code>{token.type}</code></div>
          <div><span>Amount</span><strong>{token.amount || token.name || '—'}</strong></div>
          <div><span>Decimals</span><strong>{token.decimals ?? '—'}</strong></div>
          <div><span>Currency ID</span><code>{token.currencyId || '—'}</code></div>
          <div><span>Status</span><strong className={verification.verified ? 'ok' : 'warn'}>{verification.label}</strong></div>
        </div>
        {!verification.verified && <div className="token-inspect-warning"><strong>Unrecognized token</strong><p>Any wallet can deploy a coin with this symbol. Recognition means the exact Move type is on the published FTW registry; it is not a safety guarantee. Check the full type before signing.</p></div>}
        <div className="token-inspect-actions">
          <button type="button" className="btn secondary small" onClick={() => copyText(token.type).catch(() => {})}>Copy coin type</button>
          <button type="button" className="btn ghost small" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>,
    document.querySelector('.app') ?? document.body,
  );
}
