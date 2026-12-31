import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isEnokiWallet } from '@mysten/enoki';
import { useWallet } from '../lib/wallet';
import EnokiLogin from '../components/EnokiLogin';
import { useDialogA11y } from '../lib/useDialogA11y';
import { EXPLORER_OBJECT, EXPLORER_TX, IS_MAINNET, SUI_NETWORK_LABEL } from '../config';
import { safeImageUrl } from '../lib/safeUrl';
import {
  buildMilliBuyTx,
  buildMilliLaunchTx,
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
import './milli.css';

const SLIPPAGE_BPS = 300n;
const FEED_REFRESH_MS = 12_000;

type FeedFilter = 'all' | 'live' | 'graduated';
type ModalStage = 'idle' | 'publishing' | 'launching' | 'minting';

type PreparedCoin = {
  coin: MilliCoinObject;
  nft: MilliNft;
  name: string;
};

function launchIdFromPath(): string | null {
  const match = window.location.pathname.match(/^\/milli\/launch\/(0x[0-9a-f]{64})$/i);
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

function friendlyTradeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/ETooLittleOut|abort.*13|code.?13/i.test(message)) return 'The price moved past your slippage guard. Nothing was filled. Refresh and try again.';
  if (/ECurveClosed|abort.*2|code.?2/i.test(message)) return 'This curve is complete. Trading is closed.';
  if (/ETooMuchBase|abort.*5|code.?5/i.test(message)) return 'That is more than the curve has sold.';
  if (/insufficient|gas|balance/i.test(message)) return 'Not enough SUI or tokens for this transaction.';
  if (/reject|declin|cancel/i.test(message)) return 'Transaction cancelled.';
  return message;
}

