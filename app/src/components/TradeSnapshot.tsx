import { useRef, useState } from 'react';
import { useDialogA11y } from '../lib/useDialogA11y';
import { useI18n } from '../lib/i18n';
import type { TradeItem } from '../lib/types';
import TokenIcon from './TokenIcon';
import { safeImageUrl } from '../lib/safeUrl';

const SNAPSHOT_IMAGE_PLACEHOLDER = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#f5f5f7"/><path d="M18 22h28v6H18zm0 14h20v6H18z" fill="#b98a3d" opacity=".55"/></svg>',
)}`;

function SnapshotItemIcon({ item }: { item: TradeItem }) {
  if (item.image) return <img src={safeImageUrl(item.image)} alt="" />;
  if (item.coin) return <TokenIcon symbol={(item.name.split(' ').pop() || '').toUpperCase()} />;
  return <i />;
}

export default function TradeSnapshot({
  gave,
  received,
  roomId,
  onClose,
}: {
  gave: TradeItem[];
  received: TradeItem[];
  roomId: string;
  onClose: () => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogA11y(dialogRef, onClose);
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  async function build() {
    if (!cardRef.current) throw new Error('Card not ready');
    const { toPng } = await import('html-to-image');
    return toPng(cardRef.current, {
      pixelRatio: 2,
      cacheBust: false,
      backgroundColor: '#ffffff',
      imagePlaceholder: SNAPSHOT_IMAGE_PLACEHOLDER,
      onImageErrorHandler: () => undefined,
    });
  }

  async function share() {
    setBusy(true); setNote('');
    try {
      const dataUrl = await build();
      const blob = await (await fetch(dataUrl)).blob();
      const file = new File([blob], 'ftw-potential-trade.png', { type: 'image/png' });
      const text = `${t('room.caption')}${roomId ? ` ${t('room.roomCode')} ${roomId}.` : ''} ${t('room.potentialTrade')} — FTW.AG.`;
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Potential trade on FTW.AG', text });
      } else {
        downloadData(dataUrl);
        await navigator.clipboard?.writeText(text).catch(() => {});
        setNote('Image downloaded. Caption copied.');
      }
    } catch (error) {
      setNote(error instanceof Error && error.message ? error.message : 'Could not build the snapshot.');
    } finally { setBusy(false); }
  }

  function downloadData(dataUrl: string) {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = 'ftw-potential-trade.png';
    a.click();
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Trade snapshot" className="modal trade-snapshot-modal" onClick={(event) => event.stopPropagation()}>
        <button className="modal-close" data-autofocus onClick={onClose} aria-label="Close snapshot">×</button>
        <div className="trade-snapshot-card" ref={cardRef}>
          <div className="snapshot-top"><span>FTW.AG</span><span>{t('room.potentialTrade')}</span></div>
          <div className="snapshot-sides">
            <div className="snapshot-side">
              <span className="snapshot-label">{t('room.youGive')}</span>
              {gave.length ? gave.slice(0, 4).map((item) => (
                <div className="snapshot-item" key={item.objectId}>
                  <SnapshotItemIcon item={item} />
                  <strong>{item.name}</strong>
                </div>
              )) : <p>Nothing yet</p>}
            </div>
            <div className="snapshot-vs">⇄</div>
            <div className="snapshot-side right">
              <span className="snapshot-label">{t('room.youGet')}</span>
              {received.length ? received.slice(0, 4).map((item) => (
                <div className="snapshot-item" key={item.objectId}>
                  <SnapshotItemIcon item={item} />
                  <strong>{item.name}</strong>
                </div>
              )) : <p>Nothing yet</p>}
            </div>
          </div>
          <div className="snapshot-foot"><span>{t('room.roomCode')} {roomId || '—'}</span><span>{t('room.takeOther')}</span></div>
        </div>
        <div className="trade-snapshot-actions">
          <button className="btn primary" disabled={busy} onClick={() => void share()}>{busy ? t('room.building') : t('room.shareSnapshot')}</button>
          <button className="btn ghost" onClick={onClose}>{t('common.close')}</button>
        </div>
        {note && <p className="hint" role="status">{note}</p>}
      </div>
    </div>
  );
}
