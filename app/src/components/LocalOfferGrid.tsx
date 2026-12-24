import { useEffect, useRef, useState } from 'react';
import type { TradeItem } from '../lib/types';
import { tokenVerification, useTokenRecognition } from '../lib/verifiedTokens';
import TokenIcon from './TokenIcon';
import TokenVerificationBadge from './TokenVerificationBadge';
import { safeImageUrl } from '../lib/safeUrl';

function coinSymbol(item: TradeItem) {
  return (item.name.split(' ').pop() || 'TOKEN').toUpperCase();
}

function coinVerification(item: TradeItem) {
  if (!item.coin) return null;
  const inner = item.type.match(/Coin<(.+)>/)?.[1] ?? item.type;
  return tokenVerification(inner);
}

export default function LocalOfferGrid({
  items,
  onPreview,
}: {
  items: TradeItem[];
  onPreview: (item: TradeItem) => void;
}) {
  useTokenRecognition();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [hasMore, setHasMore] = useState(false);

  useEffect(() => {
    const node = scrollerRef.current;
    if (!node) return;
    const update = () => setHasMore(node.scrollHeight - node.scrollTop - node.clientHeight > 3);
    update();
    node.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(node);
    return () => {
      node.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [items.length]);

  if (!items.length) {
    return (
      <div className="local-swap-grid empty">
        <div className="local-swap-waiting">
          <strong>Waiting for their offer</strong>
          <span>Their items will appear here.</span>
        </div>
      </div>
    );
  }

  function showMore() {
    const node = scrollerRef.current;
    if (!node) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollBy({ top: Math.max(120, node.clientHeight - 32), behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  return (
    <>
      <div
        ref={scrollerRef}
        id="local-swap-their-offer"
        className={`local-swap-grid${items.length === 1 ? ' one' : ''}`}
        tabIndex={hasMore ? 0 : undefined}
        aria-label={`Their offer — ${items.length} ${items.length === 1 ? 'item' : 'items'}`}
      >
        {items.map((item) => {
          const verification = coinVerification(item);
          return (
            <button type="button" key={item.objectId} className="local-swap-item" onClick={() => onPreview(item)}>
              {item.image ? (
                <img src={safeImageUrl(item.image)} alt="" />
              ) : item.coin ? (
                <TokenIcon symbol={coinSymbol(item)} verified={verification?.verified ?? false} />
              ) : (
                <span className="local-swap-item-fallback">{item.name.slice(0, 2)}</span>
              )}
              <span className="local-swap-item-title">
                <strong>{item.name}</strong>
                {verification && <TokenVerificationBadge verification={verification} />}
              </span>
              {item.coin && <small>{item.coin.amount} base units</small>}
            </button>
          );
        })}
      </div>
      {hasMore && (
        <div className="local-swap-offer-more">
          <button type="button" onClick={showMore} aria-controls="local-swap-their-offer" aria-label="Show more items from their offer">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      )}
    </>
  );
}
