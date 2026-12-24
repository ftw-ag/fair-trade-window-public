import { useEffect, useRef, useState } from 'react';
import { useDialogA11y } from '../lib/useDialogA11y';
import { roomSessionToken } from '../lib/room';
import type { TradeItem } from '../lib/types';
import { copyText } from '../lib/clipboard';
import { useWallet } from '../lib/wallet';
import { EXPLORER_OBJECT, EXPLORER_TX } from '../config';
import { verifySettlementProof, type SettlementProof } from '../lib/settlementProof';
import { signatureDomain } from '../lib/agentCanonical';

const W = 1200;
const H = 630;
const SCALE = 2;
const IS_DEMO = typeof window !== 'undefined' && /ftwiz/i.test(window.location.hostname);
const BRAND = IS_DEMO ? 'PRIVATE DEMO' : 'FTW.AG';
const FOOTER = IS_DEMO ? 'aether desk' : 'ftw.ag';

function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > max) out = out.slice(0, -1);
  return `${out}…`;
}

function draw(
  canvas: HTMLCanvasElement,
  gave: TradeItem[],
  received: TradeItem[],
  counterparty: string,
  sessionId: string,
  txDigest?: string,
) {
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(SCALE, SCALE);

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#ffffff');
  bg.addColorStop(0.6, '#fffdf9');
  bg.addColorStop(1, '#f5f5f7');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = '#d2d2d7';
  ctx.lineWidth = 2;
  rounded(ctx, 24, 24, W - 48, H - 48, 18);
  ctx.stroke();

  ctx.fillStyle = '#8a5f1e';
  ctx.font = '800 46px "Inter", system-ui, sans-serif';
  ctx.fillText(BRAND, 64, 96);
  ctx.fillStyle = '#6b7280';
  ctx.font = '700 15px "Inter", system-ui, sans-serif';
  ctx.fillText('S E T T L E D   O N   T E R M I N U S', 66, 124);

  // settled badge
  rounded(ctx, W - 260, 64, 196, 40, 20);
  ctx.fillStyle = '#effaf3';
  ctx.fill();
  ctx.strokeStyle = '#9dcfb5';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#116a4a';
  ctx.font = '700 15px "Inter", system-ui, sans-serif';
  ctx.fillText('SETTLED · ATOMIC', W - 240, 90);

  // columns
  ctx.fillStyle = '#6b7280';
  ctx.font = '700 15px "Inter", system-ui, sans-serif';
  ctx.fillText('YOU GAVE', 64, 190);
  ctx.fillText('YOU RECEIVED', 660, 190);

  ctx.fillStyle = '#111820';
  ctx.font = '600 27px "Inter", system-ui, sans-serif';
  const list = (items: TradeItem[], x: number) => {
    if (items.length === 0) {
      ctx.fillStyle = '#6b7280';
      ctx.fillText('—', x, 232);
      ctx.fillStyle = '#111820';
      return;
    }
    items.slice(0, 5).forEach((item, index) => {
      ctx.fillText(fit(ctx, item.name, 470), x, 232 + index * 46);
      if (item.bundle) {
        ctx.fillStyle = '#7c3aed';
        ctx.font = '700 13px "Inter", system-ui, sans-serif';
        ctx.fillText(`BUNDLE ${item.bundle}`, x, 232 + index * 46 + 18);
        ctx.fillStyle = '#111820';
        ctx.font = '600 27px "Inter", system-ui, sans-serif';
      }
    });
    if (items.length > 5) {
      ctx.fillStyle = '#6b7280';
      ctx.font = '600 18px "Inter", system-ui, sans-serif';
      ctx.fillText(`+${items.length - 5} more`, x, 232 + 5 * 46);
      ctx.fillStyle = '#111820';
      ctx.font = '600 27px "Inter", system-ui, sans-serif';
    }
  };
  list(gave, 64);
  list(received, 660);

  // divider
  ctx.strokeStyle = '#e5e5ea';
  ctx.beginPath();
  ctx.moveTo(620, 170);
  ctx.lineTo(620, 460);
  ctx.stroke();

  // receipt note
  ctx.fillStyle = '#6b7280';
  ctx.font = '500 17px "Inter", system-ui, sans-serif';
  ctx.fillText('Each side holds a soulbound receipt for this settlement.', 64, 430);

  // meta
  ctx.strokeStyle = '#e5e5ea';
  ctx.beginPath();
  ctx.moveTo(64, 500);
  ctx.lineTo(W - 64, 500);
  ctx.stroke();

  ctx.fillStyle = '#6b7280';
  ctx.font = '500 15px ui-monospace, SFMono-Regular, Menlo, monospace';
  const date = new Date().toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
  ctx.fillText(date, 64, 536);
  ctx.fillText(`with ${counterparty.slice(0, 6)}…${counterparty.slice(-4)}`, 200, 536);
  if (txDigest) ctx.fillText(`tx ${txDigest.slice(0, 10)}…`, 470, 536);
  else if (sessionId) ctx.fillText(`session ${sessionId.slice(0, 10)}…`, 470, 536);

  ctx.fillStyle = '#111820';
  ctx.font = '600 18px "Inter", system-ui, sans-serif';
  ctx.fillText('Wallet-owned. One transaction.', 64, 578);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#8a5f1e';
  ctx.font = '800 22px "Inter", system-ui, sans-serif';
  ctx.fillText(FOOTER, W - 64, 578);
  ctx.textAlign = 'left';
}

