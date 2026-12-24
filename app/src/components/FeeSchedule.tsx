import { useRef } from 'react';
import { useDialogA11y } from '../lib/useDialogA11y';
import { useI18n } from '../lib/i18n';

const EXAMPLES = [
  ['$100', '$0.25'],
  ['$500', '$0.25'],
  ['$1,000', '$0.75'],
  ['$5,000', '$4.75'],
  ['$12,500', '$12.25'],
  ['$25,000', '$24.75'],
  ['$100,000', '$99.75'],
  ['$1,000,000', '$999.75'],
];

export default function FeeSchedule({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogA11y(dialogRef, onClose);
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={t('fees.scheduleTitle')} className="modal fee-guide" onClick={(event) => event.stopPropagation()}>
        <button className="modal-close" data-autofocus onClick={onClose} aria-label={t('fees.close')}>×</button>
        <p className="eyebrow">{t('fees.protocol')}</p>
        <h2>{t('fees.scheduleTitle')}</h2>
        <p className="hint">{t('fees.scheduleIntro')}</p>
        <p className="hint">{t('fees.formulaValue')}</p>

        <div className="fee-schedule-table">
          <div><span>{t('fees.rate')}</span><strong>10 bps (0.10%)</strong></div>
          <div><span>{t('fees.minimum')}</span><strong>0.25 USDC</strong></div>
          <div><span>{t('fees.cap')}</span><strong>2,000,000 USDC</strong></div>
          <div><span>{t('fees.perItem')}</span><strong>0</strong></div>
          <div><span>{t('fees.payer')}</span><strong>{t('fees.payerValue')}</strong></div>
        </div>

        <div className="fee-guide-example">
          <b>{t('fees.examples')}</b>
          <div className="fee-schedule-examples">
            {EXAMPLES.map(([cash, fee]) => (
              <div key={cash}><span>{cash}</span><strong>{fee}</strong></div>
            ))}
          </div>
        </div>

        <p className="hint">{t('fees.formulaValue')}</p>
        <p className="hint mono">{t('fees.policy')}: 0xfef9a0ec19df5817908f0e5ecd53832db7eeced876d50c5eb149dd98511b6712</p>
      </div>
    </div>
  );
}
