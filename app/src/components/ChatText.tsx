import type { CSSProperties } from 'react';
import { parseChat } from '../lib/chat/format';

export default function ChatText({ raw }: { raw: string }) {
  const parsed = parseChat(raw);
  const classes = ['chatfx-text', parsed.color ? `chatfx-${parsed.color}` : '', ...parsed.effects.map((effect) => `chatfx-${effect}`)].filter(Boolean).join(' ');
  const animate = parsed.effects.some((effect) => effect === 'wave' || effect === 'shake' || effect === 'bounce');
  const chars = animate && parsed.text.length <= 500 ? Array.from(parsed.text) : null;
  return (
    <span className={classes}>
      <span className="sr-only">{parsed.text}</span>
      {chars ? <span aria-hidden="true">{chars.map((char, index) => <span key={index} style={{ '--chatfx-i': index } as CSSProperties}>{char === ' ' ? '\u00a0' : char}</span>)}</span> : <span aria-hidden="true">{parsed.text}</span>}
    </span>
  );
}
