import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isEnokiWallet } from '@mysten/enoki';
import { useWallet } from '../lib/wallet';
import EnokiLogin from '../components/EnokiLogin';
import BeakerIcon from '../components/BeakerIcon';
import { useDialogA11y } from '../lib/useDialogA11y';
import { EXPLORER_OBJECT, EXPLORER_TX, IS_MAINNET } from '../config';
import { safeImageUrl } from '../lib/safeUrl';
import {
  buildMilliBuyTx,
  buildMilliLaunchTx,
  buildMilliMigrateTx,
  buildMilliPublishTx,
  buildMilliSellTx,
  buildMilliTestNftTx,
  fetchMilliFeed,
  fetchMilliNfts,
  launchIdFromDigest,
  listMilliCoinObjects,
  waitForMilliTx,
  waitForNewMilliCoin,
  type MilliCoinObject,
  type MilliLaunch,
  type MilliNft,
  type MilliTrade,
} from '../lib/milli';
import {
  formatMist,
  formatMilliTokens,
  milliFdvMist,
  milliPriceSui,
  milliProgressBps,
  milliTicker,
  parseDecimalToRaw,
  quoteMilliBuy,
  quoteMilliSell,
  rawToDecimal,
  shortAddress,
} from '../lib/milliMath';
import './labs.css';

const SLIPPAGE_BPS = 300n;
const FEED_REFRESH_MS = 12_000;

type FeedFilter = 'all' | 'live' | 'graduated' | 'cetus';
type ModalStage = 'idle' | 'publishing' | 'launching' | 'minting';

type PreparedCoin = {
  coin: MilliCoinObject;
  nft: MilliNft;
  name: string;
};

function launchIdFromPath(): string | null {
  const match = window.location.pathname.match(/^\/labs\/launch\/(0x[0-9a-f]{64})$/i);
  return match ? match[1] : null;
}

