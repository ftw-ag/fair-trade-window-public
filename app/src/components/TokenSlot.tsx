import type { TradeItem } from '../lib/types';
import { useI18n } from '../lib/i18n';
import { tokenVerification, useTokenRecognition } from '../lib/verifiedTokens';
import TokenIcon from './TokenIcon';
import TokenInspectModal from './TokenInspectModal';
import TokenVerificationBadge from './TokenVerificationBadge';
import { useState } from 'react';

function formatRawAmount(raw: string, decimals: number, digits = 4): string {
  try {
    const value = BigInt(raw);
    const base = 10n ** BigInt(decimals);
    const whole = value / base;
    const fraction = (value % base).toString().padStart(decimals, '0').slice(0, digits).replace(/0+$/, '');
    return `${whole.toLocaleString()}${fraction ? `.${fraction}` : ''}`;
  } catch {
    return raw;
  }
}

type Props = {
  items: TradeItem[];
  editable: boolean;
  flash?: 'added' | 'removed' | 'changed';
  onAdd?: () => void;
  onAdvanced?: () => void;
  onRemove?: (item: TradeItem) => void;
  onQuickAdjust?: (delta: number) => void;
};

export default function TokenSlot({ items, editable, flash, onAdd, onAdvanced, onRemove, onQuickAdjust }: Props) {
  const { t } = useI18n();
  useTokenRecognition();
  const [inspectOpen, setInspectOpen] = useState(false);
  const token = items.find((item) => item.coin);
  const fund = token?.coin?.fund;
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
        {fund && (
          <span className="token-fund">
            Cetus-funded · max {formatRawAmount(fund.maxIn, 9)} SUI in
            {' · '}{(fund.slippageBps / 100).toFixed(2)}% price guard
          </span>
        )}
        <button type="button" className="btn ghost small token-inspect-trigger" onClick={() => setInspectOpen(true)}>Check token</button>
        {editable && onAdvanced && !fund && (
          <button type="button" className="btn ghost small token-advanced" onClick={onAdvanced}>Advanced options</button>
        )}

          {editable && onQuickAdjust && !fund && (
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
          {onAdvanced && (
            <button type="button" className="btn ghost small token-advanced" onClick={onAdvanced}>Advanced options</button>
          )}
        </>
      ) : (
        <span className="hint">{t('room.noToken')}</span>
      )}
    </div>
  );
}
