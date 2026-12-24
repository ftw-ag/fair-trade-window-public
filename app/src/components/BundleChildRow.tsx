import { useState, type ReactNode } from 'react';
import { EXPLORER_OBJECT } from '../config';
import { copyText } from '../lib/clipboard';
import type { BundleContent } from '../lib/dynamicFields';
import { shortType } from '../lib/sui';

/** One child inside a bundle: artwork, readable identity, and a way out to its
 * exact object on Sui explorer. Shared by the preview, Item page and unbundle. */
export default function BundleChildRow({
  child,
  actions,
}: {
  child: BundleContent;
  actions?: ReactNode;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const rawType = child.valueType || child.nameType;
  const innerType = rawType.match(/::dynamic_field::Field<[^,]+,\s*(.+)>$/)?.[1] ?? rawType;
  const typeLabel = shortType(innerType);
  const name = child.name || typeLabel;
  const initials = Array.from(name.trim()).slice(0, 2).join('').toUpperCase() || '?';
  const image = child.image && !imageFailed ? child.image : '';

  return (
    <div className="bundle-row">
      <span className="bundle-child-art" aria-hidden="true">
        {image ? (
          <img
            src={image}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
          />
        ) : (
          initials
        )}
      </span>
      <span className="bundle-child-main">
        <span className="bundle-row-name">{name}</span>
        <span className="bundle-child-meta">
          {typeLabel}
          {child.valueAddress ? (
            <>
              {' · '}
              <button
                type="button"
                className="bundle-child-address"
                title="Copy full object address"
                onClick={() => void copyText(child.valueAddress!).catch(() => {})}
              >
                <span className="bundle-child-address-value">{child.valueAddress}</span>{' '}
                <span className="bundle-child-copy">Copy</span>
              </button>
            </>
          ) : null}
        </span>
      </span>
      <span className="bundle-actions">
        {actions}
        {child.valueAddress && (
          <a
            className="hint bundle-explorer-link"
            href={EXPLORER_OBJECT(child.valueAddress)}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${name} on Sui explorer`}
          >
            Open ↗
          </a>
        )}
      </span>
    </div>
  );
}