export default function SettlementCard({
  gave,
  received,
  counterparty,
  sessionId,
  txDigest,
  receiptBase,
  roomId,
  address,
  onClose,
}: {
  gave: TradeItem[];
  received: TradeItem[];
  counterparty: string;
  sessionId: string;
  txDigest?: string;
  receiptBase?: string;
  roomId?: string;
  address: string;
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const receiptAttemptRef = useRef('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const { signPersonalMessage } = useWallet();
  useDialogA11y(dialogRef, onClose);
  const [preview, setPreview] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [proof, setProof] = useState<SettlementProof | null>(null);
  const [proofChecking, setProofChecking] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    draw(canvas, gave, received, counterparty, sessionId, txDigest);
    setPreview(canvas.toDataURL('image/png'));
  }, [gave, received, counterparty, sessionId, txDigest]);

  useEffect(() => {
    let live = true;
    setProofChecking(true);
    verifySettlementProof({ sessionId, txDigest, address }).then((next) => {
      if (live) { setProof(next); setProofChecking(false); }
    });
    return () => { live = false; };
  }, [sessionId, txDigest, address]);

  const proofDigest = proof?.txDigest ?? txDigest;
  const proofLink = proofDigest ? EXPLORER_TX(proofDigest) : '';
  const verified = Boolean(proof?.verified);
  const shareLink = receiptUrl || proofLink;
  const caption = IS_DEMO
    ? `Settled a direct trade: ${gave.length} item${gave.length === 1 ? '' : 's'} for ${received.length}.\n\nWallet-owned. One transaction.${shareLink ? `\n\n${shareLink}` : ''}`
    : `Settled a direct trade on FTW.AG: ${gave.length} item${gave.length === 1 ? '' : 's'} for ${received.length}.\n\nWallet-owned. One transaction.${shareLink ? `\n\n${shareLink}` : ''}`;

  useEffect(() => {
    if (!txDigest || !receiptBase || !roomId) return;
    const attemptKey = `${txDigest}:${address.toLowerCase()}`;
    if (receiptAttemptRef.current === attemptKey) return;
    receiptAttemptRef.current = attemptKey;
    let live = true;
    const timer = window.setTimeout(async () => {
      try {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const image = canvas.toDataURL('image/png');
        const bytes = Uint8Array.from(atob(image.split(',')[1]), (char) => char.charCodeAt(0));
        const imageHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
          .map((byte) => byte.toString(16).padStart(2, '0')).join('');
        const message = `${signatureDomain('ftw-receipt')}:${txDigest}:${sessionId}:${roomId}:${address.toLowerCase()}:${imageHash}`;
        const signed = await signPersonalMessage(new TextEncoder().encode(message));
        const res = await fetch(`${receiptBase.replace(/\/$/, '')}/api/receipts`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            digest: txDigest,
            sessionId,
            roomId,
            address,
            roomToken: roomSessionToken(address),
            counterparty,
            appUrl: window.location.origin,
            gave: gave.map((item) => ({ name: item.name, type: item.type })),
            received: received.map((item) => ({ name: item.name, type: item.type })),
            image,
            imageHash,
            signature: signed.signature,
          }),
        });
        const data = res.ok ? await res.json() : null;
        if (live && data?.url) setReceiptUrl(String(data.url));
      } catch {}
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [txDigest, receiptBase, roomId, sessionId, counterparty, address, gave, received, signPersonalMessage]);

  async function shareCard() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return;
    const file = new File([blob], IS_DEMO ? 'settlement.png' : 'ftw-settlement.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text: caption, title: IS_DEMO ? 'Settled' : 'Settled on FTW.AG' }).catch(() => {});
      return;
    }
    if (navigator.share) {
      await navigator.share({
        title: IS_DEMO ? 'Settled' : 'Settled on FTW.AG',
        text: caption,
        ...(shareLink ? { url: shareLink } : {}),
      }).catch(() => {});
      return;
    }
    download();
  }

  function download() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = IS_DEMO ? 'settlement.png' : 'ftw-settlement.png';
      link.click();
      URL.revokeObjectURL(url);
    }, 'image/png');
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Settlement card" className="modal record-modal" onClick={(event) => event.stopPropagation()}>
        <button className="modal-close" data-autofocus onClick={onClose} aria-label="Close settlement card">
          ×
        </button>
        <canvas ref={canvasRef} className="record-canvas" />
        <div className={`settlement-proof ${verified ? 'ok' : proofChecking ? 'checking' : 'warn'}`} role="status">
          <strong>{proofChecking ? 'Verifying settlement proof…' : verified ? 'Verified on chain' : 'Proof not verified'}</strong>
          <span>{proofChecking ? 'Checking session, transaction, checkpoint, and your receipt.' : proof?.reason}</span>
          {proof?.sessionStatus != null && <small>Session status: {proof.sessionStatus}</small>}
          {proof?.checkpoint && <small>Checkpoint: {proof.checkpoint}</small>}
          {proof?.txDigest && <a href={EXPLORER_TX(proof.txDigest)} target="_blank" rel="noreferrer">Settlement tx ↗</a>}
          {proof?.receiptId && <a href={EXPLORER_OBJECT(proof.receiptId)} target="_blank" rel="noreferrer">Receipt object ↗</a>}
          <small>Do not release any off-chain asset from a screenshot. Require this on-chain proof.</small>
        </div>
        {preview && <img referrerPolicy="no-referrer" className="record-preview" src={preview} alt="Settlement card" />}
        <div className="row">
          <button className="btn primary small" onClick={shareCard} disabled={proofChecking || !verified}>
            Share card
          </button>
          <a
            className="btn secondary small"
            href={verified ? `https://twitter.com/intent/tweet?text=${encodeURIComponent(caption)}` : undefined}
            target="_blank"
            rel="noreferrer"
            aria-disabled={!verified}
            onClick={(event) => { if (!verified) event.preventDefault(); }}
          >
            Post on X
          </a>
          <button className="btn ghost small" onClick={download}>
            Download PNG
          </button>
          <button className="btn ghost small" onClick={() => copyText(shareLink || caption)} disabled={proofChecking || !verified}>
            Copy link
          </button>
        </div>
        <p className="hint">
          {shareLink ? 'Share card opens your phone share sheet; Post on X includes the proof link.' : 'Download the PNG, then attach it to the post.'}
        </p>
        {shareLink && <p className="hint mono" style={{ overflowWrap: 'anywhere' }}>{shareLink}</p>}
      </div>
    </div>
  );
}
