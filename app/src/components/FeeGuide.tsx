import { useRef } from 'react';
import type { FeePolicyView } from '../lib/fees';
import { useDialogA11y } from '../lib/useDialogA11y';
import { useI18n } from '../lib/i18n';

function usdc(value: bigint): string {
  return (Number(value) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 4 });
}

export default function FeeGuide({
  open,
  onClose,
  policy,
}: {
  open: boolean;
  onClose: () => void;
  policy: FeePolicyView | null;
}) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogA11y(dialogRef, onClose);
  if (!open) return null;
  const cash = policy?.default;
  const barter = policy?.overrides?.barter ?? cash;
  const slab = policy?.overrides?.slab ?? cash;
  const sns = policy?.overrides?.sns ?? cash;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={t('fees.title')} className="modal fee-guide" onClick={(event) => event.stopPropagation()}>
        <button className="modal-close" data-autofocus onClick={onClose} aria-label="Close fee guide">×</button>
        <p className="eyebrow">Protocol fee</p>
        <h2>{t('fees.title')}</h2>
        <p className="hint">{t('fees.intro')}</p>

        <div className="fee-guide-row">
          <span>{t('fees.cashSale')}</span>
          <strong>
            {cash ? `${cash.cashBps / 100}% + ${usdc(cash.perItem)} USDC/item` : '—'}
          </strong>
        </div>
        <div className="fee-guide-row">
          <span>{t('fees.cashMinimum')}</span>
          <strong>{cash ? `${usdc(cash.minFee)} USDC total` : '—'}</strong>
        </div>
        <div className="fee-guide-row">
          <span>{t('fees.barterMinimum')}</span>
          <strong>{barter ? `${usdc(barter.minFee)} USDC total` : '—'}</strong>
        </div>
        <div className="fee-guide-row">
          <span>{t('fees.slab')}</span>
          <strong>{slab ? `${usdc(slab.minFee)} USDC total + ${usdc(slab.perItem)}/item` : '—'}</strong>
        </div>
        <div className="fee-guide-row">
          <span>{t('fees.suins')}</span>
          <strong>{sns ? `${usdc(sns.minFee)} USDC total + ${usdc(sns.perItem)}/item` : '—'}</strong>
        </div>

        <div className="fee-guide-example">
          <b>{t('fees.examples')}</b>
          <p className="hint">
            {t('fees.example1', { fee: cash ? usdc(cash.minFee) : '—' })}
            <br />
            {t('fees.example2', { fee: barter ? usdc(barter.minFee) : '—' })}
            <br />
            {t('fees.example3', { cap: cash ? usdc(cash.maxFee) : '—' })}
          </p>
        </div>

        <p className="hint">
          {t('fees.noHidden')}
        </p>
      </div>
    </div>
  );
}
