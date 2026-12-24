import OfferSlot from './OfferSlot';
import type { TradeItem } from '../lib/types';

type Props = {
  items: TradeItem[];
  maxItems: number;
  onRemove?: (item: TradeItem) => void;
  onPreview?: (item: TradeItem) => void;
  onAdd?: () => void;
};

export default function OfferGrid({ items, maxItems, onRemove, onPreview, onAdd }: Props) {
  const visible = items.filter((item) => !item.coin);
  const slots = Math.max(1, visible.length);
  const columns = Math.min(3, slots);
  return (
    <>
      <div className={`grid grid-${columns} items-${slots}`}>
        {Array.from({ length: slots }).map((_, index) => {
          const item = visible[index];
          return (
            <OfferSlot
              key={item?.objectId ?? `empty-${index}`}
              item={item}
              title={item ? `${item.name} — click to remove` : onAdd ? 'Add your first item' : undefined}
              onClick={item ? (onRemove ? () => onRemove(item) : undefined) : onAdd}
              onPreview={onPreview}
            />
          );
        })}
      </div>
      {onAdd && visible.length > 0 && visible.length < maxItems && (
        <button type="button" className="trade-add-item" onClick={onAdd}>
          + Add item <span>{visible.length}/{maxItems}</span>
        </button>
      )}
    </>
  );
}
