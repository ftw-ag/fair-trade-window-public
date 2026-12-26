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
  // A fixed-capacity tray keeps the offer panel and the guest/header area
  // stationary while items come and go. Empty cells remain as quiet add slots.
  const slots = Array.from({ length: maxItems }, (_, index) => visible[index]);
  return (
    <>
      <div className={`grid grid-3 items-${maxItems}`}>
        {slots.map((item, index) => {
          return (
            <OfferSlot
              key={item?.objectId ?? `empty-${index}`}
              item={item}
              title={item ? `${item.name} — click to remove` : onAdd ? 'Add an item' : undefined}
              onClick={item ? (onRemove ? () => onRemove(item) : undefined) : onAdd}
              onPreview={onPreview}
              addLabel={!item && index === visible.length}
            />
          );
        })}
      </div>
      {onAdd && (
        <button type="button" className="trade-add-item" onClick={onAdd} disabled={visible.length >= maxItems}>
          + Add item <span>{visible.length}/{maxItems}</span>
        </button>
      )}
    </>
  );
}
