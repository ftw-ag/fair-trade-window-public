import { useEffect, useMemo, useState } from 'react';
import {
  CETUS_FUNDED_MARKETS,
  cetusMarketById,
  spotPriceSuiPerToken,
} from '../lib/cetusSwap';
import { fetchCetusPoolSqrtPrice } from '../lib/cetusPools';

type Props = {
  disabled: boolean;
  v2: boolean;
  hasToken: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onAdd: (input: { marketId: string; amount: string; maxIn: string; slippageBps: number }) => void;
};

export default function CetusFundedTokenLeg({ disabled, v2, hasToken, open, onOpenChange, onAdd }: Props) {
  const [marketId, setMarketId] = useState(CETUS_FUNDED_MARKETS[0]?.id ?? 'usdt-test');
  const [amount, setAmount] = useState('');
  const [maxIn, setMaxIn] = useState('');
  const [slippagePercent, setSlippagePercent] = useState('1');
  const [sqrtPrice, setSqrtPrice] = useState<bigint | null>(null);
  const [priceError, setPriceError] = useState('');

  const market = cetusMarketById(marketId) ?? CETUS_FUNDED_MARKETS[0];
  const feePercent = Number(market.feeRate) / 10_000;

  useEffect(() => {
    let live = true;
    setSqrtPrice(null);
    setPriceError('');
    fetchCetusPoolSqrtPrice(market.poolId)
      .then((value) => {
        if (live) setSqrtPrice(value);
      })
      .catch((reason) => {
        if (live) setPriceError(reason instanceof Error ? reason.message : 'Could not read the Cetus pool.');
      });
    return () => {
      live = false;
    };
  }, [market.poolId]);

  const spotPrice = useMemo(
    () => (sqrtPrice == null ? null : spotPriceSuiPerToken(sqrtPrice, market.decimals)),
    [market.decimals, sqrtPrice],
  );
  const amountNumber = Number(amount);
  const slippageNumber = Number(slippagePercent);
  const suggestedMax = spotPrice != null && Number.isFinite(amountNumber) && amountNumber > 0
    && Number.isFinite(slippageNumber) && slippageNumber > 0
    ? (spotPrice * amountNumber * (1 + slippageNumber / 100) * 1.001).toFixed(4)
    : '';
  const slippageBps = Math.round(slippageNumber * 100);
  const canAdd = v2 && !hasToken && !disabled && Boolean(amount.trim()) && Boolean(maxIn.trim())
    && Number.isFinite(slippageNumber) && slippageBps >= 1 && slippageBps <= 5_000;

  return (
    <details
      className="cetus-leg"
      open={open}
      onToggle={(event) => onOpenChange?.(event.currentTarget.open)}
    >
      <summary>
        <span>Advanced · Cetus-funded token leg</span>
        <span className="hint">Optional</span>
      </summary>
      <p className="hint">
        Fund this token leg from SUI in the same deposit transaction. The swap requests the exact
        token amount for the session, stops at your price guard, and can never spend more than your
        SUI cap. Both terms are part of the room offer the other side accepts.
      </p>
      {!v2 && <p className="hint">Cetus-funded legs require a Terminus v2 room.</p>}
      {hasToken && <p className="hint">Remove the current token leg to add a Cetus-funded one.</p>}
      <div className="cetus-leg-grid">
        <label>
          <span>Market</span>
          <select
            value={marketId}
            onChange={(event) => setMarketId(event.target.value)}
            disabled={disabled || !v2}
            aria-label="Cetus market"
          >
            {CETUS_FUNDED_MARKETS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {Number(item.feeRate) / 10_000}% pool
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Token amount</span>
          <input
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="1.00"
            disabled={disabled || !v2}
            aria-label="Cetus-funded token amount"
          />
        </label>
        <label>
          <span>Max SUI in</span>
          <input
            inputMode="decimal"
            value={maxIn}
            onChange={(event) => setMaxIn(event.target.value)}
            placeholder={suggestedMax || '0.30'}
            disabled={disabled || !v2}
            aria-label="Maximum SUI spend"
          />
        </label>
        <label>
          <span>Slippage guard (%)</span>
          <input
            type="number"
            min={0.01}
            max={50}
            step={0.01}
            value={slippagePercent}
            onChange={(event) => setSlippagePercent(event.target.value)}
            disabled={disabled || !v2}
            aria-label="Cetus slippage guard percent"
          />
        </label>
      </div>
      <div className="cetus-leg-quote">
        {priceError ? (
          <span className="cetus-leg-error">{priceError}</span>
        ) : spotPrice == null ? (
          <span className="hint">Reading the live Cetus pool price…</span>
        ) : (
          <span className="hint">
            Spot: 1 {market.symbol} ≈ {spotPrice.toLocaleString(undefined, { maximumFractionDigits: 6 })} SUI
            {' · '}{feePercent}% pool fee · {market.note}
          </span>
        )}
        {suggestedMax && (
          <button
            type="button"
            className="btn ghost small"
            onClick={() => setMaxIn(suggestedMax)}
            disabled={disabled || !v2}
          >
            Use {suggestedMax} SUI
          </button>
        )}
      </div>
      <button
        type="button"
        className="btn secondary small"
        disabled={!canAdd}
        onClick={() => {
          if (!canAdd) return;
          onAdd({
            marketId: market.id,
            amount: amount.trim(),
            maxIn: maxIn.trim(),
            slippageBps,
          });
          setAmount('');
          setMaxIn('');
        }}
      >
        Add Cetus-funded leg
      </button>
    </details>
  );
}
