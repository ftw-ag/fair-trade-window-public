import { useState } from 'react';
import { collectionDisplay } from '../lib/collections';
import { formatUsdc, relativeTime, summarizeItemPrice, type PriceSummary } from '../lib/prices';
import type { Clear } from '../lib/tape';
import type { OwnedItem } from '../lib/types';

export default function PriceList({
  items,
  tape,
  onOpen,
}: {
  items: OwnedItem[];
  tape: Clear[] | null;
  onOpen: (item: OwnedItem) => void;
}) {
  const [showUnpriced, setShowUnpriced] = useState(false);
  const rows = items.map((item) => ({
    item,
    price: summarizeItemPrice(item, tape),
  }));
  const priced = rows.filter((row) => row.price);
  const unpriced = rows.filter((row) => !row.price);

  if (!rows.length) return <p className="hint">No matching items.</p>;

  const visible = showUnpriced ? rows : priced;

  return (
    <div className="price-list">
      <div className="price-list-head" aria-hidden="true">
        <span>Item</span>
        <span>Last / guide</span>
        <span>7D</span>
        <span>Trend</span>
        <span>Clears</span>
      </div>
      {visible.map(({ item, price }) => (
        <button
          key={item.objectId}
          type="button"
          className={`price-row${price ? '' : ' empty'}`}
          onClick={() => (price ? onOpen(item) : undefined)}
          disabled={!price}
          title={price ? 'Open price chart' : 'No clears for this item yet'}
        >
          <span className="price-item-cell">
            {item.image ? (
              <img referrerPolicy="no-referrer" src={item.image} alt="" />
            ) : (
              <span className="price-item-fallback">{item.name.slice(0, 2)}</span>
            )}
            <span className="price-item-copy">
              <b>{item.name}</b>
              <small>{collectionDisplay(item.type, item.brand).issuer}</small>
            </span>
          </span>

          <span className="price-list-last">
            {price ? (
              <>
                <b>{price.exact ? '' : 'EST '}{formatUsdc(price.last)}<small> USDC</small></b>
                <small>{price.exact ? 'last clear' : 'guide'} · {relativeTime(price.lastAt)}</small>
              </>
            ) : (
              <><b>—</b><small>no clears yet</small></>
            )}
          </span>

          <span className={`price-list-delta${(price?.changePct ?? 0) >= 0 ? ' up' : ' down'}`}>
            {price?.changePct == null ? '—' : `${(price.changePct ?? 0) >= 0 ? '▲' : '▼'} ${Math.abs(price.changePct).toFixed(1)}%`}
          </span>

          <span className="price-list-spark">
            {price ? <Spark price={price} /> : null}
          </span>

          <span className="price-list-samples">{price ? `${price.samples}` : '—'}</span>
        </button>
      ))}
      {priced.length === 0 && (
        <p className="hint">No clears yet for these items. Prices appear after the first market or Terminus clear.</p>
      )}
      {unpriced.length > 0 && (
        <button className="price-show-more" onClick={() => setShowUnpriced((value) => !value)}>
          {showUnpriced ? 'Hide' : 'Show'} {unpriced.length} without prices
        </button>
      )}
    </div>
  );
}

function Spark({ price }: { price: PriceSummary }) {
  const points = price.history.slice(-24);
  if (!points.length) return null;
  const W = 72;
  const H = 20;
  const values = points.map((point) => point.price);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const spread = max - min || 1;
  const line = points
    .map((point, index) => {
      const x = points.length === 1 ? W / 2 : (index / (points.length - 1)) * W;
      const y = H - 2 - ((point.price - min) / spread) * (H - 4);
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const up = (price.changePct ?? 0) >= 0;
  return (
    <svg className={`price-list-line${up ? ' up' : ' down'}`} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <path d={line} />
    </svg>
  );
}
