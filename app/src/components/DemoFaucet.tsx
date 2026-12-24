import { useEffect, useState } from 'react';
import { useWallet } from '../lib/wallet';
import { suiClient } from '../lib/sui';
import { USDC_COIN_TYPE } from '../config';
import { normalizeMoveType } from '../lib/sui';

export default function DemoFaucet({ address }: { address: string }) {
  const { isTestWallet } = useWallet();
  const [sui, setSui] = useState<bigint | null>(null);
  const [usdc, setUsdc] = useState<bigint | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function load() {
    try {
      const suiRes: any = await suiClient.getBalance({ owner: address });
      const tokenRes: any = await suiClient.listBalances({ owner: address });
      setSui(BigInt(suiRes?.balance?.balance ?? 0));
      const row = (tokenRes?.balances ?? []).find((entry: any) => normalizeMoveType(String(entry.coinType)) === normalizeMoveType(USDC_COIN_TYPE));
      setUsdc(BigInt(row?.balance ?? 0));
    } catch {}
  }

  useEffect(() => {
    if (!address) return;
    void load();
    const timer = window.setInterval(() => void load(), 5_000);
    return () => window.clearInterval(timer);
  }, [address]);

  async function claim() {
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await fetch('/ftw-demo/fund', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Demo faucet unavailable.');
      setNotice(`Funded: 0.05 SUI${body.usdcFunded ? ' + 3 USDC' : ' (USDC reserve empty)'}.${body.digest ? ` Tx ${String(body.digest).slice(0, 10)}…` : ''}`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  if (!isTestWallet) return null;
  return (
    <section className="demo-faucet-panel">
      <div className="demo-faucet-copy">
        <p className="eyebrow">Demo faucet · testnet only</p>
        <h2>Test funds</h2>
        <div className="demo-faucet-balances">
          <span><small>SUI</small><strong>{sui == null ? '—' : (Number(sui) / 1e9).toFixed(3)}</strong></span>
          <span><small>USDC</small><strong>{usdc == null ? '—' : (Number(usdc) / 1e6).toFixed(2)}</strong></span>
        </div>
      </div>
      <div className="demo-faucet-actions">
        <button className="beast-claim-button demo-faucet-button" onClick={() => void claim()} disabled={busy}>
          <span>{busy ? 'Funding…' : 'Claim test funds'}</span>
          <small>0.05 SUI + 3 USDC</small>
        </button>
        <p className="beast-hint">One claim per wallet per day. These are testnet assets with no value.</p>
        {notice && <p className="hint">{notice}</p>}
        {error && <div className="error">{error}</div>}
      </div>
    </section>
  );
}
