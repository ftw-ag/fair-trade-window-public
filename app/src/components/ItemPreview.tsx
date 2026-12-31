import { useEffect, useRef, useState } from 'react';
import { EXPLORER_OBJECT } from '../config';
import { fetchObjectForPage } from '../lib/sui';
import { collectionDisplay } from '../lib/collections';
import MetalGradeCard from './MetalGradeCard';
import { fetchBundleContents, type BundleContent } from '../lib/dynamicFields';
import type { TradeItem } from '../lib/types';
import { useDialogA11y } from '../lib/useDialogA11y';
import BundleChildRow from './BundleChildRow';
import TokenIcon from './TokenIcon';
import TokenVerificationBadge from './TokenVerificationBadge';
import { tokenVerification, useTokenRecognition } from '../lib/verifiedTokens';
import { safeImageUrl } from '../lib/safeUrl';

export default function ItemPreview({
  item,
  seedContents,
  onOpen,
  onClose,
  panel = false,
  tokenizeHref,
}: {
  item: TradeItem;
  seedContents?: BundleContent[];
  onOpen?: () => void;
  onClose: () => void;
  panel?: boolean;
  tokenizeHref?: string;
}) {
  // A bundle created moments ago is known locally before the read path catches
  // up; start from that so the contents never flash as empty.
  const [contents, setContents] = useState<BundleContent[] | null>(seedContents ?? null);
  const [details, setDetails] = useState<any>(null);
  const [zoomed, setZoomed] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogA11y(dialogRef, onClose);
  useTokenRecognition();
  const isSlab = /::slab::Slab</.test(item.type);
  const slabScore = Number(details?.grade ?? item.slabScore ?? 0);
  const inner = details?.item ?? {};
  const innerType = isSlab ? (item.type.match(/Slab<(.*)>$/)?.[1] ?? item.type) : item.type;
  const displayBrand = inner?.brand ?? details?.brand ?? item.brand;
  const coinType = item.coin ? (item.type.match(/Coin<(.+)>/)?.[1] ?? item.type) : '';
  const coinVerification = item.coin ? tokenVerification(coinType) : null;
  const coinSymbol = (item.name.split(' ').pop() || 'TOKEN').toUpperCase();

  useEffect(() => {
    setZoomed(false);
    if (item.coin) return;
    fetchObjectForPage(item.objectId)
      .then((res) => setDetails(res?.object?.json ?? null))
      .catch(() => setDetails(null));
  }, [item.objectId, item.coin]);

  useEffect(() => {
    if (seedContents?.length) setContents(seedContents);
    let live = true;
    fetchBundleContents(item.objectId).then((list) => {
      // Only replace the seed with a real answer, never with a lagging empty.
      if (live && (list.length > 0 || !seedContents?.length)) setContents(list);
    });
    return () => {
      live = false;
    };
  }, [item.objectId, seedContents]);

  return (
    <div className={panel ? 'preview-panel-backdrop' : 'modal-backdrop'} onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={item.name} className={`${panel ? 'preview-panel' : 'modal'}${zoomed ? ' zoomed' : ''}`} onClick={(event) => event.stopPropagation()}>
        <button className="modal-close" data-autofocus onClick={onClose} aria-label="Close preview">
          ×
        </button>
        <button className="preview-close-mobile" onClick={onClose} aria-label="Close enlarged image">
          ×
        </button>
        {isSlab ? (
          <div className="preview-slab-card">
            <MetalGradeCard
              score={slabScore}
              name={String(inner.name ?? item.name)}
              image={String(inner.image_url ?? item.image ?? '')}
              subject={item.objectId}
              serial={Number(details?.slab_serial ?? 0) || undefined}
            />
          </div>
        ) : item.coin ? (
          <div className="preview-token-art">
            <TokenIcon symbol={coinSymbol} verified={coinVerification?.verified ?? false} />
          </div>
        ) : item.image ? (
          <button
            type="button"
            className={`preview-image-button${zoomed ? ' is-zoomed' : ''}`}
            onClick={() => setZoomed((value) => !value)}
            aria-label={zoomed ? 'Click to fit image' : 'Click to magnify image'}
            title={zoomed ? 'Click to fit' : 'Click to magnify'}
          >
            <img referrerPolicy="no-referrer" className="preview-img" src={safeImageUrl(item.image)} alt={item.name} />
            <span className="preview-zoom-hint">{zoomed ? 'Click to fit' : 'Click to magnify'}</span>
          </button>
        ) : (
          <div className="preview-img preview-empty">{item.name.slice(0, 2)}</div>
        )}
        {item.coin ? (
          <div className="preview-title-row">
            <h2>{item.name}</h2>
            {coinVerification && <TokenVerificationBadge verification={coinVerification} />}
          </div>
        ) : (
          <>
            <h2>{item.name}</h2>
            <p className="hint">{collectionDisplay(innerType, displayBrand).label}</p>
          </>
        )}
        {item.coin ? (
          <p className="hint mono">{item.coin.amount} base units</p>
        ) : (
          <>
            <div className="preview-facts">
              <span><b>Brand</b> {collectionDisplay(innerType, displayBrand).issuer}</span>
              <span><b>Collection</b> {collectionDisplay(innerType, displayBrand).collection}</span>
              {details?.serial != null && <span><b>Serial</b> #{String(details.serial)}</span>}
              {details?.supply != null && <span><b>Supply</b> {String(details.supply)}</span>}
              {details?.face != null && <span><b>Face</b> {String(details.face)}</span>}
              {details?.luster != null && <span><b>Luster</b> {String(details.luster)}</span>}
            </div>
            <p className="hint mono">{item.objectId}</p>
          </>
        )}
        {!item.coin && contents && contents.length > 0 && (
          <div className="bundle-contents">
            <div className="bundle-flag">
              Bundle · {contents.length} {contents.length === 1 ? 'item' : 'items'}
            </div>
            <div className="hint bundle-title">Contents</div>
            {contents.map((entry, index) => (
              <BundleChildRow key={`${entry.valueAddress ?? index}`} child={entry} />
            ))}
          </div>
        )}
        {!item.coin && (item.bundle ?? 0) > 0 && contents && contents.length === 0 && (
          <p className="hint">No bundle contents found.</p>
        )}
        {!item.coin && (
          <div className="row">
            {onOpen && (
              <button className="btn primary small" onClick={onOpen}>
                Open item page
              </button>
            )}
            {tokenizeHref && (
              <a className="btn secondary small" href={tokenizeHref}>
                Tokenize on VaultCurve
              </a>
            )}
            <a
              className="btn ghost small"
              href={EXPLORER_OBJECT(item.objectId)}
              target="_blank"
              rel="noreferrer"
            >
              View on explorer
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
