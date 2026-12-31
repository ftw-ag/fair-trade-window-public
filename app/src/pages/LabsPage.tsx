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
  if (phase === 0) return 'On the curve';
  if (phase === 1) return 'Curve closed';
  return 'Live on Cetus';
}

function phaseClass(phase: number): string {
  if (phase === 0) return 'is-live';
  if (phase === 1) return 'is-graduated';
  return 'is-migrated';
}

type BoardSort = 'hot' | 'new' | 'almost' | 'raised';

type LaunchActivity = {
  tradeCount: number;
  traders: number;
  lastAtMs: number;
  lastIsBuy: boolean | null;
  recentBuys: number;
  momentum: number;
};

const GRADUATION_RAISE_MIST = 40_000_000_000n;
const ACTIVITY_WINDOW_MS = 15 * 60_000;

/** Group trades per launch and derive the signals the board sorts on. */
function foldActivity(trades: MilliTrade[], now: number): Map<string, LaunchActivity> {
  const activities = new Map<string, LaunchActivity>();
  const traders = new Map<string, Set<string>>();
  for (const trade of trades) {
    let activity = activities.get(trade.launchId);
    if (!activity) {
      activity = { tradeCount: 0, traders: 0, lastAtMs: 0, lastIsBuy: null, recentBuys: 0, momentum: 0 };
      activities.set(trade.launchId, activity);
      traders.set(trade.launchId, new Set());
    }
    activity.tradeCount += 1;
    const seen = traders.get(trade.launchId)!;
    if (!seen.has(trade.trader)) {
      seen.add(trade.trader);
      activity.traders += 1;
    }
    if (trade.atMs > activity.lastAtMs) {
      activity.lastAtMs = trade.atMs;
      activity.lastIsBuy = trade.isBuy;
    }
    if (now - trade.atMs <= ACTIVITY_WINDOW_MS && trade.isBuy) activity.recentBuys += 1;
  }
  for (const activity of activities.values()) {
    const age = now - activity.lastAtMs;
    const recency = age < 60_000 ? 300 : age < 5 * 60_000 ? 180 : age < 60 * 60_000 ? 80 : 0;
    activity.momentum =
      activity.recentBuys * 40 + Math.min(activity.traders, 25) * 4 + Math.min(activity.tradeCount, 200) * 0.5 + recency;
  }
  return activities;
}

function raisedMist(launch: MilliLaunch): bigint {
  return launch.phase === 2 && launch.migration ? launch.migration.quoteUsed : launch.curveQuote;
}

function sortBoard(
  launches: MilliLaunch[],
  sort: BoardSort,
  activities: Map<string, LaunchActivity>,
): MilliLaunch[] {
  const momentum = (launch: MilliLaunch) => activities.get(launch.id)?.momentum ?? 0;
  const settledAt = (launch: MilliLaunch) =>
    launch.migration?.atMs || launch.completedAtMs || launch.createdAtMs;
  return [...launches].sort((a, b) => {
    if (sort === 'new') return b.createdAtMs - a.createdAtMs;
    if (sort === 'raised') return Number(raisedMist(b) - raisedMist(a)) || b.createdAtMs - a.createdAtMs;
    const liveA = a.phase === 0 ? 0 : 1;
    const liveB = b.phase === 0 ? 0 : 1;
    if (liveA !== liveB) return liveA - liveB;
    if (sort === 'almost') {
      return milliProgressBps(b) - milliProgressBps(a) || b.createdAtMs - a.createdAtMs;
    }
    if (liveA === 0) {
      const delta = momentum(b) - momentum(a);
      if (delta !== 0) return delta;
      return milliProgressBps(b) - milliProgressBps(a) || b.createdAtMs - a.createdAtMs;
    }
    return settledAt(b) - settledAt(a) || b.createdAtMs - a.createdAtMs;
  });
}

