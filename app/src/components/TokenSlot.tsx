import type { TradeItem } from '../lib/types';
import { useI18n } from '../lib/i18n';
import { tokenVerification, useTokenRecognition } from '../lib/verifiedTokens';
import TokenIcon from './TokenIcon';
import TokenInspectModal from './TokenInspectModal';
import TokenVerificationBadge from './TokenVerificationBadge';
import { useState } from 'react';

type Props = {
  items: TradeItem[];
  editable: boolean;
  flash?: 'added' | 'removed' | 'changed';
  onAdd?: () => void;
  onRemove?: (item: TradeItem) => void;
  onQuickAdjust?: (delta: number) => void;
};

export default function TokenSlot({ items, editable, flash, onAdd, onRemove, onQuickAdjust }: Props) {
  const { t } = useI18n();
  useTokenRecognition();
  const [inspectOpen, setInspectOpen] = useState(false);
  const token = items.find((item) => item.coin);
  const innerType = token?.type.match(/Coin<(.+)>/)?.[1] ?? token?.type ?? '';
  const verification = token ? tokenVerification(innerType) : null;
  return (
    <div className={`token-slot${flash ? ` flash-${flash}` : ''}`}>
      <span className="token-label">{t('room.token')}</span>
      {token ? (
        <>
          <span className="row token-row">
            <TokenIcon symbol={(token.name.split(' ').pop() || 'TOKEN').toUpperCase()} verified={verification?.verified ?? false} />
            <span className="mono token-amount">{token.name}</span>
            {verification && <TokenVerificationBadge verification={verification} />}
            {editable && onRemove && (
              <button className="btn ghost small" onClick={() => onRemove(token)}>Remove</button>
            )}
          </span>
          <button type="button" className="btn ghost small token-inspect-trigger" onClick={() => setInspectOpen(true)}>Check token</button>

          {editable && onQuickAdjust && (
            <div className="token-quick">
              {[-10, -5, -1, 1, 5, 10].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  className="btn ghost small token-step"
                  onClick={() => onQuickAdjust(delta)}
                  disabled={!editable}
                  aria-label={`${delta > 0 ? 'Add' : 'Subtract'} ${Math.abs(delta)} ${token.name.split(' ')[1] ?? ''}`}
                >
                  {delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`}
                </button>
              ))}
            </div>
          )}
          {inspectOpen && <TokenInspectModal token={{ type: token.type, symbol: (token.name.split(' ').pop() || 'TOKEN').toUpperCase(), name: token.name, decimals: token.coin?.decimals, amount: token.name }} onClose={() => setInspectOpen(false)} />}
        </>
      ) : editable && onAdd ? (
        <>
          <span className="hint">{t('room.noTokenSelected')}</span>
          <button className="btn ghost small" onClick={onAdd}>{t('room.chooseToken')}</button>
        </>
      ) : (
        <span className="hint">{t('room.noToken')}</span>
      )}
    </div>
  );
}
