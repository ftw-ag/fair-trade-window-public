import { useCallback, useEffect, useState } from 'react';
import { Transaction } from '@mysten/sui/transactions';
import { useWallet } from '../lib/wallet';
import { buildKioskTake, fetchKioskItems, type KioskItem } from '../lib/kiosk';

export default function KioskInventoryPanel({ address, onChanged }: { address: string; onChanged: () => void }) {
  const { signAndExecute } = useWallet();
  const [items, setItems] = useState<KioskItem[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!address) return;
    try {
      const next = await fetchKioskItems(address);
      setItems(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [address]);

  useEffect(() => { void load(); }, [load]);

  async function move(item: KioskItem) {
    setBusy(item.objectId); setError('');
    try {
      const tx = new Transaction();
      buildKioskTake(tx, item.kioskId, item.capId, item.objectId, item.itemType, address);
      await signAndExecute(tx);
      await load();
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(''); }
  }

  if (!items.length && !error) return null;

  return (
    <section className="inventory kiosk-inventory">
      <div className="inventory-head">
        <h2>In a Kiosk</h2>
        <span className="hint">{items.length} item{items.length === 1 ? '' : 's'} · move to wallet before trading</span>
      </div>
      {error && <p className="hint" style={{ color: 'var(--red)' }}>{error}</p>}
      {items.map((item) => (
        <article className="listing" key={item.objectId}>
          {item.image ? <img referrerPolicy="no-referrer" className="listing-img" src={item.image} alt="" /> : <span className="listing-img empty" />}
          <div className="listing-body">
            <strong>{item.name}</strong>
            <span className="hint">held by a Kiosk, not your wallet{item.royaltyBps ? ` · ${item.royaltyBps / 100}% creator royalty` : ''}</span>
          </div>
          {item.locked ? <span className="hint kiosk-locked">Locked by the creator</span> : (
            <button className="btn secondary small" onClick={() => void move(item)} disabled={Boolean(busy)}>
              {busy === item.objectId ? 'Moving…' : 'Move to wallet'}
            </button>
          )}
        </article>
      ))}
    </section>
  );
}
