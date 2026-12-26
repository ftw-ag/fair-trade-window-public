import { useRef } from 'react';
import MagnifyIcon from './MagnifyIcon';
import { gradeLabel, gradeSymbol } from '../lib/grading';
import { shortType } from '../lib/sui';
import type { TradeItem } from '../lib/types';
import { useI18n } from '../lib/i18n';
import { safeImageUrl } from '../lib/safeUrl';

type Props = {
  item?: TradeItem & { image?: string };
  onClick?: () => void;
  title?: string;
  onPreview?: (item: TradeItem) => void;
  addLabel?: boolean;
};

export default function OfferSlot({ item, onClick, title, onPreview, addLabel = true }: Props) {
  const { t } = useI18n();
  const timer = useRef<number | null>(null);
  const longPress = useRef(false);

  const start = () => {
    if (!item || !onPreview) return;
    longPress.current = false;
    timer.current = window.setTimeout(() => {
      longPress.current = true;
      onPreview(item);
    }, 450);
  };
  const stop = () => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  };
  const slab = item?.type?.includes('::slab::Slab<');

  return (
    <button
      type="button"
      className={`slot${item ? ' filled' : ''}${item?.image ? ' has-image' : ''}${!item && onClick ? ' empty-add' : ''}${item?.bundle ? ' bundle' : ''}${slab ? ` slab-slot slab-${item?.slabScore != null ? gradeLabel(item.slabScore).toLowerCase() : 'gold'}` : ''}`}
      onClick={() => {
        if (longPress.current) {
          longPress.current = false;
          return;
        }
        onClick?.();
      }}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      disabled={!onClick && !onPreview}
      title={title}
      aria-label={!item ? (onClick ? 'Add item' : 'Empty item slot') : undefined}
      data-object-id={item?.objectId}
      data-bundle={item?.bundle || undefined}
    >
      {item ? (
        <>
          {item.image ? <img referrerPolicy="no-referrer" className="slot-img" src={safeImageUrl(item.image)} alt="" /> : null}
          {slab && <span className="slot-slab-frame" />}
          <span className="slot-name">{item.name}</span>
          {slab && (
            <span className={`slot-slab-grade ${item.slabScore != null ? gradeLabel(item.slabScore).toLowerCase() : 'gold'}`}>
              {item.slabScore != null ? gradeSymbol(item.slabScore) : 'SL'}
            </span>
          )}
          <span className="slot-type">
            {slab ? `${item.slabScore != null ? gradeLabel(item.slabScore) : 'SLAB'} SLAB` : shortType(item.type)}
          </span>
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
        </>
      ) : onClick && addLabel ? (
        <span className="slot-add">{t('room.addItem')}</span>
      ) : onClick ? (
        <span className="slot-add slot-add-icon" aria-hidden="true">+</span>
      ) : null}
    </button>
  );
}