function Art({ image, name, className = '' }: { image?: string; name: string; className?: string }) {
  const src = safeImageUrl(image);
  return (
    <div className={`milli-art ${className}`}>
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
    <div className="milli-wallet-choices">
      {regular.map((wallet) => (
        <button
          key={wallet.name}
          type="button"
          className="milli-btn milli-btn--dark milli-wallet-choice"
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
          className="milli-btn milli-btn--outline milli-wallet-choice"
          onClick={() => connectTestWallet()}
        >
          Use test wallet
        </button>
      )}
      {error && <p className="milli-error" role="alert">{error}</p>}
    </div>
  );
}

function ConnectModal({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogA11y(ref, onClose);
  return (
    <div className="milli-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="milli-panel milli-connect-panel" role="dialog" aria-modal="true" aria-label="Connect a Sui wallet" ref={ref}>
        <button type="button" className="milli-close" onClick={onClose} aria-label="Close wallet connection" data-autofocus>×</button>
        <p className="milli-eyebrow">CONNECT / SUI TESTNET</p>
        <h2>PLUG IN.</h2>
        <p className="milli-muted">Use a Sui wallet with testnet SUI. TEST WALLET is fastest for a fresh browser.</p>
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
  const ticker = milliTicker(name.trim() || selected?.name || 'MILLI');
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
      if (selectedId && !next.some((nft) => nft.objectId === selectedId)) {
        setSelectedId('');
        setName('');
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
    if (locked) return;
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
      const tx = buildMilliTestNftTx(`MILLI TEST ${Math.floor(1000 + Math.random() * 9000)}`);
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
    <div className="milli-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeIfIdle(); }}>
      <div className="milli-panel milli-launch-modal" role="dialog" aria-modal="true" aria-label="Sacrifice an NFT and launch MILLI" ref={ref}>
        <button type="button" className="milli-close" onClick={closeIfIdle} aria-label="Close launch" disabled={busy !== 'idle'} data-autofocus>×</button>
        <div className="milli-modal-head">
          <p className="milli-eyebrow">SACRIFICE MODE / ONE NFT → 1,000,000 TOKENS</p>
          <h2>{prepared ? 'FINISH THE SACRIFICE.' : 'PICK YOUR SACRIFICE.'}</h2>
          <p className="milli-muted">
            The NFT goes into the launch contract permanently. There is no unlock, no reclaim, and no redemption.
          </p>
        </div>

        {prepared ? (
          <div className="milli-prepared">
            <Art image={prepared.nft.image} name={prepared.nft.name} />
            <div>
              <span className="milli-chip">COIN READY</span>
              <h3>{prepared.name}</h3>
              <p className="milli-muted">The 1,000,000 tokens exist. Lock <strong>{prepared.nft.name}</strong> to open the curve.</p>
              <p className="milli-code">{prepared.coin.objectId}</p>
            </div>
          </div>
        ) : selected ? (
          <div className="milli-prepared milli-picked">
            <Art image={selected.image} name={selected.name} />
            <div>
              <span className="milli-chip">SELECTED FOR SACRIFICE</span>
              <h3>{selected.name}</h3>
              <p className="milli-muted">The selected object will be stored inside the launch contract. No unlock function ever reads it out.</p>
              <button
                type="button"
                className="milli-text-btn milli-change-pick"
                onClick={() => { setSelectedId(''); setName(''); setError(''); }}
                disabled={busy !== 'idle'}
              >
                ← CHANGE NFT
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="milli-pick-head">
              <span>YOUR WALLET OBJECTS</span>
              <button type="button" className="milli-text-btn" onClick={() => void refreshNfts()} disabled={nftsLoading || busy !== 'idle'}>
                {nftsLoading ? 'READING…' : 'REFRESH'}
              </button>
            </div>
            {nftsError && <p className="milli-error" role="alert">{nftsError}</p>}
            {nfts.length > 0 && (
              <div className="milli-nft-grid" role="listbox" aria-label="Choose an NFT">
                {nfts.map((nft) => (
                  <button
                    type="button"
                    key={nft.objectId}
                    role="option"
                    aria-selected={selectedId === nft.objectId}
                    className={`milli-nft-option${selectedId === nft.objectId ? ' is-selected' : ''}`}
                    onClick={() => pick(nft)}
                    disabled={busy !== 'idle'}
                  >
                    <Art image={nft.image} name={nft.name} />
                    <span>{nft.name}</span>
                    <small>{nft.type.split('::').slice(-2).join('::')}</small>
                  </button>
                ))}
              </div>
            )}
            {!nftsLoading && nfts.length === 0 && (
              <div className="milli-empty-pick">
                <strong>No named objects found.</strong>
                <p>Mint a free testnet NFT to try the full sacrifice.</p>
                {!IS_MAINNET && (
                  <button type="button" className="milli-btn milli-btn--outline" onClick={() => void mintTestNft()} disabled={busy !== 'idle'}>
                    {busy === 'minting' ? 'MINTING…' : 'MINT A TEST NFT'}
                  </button>
                )}
              </div>
            )}
            {nfts.length > 0 && !IS_MAINNET && (
              <button type="button" className="milli-text-btn milli-mint-more" onClick={() => void mintTestNft()} disabled={busy !== 'idle'}>
                {busy === 'minting' ? 'MINTING…' : '+ MINT A TEST NFT'}
              </button>
            )}
          </>
        )}

        {(selected || prepared) && (
          <div className="milli-launch-form">
            <label className="milli-field">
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
            <div className="milli-warning">
              <span aria-hidden="true">!</span>
              <p><strong>The launch contract has no unlock function.</strong> The NFT is stored inside the shared launch object. You receive no tokens or SUI directly; the creator earns a share of trading fees.</p>
            </div>
            <button
              type="button"
              className="milli-btn milli-btn--acid milli-btn--big"
              onClick={() => void launch()}
              disabled={busy !== 'idle' || !selected}
            >
              {busy === 'publishing' ? 'PUBLISHING COIN…' : busy === 'launching' ? 'LOCKING FOREVER…' : prepared ? 'RETRY LOCK' : 'SACRIFICE & LAUNCH'}
            </button>
          </div>
        )}

        {error && <p className="milli-error milli-error--box" role="alert">{error}</p>}
        {note && <p className="milli-note" aria-live="polite">{note}</p>}
        <p className="milli-fineprint">Two wallet signatures: publish coin, then lock NFT. Publishing needs about 1.5 SUI of testnet gas. The per-launch coin is immutable; the main MILLI testnet program remains upgradeable while Cetus migration is built.</p>
      </div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="milli-stat">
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

  if (!account) {
    return (
      <aside className="milli-trade-panel">
        <p className="milli-eyebrow">TRADE</p>
        <h2>PLUG IN TO APE.</h2>
        <p className="milli-muted">Connect a Sui wallet to buy or sell on the curve.</p>
        <button type="button" className="milli-btn milli-btn--acid milli-btn--big" onClick={onConnect}>CONNECT WALLET</button>
      </aside>
    );
  }

  return (
    <aside className="milli-trade-panel" aria-label="Trade launch">
      <div className="milli-side-tabs" role="tablist" aria-label="Trade side">
        <button type="button" role="tab" aria-selected={side === 'buy'} className={side === 'buy' ? 'is-active' : ''} onClick={() => { setSide('buy'); setError(''); setNote(''); }}>BUY</button>
        <button type="button" role="tab" aria-selected={side === 'sell'} className={side === 'sell' ? 'is-active' : ''} onClick={() => { setSide('sell'); setError(''); setNote(''); }}>SELL</button>
      </div>

      {closed ? (
        <div className="milli-closed">
                      <span className="milli-chip milli-chip--orange">CURVE CLOSED</span>
          <h3>{formatMilliTokens(launch.lpReserve, 0)} tokens are reserved for the next step.</h3>
          <p className="milli-muted">Trading is closed. Cetus migration is the next milestone and is not part of this testnet build.</p>
        </div>
      ) : side === 'buy' ? (
        <>
          <label className="milli-field milli-amount-field">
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
          <div className="milli-quote-row">
            <span>You receive</span>
            <strong>{buyQuoteResult.quote ? `${formatMilliTokens(buyQuoteResult.quote.baseOut)} $${launch.ticker}` : '—'}</strong>
          </div>
          <div className="milli-quote-row milli-quote-row--small">
            <span>Min. received · 3% guard</span>
            <span>{buyQuoteResult.quote ? formatMilliTokens((buyQuoteResult.quote.baseOut * (10_000n - SLIPPAGE_BPS)) / 10_000n) : '—'}</span>
          </div>
          {buyQuoteResult.quote?.finishesCurve && (
            <p className="milli-success">This buy completes the curve. Only {formatMist(buyQuoteResult.quote.quoteGross, 4)} SUI is charged; the excess is refunded.</p>
          )}
          {buyQuoteResult.error && <p className="milli-error" role="alert">{buyQuoteResult.error}</p>}
          <button type="button" className="milli-btn milli-btn--acid milli-btn--big" onClick={() => void trade()} disabled={busy || !buyQuoteResult.quote}>
            {busy ? 'SENDING…' : `BUY $${launch.ticker}`}
          </button>
        </>
      ) : (
        <>
          <div className="milli-balance-line">
            <span>YOUR {launch.ticker}</span>
            <strong>{coinsLoading ? '…' : formatMilliTokens(balance)}</strong>
          </div>
          <label className="milli-field milli-amount-field">
            <span>SELL TOKENS</span>
            <div>
              <input
                inputMode="decimal"
                value={sellInput}
                onChange={(event) => setSellInput(event.target.value.replace(/[^0-9.]/g, ''))}
                placeholder="0.00"
                aria-label={`${launch.ticker} to sell`}
              />
              <button type="button" className="milli-max" onClick={() => setSellInput(rawToDecimal(balance, 9, 9))} disabled={balance <= 0n}>MAX</button>
            </div>
          </label>
          <div className="milli-quote-row">
            <span>You receive</span>
            <strong>{sellQuoteResult.quote ? `${formatMist(sellQuoteResult.quote.netQuote, 4)} SUI` : '—'}</strong>
          </div>
          <div className="milli-quote-row milli-quote-row--small">
            <span>Min. received · 3% guard</span>
            <span>{sellQuoteResult.quote ? formatMist((sellQuoteResult.quote.netQuote * (10_000n - SLIPPAGE_BPS)) / 10_000n, 4) : '—'}</span>
          </div>
          {sellQuoteResult.error && <p className="milli-error" role="alert">{sellQuoteResult.error}</p>}
          <button type="button" className="milli-btn milli-btn--acid milli-btn--big" onClick={() => void trade()} disabled={busy || !sellQuoteResult.quote || coinsLoading}>
            {busy ? 'SENDING…' : `SELL $${launch.ticker}`}
          </button>
        </>
      )}

      {error && <p className="milli-error milli-error--box" role="alert">{error}</p>}
      {note && (
        <p className="milli-note" aria-live="polite">
          {note}{lastDigest && <> <a href={EXPLORER_TX(lastDigest)} target="_blank" rel="noreferrer">tx ↗</a></>}
        </p>
      )}
      <div className="milli-trade-foot">
        <span>1% curve fee</span>
        <span>50% to creator</span>
        <span>3% max slippage</span>
      </div>
    </aside>
  );
}

export default function MilliPage() {
  const { wallets, account, wallet, disconnect } = useWallet();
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
      console.error('MILLI feed failed', err);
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
    document.title = 'MILLI — One NFT. One million tokens.';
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
    if (filter === 'graduated') return feed.filter((launch) => launch.phase !== 0);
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
    window.history.pushState({}, '', `/milli/launch/${id}`);
    setSelectedId(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goHome() {
    window.history.pushState({}, '', '/milli');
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

  const connectedLabel = wallet?.name === 'FTW.AG Test Wallet' ? 'TEST WALLET' : 'WALLET';
  const networkLabel = SUI_NETWORK_LABEL.toUpperCase();

  return (
    <div className="milli-root">
      <div className="milli-ribbon" role="region" aria-label="MILLI ticker">
        <span>ONE NFT</span><i />
        <span>1,000,000 TOKENS</span><i />
        <span>LOCKED FOREVER</span><i />
        <span>SUI · TESTNET PREVIEW</span>
      </div>
      <header className="milli-header">
        <button type="button" className="milli-wordmark" onClick={goHome} aria-label="MILLI home">
          MILLI<span>·</span>
        </button>
        <div className="milli-header-actions">
          <span className="milli-network-pill"><i />{networkLabel}</span>
          {account ? (
            <div className="milli-account">
              <span className="milli-account-tag">{connectedLabel}</span>
              <code title={account.address}>{shortAddress(account.address)}</code>
              <button type="button" className="milli-logout" onClick={() => void disconnect()} aria-label="Disconnect wallet">×</button>
            </div>
          ) : (
            <button type="button" className="milli-btn milli-btn--outline milli-btn--small" onClick={openConnect}>CONNECT</button>
          )}
        </div>
      </header>
      <main>
        {selectedId ? (
          <section className="milli-launch-view">
            <button type="button" className="milli-back" onClick={goHome}>← THE FEED</button>
            {!selected && feedLoading ? (
              <div className="milli-loading">READING THE CHAIN…</div>
            ) : !selected ? (
              <div className="milli-not-found">
                <p className="milli-eyebrow">NOT FOUND</p>
                <h1>That sacrifice isn&apos;t here.</h1>
                <p className="milli-muted">It may still be indexing. Give it a second, or go back to the feed.</p>
                {feedError && <p className="milli-error milli-error--box" role="alert">{feedError}</p>}
                <button type="button" className="milli-btn milli-btn--acid" onClick={goHome}>BACK TO THE FEED</button>
              </div>
            ) : (
              <>
                <div className="milli-launch-grid">
                  <article className="milli-launch-art-card">
                    <div className="milli-launch-art-wrap">
                      <Art image={selected.image} name={selected.name} />
                      <div className="milli-launch-badge">
                        <span className={selected.phase === 0 ? 'milli-live-dot' : 'milli-live-dot is-done'} />
                        {selected.phase === 0 ? 'ON THE CURVE' : 'CURVE CLOSED'}
                      </div>
                      <span className="milli-launch-seq">#{selected.sequence}</span>
                    </div>
                    <div className="milli-launch-art-meta">
                      <div>
                        <p className="milli-eyebrow">SACRIFICED / {timeAgo(selected.createdAtMs).toUpperCase()}</p>
                        <h1>{selected.name}</h1>
                        <p className="milli-launch-ticker">${selected.ticker}</p>
                      </div>
                      <div className="milli-locked-stamp">LOCKED<br />FOREVER</div>
                    </div>
                    <div className="milli-launch-creator">
                      <span>CREATOR</span>
                      <code>{shortAddress(selected.creator)}</code>
                      <span className="milli-dot-sep">·</span>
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

                <div className="milli-stat-grid">
                  <Stat label="FDV" value={`${formatMist(milliFdvMist(selected), 2)} SUI`} hint="price × 1,000,000 supply" />
                  <Stat label="CURVE RAISED" value={`${formatMist(selected.curveQuote, 4)} SUI`} hint={`${milliPriceSui(selected).toFixed(7)} SUI / token`} />
                  <Stat label="TOKENS SOLD" value={formatMilliTokens(800_000_000_000_000n - selected.curveBase, 0)} hint={`${(milliProgressBps(selected) / 100).toFixed(2)}% of the 800,000 curve`} />
                  <Stat label="LP RESERVE" value={formatMilliTokens(selected.lpReserve, 0)} hint="held for Cetus migration" />
                </div>

                <section className="milli-lower-grid">
                  <div className="milli-panel milli-history">
                    <div className="milli-panel-head">
                      <div>
                        <p className="milli-eyebrow">ON-CHAIN TAPE</p>
                        <h2>RECENT TRADES</h2>
                      </div>
                      <span className="milli-live-label"><i /> LIVE</span>
                    </div>
                    {recentTrades.length === 0 ? (
                      <p className="milli-muted milli-empty-history">No trades yet. The first buyer sets the tape.</p>
                    ) : (
                      <div className="milli-trade-table-wrap">
                        <table className="milli-trade-table">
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
                  <div className="milli-panel milli-mechanism">
                    <p className="milli-eyebrow">THE MECHANISM</p>
                    <h2>ONE WAY IN.</h2>
                    <ul>
                      <li><b>0</b><span>NFT redemption paths. It stays inside the launch forever.</span></li>
                      <li><b>800,000</b><span>tokens sold on the curve. The other 200,000 wait for graduation.</span></li>
                      <li><b>40 SUI</b><span>net raised triggers graduation and closes the curve.</span></li>
                      <li><b>50%</b><span>of the 1% curve fee goes to the creator.</span></li>
                    </ul>
                    <p className="milli-fineprint">Cetus migration is the next testnet milestone. Until then, completed curves hold their assets in the launch object.</p>
                  </div>
                </section>
              </>
            )}
          </section>
        ) : (
          <>
            <section className="milli-hero">
              <div className="milli-hero-glow" aria-hidden="true" />
              <div className="milli-hero-copy">
                <p className="milli-eyebrow">THE DEGEN LAUNCHPAD FOR THINGS YOU OWN</p>
                <h1>ONE NFT.<br /><em>ONE MILLION</em><br />TOKENS.</h1>
                <p className="milli-lede">Lock the NFT forever. Launch a fixed-supply coin on a live curve. No presale. No team bag. No way back.</p>
                <div className="milli-hero-actions">
                  <button type="button" className="milli-btn milli-btn--acid milli-btn--hero" onClick={startLaunch}>SACRIFICE AN NFT <span>↗</span></button>
                  <a className="milli-hero-link" href="#feed">SEE THE FEED <span>↓</span></a>
                </div>
                {lastTradeNote && <p className="milli-note">{lastTradeNote}</p>}
                {lastLaunchDigest && !lastTradeNote && <p className="milli-note">Latest launch: <a href={EXPLORER_TX(lastLaunchDigest)} target="_blank" rel="noreferrer">tx {shortAddress(lastLaunchDigest)} ↗</a></p>}
              </div>
              <div className="milli-ticket" aria-label="The MILLI rule">
                <div className="milli-ticket-top"><span>THE ONLY RULE</span><span>01 / 01</span></div>
                <div className="milli-ticket-main">
                  <span className="milli-ticket-small">1 NFT</span>
                  <span className="milli-ticket-arrow">→</span>
                  <strong>1,000,000</strong>
                  <span className="milli-ticket-unit">TOKENS</span>
                </div>
                <div className="milli-ticket-foot"><span>LOCKED FOREVER</span><span>SUI / TESTNET</span></div>
              </div>
            </section>

            <div className="milli-proof-strip">
              <span><b>1,000,000</b> FIXED SUPPLY</span>
              <span><b>80%</b> CURVE INVENTORY</span>
              <span><b>1%</b> CURVE FEE</span>
              <span><b>0</b> UNLOCK FUNCTIONS</span>
            </div>

            <section id="feed" className="milli-feed-section">
              <div className="milli-section-head">
                <div>
                  <p className="milli-eyebrow">LIVE FROM THE CURVE</p>
                  <h2>WHAT JUST GOT<br /><em>SACRIFICED.</em></h2>
                </div>
                <div className="milli-feed-controls">
                  <div className="milli-filters" role="tablist" aria-label="Filter launches">
                    {(['all', 'live', 'graduated'] as FeedFilter[]).map((value) => (
                      <button key={value} type="button" role="tab" aria-selected={filter === value} className={filter === value ? 'is-active' : ''} onClick={() => setFilter(value)}>
                        {value === 'all' ? 'ALL' : value === 'live' ? 'ON THE CURVE' : 'CURVE CLOSED'}
                      </button>
                    ))}
                  </div>
                  <button type="button" className="milli-text-btn" onClick={() => void loadFeed()} disabled={feedLoading}>{feedLoading ? 'SYNCING…' : 'SYNC'}</button>
                </div>
              </div>

              {feedError && <div className="milli-error milli-error--box" role="alert">{feedError}</div>}
              {feedLoading && feed.length === 0 ? (
                <div className="milli-loading">READING THE CHAIN…</div>
              ) : filtered.length === 0 ? (
                <div className="milli-empty-feed">
                  <div className="milli-empty-glyph" aria-hidden="true">Ø</div>
                  <div>
                    <h3>{feed.length === 0 ? 'NOTHING SACRIFICED YET.' : 'NOTHING IN THIS LANE YET.'}</h3>
                    <p className="milli-muted">{feed.length === 0 ? 'The first launch is the hardest. Put an NFT on the pyre.' : 'Try another filter, or be the next launch.'}</p>
                    <button type="button" className="milli-btn milli-btn--acid" onClick={startLaunch}>SACRIFICE AN NFT</button>
                  </div>
                </div>
              ) : (
                <div className="milli-grid">
                  {filtered.map((launch) => {
                    const progress = Math.min(100, milliProgressBps(launch) / 100);
                    const symbol = `$${launch.ticker}`;
                    return (
                      <button type="button" className="milli-card" key={launch.id} onClick={() => openLaunch(launch.id)}>
                        <div className="milli-card-art">
                          <Art image={launch.image} name={launch.name} />
                          <span className={`milli-status ${launch.phase === 0 ? 'is-live' : 'is-graduated'}`}>
                            <i />{launch.phase === 0 ? 'ON THE CURVE' : 'CURVE CLOSED'}
                          </span>
                          <span className="milli-card-seq">#{launch.sequence}</span>
                          <span className="milli-card-age">{timeAgo(launch.createdAtMs)}</span>
                        </div>
                        <div className="milli-card-body">
                          <div className="milli-card-title"><h3>{launch.name}</h3><span>{symbol}</span></div>
                          <div className="milli-card-stats">
                            <div><span>FDV</span><strong>{formatMist(milliFdvMist(launch), 2)} SUI</strong></div>
                            <div><span>RAISED</span><strong>{formatMist(launch.curveQuote, 3)} SUI</strong></div>
                          </div>
                          <div className="milli-progress"><i style={{ width: `${progress}%` }} /></div>
                          <div className="milli-card-foot"><span>{progress.toFixed(1)}% of curve</span><span>VIEW ↗</span></div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="milli-explainer">
              <div>
                <p className="milli-eyebrow">NO ROADMAP. JUST A CURVE.</p>
                <h2>THE NFT IS THE<br /><em>ORIGIN STORY.</em></h2>
              </div>
              <div className="milli-explainer-cols">
                <p><strong>01 / Pick the object.</strong> A testnet PFP, a game item, a digital mistake. If your wallet holds it and the type can be stored, it can be sacrificed.</p>
                <p><strong>02 / The curve opens.</strong> 1,000,000 tokens exist at launch. 800,000 sit in the curve. Buyers push the price up; sellers push it back down.</p>
                <p><strong>03 / 40 SUI and it&apos;s over.</strong> At 40 SUI of net proceeds the curve closes with 200,000 tokens reserved for graduation. Cetus migration is the next milestone.</p>
              </div>
            </section>
          </>
        )}
      </main>
      <footer className="milli-footer">
        <div><span className="milli-wordmark milli-wordmark--footer">MILLI<span>·</span></span><p>One NFT. One million tokens. Locked forever.</p></div>
        <div className="milli-footer-meta"><span>SUI TESTNET PREVIEW · UNAUDITED</span><a href="/">built by FTW.AG ↗</a></div>
      </footer>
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
