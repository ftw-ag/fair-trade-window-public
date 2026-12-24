import { useRef } from 'react';
import { collectionDisplay } from '../lib/collections';
import { useDialogA11y } from '../lib/useDialogA11y';
import { formatUsdc, relativeTime, summarizeItemPrice } from '../lib/prices';
import type { Clear } from '../lib/tape';
import type { TradeItem } from '../lib/types';
import { safeImageUrl } from '../lib/safeUrl';

export default function TradePriceCheck({
  mine,
  theirs,
  tape,
  onClose,
  onOpenItem,
}: {
  mine: TradeItem[];
  theirs: TradeItem[];
  tape: Clear[] | null;
  onClose: () => void;
  onOpenItem: (item: TradeItem) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogA11y(dialogRef, onClose);
  const sections = [
    { label: 'Your side', items: mine.filter((item) => !item.coin), tone: 'you' },
    { label: 'Their side', items: theirs.filter((item) => !item.coin), tone: 'them' },
  ];
  const total = [...mine, ...theirs].filter((item) => !item.coin).length;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Price check" className="modal trade-price-check" onClick={(event) => event.stopPropagation()}>
        <button className="modal-close" data-autofocus onClick={onClose} aria-label="Close price check">×</button>
        <p className="eyebrow">Reference prices</p>
        <h2>Price check</h2>
        <p className="hint">
          {total
            ? 'Tap an item to inspect its live clear history. This does not change the offer.'
            : 'Add an item to check its clear history.'}
        </p>

        {sections.map((section) => (
          <section className="price-check-section" key={section.label}>
            <div className="price-check-head">
              <span>{section.label}</span>
              <small>{section.items.length} {section.items.length === 1 ? 'item' : 'items'}</small>
            </div>
            {section.items.length === 0 && <p className="hint">Nothing added.</p>}
            {section.items.map((item) => {
              const price = summarizeItemPrice(item, tape);
              return (
                <button
                  type="button"
                  className={`price-check-row${price ? '' : ' empty'}`}
                  key={item.objectId}
                  disabled={!price}
                  onClick={() => (price ? onOpenItem(item) : undefined)}
                  title={price ? 'Open price history' : 'No clears yet'}
                >
                  {item.image ? (
                    <img referrerPolicy="no-referrer" src={safeImageUrl(item.image)} alt="" />
                  ) : (
                    <span className="price-check-art">{item.name.slice(0, 2)}</span>
                  )}
                  <span className="price-check-copy">
                    <b>{item.name}</b>
                    <small>{collectionDisplay(item.type, item.brand).issuer}</small>
                  </span>
                  {price ? (
                    <span className="price-check-value">
                      <b>{price.exact ? '' : 'EST '}{formatUsdc(price.last)}<small> USDC</small></b>
                      <small>{price.exact ? 'last clear' : 'guide'} · {relativeTime(price.lastAt)}</small>
                    </span>
                  ) : (
                    <span className="price-check-value"><b>—</b><small>no clears</small></span>
                  )}
                  <span className={`price-check-delta${(price?.changePct ?? 0) >= 0 ? ' up' : ' down'}`}>
                    {price?.changePct == null ? '' : `${(price.changePct ?? 0) >= 0 ? '▲' : '▼'} ${Math.abs(price.changePct).toFixed(1)}%`}
                  </span>
                  <span className="price-check-arrow" aria-hidden="true">›</span>
                </button>
              );
            })}
          </section>
        ))}
        <p className="hint price-check-foot">Cleared prices only. Thin markets are labeled in the chart.</p>
      </div>
    </div>
  );
}
