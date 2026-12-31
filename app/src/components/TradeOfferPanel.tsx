import OfferGrid from './OfferGrid';
import TokenSlot from './TokenSlot';
import type { TradeItem } from '../lib/types';

type Props = {
  title: string;
  accepted: boolean;
  total: string;
  unpriced: number;
  items: TradeItem[];
  editable: boolean;
  maxItems: number;
  onRemove?: (item: TradeItem) => void;
  onPreview?: (item: TradeItem) => void;
  onAdd?: () => void;
  tokenOnAdd?: () => void;
  tokenOnAdvanced?: () => void;
  tokenOnRemove?: (item: TradeItem) => void;
  tokenOnQuickAdjust?: (delta: number) => void;
  tokenFlash?: 'added' | 'removed' | 'changed';
};

export default function TradeOfferPanel({
  title, accepted, total, unpriced, items, editable, maxItems,
  onRemove, onPreview, onAdd, tokenOnAdd, tokenOnRemove, tokenOnQuickAdjust, tokenFlash,
  tokenOnAdvanced,
}: Props) {
  return (
    <div className="side">
      <h3>{title} · {accepted ? 'accepted' : 'not accepted'}</h3>
      <div className="side-total">
        <span>Est. total</span>
        <strong>{total}</strong>
        {unpriced > 0 && <small>{unpriced} unpriced</small>}
      </div>
      <OfferGrid items={items} maxItems={maxItems} onRemove={onRemove} onPreview={onPreview} onAdd={onAdd} />
      <TokenSlot
        items={items}
        editable={editable}
        onAdd={tokenOnAdd}
        onAdvanced={tokenOnAdvanced}
        onRemove={tokenOnRemove}
        onQuickAdjust={tokenOnQuickAdjust}
        flash={tokenFlash}
      />
    </div>
  );
}
