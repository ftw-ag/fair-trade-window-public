import type { TradeItem } from '../lib/types';
import { useI18n } from '../lib/i18n';

type Props = {
  localItems: TradeItem[];
  theirItems: TradeItem[];
  youFee: string | null;
  themFee: string | null;
  youGuide: string | null;
  themGuide: string | null;
  onShowFee: () => void;
};

function describe(items: TradeItem[]) {
  const objects = items.filter((item) => !item.coin);
  const cash = items.find((item) => item.coin);
  const fund = cash?.coin?.fund;
  let funding: string | null = null;
  if (fund) {
    try {
      const maxIn = BigInt(fund.maxIn);
      const whole = maxIn / 1_000_000_000n;
      const fraction = (maxIn % 1_000_000_000n).toString().padStart(9, '0').slice(0, 4).replace(/0+$/, '');
      funding = `Cetus-funded · max ${whole.toLocaleString()}${fraction ? `.${fraction}` : ''} SUI in · ${(fund.slippageBps / 100).toFixed(2)}% price guard`;
    } catch {
      funding = 'Cetus-funded token leg';
    }
  }
  return {
    objects: objects.map((item) => item.name).join(' · ') || cash?.name || '',
    cash: objects.length > 0 ? cash?.name : null,
    funding,
  };
}

export default function TradeTermsCard({ localItems, theirItems, youFee, themFee, youGuide, themGuide, onShowFee }: Props) {
  const { t } = useI18n();
  const give = describe(localItems);
  const receive = describe(theirItems);

  return (
    <section className="trade-terms surface" aria-labelledby="trade-terms-title">
      <div className="trade-terms-head">
        <h3 id="trade-terms-title">{t('terms.before')}</h3>
        <span className="hint">{t('terms.nothingMoves')}</span>
      </div>
      <div className="trade-terms-grid">
        <div>
          <span className="hint">{t('room.youGive')}</span>
          <strong>{give.objects || t('common.nothing')}</strong>
          {give.cash && <span className="hint">{give.cash}</span>}
          {give.funding && <span className="hint">{give.funding}</span>}
        </div>
        <div>
          <span className="hint">{t('room.youReceive')}</span>
          <strong>{receive.objects || t('common.nothing')}</strong>
          {receive.cash && <span className="hint">{receive.cash}</span>}
          {receive.funding && <span className="hint">{receive.funding}</span>}
        </div>
        <div>
          <span className="hint">{t('terms.protocolFee')}</span>
          <div className="trade-fee-split">
            <span>{t('terms.you')} <b>{youFee ?? '—'}</b></span>
            <span>{t('terms.them')} <b>{themFee ?? '—'}</b></span>
          </div>
          <button className="btn ghost small" onClick={onShowFee}>{t('terms.howFees')}</button>
        </div>
        <div>
          <span className="hint">{t('terms.guide')}</span>
          <strong>
            {youGuide ?? '—'}
            <span className="trade-guide-sep"> / </span>
            {themGuide ?? '—'}
          </strong>
          <span className="hint">{t('terms.youThem')}</span>
        </div>
      </div>
      <p className="hint">
        {t('terms.either')}
      </p>
    </section>
  );
}
