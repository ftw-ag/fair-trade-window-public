import { useState } from 'react';
import { Transaction } from '@mysten/sui/transactions';
import { suiClient } from '../lib/sui';
import { useWallet } from '../lib/wallet';
import { MEME_TEMPLATE } from '../lib/memeTemplate';
import { rememberCurrency } from '../lib/coinRegistry';
import { FAUCET_URL } from '../config';

/**
 * Testnet memecoin maker. Each user publishes their own `MEME` package from a
 * precompiled template, so the coin type is unique and the TreasuryCap belongs
 * to them — not to FTW.
 */
export default function MemeMint({
  address,
  onMinted,
}: {
  address: string;
  onMinted: () => void | Promise<void>;
}) {
  const { signAndExecute } = useWallet();
  const [name, setName] = useState('My Meme');
  const [symbol, setSymbol] = useState('MEME');
  const [description, setDescription] = useState('A testnet community token for this desk');
  const [supply, setSupply] = useState('1000000000');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needsGas, setNeedsGas] = useState(false);
  const [note, setNote] = useState('');
  const [created, setCreated] = useState('');

  async function create() {
    const cleanName = name.trim();
    const cleanSymbol = symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    const cleanSupply = Number(supply);
    if (!cleanName || !cleanSymbol || !Number.isFinite(cleanSupply) || cleanSupply <= 0) {
      setError('Enter a name, symbol and positive initial supply.');
      return;
    }
    setBusy(true);
    setError('');
    setNeedsGas(false);
    setNote('Publishing your token package…');
    setCreated('');
    try {
      const publish = new Transaction();
      publish.setSender(address);
      const upgradeCap = publish.publish({
        modules: [...MEME_TEMPLATE.modules],
        dependencies: [...MEME_TEMPLATE.dependencies],
      });
      publish.transferObjects([upgradeCap], publish.pure.address(address));
      const published = await signAndExecute(publish);
      const full: any = await suiClient.waitForTransaction({
        digest: published.digest,
        include: { effects: true, objectTypes: true },
      });
      if (full?.$kind !== 'Transaction') throw new Error('Token publish failed.');
      const status = full.Transaction?.effects?.status;
      if (status && status.success === false) throw new Error(status.error ?? 'Token publish reverted.');
      const types = full.Transaction?.objectTypes ?? {};
      const packageId = Object.entries(types).find(([, type]) => String(type) === 'package')?.[0];
      if (!packageId) throw new Error('Published token package not found.');
      const coinType = `${packageId}::meme::MEME`;
      const units = BigInt(Math.round(cleanSupply * 1_000_000_000));

      setNote('Registering and minting your token…');
      const launch = new Transaction();
      launch.setSender(address);
      launch.moveCall({
        target: `${packageId}::meme::launch`,
        arguments: [
          launch.sharedObjectRef({ objectId: '0xc', mutable: true, initialSharedVersion: '590192911' }),
          launch.pure.string(cleanSymbol),
          launch.pure.string(cleanName),
          launch.pure.string(description.trim() || 'Created on this testnet desk'),
          launch.pure.u64(units),
        ],
      });
      const minted = await signAndExecute(launch);
      const mintFull: any = await suiClient.waitForTransaction({
        digest: minted.digest,
        include: { effects: true, objectTypes: true },
      });
      if (mintFull?.$kind !== 'Transaction') throw new Error('Token launch failed.');
      const mintStatus = mintFull.Transaction?.effects?.status;
      if (mintStatus && mintStatus.success === false) {
        throw new Error(mintStatus.error ?? 'Token launch reverted.');
      }
      const currencyId = Object.entries(mintFull.Transaction?.objectTypes ?? {}).find(([, type]) =>
        String(type).includes('::coin_registry::Currency<') && String(type).includes(packageId),
      )?.[0];
      if (currencyId) rememberCurrency(coinType, currencyId);
      setCreated(`${coinType}`);
      setNote(`Created ${cleanSymbol} · ${cleanName}`);
      await onMinted();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/insufficient SUI|gas selection|required budget/i.test(message)) {
        setNeedsGas(true);
        setError('This wallet is short on testnet SUI for launch gas. Top up from the testnet faucet and try again.');
      } else {
        setError(message);
      }
      setNote('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="meme-mint">
      <div className="meme-mint-copy">
        <p className="eyebrow">Memecoin · testnet</p>
        <h2>Launch a tradeable token</h2>
        <p className="hint">
          Each launch publishes its own Sui coin package and registers it in Sui's CoinRegistry.
          Supply is burn-only: the launch consumes the admin caps so the coin lists as a fungible token, and you can burn supply from Collection.
        </p>
      </div>
      <div className="meme-mint-form">
        <label className="field">
          <span>Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={64} placeholder="My Meme" />
        </label>
        <label className="field">
          <span>Symbol</span>
          <input className="input mono" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} maxLength={10} placeholder="MEME" />
        </label>
        <label className="field">
          <span>Initial supply</span>
          <input className="input mono" value={supply} onChange={(e) => setSupply(e.target.value)} inputMode="decimal" placeholder="1000000000" />
        </label>
        <label className="field meme-mint-description">
          <span>Description · optional</span>
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={180} placeholder="What is this token?" />
        </label>
        <button className="btn primary" onClick={create} disabled={busy || !name.trim() || !symbol.trim() || Number(supply) <= 0}>
          {busy ? 'Launching…' : 'Launch token'}
        </button>
        <p className="meme-mint-warning">
          Slush may say <strong>“Unable to preview this transaction”</strong> and
          <strong>“Site security not checked.”</strong> This is expected when a
          package is published: the app cannot preview newly published bytecode.
          Approve both signatures — publish, then mint and register.
        </p>
      </div>
      {error && (
        <div className="error">
          {error}
          {needsGas && (
            <> <a href={FAUCET_URL} target="_blank" rel="noreferrer">Open the testnet faucet ↗</a></>
          )}
        </div>
      )}
      {note && <p className="hint mono">{note}</p>}
      {created && (
        <div className="meme-created">
          <span>Coin type</span>
          <code className="mono">{created}</code>
        </div>
      )}
      <p className="hint generic-mint-note">
        Testnet only. Publishing costs gas. Supply is burn-only and admin caps are consumed;
        FTW never takes mint authority. The coin is registered natively with Sui.
      </p>
      <p className="hint">
        Need testnet SUI for gas? <a href={FAUCET_URL} target="_blank" rel="noreferrer">Open the Sui testnet faucet ↗</a>
      </p>
    </section>
  );
}
