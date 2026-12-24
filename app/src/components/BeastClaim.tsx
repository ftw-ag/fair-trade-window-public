import { useEffect, useState } from 'react';
import { Transaction } from '@mysten/sui/transactions';
import { useWallet } from '../lib/wallet';
import { suiClient, isBeast } from '../lib/sui';
import { BEASTS, BEAST_BOARD, BEAST_PACKAGE } from '../lib/beasts';

type Beast = { objectId: string; serial: number; species: number; rarity: number; claimedMs: number };

export default function BeastClaim({ address }: { address: string }) {
  const { signAndExecute } = useWallet();
  const [beasts, setBeasts] = useState<Beast[]>([]);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function refresh() {
    if (!address) return [];
    try {
      const all: any[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 20; page++) {
        const res: any = await suiClient.listOwnedObjects({ owner: address, limit: 200, cursor, include: { json: true, type: true } });
        all.push(...(res?.objects ?? []));
        if (!res?.hasNextPage || !res?.cursor) break;
        cursor = res.cursor;
      }
      const board: any = await suiClient.getObject({ objectId: BEAST_BOARD, include: { json: true } });
      const rows = all
        .filter((obj: any) => isBeast(String(obj.type || '')))
        .map((obj: any) => {
          const j = obj.json ?? {};
          return { objectId: obj.objectId, serial: Number(j.serial ?? 0), species: Number(j.species ?? 0), rarity: Number(j.rarity ?? 0), claimedMs: Number(j.claimedMs ?? j.claimed_ms ?? 0) };
        })
        .sort((a: Beast, b: Beast) => b.serial - a.serial);
      setBeasts(rows);
      const j = board?.object?.json ?? {};
      setRemaining(j.remaining == null ? null : Number(j.remaining));
      return rows;
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); return []; }
  }

  useEffect(() => { void refresh(); const timer = window.setInterval(() => { void refresh(); }, 8000); return () => window.clearInterval(timer); }, [address]);

  async function claimFive() {
    setBusy(true); setError(''); setNotice('');
    try {
      if (!address) throw new Error('Connect a wallet first.');
      if (beasts.length + 5 > 10) throw new Error(`A 5-drop needs five open claim slots. This wallet has ${10 - beasts.length} left.`);
      if (remaining != null && remaining < 5) throw new Error('Fewer than five Aetherlings remain.');
      const before = new Set(beasts.map((b) => b.objectId));
      const tx = new Transaction();
      for (let i = 0; i < 5; i++) {
        tx.moveCall({ target: `${BEAST_PACKAGE}::beasts::claim`, arguments: [tx.object(BEAST_BOARD)] });
      }
      await signAndExecute(tx);
      await new Promise((resolve) => window.setTimeout(resolve, 1800));
      const after = await refresh();
      const pulled = after.filter((b) => !before.has(b.objectId));
      const names = pulled.map((b) => BEASTS[b.species - 1]?.name).filter(Boolean);
      setNotice(`5 Aetherlings claimed in one transaction${names.length ? ': ' + names.join(' · ') : '.'}`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  const canDrop = Boolean(address) && beasts.length + 5 <= 10 && (remaining == null || remaining >= 5);

  return (
    <section className="beast-demo beast-demo-compact">
      <div className="beast-head">
        <div>
          <p className="eyebrow">Controlled demo · Sui testnet</p>
          <h2>Aetherlings</h2>
          <p className="beast-sub">A five-creature drop, minted in one transaction. Maximum 10 per wallet.</p>
        </div>
        <div className="beast-counter"><strong>{remaining ?? '—'}</strong><span>left</span><small>{Math.max(0, 10 - beasts.length)} claim slots</small></div>
      </div>
      <div className="beast-claim-row">
        <button className="beast-claim-button" onClick={() => void claimFive()} disabled={busy || !canDrop}>
          <span>{busy ? 'Minting the drop…' : beasts.length + 5 > 10 ? 'Wallet limit reached' : 'Mint the 5-drop'}</span>
          <small>5 Aetherlings · one transaction</small>
        </button>
        <p className="beast-hint">Free testnet mint. Your wallet pays Sui gas. The five creatures appear in your collection below.</p>
      </div>
      {error && <div className="error">{error}</div>}
      {notice && <p className="hint">{notice}</p>}
      {beasts.length > 0 && (
        <div className="beast-owned-list">
          <div className="beast-owned-head"><strong>Your Aetherlings</strong><span>{beasts.length}/10 · <button type="button" className="beast-refresh" onClick={() => void refresh()}>Refresh</button></span></div>
          <div className="beast-owned-grid">
            {beasts.map((beast) => {
              const meta = BEASTS[beast.species - 1];
              return <article className="beast-owned-card" key={beast.objectId}><div className="beast-owned-art"><img src={meta?.image} alt={meta?.name ?? `Species ${beast.species}`} loading="lazy" /><span>#{beast.serial}</span></div><div className="beast-owned-meta"><strong>{meta?.name ?? `Species ${beast.species}`}</strong><span>{meta ? meta.rarity : 'unknown'}</span><code>{beast.objectId.slice(0, 10)}…</code></div></article>;
            })}
          </div>
        </div>
      )}
    </section>
  );
}
