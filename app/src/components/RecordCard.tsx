import { useEffect, useMemo, useRef, useState } from 'react';
import { useDialogA11y } from '../lib/useDialogA11y';
import type { TradeReceiptData } from '../lib/sui';
import { copyText } from '../lib/clipboard';

const W = 1200;
const H = 630;
const SCALE = 2;

export type RecordStats = {
  trades: number;
  counterparties: number;
  items: number;
  first: number;
};

export function summarizeReceipts(receipts: TradeReceiptData[]): RecordStats {
  const wallets = new Set(receipts.map((receipt) => receipt.counterparty.toLowerCase()));
  const trades = receipts.length;
  const first = receipts.reduce((min, receipt) => (receipt.settledMs && receipt.settledMs < min ? receipt.settledMs : min), Number.MAX_SAFE_INTEGER);
  return {
    trades,
    counterparties: wallets.size,
    items: receipts.reduce((sum, receipt) => sum + receipt.itemsGiven, 0),
    first: first === Number.MAX_SAFE_INTEGER ? 0 : first,
  };
}

function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function draw(canvas: HTMLCanvasElement, address: string, stats: RecordStats, receipts: TradeReceiptData[]) {
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(SCALE, SCALE);

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0b0705');
  bg.addColorStop(0.55, '#14100a');
  bg.addColorStop(1, '#1c140b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // frame
  ctx.strokeStyle = 'rgba(217, 164, 65, 0.35)';
  ctx.lineWidth = 2;
  rounded(ctx, 24, 24, W - 48, H - 48, 18);
  ctx.stroke();

  // brand
  ctx.fillStyle = '#e8b64c';
  ctx.font = '800 46px "Inter", system-ui, sans-serif';
  ctx.fillText('FTW.AG', 64, 96);
  ctx.fillStyle = 'rgba(245, 239, 227, 0.55)';
  ctx.font = '700 15px "Inter", system-ui, sans-serif';
  ctx.fillText('T E R M I N U S   R E C O R D', 66, 124);

  // address
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(245, 239, 227, 0.72)';
  ctx.font = '500 20px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`${address.slice(0, 6)}…${address.slice(-4)}`, W - 64, 96);
  ctx.textAlign = 'left';

  // stats
  const columns = [
    { value: stats.trades, label: 'TRADES SETTLED' },
    { value: stats.counterparties, label: 'COUNTERPARTIES' },
    { value: stats.items, label: 'ITEMS MOVED' },
  ];
  const startX = 64;
  const colW = 340;
  columns.forEach((column, index) => {
    const x = startX + index * colW;
    ctx.fillStyle = '#f7f1e4';
    ctx.font = '800 108px "Inter", system-ui, sans-serif';
    ctx.fillText(String(column.value), x, 272);
    ctx.fillStyle = 'rgba(245, 239, 227, 0.55)';
    ctx.font = '700 16px "Inter", system-ui, sans-serif';
    ctx.fillText(column.label, x + 4, 304);
  });

  // Trust note. Do not imply a status or rank: the numbers above are the record.
  const label = 'NO TOKEN, NO CUSTODY';
  ctx.font = '700 16px "Inter", system-ui, sans-serif';
  const textWidth = ctx.measureText(label).width;
  rounded(ctx, 64, 336, textWidth + 40, 42, 21);
  ctx.fillStyle = 'rgba(168, 85, 247, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(168, 85, 247, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#e9d5ff';
  ctx.fillText(label, 84, 363);

  // recent settlements
  ctx.fillStyle = 'rgba(245, 239, 227, 0.45)';
  ctx.font = '700 14px "Inter", system-ui, sans-serif';
  ctx.fillText('RECENT SETTLEMENTS', 64, 414);

  const recent = [...receipts].sort((a, b) => b.settledMs - a.settledMs).slice(0, 3);
  recent.forEach((receipt, index) => {
    const y = 446 + index * 34;
    const date = receipt.settledMs
      ? new Date(receipt.settledMs).toLocaleDateString(undefined, { day: '2-digit', month: 'short' })
      : '—';
    ctx.fillStyle = 'rgba(245, 239, 227, 0.55)';
    ctx.font = '500 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(date, 64, y);
    ctx.fillStyle = 'rgba(245, 239, 227, 0.82)';
    ctx.fillText(`${receipt.counterparty.slice(0, 6)}…${receipt.counterparty.slice(-4)}`, 170, y);
    ctx.fillStyle = 'rgba(245, 239, 227, 0.55)';
    ctx.fillText(`${receipt.itemsGiven} out · ${receipt.itemsReceived} in`, 430, y);
  });

  if (stats.first) {
    ctx.fillStyle = 'rgba(245, 239, 227, 0.4)';
    ctx.font = '500 14px "Inter", system-ui, sans-serif';
    ctx.fillText(`Settling since ${new Date(stats.first).toLocaleDateString()}`, W - 300, 414);
  }

  // footer
  ctx.strokeStyle = 'rgba(217, 164, 65, 0.18)';
  ctx.beginPath();
  ctx.moveTo(64, 540);
  ctx.lineTo(W - 64, 540);
  ctx.stroke();

  ctx.fillStyle = 'rgba(245, 239, 227, 0.72)';
  ctx.font = '600 19px "Inter", system-ui, sans-serif';
  ctx.fillText('Two wallets. One transaction. Or nothing.', 64, 580);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#e8b64c';
  ctx.font = '800 22px "Inter", system-ui, sans-serif';
  ctx.fillText('ftw.ag', W - 64, 580);
  ctx.textAlign = 'left';
}

export default function RecordCard({
  address,
  receipts,
  onClose,
}: {
  address: string;
  receipts: TradeReceiptData[];
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogA11y(dialogRef, onClose);
  const [preview, setPreview] = useState('');
  const stats = useMemo(() => summarizeReceipts(receipts), [receipts]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    draw(canvas, address, stats, receipts);
    setPreview(canvas.toDataURL('image/png'));
  }, [address, stats, receipts]);

  function download() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `ftw-record-${address.slice(2, 8)}.png`;
      link.click();
      URL.revokeObjectURL(url);
    }, 'image/png');
  }

  const caption = `Settled ${stats.trades} trade${stats.trades === 1 ? '' : 's'} with ${stats.counterparties} wallet${stats.counterparties === 1 ? '' : 's'} on FTW.AG.\n\nWallet-owned. One transaction.`;
  const tweet = encodeURIComponent(caption);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Terminus record" className="modal record-modal" onClick={(event) => event.stopPropagation()}>
        <button className="modal-close" data-autofocus onClick={onClose} aria-label="Close record card">
          ×
        </button>
        <canvas ref={canvasRef} className="record-canvas" />
        {preview && <img referrerPolicy="no-referrer" className="record-preview" src={preview} alt="Your Terminus record" />}
        <div className="row">
          <button className="btn primary small" onClick={download}>
            Download PNG
          </button>
          <a
            className="btn secondary small"
            href={`https://twitter.com/intent/tweet?text=${tweet}`}
            target="_blank"
            rel="noreferrer"
          >
            Post on X
          </a>
          <button className="btn ghost small" onClick={() => copyText(caption)}>
            Copy caption
          </button>
        </div>
        <p className="hint">X can't attach an image from a link — download the PNG, then attach it to the post.</p>
      </div>
    </div>
  );
}
