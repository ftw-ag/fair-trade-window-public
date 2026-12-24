import { useEffect, useId, useRef, useState } from 'react';
import { copyText } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import { shortAddress } from '../lib/sui';

/**
 * A compact participant address. Tapping it opens the complete 0x value and
 * offers a copy action; hovering also shows the full address as a tooltip.
 */
export default function AddressChip({ address, className = '' }: { address: string; className?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const popId = useId();
  const holder = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (!holder.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  return (
    <span ref={holder} className={`address-chip${className ? ` ${className}` : ''}`}>
      <button
        type="button"
        className="address-chip-toggle mono"
        aria-label={`View or copy address ${shortAddress(address)}`}
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        title={address}
        onClick={() => setOpen((value) => !value)}
      >
        {shortAddress(address)}
        <svg className="address-chip-icon" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="5" y="5" width="8" height="8" rx="1.5" />
          <path d="M11 3.5H3.5a1 1 0 0 0-1 1V11" />
        </svg>
      </button>
      {open && (
        <span className="address-chip-pop" id={popId} role="group" aria-label="Full address">
          <span className="address-chip-full mono">{address}</span>
          <button
            type="button"
            className="address-chip-copy"
            onClick={() => { void copyText(address).then(() => setOpen(false)).catch(() => {}); }}
          >
            {t('common.copy')}
          </button>
        </span>
      )}
    </span>
  );
}
