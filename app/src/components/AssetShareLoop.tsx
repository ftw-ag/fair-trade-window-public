import { useId, type CSSProperties } from 'react';

const SHARES = [
  { dx: -196, dy: -44, rotate: -18 },
  { dx: -176, dy: 16, rotate: 12 },
  { dx: -146, dy: 64, rotate: -8 },
  { dx: -92, dy: -66, rotate: 8 },
  { dx: 196, dy: -44, rotate: 18 },
  { dx: 176, dy: 16, rotate: -12 },
  { dx: 146, dy: 64, rotate: 8 },
  { dx: 92, dy: -66, rotate: -8 },
];

/**
 * A tiny looping illustration: one real asset splits into shares, holds, then
 * recombines. Decorative; the loop duration and easing are tuned so it reads
 * as ambient motion rather than a loader.
 */
export default function AssetShareLoop({ className = '' }: { className?: string }) {
  const id = useId();

  return (
    <svg
      className={`vc-split-loop ${className}`.trim()}
      viewBox="0 0 560 190"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="One real asset divides into shares, then recombines."
    >
      <defs>
        <linearGradient id={`${id}-bar`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" style={{ stopColor: '#E1C98C' }} />
          <stop offset="46%" style={{ stopColor: '#C08F35' }} />
          <stop offset="100%" style={{ stopColor: '#724813' }} />
        </linearGradient>
        <linearGradient id={`${id}-shine`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" style={{ stopColor: '#E1C98C', stopOpacity: 0.95 }} />
          <stop offset="48%" style={{ stopColor: '#C08F35', stopOpacity: 0.92 }} />
          <stop offset="100%" style={{ stopColor: '#9D7329', stopOpacity: 0.9 }} />
        </linearGradient>
        <radialGradient id={`${id}-glow`}>
          <stop offset="0%" style={{ stopColor: '#C08F35', stopOpacity: 0.22 }} />
          <stop offset="100%" style={{ stopColor: '#C08F35', stopOpacity: 0 }} />
        </radialGradient>
      </defs>
      <ellipse cx="280" cy="98" rx="210" ry="68" fill={`url(#${id}-glow)`} />
      <ellipse className="vc-split-orbit" cx="280" cy="96" rx="178" ry="57" />
      {SHARES.map((share, index) => (
        <g key={index} transform="translate(280 96)">
          <g
            className="vc-split-share"
            style={{
              '--dx': `${share.dx}px`,
              '--dy': `${share.dy}px`,
              '--rotate': `${share.rotate}deg`,
            } as CSSProperties}
          >
            <rect x="-17" y="-17" width="34" height="34" rx="8" fill={`url(#${id}-shine)`} stroke="#724813" strokeWidth="1.2" />
            <path d="M0 -9 7 0 0 9 -7 0Z" fill="#724813" opacity="0.62" />
            <path d="M-10 -10 4 -10" stroke="#E1C98C" strokeOpacity="0.65" strokeWidth="1.2" strokeLinecap="round" />
          </g>
        </g>
      ))}
      <g transform="translate(280 96)">
        <g className="vc-split-asset">
          <path
            d="M-62 28 -48 -22Q-44 -32 -32 -32H32Q44 -32 48 -22L62 28Q64 36 56 36H-56Q-64 36 -62 28Z"
            fill={`url(#${id}-bar)`}
            stroke="#724813"
            strokeWidth="2"
          />
          <path d="M-44 -13H44" stroke="#E1C98C" strokeOpacity="0.68" strokeWidth="2" strokeLinecap="round" />
          <path d="M-51 12H51" stroke="#2A1705" strokeOpacity="0.28" strokeWidth="1" />
          <path d="M0 -18 9 -5 0 8 -9 -5Z" fill="#2A1705" opacity="0.55" />
        </g>
      </g>
    </svg>
  );
}
