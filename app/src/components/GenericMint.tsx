import { useState } from 'react';
import { Transaction } from '@mysten/sui/transactions';
import { buildMintTestNft } from '../lib/sui';
import { useWallet } from '../lib/wallet';

/**
 * User-facing generic NFT minter. This is deliberately NOT FTW MINT:
 * no brand, cap, fee, policy, or collection claims. It creates a plain
 * testnet object so a new user can immediately try a trade.
 */
export default function GenericMint({ onMinted }: { onMinted: () => void | Promise<void> }) {
  const { signAndExecute } = useWallet();
  const [name, setName] = useState('My first trade item');
  const [image, setImage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  async function mint() {
    const clean = name.trim();
    if (!clean) return;
    setBusy(true);
    setError('');
    setNote('Minting a plain testnet NFT…');
    try {
      const tx = new Transaction();
      buildMintTestNft(tx, clean, image.trim());
      const result = await signAndExecute(tx);
      setNote(`Minted · ${result.digest}`);
      await onMinted();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setNote('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="generic-mint">
      <div className="generic-mint-copy">
        <p className="eyebrow">Generic NFT · testnet</p>
        <h2>Mint a test item</h2>
        <p className="hint">
          A plain testnet NFT with no brand, cap, fee, or collection claims. Mint one
          and it appears in your collection immediately.
        </p>
      </div>
      <div className="generic-mint-form">
        <label className="field">
          <span>Name</span>
          <input
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="My first trade item"
            maxLength={80}
          />
        </label>
        <label className="field">
          <span>Image URL · optional</span>
          <input
            className="input"
            value={image}
            onChange={(event) => setImage(event.target.value)}
            placeholder="https://…"
          />
        </label>
        <button className="btn primary" onClick={mint} disabled={busy || !name.trim()}>
          {busy ? 'Minting…' : 'Mint generic NFT'}
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      {note && <p className="hint mono">{note}</p>}
      <p className="hint generic-mint-note">
        This is a testnet object, not an FTW collection item. It can still be traded,
        bundled, or used to try the room.
      </p>
    </section>
  );
}
