import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { SUI_GRAPHQL_URL } from '../config';
import { fetchVaultCurveFills, summarizeCurveFills, type CurveFill } from '../lib/vaultcurveFills';

const SHARES_0 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const SHARES_2 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const SHARES_4 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });

function errorText(reason: unknown): string {
  const text = reason instanceof Error ? reason.message : String(reason);
  return text.length > 220 ? `${text.slice(0, 220)}…` : text;
}

function trimZeros(value: string): string {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
}

function formatPrice(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—';
  const decimals = value >= 100 ? 2 : value >= 1 ? 3 : value >= 0.01 ? 4 : value >= 0.0001 ? 5 : 6;
  return trimZeros(value.toFixed(decimals));
}

function formatSuiAmount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value === 0) return '0';
  const decimals = value >= 1 ? 2 : value >= 0.001 ? 4 : 6;
  const text = trimZeros(value.toFixed(decimals));
  return text === '0' ? '<0.000001' : text;
}

function formatShares(value: number): string {
  if (value >= 100) return SHARES_0.format(value);
  if (value >= 1) return SHARES_2.format(value);
  return SHARES_4.format(value);
}

function formatChange(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function formatFullTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatAxisTime(ms: number, span: number): string {
  const date = new Date(ms);
  if (span > 3 * 24 * 60 * 60 * 1000) {
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  if (span > 12 * 60 * 60 * 1000) {
    return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function shortTrader(address: string): string {
  if (!address) return 'Unknown';
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

function useChartWidth(ref: RefObject<HTMLDivElement>, initial = 660): number {
  const [width, setWidth] = useState(initial);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      const next = node.getBoundingClientRect().width;
      if (next > 0) setWidth(Math.max(280, Math.round(next)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}

function FillsSkeleton() {
  return (
    <div className="vc-fills-skeleton" role="status" aria-live="polite" aria-label="Loading fills">
      <span className="vc-fills-skeleton-chart" />
      <span className="vc-fills-skeleton-axis" />
    </div>
  );
}

function FillsEmpty() {
  return (
    <div className="vc-fills-empty">
      <svg className="vc-fills-empty-mark" viewBox="0 0 72 40" aria-hidden="true">
        <path d="M4 34H68" />
        <path d="M10 27H62" className="is-dashed" />
        <circle cx="36" cy="17" r="4" />
        <path d="M36 21V34" className="is-dashed" />
      </svg>
      <strong>No fills yet</strong>
      <p>The first buy or sell on the curve will appear here, read directly from on-chain events.</p>
    </div>
  );
}

type ChartModel = {
  left: number;
  top: number;
  plotWidth: number;
  priceBottom: number;
  volumeTop: number;
  volumeBottom: number;
  xs: number[];
  ys: number[];
  bars: Array<{ x: number; y: number; width: number; height: number; side: CurveFill['side'] }>;
  priceTicks: Array<{ label: string; y: number }>;
  timeTicks: Array<{ index: number; x: number; label: string }>;
  linePath: string;
  areaPath: string;
  singleLine: { x1: number; x2: number; y: number } | null;
};

function FillsChart({ fills }: { fills: CurveFill[] }) {
  const wrapper = useRef<HTMLDivElement>(null);
  const width = useChartWidth(wrapper);
  const height = width < 480 ? 238 : 276;
  const [active, setActive] = useState<number | null>(null);
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const gradientId = `vc-fills-area-${uid}`;
  const clipId = `vc-fills-clip-${uid}`;
  const activeIndex = active !== null && active >= 0 && active < fills.length ? active : null;
  const activeFill = activeIndex !== null ? fills[activeIndex] : null;

  const chart = useMemo<ChartModel | null>(() => {
    const count = fills.length;
    if (count === 0) return null;
    const left = width < 480 ? 44 : 56;
    const right = 14;
    const top = 18;
    const volumeBottom = height - 30;
    const volumeHeight = width < 480 ? 26 : 32;
    const volumeTop = volumeBottom - volumeHeight;
    const priceBottom = volumeTop - 14;
    const plotWidth = Math.max(60, width - left - right);

    const prices = fills.map((fill) => fill.pricePerThousand);
    let priceLow = Math.min(...prices);
    let priceHigh = Math.max(...prices);
    const priceSpan = priceHigh - priceLow;
    const minSpan = Math.max(priceHigh * 0.08, 0.000001);
    if (priceSpan < minSpan) {
      const mid = (priceLow + priceHigh) / 2;
      priceLow = mid - minSpan / 2;
      priceHigh = mid + minSpan / 2;
    } else {
      priceLow -= priceSpan * 0.12;
      priceHigh += priceSpan * 0.12;
    }
    priceLow = Math.max(0, priceLow);
    if (priceHigh <= priceLow) priceHigh = priceLow + minSpan;
    const priceDecimals = Math.min(8, Math.max(2, Math.ceil(-Math.log10(Math.max((priceHigh - priceLow) / 3, 1e-12))) + 1));
    const y = (price: number) => priceBottom - ((price - priceLow) / (priceHigh - priceLow)) * (priceBottom - top);
    const ys = prices.map(y);

    const firstTime = fills[0].atMs;
    const lastTime = fills[count - 1].atMs;
    const rawTimeSpan = lastTime - firstTime;
    let timeMin = firstTime;
    let timeMax = lastTime;
    if (timeMax - timeMin < 60_000) {
      const mid = (timeMin + timeMax) / 2;
      timeMin = mid - 30_000;
      timeMax = mid + 30_000;
    }
    const timePad = (timeMax - timeMin) * 0.045;
    timeMin -= timePad;
    timeMax += timePad;
    const x = (atMs: number) => left + ((atMs - timeMin) / (timeMax - timeMin)) * plotWidth;
    const xs = fills.map((fill) => x(fill.atMs));

    let tickIndexes: number[];
    if (count === 1) tickIndexes = [0];
    else if (count <= 4) tickIndexes = Array.from({ length: count }, (_, index) => index);
    else tickIndexes = [0, Math.round((count - 1) / 3), Math.round(((count - 1) * 2) / 3), count - 1];
    const seenLabels = new Set<string>();
    const timeTicks = tickIndexes
      .filter((index, position) => tickIndexes.indexOf(index) === position)
      .map((index) => ({ index, x: xs[index], label: formatAxisTime(fills[index].atMs, rawTimeSpan) }))
      .filter((tick) => {
        if (seenLabels.has(tick.label)) return false;
        seenLabels.add(tick.label);
        return true;
      });

    const priceTicks = Array.from({ length: 4 }, (_, index) => {
      const value = priceLow + ((priceHigh - priceLow) * index) / 3;
      return { y: y(value), label: value.toFixed(priceDecimals) };
    });

    const maxShares = Math.max(...fills.map((fill) => fill.shares), 1);
    const barWidth = Math.max(1.5, Math.min(10, (plotWidth / count) * 0.55));
    const bars = fills.map((fill, index) => {
      const barHeight = Math.max(2, (fill.shares / maxShares) * volumeHeight);
      return {
        x: xs[index] - barWidth / 2,
        y: volumeBottom - barHeight,
        width: barWidth,
        height: barHeight,
        side: fill.side,
      };
    });

    let linePath = `M ${xs[0]} ${ys[0]}`;
    for (let index = 1; index < count; index += 1) {
      linePath += ` L ${xs[index]} ${ys[index - 1]} L ${xs[index]} ${ys[index]}`;
    }
    let areaPath = '';
    if (count > 1) {
      areaPath = `M ${xs[0]} ${priceBottom} L ${xs[0]} ${ys[0]}`;
      for (let index = 1; index < count; index += 1) {
        areaPath += ` L ${xs[index]} ${ys[index - 1]} L ${xs[index]} ${ys[index]}`;
      }
      areaPath += ` L ${xs[count - 1]} ${priceBottom} Z`;
    }

    return {
      left,
      top,
      plotWidth,
      priceBottom,
      volumeTop,
      volumeBottom,
      xs,
      ys,
      bars,
      priceTicks,
      timeTicks,
      linePath,
      areaPath,
      singleLine: count === 1
        ? { x1: Math.max(left, xs[0] - 24), x2: Math.min(width - right, xs[0] + 24), y: ys[0] }
        : null,
    };
  }, [fills, width, height]);

  function pickFill(event: PointerEvent<SVGSVGElement>) {
    if (!chart) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width === 0) return;
    const pointerX = ((event.clientX - bounds.left) / bounds.width) * width;
    let nearest = 0;
    let closest = Number.POSITIVE_INFINITY;
    chart.xs.forEach((x, index) => {
      const distance = Math.abs(x - pointerX);
      if (distance < closest) {
        closest = distance;
        nearest = index;
      }
    });
    setActive(nearest);
  }

  function onKeyDown(event: KeyboardEvent<SVGSVGElement>) {
    if (fills.length === 0) return;
    let next: number | null = activeIndex;
    if (event.key === 'ArrowLeft') next = Math.max(0, (activeIndex ?? fills.length - 1) - 1);
    else if (event.key === 'ArrowRight') next = Math.min(fills.length - 1, (activeIndex ?? fills.length - 1) + 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = fills.length - 1;
    else if (event.key === 'Escape') {
      setActive(null);
      return;
    } else {
      return;
    }
    event.preventDefault();
    setActive(next);
  }

  const summary = summarizeCurveFills(fills);
  const tooltipLeft = chart && activeIndex !== null
    ? Math.min(Math.max(chart.xs[activeIndex], 112), Math.max(112, width - 112))
    : 0;

  return (
    <div className="vc-fills-plot" ref={wrapper}>
      {chart && (
        <svg
          className="vc-fills-svg"
          viewBox={`0 0 ${width} ${height}`}
          style={{ height }}
          role="group"
          tabIndex={0}
          aria-label={`Fills price chart: ${fills.length} confirmed ${fills.length === 1 ? 'fill' : 'fills'}, last at ${formatPrice(summary.lastPrice)} SUI per 1,000 shares. Use the left and right arrow keys to inspect each fill.`}
          onPointerMove={pickFill}
          onPointerDown={pickFill}
          onPointerLeave={(event) => {
            if (event.pointerType !== 'touch') setActive(null);
          }}
          onFocus={() => setActive((value) => value ?? fills.length - 1)}
          onBlur={() => setActive(null)}
          onKeyDown={onKeyDown}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style={{ stopColor: 'var(--color-accent)', stopOpacity: 0.22 }} />
              <stop offset="100%" style={{ stopColor: 'var(--color-accent)', stopOpacity: 0.015 }} />
            </linearGradient>
            <clipPath id={clipId}>
              <rect x={chart.left} y={chart.top} width={chart.plotWidth} height={chart.priceBottom - chart.top} />
            </clipPath>
          </defs>

          {chart.priceTicks.map((tick) => (
            <g key={tick.label}>
              <line x1={chart.left} x2={width - 14} y1={tick.y} y2={tick.y} className="vc-fills-grid-line" />
              <text x={chart.left - 8} y={tick.y + 3} textAnchor="end" className="vc-fills-axis-text">{tick.label}</text>
            </g>
          ))}
          {chart.timeTicks.map((tick) => (
            <g key={`${tick.index}-${tick.label}`}>
              <line x1={tick.x} x2={tick.x} y1={chart.top} y2={chart.priceBottom} className="vc-fills-grid-line is-vertical" />
              <text
                x={tick.x}
                y={height - 9}
                textAnchor={tick.index === 0 ? 'start' : tick.index === fills.length - 1 ? 'end' : 'middle'}
                className="vc-fills-axis-text"
              >
                {tick.label}
              </text>
            </g>
          ))}

          <g clipPath={`url(#${clipId})`}>
            {chart.areaPath && <path d={chart.areaPath} fill={`url(#${gradientId})`} />}
            {chart.singleLine && (
              <line
                x1={chart.singleLine.x1}
                x2={chart.singleLine.x2}
                y1={chart.singleLine.y}
                y2={chart.singleLine.y}
                className="vc-fills-single-line"
              />
            )}
            {fills.length > 1 && <path d={chart.linePath} className="vc-fills-line" />}
          </g>

          <text x={chart.left} y={chart.volumeTop - 5} className="vc-fills-volume-label">TRADE SIZE</text>
          <line x1={chart.left} x2={width - 14} y1={chart.volumeBottom} y2={chart.volumeBottom} className="vc-fills-baseline" />
          {chart.bars.map((bar, index) => (
            <rect
              key={`bar-${index}`}
              x={bar.x}
              y={bar.y}
              width={bar.width}
              height={bar.height}
              rx={Math.min(2, bar.width / 2)}
              className={`vc-fills-bar is-${bar.side}${activeIndex === index ? ' is-active' : ''}`}
            />
          ))}

          {activeIndex !== null && (
            <line
              x1={chart.xs[activeIndex]}
              x2={chart.xs[activeIndex]}
              y1={chart.top}
              y2={chart.volumeBottom}
              className="vc-fills-cursor"
            />
          )}
          {fills.map((fill, index) => (
            <circle
              key={`dot-${index}`}
              cx={chart.xs[index]}
              cy={chart.ys[index]}
              r={activeIndex === index ? 4.8 : width < 480 ? 2.9 : 3.4}
              className={`vc-fills-dot is-${fill.side}${activeIndex === index ? ' is-active' : ''}`}
            />
          ))}
        </svg>
      )}

      {activeFill && activeIndex !== null && (
        <div
          className={`vc-fill-tip is-${activeFill.side}`}
          style={{ left: `${tooltipLeft}px`, top: 6 }}
          role="status"
          aria-live="polite"
        >
          <div className="vc-fill-tip-head">
            <span>{activeFill.side === 'buy' ? 'BUY' : 'SELL'}</span>
            <time dateTime={new Date(activeFill.atMs).toISOString()}>{formatFullTime(activeFill.atMs)}</time>
          </div>
          <strong>{formatPrice(activeFill.pricePerThousand)} <small>SUI / 1,000 shares</small></strong>
          <dl className="vc-fill-tip-grid">
            <div><dt>Shares</dt><dd>{formatShares(activeFill.shares)}</dd></div>
            <div><dt>Value</dt><dd>{formatSuiAmount(activeFill.suiGross)} SUI</dd></div>
            <div><dt>Fee</dt><dd>{formatSuiAmount(activeFill.feeSui)} SUI</dd></div>
            <div><dt>Wallet</dt><dd>{shortTrader(activeFill.trader)}</dd></div>
          </dl>
        </div>
      )}
    </div>
  );
}

export default function VaultCurveFills({
  vaultId,
  packageId,
  refreshToken,
}: {
  vaultId: string;
  packageId: string;
  refreshToken: string;
}) {
  const [fills, setFills] = useState<CurveFill[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [truncated, setTruncated] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchVaultCurveFills(SUI_GRAPHQL_URL, packageId, vaultId)
      .then((result) => {
        if (cancelled) return;
        setFills(result.fills);
        setTruncated(result.truncated);
      })
      .catch((reason) => {
        if (!cancelled) setError(errorText(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [vaultId, packageId, refreshToken, retry]);

  const summary = summarizeCurveFills(fills);
  const changeTone = summary.changePct > 0 ? 'is-up' : summary.changePct < 0 ? 'is-down' : '';

  let body: ReactNode;
  if (loading && fills.length === 0) {
    body = <FillsSkeleton />;
  } else if (error && fills.length === 0) {
    body = (
      <div className="vc-fills-empty is-error" role="alert">
        <strong>Fills are unavailable right now.</strong>
        <p>{error}</p>
        <button type="button" className="vc-btn ghost" onClick={() => setRetry((value) => value + 1)}>Try again</button>
      </div>
    );
  } else if (fills.length === 0) {
    body = <FillsEmpty />;
  } else {
    body = <FillsChart fills={fills} />;
  }

  return (
    <section className="vc-card vc-fills-card" aria-label="Fills chart">
      <header className="vc-fills-head">
        <div className="vc-fills-heading">
          <p className="vc-eyebrow">CURVE FILLS · ON-CHAIN TRADES</p>
          <h2>Every fill, as it happened.</h2>
          <p>Price per 1,000 shares. Size bars show shares traded.</p>
        </div>
        {summary.count > 0 && (
          <dl className="vc-fills-stats">
            <div>
              <dt>LAST FILL</dt>
              <dd>{formatPrice(summary.lastPrice)} <small>SUI</small></dd>
            </div>
            <div>
              <dt>VS FIRST FILL</dt>
              <dd className={changeTone}>{summary.count > 1 ? formatChange(summary.changePct) : '—'}</dd>
            </div>
            <div>
              <dt>VOLUME</dt>
              <dd>{formatSuiAmount(summary.totalSui)} <small>SUI</small></dd>
            </div>
            <div>
              <dt>FILLS</dt>
              <dd>{summary.count}</dd>
            </div>
          </dl>
        )}
      </header>

      {body}

      {error && fills.length > 0 && (
        <p className="vc-fills-note is-error" role="status">Couldn’t refresh: {error}</p>
      )}

      {summary.count > 0 && (
        <footer className="vc-fills-foot">
          <div className="vc-fills-legend" aria-hidden="true">
            <span><i className="is-buy" />Buy</span>
            <span><i className="is-sell" />Sell</span>
            <span><i className="is-size" />Trade size</span>
          </div>
          <span>
            {truncated
              ? 'Latest scanned events — earlier fills may be outside this view.'
              : 'Read from the curve’s on-chain Traded events.'}
          </span>
        </footer>
      )}
    </section>
  );
}
