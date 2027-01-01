import { useId } from 'react';

/**
 * Fine-line gold engraving accent. Decorative only; it must never sit behind
 * body copy at full contrast. The palette is intentionally the five-stop
 * Gold Engraving range used by the Asset Shares surface.
 */
export default function GoldEngraving({ className = '' }: { className?: string }) {
  const gradientId = useId();

  return (
    <svg
      className={`vc-engraving ${className}`.trim()}
      viewBox="0 0 640 360"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" style={{ stopColor: '#C08F35', stopOpacity: 0.9 }} />
          <stop offset="52%" style={{ stopColor: '#724813', stopOpacity: 0.62 }} />
          <stop offset="100%" style={{ stopColor: '#2A1705', stopOpacity: 0.5 }} />
        </linearGradient>
      </defs>
      {Array.from({ length: 15 }, (_, index) => {
        const y = 4 + index * 24;
        const lift = index % 2 === 0 ? 22 : -18;
        return (
          <path
            key={index}
            d={`M-30 ${y + 8} C 120 ${y - lift} 250 ${y + lift}, 400 ${y - 2} S 590 ${y + lift + 8}, 675 ${y}`}
            fill="none"
            stroke={`url(#${gradientId})`}
            strokeWidth={index % 4 === 0 ? 1.3 : 0.75}
            strokeLinecap="round"
            opacity={index % 4 === 0 ? 0.9 : 0.6}
          />
        );
      })}
    </svg>
  );
}
