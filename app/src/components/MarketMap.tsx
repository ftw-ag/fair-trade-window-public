import { useMemo } from 'react';
import type { Cell } from '../lib/marketMap';

type Rect = { cell: Cell; x: number; y: number; w: number; h: number };

function layout(cells: Cell[], x: number, y: number, w: number, h: number, vertical: boolean): Rect[] {
  if (cells.length === 0) return [];
  if (cells.length === 1) return [{ cell: cells[0], x, y, w, h }];
  const total = cells.reduce((sum, cell) => sum + Math.max(cell.value, 0.0001), 0);
  let acc = 0;
  let split = 0;
  while (split < cells.length - 1 && acc + Math.max(cells[split].value, 0.0001) < total / 2) {
    acc += Math.max(cells[split].value, 0.0001);
    split += 1;
  }
  if (split === 0) split = 1;
  const first = cells.slice(0, split);
  const second = cells.slice(split);
  const firstValue = first.reduce((sum, cell) => sum + Math.max(cell.value, 0.0001), 0);
  const ratio = firstValue / total;
  if (vertical) {
    return [
      ...layout(first, x, y, w * ratio, h, false),
      ...layout(second, x + w * ratio, y, w * (1 - ratio), h, false),
    ];
  }
  return [
    ...layout(first, x, y, w, h * ratio, true),
    ...layout(second, x, y + h * ratio, w, h * (1 - ratio), true),
  ];
}

function usdc(value: bigint): string {
  return (Number(value) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 0 });
}

export default function MarketMap({
  cells,
  selected,
  onSelect,
}: {
  cells: Cell[];
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const dataMax = Math.max(0, ...cells.map((cell) => cell.value));
  const max = dataMax || 1;
  const weighted = useMemo(
    () =>
      cells.map((cell) => ({
        ...cell,
        // Keep zero/forming cells visible: a market map must never hide a
        // category just because it has no trades yet.
        value: dataMax > 0
          ? cell.forming
            ? max * 0.25
            : Math.max(cell.value, max * 0.15)
          : 1,
      })),
    [cells, dataMax, max],
  );
  const rects = useMemo(() => layout(weighted, 0, 0, 100, 100, true), [weighted]);

  return (
    <section className="market-map">
      <div className="market-map-head">
        <h2>Market map</h2>
        <span className="hint">size = 24h clears + open offers · click to filter</span>
        {selected && (
          <button className="btn ghost small" onClick={() => onSelect(null)}>
            Clear
          </button>
        )}
      </div>
      <div className="market-map-grid">
        {rects.map(({ cell, x, y, w, h }) => {
          const intensity = cell.forming || cell.value === 0 ? 0 : Math.max(0.12, cell.value / max);
          return (
            <button
              key={cell.category.id}
              className={`map-cell${cell.forming ? ' forming' : ''}${selected === cell.category.id ? ' on' : ''}`}
              style={{
                left: `${x}%`,
                top: `${y}%`,
                width: `${w}%`,
                height: `${h}%`,
                background: cell.forming
                  ? 'rgba(255,255,255,0.03)'
                  : `rgba(217, 164, 65, ${0.10 + intensity * 0.35})`,
              }}
              onClick={() => onSelect(selected === cell.category.id ? null : cell.category.id)}
              title={cell.category.blurb}
            >
              <span className="map-cell-label">
                {cell.category.label}
                {cell.category.beta && <em className="map-cell-beta"> beta</em>}
              </span>
              {cell.forming ? (
                <span className="map-cell-sub">forming</span>
              ) : (
                <span className="map-cell-sub">
                  {cell.clears > 0 ? `${usdc(cell.cleared)} cleared · ` : ''}
                  {cell.offers > 0 ? `${cell.offers} open` : 'no offers'}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
