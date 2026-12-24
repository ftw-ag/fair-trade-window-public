import { useEffect, useState } from 'react';
import { USDC_COIN_TYPE } from '../config';
import { normalizeMoveType, suiClient } from '../lib/sui';

export default function BalanceChip({ address }: { address: string }) {
  const [mist, setMist] = useState<bigint | null>(null);
  const [usdc, setUsdc] = useState<bigint | null>(null);

  useEffect(() => {
    let live = true;

    async function load() {
      try {
        const res: any = await suiClient.getBalance({ owner: address });
        if (live) setMist(BigInt(res?.balance?.balance ?? 0));
      } catch {}
      try {
        const res: any = await suiClient.listBalances({ owner: address });
        const wanted = normalizeMoveType(USDC_COIN_TYPE);
        const row = (res?.balances ?? []).find(
          (entry: any) => normalizeMoveType(String(entry.coinType)) === wanted,
        );
        if (live) setUsdc(BigInt(row?.balance ?? 0));
      } catch {
        // Keep the last known value; a transient RPC error is not a zero balance.
      }
    }

    load();
    const timer = window.setInterval(load, 5_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [address]);

  const suiValue = mist === null ? '—' : (Number(mist) / 1e9).toFixed(3);
  const usdcValue =
    usdc === null
      ? '—'
      : (Number(usdc) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 2 });

  return (
    <span className="balance-group">
      <span className="balance-chip usdc" title="USDC balance">
        {usdcValue} USDC
      </span>
      <span className="balance-chip sui" title="SUI balance">
        {suiValue} SUI
      </span>
    </span>
  );
}
