import { useRef, useState } from 'react';
import { safeImageUrl } from '../lib/safeUrl';
import { copyText } from '../lib/clipboard';

export type ShareOffer = {
  id: string;
  give: string;
  want: string;
  image?: string;
  signer?: string;
  privacy?: string;
  views?: number;
  shares?: number;
  takes?: number;
  settled?: number;
  createdAt?: number;
  expiry?: string;
};

export default function OfferShareCard({ offer, onClose }: { offer: ShareOffer; onClose: () => void }) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [imageFailed, setImageFailed] = useState(false);
  const [cardMode, setCardMode] = useState<'offering' | 'wanted'>('offering');
  const [cardStatus] = useState('Image is generated when you share or download.');
  const createdLabel = offer.createdAt ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(new Date(offer.createdAt)).replace(',', ' ·') + ' UTC' : '';
  const url = `${window.location.origin}/offer/${offer.id}`;
  const displayUrl = url.replace(/^https?:\/\//, '');
  const text = cardMode === 'wanted' ? `Asking for ${offer.want} — offering ${offer.give} · FTW.AG` : `${offer.give} for ${offer.want} · OTC on FTW.AG`;
  async function trackShare() {
    try { await fetch(`/ftw-intents/${offer.id}/share`, { method: 'POST' }); } catch {}
  }
  async function makePng() {
    if (!cardRef.current) throw new Error('Card not ready');
    const { toPng } = await import('html-to-image');
    return toPng(cardRef.current, { pixelRatio: 2, cacheBust: false, backgroundColor: '#080604' });
  }

  async function download() {
    setBusy(true); setNote('');
    try {
      const dataUrl = await makePng();
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `ftw-offer-${offer.id.slice(0, 8)}.png`;
      a.click();
      setNote('Card downloaded.');
    } catch (e) { setNote(e instanceof Error ? e.message : 'Could not build the card.'); }
    finally { setBusy(false); }
  }

  async function nativeShare() {
    setBusy(true); setNote('');
    try {
      const dataUrl = await makePng();
      const blob = await (await fetch(dataUrl)).blob();
      const file = new File([blob], 'ftw-offer.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'FTW.AG offer', text, url });
      } else {
        await copyText(url);
        setNote('Image ready. Link copied — paste both into your post.');
      }
    } catch (e) { if ((e as Error)?.name !== 'AbortError') setNote(e instanceof Error ? e.message : 'Share failed.'); }
    finally { setBusy(false); }
  }

  async function copy() {
    await copyText(url);
    setNote('Link copied.');
  }

  return (
    <div className="offer-share-overlay" onClick={onClose}>
      <div className="offer-share-modal" onClick={(e) => e.stopPropagation()}>
        <button className="window-close" onClick={onClose}>×</button>
        <div className="offer-share-controls">
          <span className="offer-share-control-label">CARD MODE</span>
          <div className="offer-share-tabs">
            <button type="button" className={cardMode === 'offering' ? 'on' : ''} onClick={() => setCardMode('offering')}>Offering</button>
            <button type="button" className={cardMode === 'wanted' ? 'on' : ''} onClick={() => setCardMode('wanted')}>Asking</button>
          </div>
        </div>
        <div className="offer-share-card" ref={cardRef}>
          <div className="offer-share-glow" />
          <div className="offer-share-top">
            <span className="offer-share-brand">
              <img src="/brand/ftw-mark-nav-light.png?v=20261217" alt="" />
              FTW<span>.AG</span>
            </span>
            <div className="offer-share-meta"><span className="offer-share-label">{offer.signer ? `BY ${offer.signer.slice(0, 6)}…${offer.signer.slice(-4)}` : 'OTC · SUI'}</span>{createdLabel && <span className="offer-share-created">CREATED {createdLabel}</span>}</div>
          </div>
          <div className="offer-share-body">
            <div className="offer-share-image">
              {offer.image && !imageFailed
                ? <img src={safeImageUrl(offer.image)} alt={offer.give} onError={() => setImageFailed(true)} />
                : <div className="offer-share-placeholder"><img src="/brand/ftw-mark-nav-light.png?v=20261217" alt="" /></div>}
            </div>
            <div className="offer-share-terms">
              <p className="offer-share-kicker">{cardMode === 'wanted' ? 'ASKING' : 'OFFERING'}</p>
              <h2>{cardMode === 'wanted' ? offer.want : offer.give}</h2>
              <p className="offer-share-kicker">{cardMode === 'wanted' ? 'OFFERING' : 'ASKING'}</p>
              <h3>{cardMode === 'wanted' ? offer.give : offer.want}</h3>
            </div>
          </div>
          <div className="offer-share-foot">
            <a className="offer-share-foot-link" href={url} target="_blank" rel="noreferrer">{cardMode === 'wanted' ? 'OFFERING THIS' : 'TAKE THE OTHER SIDE'} →</a>
            <a className="offer-share-link" href={url} target="_blank" rel="noreferrer">{displayUrl}</a>
          </div>
        </div>
        <p className="offer-share-note">A signed OTC offer. No gas to share. Settlement happens only when both sides accept.</p>
        <p className="offer-share-stats">{offer.views ?? 0} views · {offer.shares ?? 0} shares · {offer.takes ?? 0} takes · {offer.settled ?? 0} settled</p>
        <div className="offer-share-actions">
          <a className="btn primary" onClick={() => void trackShare()} href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`} target="_blank" rel="noreferrer">Share to X</a>
          <a className="btn secondary" onClick={() => void trackShare()} href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Telegram</a>
          <a className="btn secondary" onClick={() => void trackShare()} href={`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`} target="_blank" rel="noreferrer">WhatsApp</a>
          <button className="btn secondary" disabled={busy} onClick={() => void nativeShare()}>{busy ? 'Building…' : 'Share image'}</button>
          <button className="btn ghost" disabled={busy} onClick={() => void download()}>Download</button>
          <button className="btn ghost" onClick={() => void copy()}>Copy link</button>
        </div>
        {note && <p className="offer-share-note" role="status">{note}</p>}
        <p className="offer-share-note" role="status">{cardStatus}</p>
      </div>
    </div>
  );
}
