import { useId } from 'react';
import { raisePercentForSold } from '../lib/vaultcurveMath';

const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value));

export default function VaultCurveChart({
  soldPercent,
  raisePercent,
  targetLabel,
}: {
  soldPercent: number;
  raisePercent: number;
  targetLabel?: string;
}) {
  const gradientId = useId();
  const sold = clamp(soldPercent);
  const raised = clamp(raisePercent);
  const width = 320;
  const height = 164;
  const left = 34;
  const right = 12;
  const top = 12;
  const bottom = 132;
  const x = (percent: number) => left + (clamp(percent) / 100) * (width - left - right);
  const y = (percent: number) => bottom - (clamp(percent) / 100) * (bottom - top);
  const samples = Array.from({ length: 41 }, (_, index) => index * 2.5);
  const points = samples.map((sample) => `${x(sample)},${y(raisePercentForSold(sample))}`);
  const line = points.join(' ');
  const area = `M ${x(0)},${y(0)} L ${points.join(' L ')} L ${x(100)},${y(0)} Z`;

  return (
    <svg
      className="vc-chart-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Raise curve. ${Math.round(sold)}% of shares sold, ${Math.round(raised)}% of the raise.${targetLabel ? ` Target ${targetLabel}.` : ''}`}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: 'var(--engrave-light)', stopOpacity: 0.42 }} />
          <stop offset="100%" style={{ stopColor: 'var(--engrave-gold)', stopOpacity: 0.03 }} />
        </linearGradient>
      </defs>
      {[0, 25, 50, 75, 100].map((value) => (
        <g key={value}>
          <line
            x1={left}
            x2={width - right}
            y1={y(value)}
            y2={y(value)}
            className="vc-chart-grid"
          />
          <text x={left - 6} y={y(value) + 3} textAnchor="end" className="vc-chart-label">
            {value}%
          </text>
        </g>
      ))}
      {[0, 25, 50, 75, 100].map((value) => (
        <text key={value} x={x(value)} y={bottom + 16} textAnchor="middle" className="vc-chart-label">
          {value}%
        </text>
      ))}
      <path d={area} fill={`url(#${gradientId})`} />
      <polyline points={line} className="vc-chart-line" />
      {sold > 0 && (
        <>
          <line x1={x(sold)} x2={x(sold)} y1={y(raised)} y2={y(0)} className="vc-chart-marker-line" />
          <circle cx={x(sold)} cy={y(raised)} r="4.2" className="vc-chart-dot" />
        </>
      )}
      <text x={left} y={height - 3} className="vc-chart-axis">Shares sold</text>
      <text x={width - right} y={height - 3} textAnchor="end" className="vc-chart-axis">Raise</text>
    </svg>
  );
}