function launchFlags(launch: MilliLaunch, activity: LaunchActivity | undefined, now: number): string[] {
  if (launch.phase !== 0) return [];
  const flags: string[] = [];
  if (now - launch.createdAtMs < 60 * 60_000) flags.push('New');
  if ((activity?.recentBuys ?? 0) >= 3) flags.push('Hot');
  if (milliProgressBps(launch) >= 8_000) flags.push('Almost');
  return flags;
}

function activityLabel(launch: MilliLaunch, activity: LaunchActivity | undefined): string {
  if (launch.phase === 2) return 'Migrated to Cetus';
  if (!activity || activity.tradeCount === 0) {
    return launch.phase === 1 ? 'Curve complete' : 'Waiting for the first buy';
  }
  if (launch.phase === 1) return `Curve closed ${timeAgo(launch.completedAtMs)}`;
  return `Last ${activity.lastIsBuy ? 'buy' : 'sell'} ${timeAgo(activity.lastAtMs)}`;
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
        <h2>Connect a wallet.</h2>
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
          <h2>{prepared ? 'Finish the sacrifice.' : 'Pick a sacrifice.'}</h2>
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
                ← Change NFT
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="labs-pick-head">
              <span>YOUR INVENTORY</span>
              <button type="button" className="labs-text-btn" onClick={() => void refreshNfts()} disabled={nftsLoading || busy !== 'idle'}>
                {nftsLoading ? 'Reading…' : 'Refresh'}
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
                    {busy === 'minting' ? 'Minting…' : 'Mint a test NFT'}
                  </button>
                )}
              </div>
            )}
            {nfts.length > 0 && !IS_MAINNET && (
              <button type="button" className="labs-text-btn labs-mint-more" onClick={() => void mintTestNft()} disabled={busy !== 'idle'}>
                {busy === 'minting' ? 'Minting…' : '+ Mint a test NFT'}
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
              {busy === 'publishing' ? 'Publishing coin…' : busy === 'launching' ? 'Locking forever…' : prepared ? 'Retry lock' : 'Sacrifice & launch'}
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
        <h2>Connect to trade.</h2>
        <p className="labs-muted">Connect a Sui wallet to buy or sell on the curve.</p>
        <button type="button" className="labs-btn labs-btn--acid labs-btn--big" onClick={onConnect}>Connect wallet</button>
      </aside>
    );
  }

  return (
    <aside className="labs-trade-panel" aria-label="Trade launch">
      {!closed && (
        <div className="labs-side-tabs" role="tablist" aria-label="Trade side">
          <button type="button" role="tab" aria-selected={side === 'buy'} className={side === 'buy' ? 'is-active' : ''} onClick={() => { setSide('buy'); setError(''); setNote(''); }}>Buy</button>
          <button type="button" role="tab" aria-selected={side === 'sell'} className={side === 'sell' ? 'is-active' : ''} onClick={() => { setSide('sell'); setError(''); setNote(''); }}>Sell</button>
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
                <a className="labs-btn labs-btn--outline labs-btn--small" href={EXPLORER_OBJECT(launch.migration.poolId)} target="_blank" rel="noreferrer">View Cetus pool ↗</a>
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
              {busy ? 'Migrating…' : account ? 'Migrate to Cetus' : 'Connect to migrate'}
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
            {busy ? 'Sending…' : `Buy $${launch.ticker}`}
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
              <button type="button" className="labs-max" onClick={() => setSellInput(rawToDecimal(balance, 9, 9))} disabled={balance <= 0n}>Max</button>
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
            {busy ? 'Sending…' : `Sell $${launch.ticker}`}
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

function SpotlightCard({
  launch,
  activity,
  onOpen,
}: {
  launch: MilliLaunch;
  activity: LaunchActivity | undefined;
  onOpen: (id: string) => void;
}) {
  const progress = Math.min(100, milliProgressBps(launch) / 100);
  const raised = raisedMist(launch);
  const remaining = GRADUATION_RAISE_MIST > raised ? GRADUATION_RAISE_MIST - raised : 0n;
  const live = launch.phase === 0;
  const flags = launchFlags(launch, activity, Date.now());
  const kicker = live ? 'Live now' : launch.phase === 2 ? 'Latest on Cetus' : 'Latest launch';
  const raceLabel = live
    ? remaining > 0n
      ? `${formatMist(remaining, 3)} SUI to graduation`
      : 'Curve complete · ready for Cetus'
    : launch.phase === 2
      ? 'Curve complete · locked on Cetus'
      : 'Curve complete · ready for Cetus';
  const eventLabel =
    activity && activity.tradeCount > 0
      ? `Last ${activity.lastIsBuy ? 'buy' : 'sell'} ${timeAgo(activity.lastAtMs)} · ${activity.tradeCount} trade${activity.tradeCount === 1 ? '' : 's'}`
      : live
        ? 'No trades yet. Be first on the curve.'
        : 'Traded on the curve';
  return (
    <article className="labs-spotlight">
      <button
        type="button"
        className="labs-spotlight-art"
        onClick={() => onOpen(launch.id)}
      >
        <Art image={launch.image} name={launch.name} />
        <span className="sr-only">Open {launch.name}</span>
        <span className={`labs-status ${phaseClass(launch.phase)}`}><i />{phaseLabel(launch.phase)}</span>
        <span className="labs-card-seq">#{String(launch.sequence).padStart(4, '0')}</span>
        <span className="labs-card-age">{timeAgo(launch.createdAtMs)}</span>
      </button>
      <div className="labs-spotlight-body">
        <div className="labs-spotlight-top">
          <p className="labs-eyebrow">{kicker}</p>
          {flags.map((flag) => (
            <span key={flag} className={`labs-flag labs-flag--${flag.toLowerCase()}`}>{flag}</span>
          ))}
        </div>
        <div>
          <h2 className="labs-spotlight-name">{launch.name}</h2>
          <p className="labs-spotlight-ticker">${launch.ticker}</p>
        </div>
        <div className="labs-spotlight-race">
          <div className="labs-spotlight-race-head">
            <span>Curve progress</span>
            <strong>{progress.toFixed(1)}%</strong>
          </div>
          <div className="labs-progress labs-progress--lg"><i style={{ width: `${progress}%` }} /></div>
          <p className="labs-spotlight-race-foot">{raceLabel}</p>
        </div>
        <div className="labs-spotlight-stats">
          <div><span>Raised</span><strong>{formatMist(raised, 3)} SUI</strong></div>
          <div><span>FDV</span><strong>{formatMist(milliFdvMist(launch), 2)} SUI</strong></div>
          <div><span>Trades</span><strong>{activity?.tradeCount ?? 0}</strong></div>
        </div>
        <p className="labs-spotlight-activity"><i aria-hidden="true" />{eventLabel}</p>
        <div className="labs-spotlight-actions">
          <button type="button" className="labs-btn labs-btn--acid" onClick={() => onOpen(launch.id)}>
            {live ? `Buy $${launch.ticker}` : 'Open launch'} <span aria-hidden="true">↗</span>
          </button>
          <span className="labs-spotlight-meta">#{String(launch.sequence).padStart(4, '0')} · {shortAddress(launch.creator)}</span>
        </div>
      </div>
    </article>
  );
}

function LiveTape({
  rows,
  onOpen,
}: {
  rows: { trade: MilliTrade; launch: MilliLaunch }[];
  onOpen: (id: string) => void;
}) {
  return (
    <aside className="labs-tape" aria-label="Recent trades">
      <div className="labs-tape-head">
        <div>
          <p className="labs-eyebrow">THE TAPE</p>
          <h3>Latest trades</h3>
        </div>
        <span className="labs-live-label"><i />Live</span>
      </div>
      {rows.length === 0 ? (
        <p className="labs-tape-empty">No trades yet. The tape lights up on the first buy.</p>
      ) : (
        <ol className="labs-tape-list">
          {rows.map(({ trade, launch }, index) => (
            <li key={`${trade.launchId}-${trade.atMs}-${index}`}>
              <button type="button" className="labs-tape-row" onClick={() => onOpen(launch.id)}>
                <span className={`labs-tape-side ${trade.isBuy ? 'is-buy' : 'is-sell'}`} aria-hidden="true">
                  {trade.isBuy ? '↑' : '↓'}
                </span>
                <span className="labs-tape-main">
                  <strong>{trade.isBuy ? 'Buy' : 'Sell'} ${launch.ticker}</strong>
                  <span>{formatMilliTokens(trade.baseAmount, 0)} tokens · {formatMist(trade.quoteGross, 3)} SUI</span>
                </span>
                <span className="labs-tape-age">{timeAgo(trade.atMs)}</span>
              </button>
            </li>
          ))}
        </ol>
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
  const [sort, setSort] = useState<BoardSort>('hot');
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
    document.title = 'FTW Labs — FTW.AG';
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
  const activity = useMemo(() => foldActivity(trades, Date.now()), [trades]);
  const ranked = useMemo(() => sortBoard(filtered, sort, activity), [filtered, sort, activity]);
  const tape = useMemo(() => {
    const byId = new Map(feed.map((launch) => [launch.id, launch]));
    return [...trades]
      .filter((trade) => byId.has(trade.launchId))
      .sort((a, b) => b.atMs - a.atMs)
      .slice(0, 12)
      .map((trade) => ({ trade, launch: byId.get(trade.launchId)! }));
  }, [feed, trades]);
  const spotlight = useMemo(() => {
    const live = feed.filter((launch) => launch.phase === 0);
    if (live.length > 0) return sortBoard(live, 'hot', activity)[0];
    return sortBoard(feed, 'hot', activity)[0] ?? null;
  }, [feed, activity]);
  const counts = useMemo(
    () => ({
      all: feed.length,
      live: feed.filter((launch) => launch.phase === 0).length,
      graduated: feed.filter((launch) => launch.phase === 1).length,
      cetus: feed.filter((launch) => launch.phase === 2).length,
    }),
    [feed],
  );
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
      <main>
        {selectedId ? (
          <section className="labs-launch-view">
            <button type="button" className="labs-back" onClick={goHome}>← The feed</button>
            {!selected && feedLoading ? (
              <div className="labs-loading">Reading the chain…</div>
            ) : !selected ? (
              <div className="labs-not-found">
                <p className="labs-eyebrow">NOT FOUND</p>
                <h1>That legacy launch isn&apos;t here.</h1>
                <p className="labs-muted">It may still be indexing. Give it a second, or go back to the feed.</p>
                {feedError && <p className="labs-error labs-error--box" role="alert">{feedError}</p>}
                <button type="button" className="labs-btn labs-btn--acid" onClick={goHome}>Back to the feed</button>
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
                        <p className="labs-eyebrow">Legacy launch / {timeAgo(selected.createdAtMs)}</p>
                        <h1>{selected.name}</h1>
                        <p className="labs-launch-ticker">${selected.ticker}</p>
                      </div>
                      <div className="labs-locked-stamp">Locked forever</div>
                    </div>
                    <div className="labs-launch-creator">
                      <span>CREATOR</span>
                      <code>{shortAddress(selected.creator)}</code>
                      <span className="labs-dot-sep">·</span>
                      <a href={`${EXPLORER_OBJECT(selected.id)}`} target="_blank" rel="noreferrer">Object ↗</a>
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
                  <Stat
                    label={selected.phase === 2 ? 'TOTAL RAISED' : 'CURVE RAISED'}
                    value={`${formatMist(raisedMist(selected), 4)} SUI`}
                    hint={`${milliPriceSui(selected).toFixed(7)} SUI / token`}
                  />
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
                        <h2>Recent trades</h2>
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
                    <h2>One way in.</h2>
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
            <section className="labs-page-head">
              <div className="labs-page-head-copy">
                <p className="labs-eyebrow">LEGACY LAUNCHES / SUI TESTNET</p>
                <h1>FTW Labs archive</h1>
                <p className="labs-lede">The original lock-forever launch board. Existing launches stay readable and tradeable. New NFT launches use VaultCurve, where holders get buyout and redemption exits.</p>
                <div className="labs-page-actions">
                  <a className="labs-btn labs-btn--acid" href="/vaultcurve/create">Tokenize on VaultCurve <span>↗</span></a>
                  <a className="labs-btn labs-btn--outline" href="#feed">Open the legacy board</a>
                  <a className="labs-btn labs-btn--outline" href="/vaultcurve">VaultCurve board <span>↗</span></a>
                </div>
                {lastTradeNote && <p className="labs-note">{lastTradeNote}</p>}
                {lastLaunchDigest && !lastTradeNote && <p className="labs-note">Latest launch: <a href={EXPLORER_TX(lastLaunchDigest)} target="_blank" rel="noreferrer">tx {shortAddress(lastLaunchDigest)} ↗</a></p>}
              </div>
            </section>

            {feed.length > 0 && spotlight && (
              <section className="labs-home-live" aria-label="Live launch board">
                <SpotlightCard launch={spotlight} activity={activity.get(spotlight.id)} onOpen={openLaunch} />
                <LiveTape rows={tape} onOpen={openLaunch} />
              </section>
            )}

            <section id="feed" className="labs-feed-section">
              <div className="labs-section-head">
                <div>
                  <p className="labs-eyebrow">THE BOARD</p>
                  <h2>Legacy launches, ranked.</h2>
                </div>
                <div className="labs-feed-controls">
                  <div className="labs-filters" role="tablist" aria-label="Filter launches">
                    {(['all', 'live', 'graduated', 'cetus'] as FeedFilter[]).map((value) => (
                      <button key={value} type="button" role="tab" aria-selected={filter === value} className={filter === value ? 'is-active' : ''} onClick={() => setFilter(value)}>
                        {value === 'all' ? 'All' : value === 'live' ? 'On the curve' : value === 'graduated' ? 'Curve closed' : 'On Cetus'}
                        {' '}<span className="labs-filter-count">{counts[value]}</span>
                      </button>
                    ))}
                  </div>
                  <select
                    className="labs-sort"
                    aria-label="Sort launches"
                    value={sort}
                    onChange={(event) => setSort(event.target.value as BoardSort)}
                  >
                    <option value="hot">Hot</option>
                    <option value="new">Newest</option>
                    <option value="almost">Almost there</option>
                    <option value="raised">Most raised</option>
                  </select>
                  <button type="button" className="labs-text-btn" onClick={() => void loadFeed()} disabled={feedLoading}>{feedLoading ? 'Syncing…' : 'Sync'}</button>
                </div>
              </div>

              {feedError && <div className="labs-error labs-error--box" role="alert">{feedError}</div>}
              {feedLoading && feed.length === 0 ? (
                <div className="labs-loading">Reading the chain…</div>
              ) : ranked.length === 0 ? (
                <div className="labs-empty-feed">
                  <div className="labs-empty-glyph" aria-hidden="true">Ø</div>
                  <div>
                    <h3>{feed.length === 0 ? 'No legacy launches yet.' : 'Nothing in this lane yet.'}</h3>
                    <p className="labs-muted">{feed.length === 0 ? 'This archive lists the original lock-forever launches.' : 'Try another filter, or start a new launch on VaultCurve.'}</p>
                    <a className="labs-btn labs-btn--acid" href="/vaultcurve/create">Tokenize on VaultCurve <span>↗</span></a>
                  </div>
                </div>
              ) : (
                <div className="labs-grid">
                  {ranked.map((launch) => {
                    const progress = Math.min(100, milliProgressBps(launch) / 100);
                    const symbol = `$${launch.ticker}`;
                    const stats = activity.get(launch.id);
                    const live = launch.phase === 0;
                    const raised = raisedMist(launch);
                    const flags = launchFlags(launch, stats, Date.now());
                    const remaining = GRADUATION_RAISE_MIST > raised ? GRADUATION_RAISE_MIST - raised : 0n;
                    const fresh = live && stats?.lastAtMs ? Date.now() - stats.lastAtMs < 5 * 60_000 : false;
                    return (
                      <button type="button" className="labs-card" key={launch.id} onClick={() => openLaunch(launch.id)}>
                        <div className="labs-card-art">
                          <Art image={launch.image} name={launch.name} />
                          <span className={`labs-status ${phaseClass(launch.phase)}`}>
                            <i />{phaseLabel(launch.phase)}
                          </span>
                          <span className="labs-card-seq">#{String(launch.sequence).padStart(4, '0')}</span>
                          <span className="labs-card-age">{timeAgo(launch.createdAtMs)}</span>
                        </div>
                        <div className="labs-card-body">
                          {flags.length > 0 && (
                            <div className="labs-card-flags">
                              {flags.map((flag) => (
                                <span key={flag} className={`labs-flag labs-flag--${flag.toLowerCase()}`}>{flag}</span>
                              ))}
                            </div>
                          )}
                          <div className="labs-card-title"><h3>{launch.name}</h3><span>{symbol}</span></div>
                          <div className="labs-card-stats">
                            <div><span>Raised</span><strong>{formatMist(raised, 3)} SUI</strong></div>
                            <div><span>FDV</span><strong>{formatMist(milliFdvMist(launch), 2)} SUI</strong></div>
                            <div><span>Trades</span><strong>{stats?.tradeCount ?? 0}</strong></div>
                          </div>
                          <div className="labs-progress"><i style={{ width: `${progress}%` }} /></div>
                          <div className="labs-card-foot">
                            <span>{progress.toFixed(1)}% of curve</span>
                            <span>{live ? `${formatMist(remaining, 2)} SUI to go` : progress >= 99.9 ? 'Graduated' : 'Closed'}</span>
                          </div>
                          <span className="labs-card-activity">
                            <i className={fresh ? 'is-live' : ''} aria-hidden="true" />
                            {activityLabel(launch, stats)}
                          </span>
                          <span className="labs-card-cta">{live ? `Buy ${symbol}` : 'Open launch'} <span aria-hidden="true">↗</span></span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <div className="labs-proof-strip" aria-label="Launch rules">
              <span><b>1,000,000</b> Fixed supply</span>
              <span><b>80%</b> Curve inventory</span>
              <span><b>1%</b> Curve fee</span>
              <span><b>40 SUI</b> Graduation</span>
            </div>

            <section className="labs-explainer">
              <div>
                <p className="labs-eyebrow">HOW IT WORKS</p>
                <h2>The NFT is the origin story.</h2>
              </div>
              <div className="labs-explainer-cols">
                <p><strong>01 / Pick the object.</strong> A testnet PFP, a game item, a digital collectible. The original launch format could lock any object a wallet held.</p>
                <p><strong>02 / The curve opens.</strong> 1,000,000 tokens exist at launch. 800,000 sit in the curve. Buyers push the price up; sellers push it back down.</p>
                <p><strong>03 / 40 SUI and it&apos;s over.</strong> At 40 SUI of net proceeds the curve closes and 200,000 tokens plus the raise are ready for the Cetus position.</p>
              </div>
            </section>
          </>
        )}
        <p className="labs-beta-note"><BeakerIcon size={13} /> FTW Labs · Testnet experiment · Unaudited · Cetus migration enabled</p>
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
