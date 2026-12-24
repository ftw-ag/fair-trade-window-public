import { useOwnedItems } from '../lib/useOwnedItems';
import type { OwnedItem } from '../lib/types';
import MagnifyIcon from './MagnifyIcon';
import { gradeLabel, gradeSymbol } from '../lib/grading';
import { useI18n } from '../lib/i18n';

/**
 * Read-only grid over the collection. Bundling and minting live on the
 * Collection page; the trade window only selects what already exists.
 */
export default function ItemGrid({
  address,
  selectedIds,
  max,
  disabled,
  onToggle,
  onPreview,
  priceFor,
  onOpenPrice,
  permissionless = false,
}: {
  address: string;
  selectedIds: string[];
  max: number;
  disabled?: boolean;
  onToggle: (item: OwnedItem) => void;
  onPreview?: (item: OwnedItem) => void;
  priceFor?: (item: OwnedItem) => { label: string; detail: string } | null;
  onOpenPrice?: (id: string) => void;
  permissionless?: boolean;
}) {
  const { t } = useI18n();
  const { visible, countFor, showMore, hasMore, remaining, loading } = useOwnedItems(address, 12, '', '', '', 'newest', true, permissionless);
  const selected = new Set(selectedIds.map((id) => id.toLowerCase()));
  const full = selected.size >= max;

  return (
    <>
      {permissionless && (
        <p className="hint picker-open-warning" role="note">
          {t('inventory.openWarning')}
        </p>
      )}
      <div className="grid inventory-grid picker-grid">
        {visible.length === 0 && !loading && (
          <p className="hint">{t('inventory.empty')}</p>
        )}
        {visible.map((item) => {
          const bundle = countFor(item.objectId);
          const isSelected = selected.has(item.objectId.toLowerCase());
          const blocked = disabled || (full && !isSelected);
          const price = priceFor?.(item) ?? null;
          return (
            <button
              key={item.objectId}
              type="button"
              className={`slot filled${bundle ? ' bundle' : ''}${isSelected ? ' picked' : ''}${item.type?.includes('::slab::Slab<') ? ` slab-slot slab-${item.slabScore != null ? gradeLabel(item.slabScore).toLowerCase() : 'gold'}` : ''}`}
              data-object-id={item.objectId}
              disabled={blocked}
              title={blocked && !disabled ? 'The offer is full' : item.name}
              onClick={() => onToggle({ ...item, bundle })}
            >
              {item.image ? <img referrerPolicy="no-referrer" className="slot-img" src={item.image} alt="" /> : null}
              {item.type?.includes('::slab::Slab<') && <span className="slot-slab-frame" />}
              {item.type?.includes('::slab::Slab<') && (
                <span className={`slot-slab-grade ${item.slabScore != null ? gradeLabel(item.slabScore).toLowerCase() : 'gold'}`}>
                  {item.slabScore != null ? gradeSymbol(item.slabScore) : 'SL'}
                </span>
              )}
              {price && (
                <span
                  className="slot-price"
                  role="link"
                  title={`${price.detail} — open item page`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenPrice?.(item.objectId);
                  }}
                >
                  {price.label}
                </span>
              )}
              <span className="slot-name">{item.name}</span>
              {item.unverified && <span className="slot-unverified">Unverified</span>}
              {onPreview && (
                <span
                  className="slot-expand"
                  role="button"
                  aria-label="Magnify item"
                  title="Magnify item"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onPreview(item);
                  }}
                >
                  <MagnifyIcon />
                </span>
              )}
              {item.type?.includes('::slab::Slab<') && (
                <span className="slot-type">{item.slabScore != null ? `${gradeLabel(item.slabScore)} SLAB` : 'SLAB'}</span>
              )}
              {bundle ? (
                <span className="slot-bundle">
                  <span className="slot-bundle-label">Bundle</span>
                  <span className="slot-bundle-count">{bundle}</span>
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {hasMore && (
        <button className="inventory-more" onClick={showMore}>
          Show {remaining} more
        </button>
      )}
    </>
  );
}
