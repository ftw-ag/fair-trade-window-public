import { useMemo, useRef, useState } from 'react';
import { EXPLORER_TX } from '../config';
import { collectionDisplay } from '../lib/collections';
import { formatUsdc, relativeTime, type PriceSummary } from '../lib/prices';
import type { TradeItem } from '../lib/types';
import { useDialogA11y } from '../lib/useDialogA11y';

const DAY = 86_400_000;
const RANGES = [
  { label: '7D', days: 7 },
  { label: '30D', days: 30 },
  { label: '90D', days: 90 },
];

export default function PriceSheet({
  item,
  price,
  updatedAt,
  onClose,
}: {
  item: TradeItem;
  price: PriceSummary;
  updatedAt: number;
  onClose: () => void;
}) {
  const [days, setDays] = useState(7);
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogA11y(dialogRef, onClose);

  const points = useMemo(() => {
    const cutoff = Date.now() - days * DAY;
    const filtered = price.history.filter((point) => point.at >= cutoff);
    return filtered.length ? filtered : price.history;
  }, [price.history, days]);

  const W = 360;
  const H = 150;
  const PAD = 14;
  const prices = points.map((point) => point.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const spread = max - min || Math.max(max * 0.1, 1);
  const lo = min - spread * 0.12;
  const hi = max + spread * 0.12;
  const x = (index: number) =>
    PAD + (points.length <= 1 ? (W - PAD * 2) / 2 : (index / (points.length - 1)) * (W - PAD * 2));
  const y = (value: number) => H - PAD - ((value - lo) / (hi - lo)) * (H - PAD * 2);

  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index)},${y(point.price)}`).join(' ');
  const area = points.length
    ? `${line} L${x(points.length - 1)},${H - PAD} L${x(0)},${H - PAD} Z`
    : '';
  const firstAt = points[0]?.at ?? 0;
  const lastAt = points[points.length - 1]?.at ?? 0;
  const rangeFirst = prices[0] ?? 0;
  const rangeLast = prices[prices.length - 1] ?? 0;
  const change = prices.length > 1 && rangeFirst > 0 ? ((rangeLast - rangeFirst) / rangeFirst) * 100 : null;
  const up = (change ?? 0) >= 0;
  const sorted = [...prices].sort((a, b) => a - b);
  const rangeGuide = sorted.length
    ? sorted.length % 2
      ? sorted[Math.floor(sorted.length / 2)]
      : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
    : null;
  const rangeLow = prices.length ? Math.min(...prices) : null;
  const rangeHigh = prices.length ? Math.max(...prices) : null;
  const rangeSamples = prices.length;

  const onMove = (clientX: number) => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box || !points.length) return;
    const ratio = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    setHover(Math.round(ratio * (points.length - 1)));
  };

  const hovered = hover != null ? points[hover] : null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Price chart" className="modal price-sheet" onClick={(event) => event.stopPropagation()}>
        <button className="modal-close" data-autofocus onClick={onClose} aria-label="Close price chart">×</button>
        <p className="eyebrow">{collectionDisplay(item.type, item.brand).label}</p>
        <h2 className="price-title">{item.name}</h2>

        <div className="price-hero">
          <div>
            <div className="price-big">
              {formatUsdc(price.last)}
              <span> USDC</span>
            </div>
            <p className="hint">
              {price.exact ? 'Last clear for this item' : 'Guide from comparable clears'} ·{' '}
              {relativeTime(price.lastAt)}
            </p>
          </div>
          <div className={`price-change${up ? ' up' : ' down'}`}>
            {change == null ? '—' : `${up ? '▲' : '▼'} ${Math.abs(change).toFixed(1)}%`}
            <span>{days}D range</span>
          </div>
        </div>

        <div className="price-chart-wrap">
          <svg
            ref={svgRef}
            className="price-chart"
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`${item.name} price chart`}
            onPointerMove={(event) => onMove(event.clientX)}
            onPointerLeave={() => setHover(null)}
          >
            <defs>
              <linearGradient id="price-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={up ? '#5ee0a0' : '#ff8b8b'} stopOpacity="0.28" />
                <stop offset="100%" stopColor={up ? '#5ee0a0' : '#ff8b8b'} stopOpacity="0" />
              </linearGradient>
            </defs>
            {[0.25, 0.5, 0.75].map((fraction) => (
              <line
                key={fraction}
                x1={PAD}
                x2={W - PAD}
                y1={PAD + fraction * (H - PAD * 2)}
                y2={PAD + fraction * (H - PAD * 2)}
                className="price-grid"
              />
            ))}
            {area && <path d={area} fill="url(#price-fill)" />}
            {line && <path d={line} className={up ? 'price-line up' : 'price-line down'} />}
            {points.map((point, index) => (
              <circle
                key={`${point.at}-${index}`}
                cx={x(index)}
                cy={y(point.price)}
                r={points.length === 1 ? 3.5 : 1.8}
                className={up ? 'price-dot up' : 'price-dot down'}
              />
            ))}
            {hovered && (
              <g>
                <line
                  x1={x(hover!)}
                  x2={x(hover!)}
                  y1={PAD}
                  y2={H - PAD}
                  className="price-crosshair"
                />
                <circle
                  cx={x(hover!)}
                  cy={y(hovered.price)}
                  r="3.5"
                  className={up ? 'price-dot up' : 'price-dot down'}
                />
              </g>
            )}
          </svg>
          {hovered && (
            <div
              className="price-tooltip"
              style={{ left: `${(x(hover!) / W) * 100}%` }}
            >
              <b>{formatUsdc(hovered.price)} USDC</b>
              <span>{new Date(hovered.at).toLocaleDateString()}</span>
            </div>
          )}
          <div className="price-chart-labels">
            <span>{formatUsdc(max)}</span>
            <span>{formatUsdc(min)}</span>
          </div>
          <div className="price-axis">
            <span>{firstAt ? new Date(firstAt).toLocaleDateString() : ''}</span>
            <span>{lastAt ? new Date(lastAt).toLocaleDateString() : ''}</span>
          </div>
        </div>

        <div className="price-ranges">
          {RANGES.map((range) => (
            <button
              key={range.label}
              className={`price-range${days === range.days ? ' on' : ''}`}
              onClick={() => setDays(range.days)}
            >
              {range.label}
            </button>
          ))}
        </div>

        <div className="price-stats">
          <div><span>Guide</span><b>{rangeGuide == null ? '—' : `${formatUsdc(rangeGuide)} USDC`}</b></div>
          <div><span>Low</span><b>{rangeLow == null ? '—' : `${formatUsdc(rangeLow)} USDC`}</b></div>
          <div><span>High</span><b>{rangeHigh == null ? '—' : `${formatUsdc(rangeHigh)} USDC`}</b></div>
          <div><span>Samples</span><b>{rangeSamples}</b></div>
        </div>

        <p className="hint price-basis">
          {price.exact
            ? 'Exact item clears.'
            : price.basis === 'brand'
              ? 'Comparable clears: same brand and type.'
              : 'Comparable clears: same type.'}{' '}
          {rangeSamples < 3 ? 'Thin market — treat this as a rough reference.' : 'Reference only.'}
          {price.lastTx ? (
            <>
              {' '}
              <a href={EXPLORER_TX(price.lastTx)} target="_blank" rel="noreferrer">
                Last transaction
              </a>
            </>
          ) : null}
        </p>
        <p className="hint">Feed updated {relativeTime(updatedAt)} · refreshes every 30s</p>
      </div>
    </div>
  );
}