function timeAgo(ms: number): string {
  if (!ms) return '';
  const delta = Math.max(0, Date.now() - ms);
  if (delta < 60_000) return `${Math.max(1, Math.floor(delta / 1000))}s ago`;
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h ago`;
  return `${Math.floor(delta / 86_400_000)}d ago`;
}

function phaseLabel(phase: number): string {
  if (phase === 0) return 'ON THE CURVE';
  if (phase === 1) return 'CURVE CLOSED';
  return 'LIVE ON CETUS';
}

function phaseClass(phase: number): string {
  if (phase === 0) return 'is-live';
  if (phase === 1) return 'is-graduated';
  return 'is-migrated';
}

function friendlyTradeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/ETooLittleOut|abort.*13|code.?13/i.test(message)) return 'The price moved past your slippage guard. Nothing was filled. Refresh and try again.';
  if (/ECurveClosed|abort.*2|code.?2/i.test(message)) return 'This curve is complete. Trading is closed.';
  if (/ETooMuchBase|abort.*5|code.?5/i.test(message)) return 'That is more than the curve has sold.';
  if (/insufficient|gas|balance/i.test(message)) return 'Not enough SUI or tokens for this transaction.';
  if (/reject|declin|cancel/i.test(message)) return 'Transaction cancelled.';
  return message;
}

function friendlyMigrationError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/insufficient|gas|balance/i.test(message)) return 'Not enough SUI for the Cetus migration gas.';
  if (/reject|declin|cancel/i.test(message)) return 'Migration cancelled.';
  return message;
}

function Art({ image, name, className = '' }: { image?: string; name: string; className?: string }) {
  const src = safeImageUrl(image);
  return (
    <div className={`labs-art ${className}`}>
      {src ? (
        <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" />
      ) : (
        <span aria-hidden="true">{name.trim().slice(0, 1).toUpperCase() || 'M'}</span>
      )}
    </div>
  );
}

function WalletChoices() {
  const { wallets, connect, connectTestWallet, connecting, error } = useWallet();
  const regular = wallets.filter((wallet) => !isEnokiWallet(wallet as any));
  return (
    <div className="labs-wallet-choices">
      {regular.map((wallet) => (
        <button
          key={wallet.name}
          type="button"
          className="labs-btn labs-btn--dark labs-wallet-choice"
          disabled={connecting}
          onClick={() => void connect(wallet)}
        >
          {wallet.name || 'Connect wallet'}
        </button>
      ))}
      <EnokiLogin compact />
      {!IS_MAINNET && (
        <button
          type="button"
          className="labs-btn labs-btn--outline labs-wallet-choice"
          onClick={() => connectTestWallet()}
        >
          Use test wallet
        </button>
      )}
      {error && <p className="labs-error" role="alert">{error}</p>}
    </div>
  );
}

function ConnectModal({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogA11y(ref, onClose);
  return (
    <div className="labs-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="labs-panel labs-connect-panel" role="dialog" aria-modal="true" aria-label="Connect a Sui wallet" ref={ref}>
        <button type="button" className="labs-close" onClick={onClose} aria-label="Close wallet connection" data-autofocus>×</button>
        <p className="labs-eyebrow">CONNECT / SUI TESTNET</p>
        <h2>PLUG IN.</h2>
        <p className="labs-muted">Use a Sui wallet with testnet SUI. TEST WALLET is fastest for a fresh browser.</p>
        <WalletChoices />
      </div>
    </div>
  );
}

function LaunchModal({
  address,
  onClose,
  onLaunched,
}: {
  address: string;
  onClose: () => void;
  onLaunched: (id: string | null, digest: string, name: string) => void;
}) {
  const { signAndExecute } = useWallet();
  const ref = useRef<HTMLDivElement>(null);
  const [nfts, setNfts] = useState<MilliNft[]>([]);
  const [nftsLoading, setNftsLoading] = useState(true);
  const [nftsError, setNftsError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<ModalStage>('idle');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [prepared, setPrepared] = useState<PreparedCoin | null>(null);

  const selected = nfts.find((nft) => nft.objectId === selectedId) ?? null;
  const ticker = milliTicker(name.trim() || selected?.name || 'LABS');
  const locked = Boolean(prepared);

  const closeIfIdle = useCallback(() => {
    if (busy === 'idle') onClose();
  }, [busy, onClose]);
  useDialogA11y(ref, closeIfIdle);

  const refreshNfts = useCallback(async () => {
    setNftsLoading(true);
    setNftsError('');
    try {
      const next = await fetchMilliNfts(address);
      setNfts(next);
      if (selectedId) {
        const current = next.find((nft) => nft.objectId === selectedId);
        if (!current || current.locked) {
          setSelectedId('');
          setName('');
        }
      }
    } catch (err) {
      setNftsError(err instanceof Error ? err.message : String(err));
    } finally {
      setNftsLoading(false);
    }
  }, [address, selectedId]);

  useEffect(() => {
    void refreshNfts();
    // Run once on open; selecting an NFT must not re-fetch the whole wallet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);

  function pick(nft: MilliNft) {
    if (locked || nft.locked) return;
    setSelectedId(nft.objectId);
    setName(nft.name);
    setError('');
    setNote('');
  }

  async function mintTestNft() {
    setBusy('minting');
    setError('');
    setNote('Minting a test NFT…');
    try {
      const tx = buildMilliTestNftTx(`FTW LAB ${Math.floor(1000 + Math.random() * 9000)}`);
      await signAndExecute(tx);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await refreshNfts();
      setNote('Test NFT minted. Pick it from the grid.');
    } catch (err) {
      setError(friendlyTradeError(err));
      setNote('');
    } finally {
      setBusy('idle');
    }
  }

  async function launch() {
    if (!selected) {
      setError('Pick an NFT to sacrifice.');
      return;
    }
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Give the coin a name.');
      return;
    }
    setError('');
    let coin = prepared?.coin ?? null;
    const nft = prepared?.nft ?? selected;
    const finalName = prepared?.name ?? cleanName;
    try {
      if (!coin) {
        setBusy('publishing');
        setNote('1/2 · Publishing the immutable 1,000,000-supply coin package…');
        const before = new Set((await listMilliCoinObjects(address)).map((entry) => entry.objectId));
        const publishTx = await buildMilliPublishTx({
          name: cleanName,
          symbol: milliTicker(cleanName),
          image: nft.image,
        });
        await signAndExecute(publishTx);
        setNote('Coin package live. Waiting for the 1,000,000 tokens to appear…');
        coin = await waitForNewMilliCoin(address, before);
        setPrepared({ coin, nft, name: cleanName });
      }

      setBusy('launching');
      setNote('2/2 · Locking the NFT forever and opening the curve…');
      const launchTx = buildMilliLaunchTx({
        nftType: nft.type,
        nftId: nft.objectId,
        kioskId: nft.kioskId,
        kioskCapId: nft.kioskCapId,
        coinObjectId: coin.objectId,
        coinType: coin.coinType,
        name: finalName,
        image: nft.image,
      });
      const result = await signAndExecute(launchTx);
      setNote('Sacrificed. Waiting for the launch receipt…');
      const id = await launchIdFromDigest(result.digest);
      onLaunched(id, result.digest, finalName);
    } catch (err) {
      setError(friendlyTradeError(err));
      setNote(prepared ? 'The coin package is live, but the NFT lock did not complete. Use RETRY LOCK below.' : '');
    } finally {
      setBusy('idle');
    }
  }

  return (
    <div className="labs-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeIfIdle(); }}>
      <div className="labs-panel labs-launch-modal" role="dialog" aria-modal="true" aria-label="Sacrifice an NFT and launch FTW Labs" ref={ref}>
        <button type="button" className="labs-close" onClick={closeIfIdle} aria-label="Close launch" disabled={busy !== 'idle'} data-autofocus>×</button>
        <div className="labs-modal-head">
          <p className="labs-eyebrow">SACRIFICE MODE / ONE NFT → 1,000,000 TOKENS</p>
          <h2>{prepared ? 'FINISH THE SACRIFICE.' : 'PICK YOUR SACRIFICE.'}</h2>
          <p className="labs-muted">
            The NFT goes into the launch contract permanently. There is no unlock, no reclaim, and no redemption.
          </p>
        </div>

        {prepared ? (
          <div className="labs-prepared">
            <Art image={prepared.nft.image} name={prepared.nft.name} />
            <div>
              <span className="labs-chip">COIN READY</span>
              <h3>{prepared.name}</h3>
              <p className="labs-muted">The 1,000,000 tokens exist. Lock <strong>{prepared.nft.name}</strong> to open the curve.</p>
              <p className="labs-code">{prepared.coin.objectId}</p>
            </div>
          </div>
        ) : selected ? (
          <div className="labs-prepared labs-picked">
            <Art image={selected.image} name={selected.name} />
            <div>
              <span className="labs-chip">SELECTED FOR SACRIFICE</span>
              <h3>{selected.name}</h3>
              <p className="labs-muted">The selected object will be stored inside the launch contract. No unlock function ever reads it out.</p>
              <button
                type="button"
                className="labs-text-btn labs-change-pick"
                onClick={() => { setSelectedId(''); setName(''); setError(''); }}
                disabled={busy !== 'idle'}
              >
                ← CHANGE NFT
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="labs-pick-head">
              <span>YOUR INVENTORY</span>
              <button type="button" className="labs-text-btn" onClick={() => void refreshNfts()} disabled={nftsLoading || busy !== 'idle'}>
                {nftsLoading ? 'READING…' : 'REFRESH'}
              </button>
            </div>
            {nftsError && <p className="labs-error" role="alert">{nftsError}</p>}
            {nfts.length > 0 && (
              <div className="labs-nft-grid" role="listbox" aria-label="Choose an NFT">
                {nfts.map((nft) => (
                  <button
                    type="button"
                    key={nft.objectId}
                    role="option"
                    aria-selected={selectedId === nft.objectId}
                    className={`labs-nft-option${selectedId === nft.objectId ? ' is-selected' : ''}`}
                    onClick={() => pick(nft)}
                    disabled={busy !== 'idle' || Boolean(nft.locked)}
                  >
                    <Art image={nft.image} name={nft.name} />
                    <span>{nft.name}</span>
                    <small>
                      {nft.locked
                        ? 'LOCKED IN KIOSK · DELIST FIRST'
                        : `${nft.kioskId ? 'KIOSK' : 'WALLET'} · ${nft.type.split('::').slice(-2).join('::')}`}
                    </small>
                  </button>
                ))}
              </div>
            )}
            {!nftsLoading && nfts.length === 0 && (
              <div className="labs-empty-pick">
                <strong>No eligible NFTs found.</strong>
                <p>Nothing in your wallet or Kiosk can be sacrificed. Mint a free testnet NFT to try the full flow.</p>
                {!IS_MAINNET && (
                  <button type="button" className="labs-btn labs-btn--outline" onClick={() => void mintTestNft()} disabled={busy !== 'idle'}>
                    {busy === 'minting' ? 'MINTING…' : 'MINT A TEST NFT'}
                  </button>
                )}
              </div>
            )}
            {nfts.length > 0 && !IS_MAINNET && (
              <button type="button" className="labs-text-btn labs-mint-more" onClick={() => void mintTestNft()} disabled={busy !== 'idle'}>
                {busy === 'minting' ? 'MINTING…' : '+ MINT A TEST NFT'}
              </button>
            )}
          </>
        )}

        {(selected || prepared) && (
          <div className="labs-launch-form">
            <label className="labs-field">
              <span>COIN NAME</span>
              <input
                value={prepared?.name ?? name}
                onChange={(event) => setName(event.target.value)}
                maxLength={64}
                disabled={locked || busy !== 'idle'}
                placeholder="Name the sacrifice"
              />
              <small>${ticker} · fixed supply 1,000,000 · 9 decimals</small>
            </label>
            <div className="labs-warning">
              <span aria-hidden="true">!</span>
              <p><strong>The launch contract has no unlock function.</strong> The NFT is stored inside the shared launch object. You receive no tokens or SUI directly; the creator earns a share of trading fees.</p>
            </div>
            <button
              type="button"
              className="labs-btn labs-btn--acid labs-btn--big"
              onClick={() => void launch()}
              disabled={busy !== 'idle' || !selected}
            >
              {busy === 'publishing' ? 'PUBLISHING COIN…' : busy === 'launching' ? 'LOCKING FOREVER…' : prepared ? 'RETRY LOCK' : 'SACRIFICE & LAUNCH'}
            </button>
          </div>
        )}

        {error && <p className="labs-error labs-error--box" role="alert">{error}</p>}
        {note && <p className="labs-note" aria-live="polite">{note}</p>}
        <p className="labs-fineprint">Two wallet signatures: publish coin, then lock NFT. Publishing needs about 1.5 SUI of testnet gas. The per-launch coin is immutable; migrated Cetus LP positions are permanently locked.</p>
      </div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="labs-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

function TradePanel({
  launch,
  account,
  onConnect,
  onTraded,
  refreshKey,
}: {
  launch: MilliLaunch;
  account: { address: string } | null;
  onConnect: () => void;
  onTraded: (digest: string) => void;
  refreshKey: number;
}) {
  const { signAndExecute } = useWallet();
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [buyInput, setBuyInput] = useState('0.10');
  const [sellInput, setSellInput] = useState('');
  const [coins, setCoins] = useState<MilliCoinObject[]>([]);
  const [coinsLoading, setCoinsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [lastDigest, setLastDigest] = useState('');

  useEffect(() => {
    let alive = true;
    if (!account) {
      setCoins([]);
      return;
    }
    setCoinsLoading(true);
    listMilliCoinObjects(account.address)
      .then((all) => {
        if (alive) setCoins(all.filter((coin) => coin.coinType.toLowerCase() === launch.coinType.toLowerCase()));
      })
      .catch(() => {
        if (alive) setCoins([]);
      })
      .finally(() => {
        if (alive) setCoinsLoading(false);
      });
    return () => { alive = false; };
  }, [account, launch.coinType, refreshKey]);

  const balance = coins.reduce((sum, coin) => sum + coin.balance, 0n);
  const closed = launch.phase !== 0;

  const buyQuoteResult = useMemo(() => {
    if (closed || !account) return { quote: null as ReturnType<typeof quoteMilliBuy> | null, error: '' };
    const raw = parseDecimalToRaw(buyInput, 9);
    if (raw === null || raw <= 0n) return { quote: null, error: buyInput.trim() ? 'Enter a valid SUI amount.' : '' };
    try {
      return { quote: quoteMilliBuy(launch, raw), error: '' };
    } catch (err) {
      return { quote: null, error: err instanceof Error ? err.message : String(err) };
    }
  }, [account, buyInput, closed, launch]);

  const sellQuoteResult = useMemo(() => {
    if (closed || !account) return { quote: null as ReturnType<typeof quoteMilliSell> | null, error: '' };
    const raw = parseDecimalToRaw(sellInput, 9);
    if (raw === null || raw <= 0n) return { quote: null, error: sellInput.trim() ? 'Enter a valid token amount.' : '' };
    if (raw > balance) return { quote: null, error: 'Not enough tokens in this wallet.' };
    try {
      return { quote: quoteMilliSell(launch, raw), error: '' };
    } catch (err) {
      return { quote: null, error: err instanceof Error ? err.message : String(err) };
    }
  }, [account, balance, closed, launch, sellInput]);

  async function trade() {
    if (!account) {
      onConnect();
      return;
    }
    setError('');
    setNote('');
    setLastDigest('');
    const raw = parseDecimalToRaw(side === 'buy' ? buyInput : sellInput, 9);
    if (raw === null || raw <= 0n) {
      setError(side === 'buy' ? 'Enter a SUI amount.' : 'Enter a token amount.');
      return;
    }
    setBusy(true);
    try {
      if (side === 'buy') {
        const quote = quoteMilliBuy(launch, raw);
        const minOut = (quote.baseOut * (10_000n - SLIPPAGE_BPS)) / 10_000n;
        const tx = buildMilliBuyTx({ launch, quoteInMist: quote.quoteGross, minBaseOut: minOut });
        const result = await signAndExecute(tx);
        await waitForMilliTx(result.digest);
        setLastDigest(result.digest);
        setNote(`Bought ${formatMilliTokens(quote.baseOut)} $${launch.ticker} for ${formatMist(quote.quoteGross, 4)} SUI.`);
        onTraded(result.digest);
      } else {
        const quote = quoteMilliSell(launch, raw);
        const minOut = (quote.netQuote * (10_000n - SLIPPAGE_BPS)) / 10_000n;
        const tx = buildMilliSellTx({ launch, coinObjectIds: coins.map((coin) => coin.objectId), baseInRaw: raw, minQuoteOut: minOut });
        const result = await signAndExecute(tx);
        await waitForMilliTx(result.digest);
        setLastDigest(result.digest);
        setSellInput('');
        setNote(`Sold ${formatMilliTokens(raw)} $${launch.ticker} for ${formatMist(quote.netQuote, 4)} SUI.`);
        onTraded(result.digest);
      }
    } catch (err) {
      setError(friendlyTradeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function migrate() {
    if (!account) {
      onConnect();
      return;
    }
    setError('');
    setNote('');
    setLastDigest('');
    setBusy(true);
    try {
      const tx = buildMilliMigrateTx({
        launchId: launch.id,
        nftType: launch.nftType,
        coinType: launch.coinType,
      });
      const result = await signAndExecute(tx);
      await waitForMilliTx(result.digest);
      setLastDigest(result.digest);
      setNote('Migrated to Cetus. The full-range LP position is locked permanently.');
      onTraded(result.digest);
    } catch (err) {
      setError(friendlyMigrationError(err));
    } finally {
      setBusy(false);
    }
  }

  if (!account && !closed) {
    return (
      <aside className="labs-trade-panel">
        <p className="labs-eyebrow">TRADE</p>
        <h2>PLUG IN TO APE.</h2>
        <p className="labs-muted">Connect a Sui wallet to buy or sell on the curve.</p>
        <button type="button" className="labs-btn labs-btn--acid labs-btn--big" onClick={onConnect}>CONNECT WALLET</button>
      </aside>
    );
  }

  return (
    <aside className="labs-trade-panel" aria-label="Trade launch">
      {!closed && (
        <div className="labs-side-tabs" role="tablist" aria-label="Trade side">
          <button type="button" role="tab" aria-selected={side === 'buy'} className={side === 'buy' ? 'is-active' : ''} onClick={() => { setSide('buy'); setError(''); setNote(''); }}>BUY</button>
          <button type="button" role="tab" aria-selected={side === 'sell'} className={side === 'sell' ? 'is-active' : ''} onClick={() => { setSide('sell'); setError(''); setNote(''); }}>SELL</button>
        </div>
      )}

      {closed ? (
        launch.phase === 2 ? (
          <div className="labs-closed">
            <span className="labs-chip">LIVE ON CETUS</span>
            <h3>The curve moved to Cetus.</h3>
            {launch.migration ? (
              <>
                <p className="labs-muted">
                  {formatMilliTokens(launch.migration.baseUsed, 0)} ${launch.ticker} and {formatMist(launch.migration.quoteUsed, 4)} SUI are locked in a full-range Cetus position.
                </p>
                <a className="labs-btn labs-btn--outline labs-btn--small" href={EXPLORER_OBJECT(launch.migration.poolId)} target="_blank" rel="noreferrer">VIEW CETUS POOL ↗</a>
              </>
            ) : (
              <p className="labs-muted">The Cetus position is locked. Waiting for its migration receipt to index…</p>
            )}
            <p className="labs-fineprint">LP principal is permanently locked. Creator fee collection is the next upgrade.</p>
          </div>
        ) : (
          <div className="labs-closed">
            <span className="labs-chip labs-chip--orange">CURVE CLOSED</span>
            <h3>Ready for Cetus.</h3>
            <p className="labs-muted">
              {formatMilliTokens(launch.lpReserve, 0)} tokens and {formatMist(launch.curveQuote, 4)} SUI are reserved for the Cetus position. Any wallet can trigger the migration; the funds can only go into the locked position.
            </p>
            <button type="button" className="labs-btn labs-btn--acid labs-btn--big" onClick={() => void migrate()} disabled={busy}>
              {busy ? 'MIGRATING…' : account ? 'MIGRATE TO CETUS' : 'CONNECT TO MIGRATE'}
            </button>
          </div>
        )
      ) : side === 'buy' ? (
        <>
          <label className="labs-field labs-amount-field">
            <span>PAY WITH SUI</span>
            <div>
              <input
                inputMode="decimal"
                value={buyInput}
                onChange={(event) => setBuyInput(event.target.value.replace(/[^0-9.]/g, ''))}
                placeholder="0.00"
                aria-label="SUI to spend"
              />
              <b>SUI</b>
            </div>
          </label>
          <div className="labs-quote-row">
            <span>You receive</span>
            <strong>{buyQuoteResult.quote ? `${formatMilliTokens(buyQuoteResult.quote.baseOut)} $${launch.ticker}` : '—'}</strong>
          </div>
          <div className="labs-quote-row labs-quote-row--small">
            <span>Min. received · 3% guard</span>
            <span>{buyQuoteResult.quote ? formatMilliTokens((buyQuoteResult.quote.baseOut * (10_000n - SLIPPAGE_BPS)) / 10_000n) : '—'}</span>
          </div>
          {buyQuoteResult.quote?.finishesCurve && (
            <p className="labs-success">This buy completes the curve. Only {formatMist(buyQuoteResult.quote.quoteGross, 4)} SUI is charged; the excess is refunded.</p>
          )}
          {buyQuoteResult.error && <p className="labs-error" role="alert">{buyQuoteResult.error}</p>}
          <button type="button" className="labs-btn labs-btn--acid labs-btn--big" onClick={() => void trade()} disabled={busy || !buyQuoteResult.quote}>
            {busy ? 'SENDING…' : `BUY $${launch.ticker}`}
          </button>
        </>
      ) : (
        <>
          <div className="labs-balance-line">
            <span>YOUR {launch.ticker}</span>
            <strong>{coinsLoading ? '…' : formatMilliTokens(balance)}</strong>
          </div>
          <label className="labs-field labs-amount-field">
            <span>SELL TOKENS</span>
            <div>
              <input
                inputMode="decimal"
                value={sellInput}
                onChange={(event) => setSellInput(event.target.value.replace(/[^0-9.]/g, ''))}
                placeholder="0.00"
                aria-label={`${launch.ticker} to sell`}
              />
              <button type="button" className="labs-max" onClick={() => setSellInput(rawToDecimal(balance, 9, 9))} disabled={balance <= 0n}>MAX</button>
            </div>
          </label>
          <div className="labs-quote-row">
            <span>You receive</span>
            <strong>{sellQuoteResult.quote ? `${formatMist(sellQuoteResult.quote.netQuote, 4)} SUI` : '—'}</strong>
          </div>
          <div className="labs-quote-row labs-quote-row--small">
            <span>Min. received · 3% guard</span>
            <span>{sellQuoteResult.quote ? formatMist((sellQuoteResult.quote.netQuote * (10_000n - SLIPPAGE_BPS)) / 10_000n, 4) : '—'}</span>
          </div>
          {sellQuoteResult.error && <p className="labs-error" role="alert">{sellQuoteResult.error}</p>}
          <button type="button" className="labs-btn labs-btn--acid labs-btn--big" onClick={() => void trade()} disabled={busy || !sellQuoteResult.quote || coinsLoading}>
            {busy ? 'SENDING…' : `SELL $${launch.ticker}`}
          </button>
        </>
      )}

      {error && <p className="labs-error labs-error--box" role="alert">{error}</p>}
      {note && (
        <p className="labs-note" aria-live="polite">
          {note}{lastDigest && <> <a href={EXPLORER_TX(lastDigest)} target="_blank" rel="noreferrer">tx ↗</a></>}
        </p>
      )}
      {!closed ? (
        <div className="labs-trade-foot">
          <span>1% curve fee</span>
          <span>50% to creator</span>
          <span>3% max slippage</span>
        </div>
      ) : (
        <div className="labs-trade-foot">
          <span>{launch.phase === 2 ? 'CETUS FULL RANGE' : 'PERMISSIONLESS MIGRATION'}</span>
          <span>PRINCIPAL LOCKED</span>
        </div>
      )}
    </aside>
  );
}

export default function LabsPage() {
  const { account } = useWallet();
  const [feed, setFeed] = useState<MilliLaunch[]>([]);
  const [trades, setTrades] = useState<MilliTrade[]>([]);
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedError, setFeedError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(launchIdFromPath);
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [connectOpen, setConnectOpen] = useState(false);
  const [launchOpen, setLaunchOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [lastTradeNote, setLastTradeNote] = useState('');
  const [lastLaunchDigest, setLastLaunchDigest] = useState('');

  const loadFeed = useCallback(async (quiet = false) => {
    if (!quiet) setFeedLoading(true);
    try {
      const next = await fetchMilliFeed();
      setFeed(next.launches);
      setTrades(next.trades);
      setFeedError('');
    } catch (err) {
      console.error('FTW Labs feed failed', err);
      setFeedError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!quiet) setFeedLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFeed();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadFeed(true);
    }, FEED_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [loadFeed]);

  useEffect(() => {
    const previous = document.title;
    document.title = 'FTW Labs — One NFT. One million tokens.';
    const onPop = () => setSelectedId(launchIdFromPath());
    window.addEventListener('popstate', onPop);
    return () => {
      document.title = previous;
      window.removeEventListener('popstate', onPop);
    };
  }, []);

  useEffect(() => {
    if (account) setConnectOpen(false);
    else setLaunchOpen(false);
  }, [account]);

  const selected = useMemo(() => feed.find((launch) => launch.id === selectedId) ?? null, [feed, selectedId]);
  const filtered = useMemo(() => {
    if (filter === 'live') return feed.filter((launch) => launch.phase === 0);
    if (filter === 'graduated') return feed.filter((launch) => launch.phase === 1);
    if (filter === 'cetus') return feed.filter((launch) => launch.phase === 2);
    return feed;
  }, [feed, filter]);
  const recentTrades = useMemo(
    () => selected ? trades.filter((trade) => trade.launchId === selected.id).slice(0, 14) : [],
    [selected, trades],
  );

  function openConnect() {
    setConnectOpen(true);
  }

  function startLaunch() {
    if (!account) {
      openConnect();
      return;
    }
    setLaunchOpen(true);
  }

  function openLaunch(id: string) {
    window.history.pushState({}, '', `/labs/launch/${id}`);
    setSelectedId(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goHome() {
    window.history.pushState({}, '', '/labs');
    setSelectedId(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleLaunched(id: string | null, digest: string, name: string) {
    setLaunchOpen(false);
    setLastLaunchDigest(digest);
    setLastTradeNote('Launching…');
    await new Promise((resolve) => setTimeout(resolve, 800));
    await loadFeed();
    setRefreshKey((key) => key + 1);
    setLastTradeNote('');
    if (id) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const next = await fetchMilliFeed();
        setFeed(next.launches);
        setTrades(next.trades);
        if (next.launches.some((launch) => launch.id === id)) break;
        await new Promise((resolve) => setTimeout(resolve, 650));
      }
      openLaunch(id);
      return;
    }
    // If the event index is a beat behind, find the newest launch matching
    // the creator, name, and digest's transaction; the digest link stays visible.
    for (let attempt = 0; attempt < 8; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      const next = await fetchMilliFeed();
      setFeed(next.launches);
      setTrades(next.trades);
      const found = next.launches.find((launch) => launch.creator === account?.address && launch.name === name);
      if (found) {
        openLaunch(found.id);
        return;
      }
    }
    setFeedError(`Launch submitted (${shortAddress(digest)}) but the feed has not indexed it yet. Refresh in a moment.`);
  }

  async function handleTraded(_digest: string) {
    setRefreshKey((key) => key + 1);
    await new Promise((resolve) => setTimeout(resolve, 800));
    await loadFeed(true);
  }

  return (
    <div className="labs-root">
      <div className="labs-ribbon" role="region" aria-label="FTW Labs">
        <span className="labs-ribbon-brand"><BeakerIcon size={13} /> FTW LABS</span><i />
        <span>ONE NFT → 1,000,000 TOKENS</span><i />
        <span>LOCKED FOREVER</span><i />
        <span>SUI TESTNET PREVIEW</span>
      </div>
      <main>
        {selectedId ? (
          <section className="labs-launch-view">
            <button type="button" className="labs-back" onClick={goHome}>← THE FEED</button>
            {!selected && feedLoading ? (
              <div className="labs-loading">READING THE CHAIN…</div>
            ) : !selected ? (
              <div className="labs-not-found">
                <p className="labs-eyebrow">NOT FOUND</p>
                <h1>That sacrifice isn&apos;t here.</h1>
                <p className="labs-muted">It may still be indexing. Give it a second, or go back to the feed.</p>
                {feedError && <p className="labs-error labs-error--box" role="alert">{feedError}</p>}
                <button type="button" className="labs-btn labs-btn--acid" onClick={goHome}>BACK TO THE FEED</button>
              </div>
            ) : (
              <>
                <div className="labs-launch-grid">
                  <article className="labs-launch-art-card">
                    <div className="labs-launch-art-wrap">
                      <Art image={selected.image} name={selected.name} />
                      <div className="labs-launch-badge">
                        <span className={`labs-live-dot${selected.phase === 0 ? '' : selected.phase === 1 ? ' is-done' : ' is-migrated'}`} />
                        {phaseLabel(selected.phase)}
                      </div>
                      <span className="labs-launch-seq">#{selected.sequence}</span>
                    </div>
                    <div className="labs-launch-art-meta">
                      <div>
                        <p className="labs-eyebrow">SACRIFICED / {timeAgo(selected.createdAtMs).toUpperCase()}</p>
                        <h1>{selected.name}</h1>
                        <p className="labs-launch-ticker">${selected.ticker}</p>
                      </div>
                      <div className="labs-locked-stamp">LOCKED<br />FOREVER</div>
                    </div>
                    <div className="labs-launch-creator">
                      <span>CREATOR</span>
                      <code>{shortAddress(selected.creator)}</code>
                      <span className="labs-dot-sep">·</span>
                      <a href={`${EXPLORER_OBJECT(selected.id)}`} target="_blank" rel="noreferrer">OBJECT ↗</a>
                    </div>
                  </article>

                  <TradePanel
                    launch={selected}
                    account={account ? { address: account.address } : null}
                    onConnect={openConnect}
                    onTraded={(digest) => void handleTraded(digest)}
                    refreshKey={refreshKey}
                  />
                </div>

                <div className="labs-stat-grid">
                  <Stat label="FDV" value={`${formatMist(milliFdvMist(selected), 2)} SUI`} hint="price × 1,000,000 supply" />
                  <Stat label="CURVE RAISED" value={`${formatMist(selected.curveQuote, 4)} SUI`} hint={`${milliPriceSui(selected).toFixed(7)} SUI / token`} />
                  <Stat label="TOKENS SOLD" value={formatMilliTokens(800_000_000_000_000n - selected.curveBase, 0)} hint={`${(milliProgressBps(selected) / 100).toFixed(2)}% of the 800,000 curve`} />
                  <Stat
                    label={selected.phase === 2 ? 'CETUS LP' : 'LP RESERVE'}
                    value={formatMilliTokens(selected.phase === 2 && selected.migration ? selected.migration.baseUsed : selected.lpReserve, 0)}
                    hint={selected.phase === 2 ? 'locked full-range position' : selected.phase === 1 ? 'ready for Cetus migration' : 'held for Cetus migration'}
                  />
                </div>

                <section className="labs-lower-grid">
                  <div className="labs-panel labs-history">
                    <div className="labs-panel-head">
                      <div>
                        <p className="labs-eyebrow">ON-CHAIN TAPE</p>
                        <h2>RECENT TRADES</h2>
                      </div>
                      <span className="labs-live-label"><i /> LIVE</span>
                    </div>
                    {recentTrades.length === 0 ? (
                      <p className="labs-muted labs-empty-history">No trades yet. The first buyer sets the tape.</p>
                    ) : (
                      <div className="labs-trade-table-wrap">
                        <table className="labs-trade-table">
                          <thead><tr><th>AGE</th><th>SIDE</th><th>TOKENS</th><th>SUI</th><th>WALLET</th></tr></thead>
                          <tbody>
                            {recentTrades.map((trade, index) => (
                              <tr key={`${trade.atMs}-${trade.trader}-${index}`}>
                                <td>{timeAgo(trade.atMs)}</td>
                                <td className={trade.isBuy ? 'is-buy' : 'is-sell'}>{trade.isBuy ? 'BUY' : 'SELL'}</td>
                                <td>{formatMilliTokens(trade.baseAmount, 0)}</td>
                                <td>{formatMist(trade.quoteGross, 4)}</td>
                                <td>{shortAddress(trade.trader)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                  <div className="labs-panel labs-mechanism">
                    <p className="labs-eyebrow">THE MECHANISM</p>
                    <h2>ONE WAY IN.</h2>
                    <ul>
                      <li><b>0</b><span>NFT redemption paths. It stays inside the launch forever.</span></li>
                      <li><b>800,000</b><span>tokens sold on the curve. The other 200,000 wait for graduation.</span></li>
                      <li><b>40 SUI</b><span>net raised triggers graduation and closes the curve.</span></li>
                      <li><b>50%</b><span>of the 1% curve fee goes to the creator.</span></li>
                    </ul>
                    <p className="labs-fineprint">At graduation, anyone can move the reserve into a locked full-range Cetus position. The NFT never leaves custody.</p>
                  </div>
                </section>
              </>
            )}
          </section>
        ) : (
          <>
            <section className="labs-hero">
              <div className="labs-hero-glow" aria-hidden="true" />
              <div className="labs-hero-copy">
                <p className="labs-eyebrow">THE FTW LAUNCH BENCH FOR THINGS YOU OWN</p>
                <h1>ONE NFT.<br /><em>ONE MILLION</em><br />TOKENS.</h1>
                <p className="labs-lede">Lock the NFT forever. Launch a fixed-supply coin on a live curve. No presale. No team bag. No way back.</p>
                <div className="labs-hero-actions">
                  <button type="button" className="labs-btn labs-btn--acid labs-btn--hero" onClick={startLaunch}>SACRIFICE AN NFT <span>↗</span></button>
                  <a className="labs-hero-link" href="#feed">SEE THE FEED <span>↓</span></a>
                </div>
                {lastTradeNote && <p className="labs-note">{lastTradeNote}</p>}
                {lastLaunchDigest && !lastTradeNote && <p className="labs-note">Latest launch: <a href={EXPLORER_TX(lastLaunchDigest)} target="_blank" rel="noreferrer">tx {shortAddress(lastLaunchDigest)} ↗</a></p>}
              </div>
              <div className="labs-ticket" aria-label="The FTW Labs rule">
                <div className="labs-ticket-top"><span>THE LAB RULE</span><span>01 / 01</span></div>
                <div className="labs-ticket-main">
                  <span className="labs-ticket-small">1 NFT</span>
                  <span className="labs-ticket-arrow">→</span>
                  <strong>1,000,000</strong>
                  <span className="labs-ticket-unit">TOKENS</span>
                </div>
                <div className="labs-ticket-foot"><span>LOCKED FOREVER</span><span>FTW.AG / LABS</span></div>
              </div>
            </section>

            <div className="labs-proof-strip">
              <span><b>1,000,000</b> FIXED SUPPLY</span>
              <span><b>80%</b> CURVE INVENTORY</span>
              <span><b>1%</b> CURVE FEE</span>
              <span><b>0</b> UNLOCK FUNCTIONS</span>
            </div>

            <section id="feed" className="labs-feed-section">
              <div className="labs-section-head">
                <div>
                  <p className="labs-eyebrow">LIVE FROM THE CURVE</p>
                  <h2>WHAT JUST GOT<br /><em>SACRIFICED.</em></h2>
                </div>
                <div className="labs-feed-controls">
                  <div className="labs-filters" role="tablist" aria-label="Filter launches">
                    {(['all', 'live', 'graduated', 'cetus'] as FeedFilter[]).map((value) => (
                      <button key={value} type="button" role="tab" aria-selected={filter === value} className={filter === value ? 'is-active' : ''} onClick={() => setFilter(value)}>
                        {value === 'all' ? 'ALL' : value === 'live' ? 'ON THE CURVE' : value === 'graduated' ? 'CURVE CLOSED' : 'ON CETUS'}
                      </button>
                    ))}
                  </div>
                  <button type="button" className="labs-text-btn" onClick={() => void loadFeed()} disabled={feedLoading}>{feedLoading ? 'SYNCING…' : 'SYNC'}</button>
                </div>
              </div>

              {feedError && <div className="labs-error labs-error--box" role="alert">{feedError}</div>}
              {feedLoading && feed.length === 0 ? (
                <div className="labs-loading">READING THE CHAIN…</div>
              ) : filtered.length === 0 ? (
                <div className="labs-empty-feed">
                  <div className="labs-empty-glyph" aria-hidden="true">Ø</div>
                  <div>
                    <h3>{feed.length === 0 ? 'NOTHING SACRIFICED YET.' : 'NOTHING IN THIS LANE YET.'}</h3>
                    <p className="labs-muted">{feed.length === 0 ? 'The first launch is the hardest. Put an NFT on the pyre.' : 'Try another filter, or be the next launch.'}</p>
                    <button type="button" className="labs-btn labs-btn--acid" onClick={startLaunch}>SACRIFICE AN NFT</button>
                  </div>
                </div>
              ) : (
                <div className="labs-grid">
                  {filtered.map((launch) => {
                    const progress = Math.min(100, milliProgressBps(launch) / 100);
                    const symbol = `$${launch.ticker}`;
                    return (
                      <button type="button" className="labs-card" key={launch.id} onClick={() => openLaunch(launch.id)}>
                        <div className="labs-card-art">
                          <Art image={launch.image} name={launch.name} />
                          <span className={`labs-status ${phaseClass(launch.phase)}`}>
                            <i />{phaseLabel(launch.phase)}
                          </span>
                          <span className="labs-card-seq">#{launch.sequence}</span>
                          <span className="labs-card-age">{timeAgo(launch.createdAtMs)}</span>
                        </div>
                        <div className="labs-card-body">
                          <div className="labs-card-title"><h3>{launch.name}</h3><span>{symbol}</span></div>
                          <div className="labs-card-stats">
                            <div><span>FDV</span><strong>{formatMist(milliFdvMist(launch), 2)} SUI</strong></div>
                            <div><span>RAISED</span><strong>{formatMist(launch.curveQuote, 3)} SUI</strong></div>
                          </div>
                          <div className="labs-progress"><i style={{ width: `${progress}%` }} /></div>
                          <div className="labs-card-foot"><span>{progress.toFixed(1)}% of curve</span><span>VIEW ↗</span></div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="labs-explainer">
              <div>
                <p className="labs-eyebrow">NO ROADMAP. JUST A CURVE.</p>
                <h2>THE NFT IS THE<br /><em>ORIGIN STORY.</em></h2>
              </div>
              <div className="labs-explainer-cols">
                <p><strong>01 / Pick the object.</strong> A testnet PFP, a game item, a digital mistake. If your wallet holds it and the type can be stored, it can be sacrificed.</p>
                <p><strong>02 / The curve opens.</strong> 1,000,000 tokens exist at launch. 800,000 sit in the curve. Buyers push the price up; sellers push it back down.</p>
                <p><strong>03 / 40 SUI and it&apos;s over.</strong> At 40 SUI of net proceeds the curve closes and 200,000 tokens plus the raise are ready for the Cetus position.</p>
              </div>
            </section>
          </>
        )}
        <p className="labs-beta-note"><BeakerIcon size={13} /> FTW LABS · TESTNET EXPERIMENT · UNAUDITED · CETUS MIGRATION ENABLED</p>
      </main>
      {connectOpen && <ConnectModal onClose={() => setConnectOpen(false)} />}
      {launchOpen && account && (
        <LaunchModal
          address={account.address}
          onClose={() => setLaunchOpen(false)}
          onLaunched={(id, digest, name) => void handleLaunched(id, digest, name)}
        />
      )}
    </div>
  );
}
