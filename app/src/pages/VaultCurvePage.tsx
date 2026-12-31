import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Transaction } from '@mysten/sui/transactions';
import { isEnokiWallet } from '@mysten/enoki';
import { useWallet } from '../lib/wallet';
import EnokiLogin from '../components/EnokiLogin';
import SiteFooter from '../components/SiteFooter';
import { EXPLORER_OBJECT, EXPLORER_TX, IS_MAINNET, SUI_NETWORK_LABEL } from '../config';
import { safeImageUrl } from '../lib/safeUrl';
import { shortAddress } from '../lib/sui';
import { fetchMilliNfts, type MilliNft } from '../lib/milli';
import {
  VAULTCURVE_PACKAGE_ID,
  VAULTCURVE_REGISTRY_ID,
  VAULTCURVE_CETUS_TIER_FALLBACKS,
  VAULTCURVE_ROUNDING_TOLERANCE,
  VAULTCURVE_TOTAL_SUPPLY,
  VAULTCURVE_TREASURY_SUPPLY,
  applySlippage,
  buildVaultBidTx,
  buildVaultBuyTx,
  buildVaultCreateV2Tx,
  buildVaultGraduateTx,
  buildVaultRedeemBuyoutTx,
  buildVaultRedeemSoleTx,
  buildVaultRedeemUnwindTx,
  buildVaultSellTx,
  buildVaultSettleBuyoutTx,
  buildVaultSharePublishTx,
  buildVaultUnwindTx,
  fetchVaultCurveVault,
  fetchVaultCurveVaults,
  fetchVaultCurveCetusTiers,
  formatShares,
  formatSui,
  listVaultShareCoinObjects,
  listVaultShareCoins,
  nextMinimumBid,
  parseDecimalToRaw,
  phaseLabel,
  quoteVaultBuy,
  quoteVaultSell,
  rawToDecimal,
  vaultCurveProgressBps,
  vaultIdFromDigest,
  waitForNewVaultShareCoin,
  waitForVaultCurveTx,
  type VaultCurveVault,
  type VaultCurveCetusTier,
  type VaultShareCoin,
} from '../lib/vaultcurve';
import './vaultcurve.css';

const SLIPPAGE_BPS = 300n;
const MIN_TARGET_RAISE_MIST = 40_000_000_000n;
const MIN_LAUNCH_DAYS = 8;
const MAX_LAUNCH_DAYS = 364;
const PENDING_KEY = 'ftw-ag:vaultcurve-pending-launch:v1';

type BoardFilter = 'all' | 'curve' | 'graduated' | 'lp' | 'exits';
type Stage = 'idle' | 'publishing' | 'creating' | 'done';

type PendingLaunch = {
  shareCoinObjectId: string;
  shareType: string;
  nft: { objectId: string; type: string; name: string; image: string; kioskId?: string; kioskCapId?: string };
  name: string;
  image: string;
  symbol: string;
  targetRaiseMist: string;
  bMinMist: string;
  deadlineMs: string;
  auctionDurationMs: string;
  creatorRaiseBps: string;
  cetusTickSpacing: number;
  publishedDigest: string;
};

function vaultIdFromPath(): string | null {
  const match = window.location.pathname.match(/^\/vaultcurve\/vault\/(0x[0-9a-f]{64})$/i);
  return match ? match[1] : null;
}

function isCreatePath(): boolean {
  return window.location.pathname === '/vaultcurve/create';
}

function errorText(reason: unknown): string {
  const raw = reason instanceof Error ? reason.message : String(reason ?? 'Unknown error.');
  return raw.length > 420 ? `${raw.slice(0, 420)}…` : raw;
}

function dateText(ms: number | bigint): string {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return '—';
  return new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function bpsPercentText(bps: bigint): string {
  const whole = bps / 100n;
  const fraction = bps % 100n;
  if (fraction === 0n) return whole.toString();
  return `${whole}.${fraction.toString().padStart(2, '0').replace(/0+$/, '')}`;
}

function durationText(ms: bigint): string {
  const minutes = Number(ms) / 60_000;
  if (minutes >= 60 && minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours} hour${hours === 1 ? '' : 's'}`;
  }
  if (minutes >= 1) return `${Math.round(minutes)} minutes`;
  return `${Math.round(Number(ms) / 1000)} seconds`;
}

function cetusTierText(tickSpacing: number): string {
  const tier = VAULTCURVE_CETUS_TIER_FALLBACKS.find((item) => item.tickSpacing === tickSpacing);
  return tier ? `${tier.label} fee · tick spacing ${tickSpacing}` : `Tick spacing ${tickSpacing}`;
}

function timeLeft(ms: number, now: number): string {
  const delta = ms - now;
  if (!Number.isFinite(delta) || delta <= 0) return 'ended';
  const days = Math.floor(delta / 86_400_000);
  const hours = Math.floor((delta % 86_400_000) / 3_600_000);
  const minutes = Math.floor((delta % 3_600_000) / 60_000);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${Math.max(1, minutes)}m`;
}

function timeAgo(ms: number | bigint): string {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return '';
  const delta = Math.max(0, Date.now() - value);
  if (delta < 60_000) return `${Math.max(1, Math.floor(delta / 1000))}s ago`;
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h ago`;
  return `${Math.floor(delta / 86_400_000)}d ago`;
}

function phaseTone(phase: number): string {
  if (phase === 0) return 'is-curve';
  if (phase === 1) return 'is-graduated';
  if (phase === 2) return 'is-unwound';
  if (phase === 3) return 'is-lp';
  return 'is-settled';
}

function vaultFingerprint(vault: VaultCurveVault): string {
  return [
    vault.phase,
    vault.curveBase,
    vault.curveQuote,
    vault.virtualBase,
    vault.virtualQuote,
    vault.treasuryShares,
    vault.retiredShares,
    vault.auctionHighBid,
    vault.auctionEndMs,
    vault.auctionHighBidder ?? '',
    vault.redemptionQuoteMist,
    vault.redemptionSupply,
    vault.poolId ?? '',
    vault.completedMs,
  ].join('|');
}

function shortType(type: string): string {
  const parts = type.split('::');
  return parts.length >= 2 ? parts.slice(-2).join('::') : type;
}

function defaultSymbol(name: string): string {
  return (name.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'VAULT').slice(0, 8);
}

function nftFromPick(nft: MilliNft): PendingLaunch['nft'] {
  return {
    objectId: nft.objectId,
    type: nft.type,
    name: nft.name,
    image: nft.image,
    ...(nft.kioskId ? { kioskId: nft.kioskId } : {}),
    ...(nft.kioskCapId ? { kioskCapId: nft.kioskCapId } : {}),
  };
}

function readPending(): PendingLaunch | null {
  try {
    const raw = window.localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as PendingLaunch;
    if (!value?.shareCoinObjectId || !value?.shareType || !value?.nft?.objectId) return null;
    value.auctionDurationMs ??= '259200000';
    value.creatorRaiseBps ??= '5000';
    value.cetusTickSpacing ??= 200;
    return value;
  } catch {
    return null;
  }
}

function writePending(value: PendingLaunch | null) {
  try {
    if (value) window.localStorage.setItem(PENDING_KEY, JSON.stringify(value));
    else window.localStorage.removeItem(PENDING_KEY);
  } catch {
    // A full/blocked localStorage should not break a launch; the in-memory
    // pending value still lets the user finish the create step this session.
  }
}

function Art({ image, name, size = '' }: { image: string; name: string; size?: string }) {
  const src = safeImageUrl(image);
  return (
    <div className={`vc-art ${size}`}>
      {src ? <img src={src} alt="" loading="lazy" /> : <span aria-hidden="true">{(name.trim()[0] || 'V').toUpperCase()}</span>}
    </div>
  );
}

function ConnectButtons({ compact = false, showEnoki = true }: { compact?: boolean; showEnoki?: boolean }) {
  const { wallets, connect, connectTestWallet, connecting, error } = useWallet();
  return (
    <div className={`vc-connect${compact ? ' is-compact' : ''}`}>
      {!IS_MAINNET && (
        <button type="button" className="vc-btn primary" onClick={() => void connectTestWallet()} disabled={connecting}>
          Use test wallet
        </button>
      )}
      {wallets.filter((item) => !isEnokiWallet(item)).map((item) => (
        <button key={item.name} type="button" className="vc-btn" onClick={() => void connect(item)} disabled={connecting}>
          {item.name}
        </button>
      ))}
      {showEnoki && <EnokiLogin compact />}
      {error && <span className="vc-inline-error">{error}</span>}
    </div>
  );
}

function ConnectCard({ onBack }: { onBack: () => void }) {
  return (
    <section className="vc-connect-page">
      <button type="button" className="vc-back" onClick={onBack}>← The board</button>
      <div className="vc-card vc-connect-card">
        <p className="vc-eyebrow">CREATE A VAULT</p>
        <h1>Connect a wallet to launch.</h1>
        <p className="vc-lede">
          A VaultCurve launch publishes a fixed-supply share package and locks one NFT in a vault.
          Your wallet signs both steps in order.
        </p>
        <ConnectButtons />
      </div>
    </section>
  );
}

// === Board ===

function VaultCard({ vault, now, onOpen }: { vault: VaultCurveVault; now: number; onOpen: (id: string) => void }) {
  const progress = Math.min(100, vaultCurveProgressBps(vault) / 100);
  const raised = vault.phase === 3
    ? vault.targetRaiseMist / 2n
    : vault.phase === 2 || vault.phase === 4
      ? vault.redemptionQuoteMist
      : vault.curveQuote;
  const raisedCaption = vault.phase === 0
    ? 'raised'
    : vault.phase === 1
      ? 'LP reserve'
      : vault.phase === 3
        ? 'LP SUI'
        : 'redemption pool';
  const expired = vault.phase === 0 && Number(vault.deadlineMs) <= now;
  return (
    <button type="button" className="vc-card vc-vault-card" onClick={() => onOpen(vault.id)}>
      <div className="vc-vault-art">
        <Art image={vault.imageUrl} name={vault.name} />
        <span className={`vc-badge ${phaseTone(vault.phase)}`}>{phaseLabel(vault.phase)}</span>
        <span className="vc-seq">#{vault.sequence}</span>
      </div>
      <div className="vc-vault-body">
        <div className="vc-vault-title">
          <h3>{vault.name || 'Untitled vault'}</h3>
          <span className="vc-creator">{shortAddress(vault.creator)}</span>
        </div>
        <div className="vc-progress" aria-label={`${progress.toFixed(1)} percent of the curve sold`}>
          <i style={{ width: `${progress}%` }} />
        </div>
        <div className="vc-vault-meta">
          <span>{progress.toFixed(1)}% of curve</span>
          <span>{formatSui(raised, 3)} SUI {raisedCaption}</span>
        </div>
        <div className="vc-vault-foot">
          <span>
            {vault.phase === 0
              ? expired ? 'Deadline passed' : `${timeLeft(Number(vault.deadlineMs), now)} left`
              : vault.phase === 1
                ? 'Ready for Cetus'
                : vault.phase === 3
                  ? vault.auctionHighBid > 0n ? 'Auction live' : 'Cetus position'
                  : vault.phase === 2 ? 'Holders redeem'
                    : vault.redemptionSupply > 0n ? 'Holders redeem' : 'Sole-holder exit'}
          </span>
          <span className="vc-open">Open vault ↗</span>
        </div>
      </div>
    </button>
  );
}

// === Detail ===

type RunTx = (label: string, build: () => Transaction) => Promise<boolean>;

function BuyPanel({ vault, account, now, run, busy }: {
  vault: VaultCurveVault;
  account: string | null;
  now: number;
  run: RunTx;
  busy: string;
}) {
  const [amount, setAmount] = useState('');
  const expired = Number(vault.deadlineMs) <= now;
  let quote: ReturnType<typeof quoteVaultBuy> | null = null;
  let error = '';
  if (amount.trim()) {
    try {
      quote = quoteVaultBuy(vault, parseDecimalToRaw(amount, 9));
    } catch (reason) {
      error = errorText(reason);
    }
  }
  const minOut = quote ? applySlippage(quote.baseOut, SLIPPAGE_BPS) : 0n;

  async function buy() {
    if (!account || !quote) return;
    const raw = parseDecimalToRaw(amount, 9);
    const ok = await run('Buy shares', () => buildVaultBuyTx(vault, raw, minOut, account));
    if (ok) setAmount('');
  }

  return (
    <section className="vc-card vc-action">
      <div className="vc-action-head">
        <div>
          <p className="vc-eyebrow">BUY ON THE CURVE</p>
          <h3>Buy shares with SUI</h3>
        </div>
        <span className="vc-chip">1% fee</span>
      </div>
      {expired ? (
        <p className="vc-muted">The deadline has passed. Buying is closed; the vault can now be unwound.</p>
      ) : (
        <>
          <label className="vc-field">
            <span>SUI to spend</span>
            <div className="vc-input-wrap">
              <input
                inputMode="decimal"
                value={amount}
                placeholder="0.00"
                onChange={(event) => setAmount(event.target.value)}
                disabled={Boolean(busy)}
              />
              <span>SUI</span>
            </div>
          </label>
          {error && <p className="vc-inline-error">{error}</p>}
          {quote && (
            <dl className="vc-quote">
              <div><dt>Shares received</dt><dd>{formatShares(quote.baseOut, 4)}</dd></div>
              <div><dt>Minimum received (3% slippage)</dt><dd>{formatShares(minOut, 4)}</dd></div>
              <div><dt>Curve fee</dt><dd>{formatSui(quote.fee, 4)} SUI</dd></div>
              {quote.refund > 0n && (
                <div className="vc-quote-refund"><dt>Refunded</dt><dd>{formatSui(quote.refund, 4)} SUI</dd></div>
              )}
            </dl>
          )}
          {quote?.refund && (
            <p className="vc-hint">This buy reaches the end of the curve. Only {formatSui(quote.gross, 4)} SUI is used; the rest is returned in the same transaction.</p>
          )}
          <button
            type="button"
            className="vc-btn primary vc-btn-wide"
            onClick={() => void buy()}
            disabled={!account || !quote || Boolean(busy)}
          >
            {busy === 'Buy shares' ? 'Buying…' : account ? `Buy ${quote ? formatShares(quote.baseOut, 2) : 'shares'}` : 'Connect a wallet to buy'}
          </button>
        </>
      )}
    </section>
  );
}

function SellPanel({ vault, account, coins, coinsLoading, now, run, busy }: {
  vault: VaultCurveVault;
  account: string | null;
  coins: VaultShareCoin[];
  coinsLoading: boolean;
  now: number;
  run: RunTx;
  busy: string;
}) {
  const [coinId, setCoinId] = useState('');
  const expired = Number(vault.deadlineMs) <= now;
  useEffect(() => {
    if (!coins.some((coin) => coin.objectId === coinId)) setCoinId(coins[0]?.objectId ?? '');
  }, [coins, coinId]);
  const coin = coins.find((item) => item.objectId === coinId) ?? null;
  let quote: ReturnType<typeof quoteVaultSell> | null = null;
  let error = '';
  if (coin) {
    try {
      quote = quoteVaultSell(vault, coin.balance);
    } catch (reason) {
      error = errorText(reason);
    }
  }
  const minOut = quote ? applySlippage(quote.payout, SLIPPAGE_BPS) : 0n;

  async function sell() {
    if (!account || !coin || !quote) return;
    await run('Sell shares', () => buildVaultSellTx(vault, coin.objectId, minOut, account));
  }

  return (
    <section className="vc-card vc-action">
      <div className="vc-action-head">
        <div>
          <p className="vc-eyebrow">SELL ON THE CURVE</p>
          <h3>Sell shares for SUI</h3>
        </div>
      </div>
      {expired ? (
        <p className="vc-muted">The deadline has passed. Selling is closed; redeem through unwind instead.</p>
      ) : !account ? (
        <p className="vc-muted">Connect a wallet to see and sell your shares.</p>
      ) : coinsLoading ? (
        <p className="vc-muted">Reading your shares…</p>
      ) : coins.length === 0 ? (
        <p className="vc-muted">This wallet holds no shares from this vault.</p>
      ) : (
        <>
          <label className="vc-field">
            <span>Share coin to sell</span>
            <select value={coinId} onChange={(event) => setCoinId(event.target.value)} disabled={Boolean(busy)}>
              {coins.map((item) => (
                <option key={item.objectId} value={item.objectId}>
                  {formatShares(item.balance, 2)} shares · {shortAddress(item.objectId)}
                </option>
              ))}
            </select>
          </label>
          {error && <p className="vc-inline-error">{error}</p>}
          {quote && (
            <dl className="vc-quote">
              <div><dt>Payout</dt><dd>{formatSui(quote.payout, 4)} SUI</dd></div>
              <div><dt>Minimum payout (3% slippage)</dt><dd>{formatSui(minOut, 4)} SUI</dd></div>
              <div><dt>Curve fee</dt><dd>{formatSui(quote.fee, 4)} SUI</dd></div>
            </dl>
          )}
          <p className="vc-hint">Sells use the whole selected coin object.</p>
          <button
            type="button"
            className="vc-btn primary vc-btn-wide"
            onClick={() => void sell()}
            disabled={!quote || Boolean(busy)}
          >
            {busy === 'Sell shares' ? 'Selling…' : quote ? `Sell ${formatShares(quote.baseIn, 2)} shares` : 'Sell'}
          </button>
        </>
      )}
    </section>
  );
}

function UnwindPanel({ vault, account, run, busy }: {
  vault: VaultCurveVault;
  account: string | null;
  run: RunTx;
  busy: string;
}) {
  return (
    <section className="vc-card vc-action vc-action-warn">
      <div className="vc-action-head">
        <div>
          <p className="vc-eyebrow">DEADLINE PASSED</p>
          <h3>Unwind the dead curve</h3>
        </div>
      </div>
      <p className="vc-muted">
        Unwinding returns the NFT to the creator and fixes the curve SUI for pro-rata redemption.
        Unsold curve shares and the 200,000 treasury shares are excluded.
      </p>
      <button
        type="button"
        className="vc-btn vc-btn-wide"
        disabled={!account || Boolean(busy)}
        onClick={() => {
          if (!window.confirm('Unwind this vault? The NFT returns to the creator and holders redeem from the remaining curve SUI.')) return;
          void run('Unwind', () => buildVaultUnwindTx(vault));
        }}
      >
        {busy === 'Unwind' ? 'Unwinding…' : account ? 'Unwind vault' : 'Connect a wallet to unwind'}
      </button>
    </section>
  );
}

function GraduatePanel({ vault, account, run, busy }: {
  vault: VaultCurveVault;
  account: string | null;
  run: RunTx;
  busy: string;
}) {
  const creatorPayout = vault.targetRaiseMist * vault.creatorRaiseBps / 10_000n;
  const lpQuote = vault.targetRaiseMist / 2n;
  const retainedQuote = vault.curveQuote > lpQuote ? vault.curveQuote - lpQuote : 0n;
  return (
    <section className="vc-card vc-action">
      <div className="vc-action-head">
        <div>
          <p className="vc-eyebrow">CURVE COMPLETE</p>
          <h3>Seed the vault-owned Cetus position</h3>
        </div>
      </div>
      <p className="vc-muted">
        The curve sold all 800,000 shares. The creator has been paid {bpsPercentText(vault.creatorRaiseBps)}% of
        T. Graduation deposits exactly 0.5T plus the 200,000 treasury shares into a full-range
        Cetus CLMM position owned by the vault itself. Any amount between the creator share and
        0.5T stays in the vault for holders. Anyone can call it.
      </p>
      <dl className="vc-quote">
        <div><dt>Creator proceeds</dt><dd>{formatSui(creatorPayout, 4)} SUI</dd></div>
        <div><dt>SUI for the Cetus position</dt><dd>{formatSui(lpQuote, 4)} SUI</dd></div>
        <div><dt>Retained for holders</dt><dd>{formatSui(retainedQuote, 4)} SUI</dd></div>
        <div><dt>LP shares</dt><dd>{formatShares(vault.treasuryShares, 0)}</dd></div>
      </dl>
      <button
        type="button"
        className="vc-btn primary vc-btn-wide"
        disabled={!account || Boolean(busy)}
        onClick={() => void run('Graduate to Cetus', () => buildVaultGraduateTx(vault))}
      >
        {busy === 'Graduate to Cetus' ? 'Graduating…' : account ? 'Graduate to Cetus' : 'Connect a wallet to graduate'}
      </button>
    </section>
  );
}

function LpPanel({ vault, account, coins, coinsLoading, now, run, busy }: {
  vault: VaultCurveVault;
  account: string | null;
  coins: VaultShareCoin[];
  coinsLoading: boolean;
  now: number;
  run: RunTx;
  busy: string;
}) {
  const minimum = nextMinimumBid(vault);
  const [bid, setBid] = useState(() => rawToDecimal(minimum));
  useEffect(() => {
    setBid(rawToDecimal(nextMinimumBid(vault)));
  }, [vault.id, vault.auctionHighBid, vault.bMinMist]);

  const hasBid = vault.auctionHighBid > 0n;
  const ended = hasBid && now >= Number(vault.auctionEndMs);
  let bidRaw = 0n;
  let bidError = '';
  try {
    if (bid.trim()) bidRaw = parseDecimalToRaw(bid, 9);
  } catch (reason) {
    bidError = errorText(reason);
  }
  if (!bidError && bidRaw > 0n && bidRaw < minimum) bidError = `Bid at least ${formatSui(minimum, 4)} SUI.`;

  // The 200,000 treasury shares live in the vault before graduation and in
  // the vault-owned Cetus position afterwards; the vault keeps only rounding
  // dust in its treasury balance. Use the fixed allocation so the sole-holder
  // check stays correct in the Cetus phase.
  const circulating = VAULTCURVE_TOTAL_SUPPLY - VAULTCURVE_TREASURY_SUPPLY - vault.retiredShares;
  const shareBalance = coins.reduce((total, coin) => total + coin.balance, 0n);
  const holdsAll = !coinsLoading && circulating > 0n
    && shareBalance >= circulating - VAULTCURVE_ROUNDING_TOLERANCE
    && shareBalance <= circulating + VAULTCURVE_ROUNDING_TOLERANCE;

  async function placeBid() {
    if (!account || bidRaw <= 0n) return;
    const ok = await run(hasBid ? 'Raise bid' : 'Place bid', () => buildVaultBidTx(vault, bidRaw));
    if (ok) setBid('');
  }

  async function settle() {
    if (!account) return;
    if (!window.confirm('Settle the buyout? This removes all Cetus liquidity, fixes the redemption rate, and sends the NFT to the winner.')) return;
    await run('Settle buyout', () => buildVaultSettleBuyoutTx(vault));
  }

  async function redeemSole() {
    if (!account) return;
    if (!window.confirm('Redeem as sole holder? This unwinds the entire Cetus position and sends the NFT and all SUI to your wallet. It is final.')) return;
    await run('Redeem sole holder', () => buildVaultRedeemSoleTx(vault, coins.map((coin) => coin.objectId)));
  }

  return (
    <>
      <section className="vc-card vc-action">
        <div className="vc-action-head">
          <div>
            <p className="vc-eyebrow">BUYOUT AUCTION</p>
            <h3>{hasBid ? (ended ? 'Auction ended' : 'A buyout is live') : 'Open the buyout'}</h3>
          </div>
          <span className="vc-chip">{hasBid ? formatSui(vault.auctionHighBid, 3) + ' SUI' : 'No bids yet'}</span>
        </div>
        <p className="vc-muted">
          The first bid must meet the creator&apos;s floor of {formatSui(vault.bMinMist, 3)} SUI and starts a
          {durationText(vault.auctionDurationMs)} auction. Each later bid must be at least 5% higher. Outbid bidders are refunded
          immediately, and a bid in the final hour extends the auction by one hour.
        </p>
        <dl className="vc-quote">
          <div><dt>Highest bid</dt><dd>{hasBid ? `${formatSui(vault.auctionHighBid, 4)} SUI` : '—'}</dd></div>
          <div><dt>Bidder</dt><dd>{vault.auctionHighBidder ? shortAddress(vault.auctionHighBidder) : '—'}</dd></div>
          <div>
            <dt>Auction ends</dt>
            <dd>{hasBid ? `${dateText(vault.auctionEndMs)}${ended ? '' : ` (${timeLeft(Number(vault.auctionEndMs), now)})`}` : 'Starts with the first bid'}</dd>
          </div>
          <div><dt>Next minimum bid</dt><dd>{formatSui(minimum, 4)} SUI</dd></div>
        </dl>
        {ended ? (
          <>
            <p className="vc-hint">Bidding is closed. Settlement can be called by anyone and finalizes the redemption pool for every holder.</p>
            <button
              type="button"
              className="vc-btn primary vc-btn-wide"
              onClick={() => void settle()}
              disabled={!account || Boolean(busy)}
            >
              {busy === 'Settle buyout' ? 'Settling…' : account ? 'Settle buyout' : 'Connect a wallet to settle'}
            </button>
          </>
        ) : (
          <>
            <label className="vc-field">
              <span>{hasBid ? 'Your bid' : 'First bid'}</span>
              <div className="vc-input-wrap">
                <input
                  inputMode="decimal"
                  value={bid}
                  placeholder={rawToDecimal(minimum)}
                  onChange={(event) => setBid(event.target.value)}
                  disabled={Boolean(busy)}
                />
                <span>SUI</span>
              </div>
            </label>
            {bidError && <p className="vc-inline-error">{bidError}</p>}
            <p className="vc-hint">Your bid is escrowed in the vault. If another wallet outbids you, your SUI is refunded in that same bid transaction.</p>
            <button
              type="button"
              className="vc-btn primary vc-btn-wide"
              onClick={() => void placeBid()}
              disabled={!account || Boolean(busy) || Boolean(bidError) || bidRaw <= 0n}
            >
              {busy === 'Raise bid' || busy === 'Place bid'
                ? 'Bidding…'
                : account
                  ? `${hasBid ? 'Raise' : 'Place'} bid · ${formatSui(bidRaw, 3)} SUI`
                  : 'Connect a wallet to bid'}
            </button>
          </>
        )}
      </section>

      {!hasBid && (
        <section className="vc-card vc-action">
          <div className="vc-action-head">
            <div>
              <p className="vc-eyebrow">SOLE-HOLDER PATH</p>
              <h3>Redeem all circulating shares for the NFT</h3>
            </div>
          </div>
          <p className="vc-muted">
            With no active auction, a wallet holding every circulating share can unwind the Cetus
            position and receive the NFT plus all remaining SUI in one transaction. The vault
            accounts for at most one share unit of Cetus rounding dust.
          </p>
          <dl className="vc-quote">
            <div><dt>Circulating shares</dt><dd>{formatShares(circulating, 2)}</dd></div>
            <div><dt>Your shares</dt><dd>{account ? (coinsLoading ? 'Reading…' : formatShares(shareBalance, 2)) : '—'}</dd></div>
            <div><dt>Your share</dt><dd>{circulating > 0n ? `${((Number(shareBalance * 10_000n / circulating) / 100)).toFixed(2)}%` : '—'}</dd></div>
          </dl>
          {!account ? (
            <p className="vc-muted">Connect a wallet to check whether it holds all circulating shares.</p>
          ) : !coinsLoading && holdsAll ? (
            <>
              <p className="vc-success">This wallet holds every circulating share. It can redeem the sole-holder exit.</p>
              <button
                type="button"
                className="vc-btn vc-btn-wide"
                onClick={() => void redeemSole()}
                disabled={Boolean(busy)}
              >
                {busy === 'Redeem sole holder' ? 'Unwinding position…' : 'Redeem sole holder'}
              </button>
            </>
          ) : (
            <p className="vc-hint">
              {coinsLoading ? 'Checking your shares…' : 'This wallet does not hold every circulating share. Holders can use the buyout auction instead.'}
            </p>
          )}
        </section>
      )}
    </>
  );
}

function RedeemPanel({ vault, phase, coins, coinsLoading, account, run, busy }: {
  vault: VaultCurveVault;
  phase: 2 | 4;
  coins: VaultShareCoin[];
  coinsLoading: boolean;
  account: string | null;
  run: RunTx;
  busy: string;
}) {
  const [coinId, setCoinId] = useState('');
  useEffect(() => {
    if (!coins.some((coin) => coin.objectId === coinId)) setCoinId(coins[0]?.objectId ?? '');
  }, [coins, coinId]);

  const pool = vault.redemptionQuoteMist;
  const supply = vault.redemptionSupply;
  const coin = coins.find((item) => item.objectId === coinId) ?? null;
  const payout = coin && supply > 0n ? (coin.balance * pool) / supply : 0n;

  if (supply === 0n) {
    return (
      <section className="vc-card vc-action">
        <div className="vc-action-head">
          <div>
            <p className="vc-eyebrow">{phase === 4 ? 'BUYOUT SETTLED' : 'UNWOUND'}</p>
            <h3>No shares remain to redeem</h3>
          </div>
        </div>
        <p className="vc-muted">
          The sole-holder path completed this vault. The NFT and all SUI went to the redeeming holder.
        </p>
      </section>
    );
  }

  return (
    <section className="vc-card vc-action">
      <div className="vc-action-head">
        <div>
          <p className="vc-eyebrow">{phase === 4 ? 'BUYOUT SETTLED' : 'UNWOUND'}</p>
          <h3>Redeem shares at the fixed rate</h3>
        </div>
        <span className="vc-chip">{formatSui(pool, 3)} SUI pool</span>
      </div>
      <p className="vc-muted">
        {phase === 4
          ? 'The buyout settled and every holder redeems from the fixed pool at the same per-share rate. Redeemed shares are retired.'
          : 'The deadline passed and the vault unwound. Holders redeem pro-rata from the remaining curve SUI. Redeemed shares are retired.'}
      </p>
      <dl className="vc-quote">
        <div><dt>Redemption pool</dt><dd>{formatSui(pool, 4)} SUI</dd></div>
        <div><dt>Redemption supply</dt><dd>{formatShares(supply, 4)} shares</dd></div>
        <div><dt>Rate</dt><dd>{supply > 0n ? `${formatSui((pool * 1_000_000_000n) / supply, 6)} SUI per share` : '—'}</dd></div>
      </dl>
      {!account ? (
        <p className="vc-muted">Connect a wallet to see and redeem your shares.</p>
      ) : coinsLoading ? (
        <p className="vc-muted">Reading your shares…</p>
      ) : coins.length === 0 ? (
        <p className="vc-muted">This wallet holds no shares to redeem.</p>
      ) : (
        <>
          <label className="vc-field">
            <span>Share coin to redeem</span>
            <select value={coinId} onChange={(event) => setCoinId(event.target.value)} disabled={Boolean(busy)}>
              {coins.map((item) => (
                <option key={item.objectId} value={item.objectId}>
                  {formatShares(item.balance, 2)} shares · {shortAddress(item.objectId)}
                </option>
              ))}
            </select>
          </label>
          {coin && (
            <dl className="vc-quote">
              <div><dt>Your shares</dt><dd>{formatShares(coin.balance, 4)}</dd></div>
              <div><dt>Estimated payout</dt><dd>{formatSui(payout, 4)} SUI</dd></div>
            </dl>
          )}
          <button
            type="button"
            className="vc-btn primary vc-btn-wide"
            onClick={() => {
              if (!coin) return;
              void run(
                'Redeem shares',
                () => phase === 4
                  ? buildVaultRedeemBuyoutTx(vault, coin.objectId, account)
                  : buildVaultRedeemUnwindTx(vault, coin.objectId, account),
              );
            }}
            disabled={!coin || Boolean(busy)}
          >
            {busy === 'Redeem shares' ? 'Redeeming…' : 'Redeem shares'}
          </button>
        </>
      )}
    </section>
  );
}

function VaultDetail({ vault, account, onBack, onRefresh }: {
  vault: VaultCurveVault;
  account: string | null;
  onBack: () => void;
  onRefresh: () => Promise<void>;
}) {
  const { signAndExecute } = useWallet();
  const [coins, setCoins] = useState<VaultShareCoin[]>([]);
  const [coinsLoading, setCoinsLoading] = useState(false);
  const [coinsError, setCoinsError] = useState('');
  const [coinsKey, setCoinsKey] = useState(0);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!account || !vault.shareType) {
      setCoins([]);
      return;
    }
    let cancelled = false;
    setCoinsLoading(true);
    setCoinsError('');
    listVaultShareCoinObjects(account, vault.shareType)
      .then((list) => {
        if (!cancelled) setCoins(list.filter((coin) => coin.balance > 0n));
      })
      .catch((reason) => {
        if (!cancelled) setCoinsError(errorText(reason));
      })
      .finally(() => {
        if (!cancelled) setCoinsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [account, vault.shareType, coinsKey]);

  const run = useCallback(async (label: string, build: () => Transaction): Promise<boolean> => {
    if (!account) {
      setError('Connect a wallet first.');
      return false;
    }
    setBusy(label);
    setError('');
    setNote('');
    try {
      const result = await signAndExecute(build());
      await waitForVaultCurveTx(result.digest);
      setNote(`${label} confirmed. ${shortAddress(result.digest)}`);
      await onRefresh();
      setCoinsKey((key) => key + 1);
      return true;
    } catch (reason) {
      setError(errorText(reason));
      return false;
    } finally {
      setBusy('');
    }
  }, [account, onRefresh, signAndExecute]);

  const progress = Math.min(100, vaultCurveProgressBps(vault) / 100);
  const expired = Number(vault.deadlineMs) <= now;
  const raisedLabel = vault.phase === 0
    ? 'SUI on the curve'
    : vault.phase === 1
      ? 'LP SUI reserve'
      : vault.phase === 3
        ? 'Cetus LP SUI'
        : 'Redemption pool';
  const raised = vault.phase === 3
    ? vault.targetRaiseMist / 2n
    : vault.phase === 0 || vault.phase === 1
      ? vault.curveQuote
      : vault.redemptionQuoteMist;

  return (
    <section className="vc-detail">
      <button type="button" className="vc-back" onClick={onBack}>← The board</button>

      <header className="vc-card vc-detail-head">
        <Art image={vault.imageUrl} name={vault.name} size="is-large" />
        <div className="vc-detail-title">
          <p className="vc-eyebrow">VAULT #{vault.sequence} · {timeAgo(vault.createdAtMs)}</p>
          <h1>{vault.name || 'Untitled vault'}</h1>
          <div className="vc-detail-tags">
            <span className={`vc-badge ${phaseTone(vault.phase)}`}>{phaseLabel(vault.phase)}</span>
            <span className="vc-chip">Creator {shortAddress(vault.creator)}</span>
            <span className="vc-chip">{vault.packageId === VAULTCURVE_PACKAGE_ID ? 'V2 launch' : 'V1 vault'}</span>
            {vault.phase === 0 && (
              <span className="vc-chip">{expired ? 'Deadline passed' : `Ends in ${timeLeft(Number(vault.deadlineMs), now)}`}</span>
            )}
            {vault.phase === 3 && (
              <span className="vc-chip">{vault.auctionHighBid > 0n ? (now >= Number(vault.auctionEndMs) ? 'Auction ended' : 'Auction live') : 'No auction bids'}</span>
            )}
          </div>
          <p className="vc-detail-sub">
            One NFT is locked in this vault. Its 1,000,000 fixed-supply shares trade on the curve, then back the
            vault-owned Cetus position and every terminal exit.
          </p>
        </div>
        <div className="vc-detail-links">
          <a href={EXPLORER_OBJECT(vault.id)} target="_blank" rel="noreferrer">Vault object ↗</a>
          <a href={EXPLORER_OBJECT(vault.nftId)} target="_blank" rel="noreferrer">NFT object ↗</a>
          {vault.poolId && <a href={EXPLORER_OBJECT(vault.poolId)} target="_blank" rel="noreferrer">Cetus pool ↗</a>}
        </div>
      </header>

      <dl className="vc-stats">
        <div><dt>RAISE TARGET</dt><dd>{formatSui(vault.targetRaiseMist, 2)} <small>SUI</small></dd></div>
        <div><dt>CURVE SOLD</dt><dd>{progress.toFixed(2)}<small>%</small></dd></div>
        <div><dt>{raisedLabel.toUpperCase()}</dt><dd>{formatSui(raised, 3)} <small>SUI</small></dd></div>
        <div><dt>BUYOUT FLOOR</dt><dd>{formatSui(vault.bMinMist, 2)} <small>SUI</small></dd></div>
        <div><dt>AUCTION</dt><dd>{vault.auctionHighBid > 0n ? `${formatSui(vault.auctionHighBid, 2)}` : '—'} <small>SUI</small></dd></div>
      </dl>

      <div className="vc-progress vc-progress--lg" aria-label={`${progress.toFixed(1)} percent of the curve sold`}>
        <i style={{ width: `${progress}%` }} />
      </div>

      <div className="vc-detail-grid">
        <div className="vc-detail-main">
          {vault.phase === 0 && (
            <>
              <BuyPanel vault={vault} account={account} now={now} run={run} busy={busy} />
              <SellPanel vault={vault} account={account} coins={coins} coinsLoading={coinsLoading} now={now} run={run} busy={busy} />
              {expired && <UnwindPanel vault={vault} account={account} run={run} busy={busy} />}
            </>
          )}
          {vault.phase === 1 && <GraduatePanel vault={vault} account={account} run={run} busy={busy} />}
          {vault.phase === 3 && (
            <LpPanel vault={vault} account={account} coins={coins} coinsLoading={coinsLoading} now={now} run={run} busy={busy} />
          )}
          {vault.phase === 2 && (
            <RedeemPanel vault={vault} phase={2} coins={coins} coinsLoading={coinsLoading} account={account} run={run} busy={busy} />
          )}
          {vault.phase === 4 && (
            <RedeemPanel vault={vault} phase={4} coins={coins} coinsLoading={coinsLoading} account={account} run={run} busy={busy} />
          )}

          {coinsError && <p className="vc-inline-error">{coinsError}</p>}
          {error && <p className="vc-error vc-error--box" role="alert">{error}</p>}
          {note && <p className="vc-success vc-success--box" role="status">{note}</p>}
        </div>

        <aside className="vc-detail-side">
          <section className="vc-card vc-side-card">
            <p className="vc-eyebrow">HOW THE VAULT WORKS</p>
            <ol className="vc-steps">
              <li><strong>Curve</strong><span>800,000 shares trade against a virtual 1.6M / T reserve. Hitting the final price sells the last share and pays the creator {bpsPercentText(vault.creatorRaiseBps)}% of T.</span></li>
              <li><strong>Cetus</strong><span>The vault keeps exactly 0.5T and 200,000 shares, then permissionlessly deposits them as a full-range Cetus position it owns. Any amount between the creator share and 0.5T stays in the vault for holders.</span></li>
              <li><strong>Buyout</strong><span>Bids start at b_min and run for {durationText(vault.auctionDurationMs)}. Settlement unwinds the position and fixes a pro-rata pool for every share.</span></li>
              <li><strong>Sole holder</strong><span>With no auction, a wallet holding every circulating share can take the NFT and all SUI instead.</span></li>
            </ol>
          </section>
          <section className="vc-card vc-side-card">
            <p className="vc-eyebrow">CONTRACT FACTS</p>
            <dl className="vc-facts">
              <div><dt>Vault</dt><dd><code>{shortAddress(vault.id)}</code></dd></div>
              <div><dt>NFT type</dt><dd><code>{shortType(vault.nftType)}</code></dd></div>
              <div><dt>Share type</dt><dd><code>{shortType(vault.shareType)}</code></dd></div>
              <div><dt>Curve inventory</dt><dd>{formatShares(vault.curveBase, 2)} shares</dd></div>
              <div><dt>Treasury shares</dt><dd>{formatShares(vault.treasuryShares, 4)}</dd></div>
              <div><dt>Retired shares</dt><dd>{formatShares(vault.retiredShares, 0)}</dd></div>
              <div><dt>Creator raise share</dt><dd>{bpsPercentText(vault.creatorRaiseBps)}% of T</dd></div>
              <div><dt>Auction duration</dt><dd>{durationText(vault.auctionDurationMs)} from the first bid</dd></div>
              <div><dt>Cetus fee tier</dt><dd>{cetusTierText(vault.cetusTickSpacing)}</dd></div>
              <div><dt>Deadline</dt><dd>{dateText(vault.deadlineMs)}</dd></div>
              {vault.poolId && <div><dt>Cetus pool</dt><dd><code>{shortAddress(vault.poolId)}</code></dd></div>}
            </dl>
          </section>
        </aside>
      </div>
    </section>
  );
}

// === Create ===

function CreatePanel({ onBack, onLaunched, initialNftId }: {
  onBack: () => void;
  onLaunched: (vaultId: string | null, digest: string, name: string) => Promise<void>;
  initialNftId?: string;
}) {
  const { account, signAndExecute } = useWallet();
  const [nfts, setNfts] = useState<MilliNft[]>([]);
  const [nftLoading, setNftLoading] = useState(false);
  const [nftError, setNftError] = useState('');
  const [nftId, setNftId] = useState('');
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [image, setImage] = useState('');
  const [target, setTarget] = useState('100');
  const [bMin, setBMin] = useState('50');
  const [days, setDays] = useState('30');
  const [mode, setMode] = useState<'basic' | 'advanced'>('basic');
  const [auctionHours, setAuctionHours] = useState('72');
  const [creatorShare, setCreatorShare] = useState('50');
  const [tickSpacing, setTickSpacing] = useState('200');
  const [tiers, setTiers] = useState<VaultCurveCetusTier[]>(VAULTCURVE_CETUS_TIER_FALLBACKS);
  const [tiersLive, setTiersLive] = useState(false);
  const [pending, setPending] = useState<PendingLaunch | null>(() => readPending());
  const [stage, setStage] = useState<Stage>('idle');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const configured = Boolean(VAULTCURVE_PACKAGE_ID && VAULTCURVE_REGISTRY_ID);
  const selectedNft = nfts.find((item) => item.objectId === nftId) ?? null;

  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    setNftLoading(true);
    setNftError('');
    fetchMilliNfts(account.address)
      .then((list) => {
        if (!cancelled) setNfts(list);
      })
      .catch((reason) => {
        if (!cancelled) setNftError(errorText(reason));
      })
      .finally(() => {
        if (!cancelled) setNftLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [account?.address]);

  useEffect(() => {
    let cancelled = false;
    fetchVaultCurveCetusTiers()
      .then((list) => {
        if (cancelled) return;
        setTiers(list);
        setTiersLive(true);
        if (!list.some((tier) => tier.tickSpacing === Number(tickSpacing))) {
          setTickSpacing(list.some((tier) => tier.tickSpacing === 200) ? '200' : String(list[0]?.tickSpacing ?? 200));
        }
      })
      .catch(() => {
        // Fallback tiers remain available if the live read fails.
      });
    return () => {
      cancelled = true;
    };
    // The selected tier is intentionally read once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pickNft(nft: MilliNft) {
    setNftId(nft.objectId);
    setName((nft.name || '').slice(0, 64));
    setImage((nft.image || '').slice(0, 512));
    setSymbol(defaultSymbol(nft.name || ''));
  }

  useEffect(() => {
    if (!initialNftId || nftId || nfts.length === 0) return;
    const match = nfts.find((nft) => nft.objectId === initialNftId);
    if (match) pickNft(match);
    // Preselect once when the inventory deep-link arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialNftId, nftId, nfts]);

  function collected(): { launch: Omit<PendingLaunch, 'shareCoinObjectId' | 'shareType' | 'publishedDigest'>; targetMist: bigint; bMinMist: bigint; deadlineMs: bigint } {
    if (!account) throw new Error('Connect a wallet first.');
    if (!selectedNft) throw new Error('Choose the NFT to lock in the vault.');
    if (!name.trim()) throw new Error('Give the vault a name.');
    if (name.trim().length > 64) throw new Error('Names are limited to 64 characters.');
    if (!/^[A-Z0-9]{1,8}$/.test(symbol)) throw new Error('The share symbol must be 1–8 letters or digits.');
    if (image.length > 512) throw new Error('The image URL is too long.');
    let targetMist: bigint;
    let bMinMist: bigint;
    try {
      targetMist = parseDecimalToRaw(target, 9);
      bMinMist = parseDecimalToRaw(bMin, 9);
    } catch (reason) {
      throw new Error(errorText(reason));
    }
    if (targetMist < MIN_TARGET_RAISE_MIST) throw new Error('The raise target must be at least 40 SUI.');
    if (bMinMist < targetMist / 2n) throw new Error('The buyout floor must be at least half the raise target.');
    const dayCount = Number(days);
    if (!Number.isInteger(dayCount) || dayCount < MIN_LAUNCH_DAYS || dayCount > MAX_LAUNCH_DAYS) {
      throw new Error(`Choose a deadline between ${MIN_LAUNCH_DAYS} and ${MAX_LAUNCH_DAYS} days.`);
    }
    const deadlineMs = BigInt(Date.now()) + BigInt(dayCount) * 86_400_000n;
    const auctionHoursValue = mode === 'advanced' ? Number(auctionHours) : 72;
    if (!Number.isInteger(auctionHoursValue) || auctionHoursValue < 1 || auctionHoursValue > 720) {
      throw new Error('Choose an auction duration between 1 and 720 hours.');
    }
    const creatorPercentValue = mode === 'advanced' ? Number(creatorShare) : 50;
    if (!Number.isFinite(creatorPercentValue) || creatorPercentValue < 0 || creatorPercentValue > 50) {
      throw new Error('Choose a creator raise share between 0% and 50%.');
    }
    const creatorBps = BigInt(Math.round(creatorPercentValue * 100));
    if (creatorBps < 0n || creatorBps > 5_000n) {
      throw new Error('Choose a creator raise share between 0% and 50%.');
    }
    const tickSpacingValue = mode === 'advanced' ? Number(tickSpacing) : 200;
    if (!tiers.some((tier) => tier.tickSpacing === tickSpacingValue)) {
      throw new Error('Choose a Cetus fee tier that exists in the Cetus config.');
    }
    const auctionDurationMs = BigInt(auctionHoursValue) * 3_600_000n;
    return {
      launch: {
        nft: nftFromPick(selectedNft),
        name: name.trim().slice(0, 64),
        image: image.slice(0, 512),
        symbol,
        targetRaiseMist: targetMist.toString(),
        bMinMist: bMinMist.toString(),
        deadlineMs: deadlineMs.toString(),
        auctionDurationMs: auctionDurationMs.toString(),
        creatorRaiseBps: creatorBps.toString(),
        cetusTickSpacing: tickSpacingValue,
      },
      targetMist,
      bMinMist,
      deadlineMs,
    };
  }

  async function createFromPending(value: PendingLaunch) {
    if (!account) return;
    setStage('creating');
    setError('');
    setNote('');
    try {
      const tx = buildVaultCreateV2Tx({
        nftType: value.nft.type,
        nftId: value.nft.objectId,
        ...(value.nft.kioskId && value.nft.kioskCapId ? { kioskId: value.nft.kioskId, kioskCapId: value.nft.kioskCapId } : {}),
        shareCoinObjectId: value.shareCoinObjectId,
        shareCoinType: value.shareType,
        name: value.name,
        image: value.image,
        targetRaiseMist: BigInt(value.targetRaiseMist),
        bMinMist: BigInt(value.bMinMist),
        deadlineMs: BigInt(value.deadlineMs),
        auctionDurationMs: BigInt(value.auctionDurationMs || '259200000'),
        creatorRaiseBps: BigInt(value.creatorRaiseBps || '5000'),
        cetusTickSpacing: Number(value.cetusTickSpacing || 200),
      });
      const result = await signAndExecute(tx);
      await waitForVaultCurveTx(result.digest);
      const vaultId = await vaultIdFromDigest(result.digest);
      writePending(null);
      setPending(null);
      setStage('done');
      setNote('Vault created. Opening it now…');
      await onLaunched(vaultId, result.digest, value.name);
    } catch (reason) {
      setStage('idle');
      setError(`${errorText(reason)} Your share coin is in your wallet; use Finish launch to retry the create step.`);
    }
  }

  async function publishAndCreate() {
    if (!account) return;
    if (!configured) {
      setError('VaultCurve is not configured in this build yet.');
      return;
    }
    let launch: Omit<PendingLaunch, 'shareCoinObjectId' | 'shareType' | 'publishedDigest'>;
    try {
      launch = collected().launch;
    } catch (reason) {
      setError(errorText(reason));
      return;
    }
    setError('');
    setNote('');
    setStage('publishing');
    try {
      const before = new Set((await listVaultShareCoins(account.address)).map((coin) => coin.objectId));
      const publishTx = await buildVaultSharePublishTx({ name: launch.name, symbol: launch.symbol, image: launch.image });
      const published = await signAndExecute(publishTx);
      await waitForVaultCurveTx(published.digest);
      const coin = await waitForNewVaultShareCoin(account.address, before);
      const next: PendingLaunch = {
        ...launch,
        shareCoinObjectId: coin.objectId,
        shareType: coin.coinType,
        publishedDigest: published.digest,
      };
      writePending(next);
      setPending(next);
      await createFromPending(next);
    } catch (reason) {
      setStage('idle');
      setError(errorText(reason));
    }
  }

  if (pending) {
    return (
      <section className="vc-create">
        <button type="button" className="vc-back" onClick={onBack}>← The board</button>
        <div className="vc-create-grid">
          <div className="vc-card vc-create-card">
            <p className="vc-eyebrow">ONE STEP LEFT</p>
            <h1>Finish the launch of {pending.name}</h1>
            <p className="vc-lede">
              The share package is already published and its full 1,000,000-share coin is in your wallet.
              One more signature creates the vault and locks {pending.nft.name || 'the NFT'} inside it.
            </p>
            <dl className="vc-quote">
              <div><dt>Share symbol</dt><dd>${pending.symbol}</dd></div>
              <div><dt>Share coin</dt><dd><code>{shortAddress(pending.shareCoinObjectId)}</code></dd></div>
              <div><dt>Current share type</dt><dd><code>{shortType(pending.shareType)}</code></dd></div>
              <div><dt>Raise target</dt><dd>{formatSui(BigInt(pending.targetRaiseMist), 2)} SUI</dd></div>
              <div><dt>Buyout floor</dt><dd>{formatSui(BigInt(pending.bMinMist), 2)} SUI</dd></div>
              <div><dt>Auction starts after</dt><dd>{durationText(BigInt(pending.auctionDurationMs))}</dd></div>
              <div><dt>Creator raise share</dt><dd>{bpsPercentText(BigInt(pending.creatorRaiseBps))}% of T</dd></div>
              <div><dt>Cetus fee tier</dt><dd>{cetusTierText(pending.cetusTickSpacing)}</dd></div>
              <div><dt>Published transaction</dt><dd><a href={EXPLORER_TX(pending.publishedDigest)} target="_blank" rel="noreferrer">View ↗</a></dd></div>
            </dl>
            {error && <p className="vc-error vc-error--box" role="alert">{error}</p>}
            {note && <p className="vc-success vc-success--box" role="status">{note}</p>}
            <div className="vc-form-actions">
              <button type="button" className="vc-btn primary" onClick={() => void createFromPending(pending)} disabled={Boolean(stage !== 'idle')}>
                {stage === 'creating' ? 'Creating vault…' : 'Finish launch'}
              </button>
              <button
                type="button"
                className="vc-btn ghost"
                onClick={() => {
                  writePending(null);
                  setPending(null);
                  setStage('idle');
                  setError('');
                  setNote('');
                }}
                disabled={Boolean(stage !== 'idle')}
              >
                Discard pending launch
              </button>
            </div>
            <p className="vc-hint">Discarding removes the pending record only. The published share coin stays in your wallet.</p>
          </div>
        </div>
      </section>
    );
  }

  const previewAuctionHours = mode === 'advanced' ? Number(auctionHours) : 72;
  const previewCreatorPercent = mode === 'advanced' ? Number(creatorShare) : 50;
  const previewTickSpacing = mode === 'advanced' ? Number(tickSpacing) : 200;
  const previewAuctionText = Number.isFinite(previewAuctionHours) && previewAuctionHours >= 1 && previewAuctionHours <= 720
    ? durationText(BigInt(Math.round(previewAuctionHours * 3_600_000)))
    : 'the chosen duration';
  const previewCreatorText = Number.isFinite(previewCreatorPercent) && previewCreatorPercent >= 0 && previewCreatorPercent <= 50
    ? `${Number(previewCreatorPercent.toFixed(2))}%`
    : 'the chosen share';
  const previewTier = tiers.find((tier) => tier.tickSpacing === previewTickSpacing);
  const previewTierText = previewTier
    ? `${previewTier.label} fee (tick spacing ${previewTier.tickSpacing})`
    : cetusTierText(previewTickSpacing);

  return (
    <section className="vc-create">
      <button type="button" className="vc-back" onClick={onBack}>← The board</button>
      <div className="vc-create-grid">
        <div className="vc-card vc-create-card">
          <p className="vc-eyebrow">NEW VAULT</p>
          <h1>Turn one NFT into a VaultCurve launch</h1>
          <p className="vc-lede">
            The launch takes two signatures. First publish the per-vault share package with a fixed
            1,000,000 supply. Then lock the NFT and create the vault that sells 800,000 shares on the curve.
          </p>
          {!configured && (
            <p className="vc-error vc-error--box" role="alert">
              VaultCurve v2 contracts are not configured in this build yet. Set VITE_VAULTCURVE_V2_PACKAGE_ID and VITE_VAULTCURVE_V2_REGISTRY_ID after deployment.
            </p>
          )}

          <div className="vc-form-section">
            <div className="vc-form-label">
              <div>
                <strong>Launch mode</strong>
                <small>Basic uses the standard terms. Advanced lets you set the auction length, creator raise share, and Cetus fee tier for this vault.</small>
              </div>
            </div>
            <div className="vc-mode-toggle" role="group" aria-label="Launch mode">
              <button
                type="button"
                className={mode === 'basic' ? 'is-active' : ''}
                aria-pressed={mode === 'basic'}
                onClick={() => setMode('basic')}
                disabled={Boolean(stage !== 'idle')}
              >
                Basic
              </button>
              <button
                type="button"
                className={mode === 'advanced' ? 'is-active' : ''}
                aria-pressed={mode === 'advanced'}
                onClick={() => setMode('advanced')}
                disabled={Boolean(stage !== 'idle')}
              >
                Advanced
              </button>
            </div>
            <p className="vc-hint">
              {mode === 'basic'
                ? 'Basic: 72-hour auction · 50% creator share of T · 1% Cetus fee tier (tick spacing 200).'
                : 'Advanced: set each term below. The Cetus fee tier list is read from the live Cetus config when available.'}
            </p>
          </div>

          <div className="vc-form-section">
            <div className="vc-form-label">
              <span>1</span>
              <div><strong>Choose the NFT</strong><small>It is wrapped into the vault and only leaves through an exit.</small></div>
            </div>
            {nftLoading ? (
              <p className="vc-muted">Reading your NFTs…</p>
            ) : nftError ? (
              <p className="vc-inline-error">{nftError}</p>
            ) : nfts.length === 0 ? (
              <p className="vc-muted">No NFTs found in this wallet. Receive an NFT and come back to launch it.</p>
            ) : (
              <div className="vc-nft-grid" role="radiogroup" aria-label="Choose an NFT">
                {nfts.slice(0, 48).map((nft) => (
                  <button
                    key={nft.objectId}
                    type="button"
                    role="radio"
                    aria-checked={nftId === nft.objectId}
                    className={`vc-nft-option${nftId === nft.objectId ? ' is-selected' : ''}`}
                    onClick={() => pickNft(nft)}
                    disabled={Boolean(stage !== 'idle')}
                  >
                    <Art image={nft.image} name={nft.name} />
                    <span>{nft.name || 'Untitled NFT'}</span>
                    <small>{nft.locked ? 'In kiosk' : shortType(nft.type)}</small>
                  </button>
                ))}
              </div>
            )}
            {nfts.length > 48 && <p className="vc-hint">Showing 48 of {nfts.length} NFTs.</p>}
          </div>

          <div className="vc-form-section">
            <div className="vc-form-label">
              <span>2</span>
              <div><strong>Share metadata</strong><small>Patched into the immutable share template before publishing.</small></div>
            </div>
            <div className="vc-form-grid">
              <label className="vc-field">
                <span>Vault name</span>
                <input value={name} maxLength={64} onChange={(event) => setName(event.target.value)} disabled={Boolean(stage !== 'idle')} />
              </label>
              <label className="vc-field">
                <span>Share symbol</span>
                <input
                  value={symbol}
                  maxLength={8}
                  onChange={(event) => setSymbol(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  disabled={Boolean(stage !== 'idle')}
                />
              </label>
              <label className="vc-field vc-field-wide">
                <span>Image URL <em>HTTPS, optional</em></span>
                <input value={image} maxLength={512} placeholder="https://…" onChange={(event) => setImage(event.target.value)} disabled={Boolean(stage !== 'idle')} />
              </label>
            </div>
          </div>

            <div className="vc-form-section">
              <div className="vc-form-label">
                <span>3</span>
              <div><strong>Vault terms</strong><small>The creator sets the raise, the buyout floor, the deadline, and any Advanced terms.</small></div>
            </div>
            <div className="vc-form-grid">
              <label className="vc-field">
                <span>Raise target (SUI)</span>
                <input inputMode="decimal" value={target} onChange={(event) => setTarget(event.target.value)} disabled={Boolean(stage !== 'idle')} />
              </label>
              <label className="vc-field">
                <span>Buyout floor (SUI)</span>
                <input inputMode="decimal" value={bMin} onChange={(event) => setBMin(event.target.value)} disabled={Boolean(stage !== 'idle')} />
              </label>
              <label className="vc-field">
                <span>Deadline (days)</span>
                <input type="number" min={MIN_LAUNCH_DAYS} max={MAX_LAUNCH_DAYS} step={1} value={days} onChange={(event) => setDays(event.target.value)} disabled={Boolean(stage !== 'idle')} />
              </label>
            </div>
            <p className="vc-hint">Minimum raise 40 SUI. The buyout floor must be at least half the raise target. Deadlines run {MIN_LAUNCH_DAYS}–{MAX_LAUNCH_DAYS} days.</p>
            {mode === 'advanced' && (
              <div className="vc-advanced-panel">
                <p className="vc-eyebrow">ADVANCED TERMS</p>
                <div className="vc-form-grid">
                  <label className="vc-field">
                    <span>Auction duration (hours) <em>1–720</em></span>
                    <input
                      type="number"
                      min={1}
                      max={720}
                      step={1}
                      value={auctionHours}
                      onChange={(event) => setAuctionHours(event.target.value)}
                      disabled={Boolean(stage !== 'idle')}
                    />
                  </label>
                  <label className="vc-field">
                    <span>Creator raise share (%) <em>0–50</em></span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step={0.01}
                      value={creatorShare}
                      onChange={(event) => setCreatorShare(event.target.value)}
                      disabled={Boolean(stage !== 'idle')}
                    />
                  </label>
                  <label className="vc-field vc-field-wide">
                    <span>Cetus fee tier <em>pool tick spacing</em></span>
                    <select
                      value={tickSpacing}
                      onChange={(event) => setTickSpacing(event.target.value)}
                      disabled={Boolean(stage !== 'idle')}
                    >
                      {tiers.map((tier) => (
                        <option key={tier.tickSpacing} value={String(tier.tickSpacing)}>
                          {tier.label} fee · tick spacing {tier.tickSpacing}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="vc-hint">
                  The auction starts with the first buyout bid. Creator share is paid at graduation; exactly
                  0.5T and the 200,000 shares fund the Cetus position, and any gap between the creator
                  share and 0.5T stays in the vault for holders. {tiersLive ? 'Fee tiers read live from Cetus.' : 'Showing cached Cetus fee tiers.'}
                </p>
              </div>
            )}
          </div>

          {error && <p className="vc-error vc-error--box" role="alert">{error}</p>}
          {note && <p className="vc-success vc-success--box" role="status">{note}</p>}
          <div className="vc-form-actions">
            <button
              type="button"
              className="vc-btn primary vc-btn-big"
              onClick={() => void publishAndCreate()}
              disabled={Boolean(stage !== 'idle') || !configured}
            >
              {stage === 'publishing' && 'Publishing share package…'}
              {stage === 'creating' && 'Creating vault…'}
              {stage === 'done' && 'Opening vault…'}
              {stage === 'idle' && 'Publish shares & create vault'}
            </button>
            <span className="vc-hint">Two wallet signatures. No funds move to the vault until you sign each step.</span>
          </div>
        </div>

        <aside className="vc-card vc-how">
          <p className="vc-eyebrow">WHAT THE LAUNCH SETS</p>
          <ol className="vc-steps">
            <li><strong>1,000,000 shares</strong><span>800,000 go on the curve; 200,000 are held for the Cetus position.</span></li>
            <li><strong>A virtual 1.6M / T reserve</strong><span>The curve starts at 1.6M shares against your target T and ends at 800k / 2T.</span></li>
            <li><strong>Creator proceeds</strong><span>At graduation the creator receives {previewCreatorText} of T. The vault deposits exactly 0.5T and the 200,000 shares into Cetus; any gap between the creator share and 0.5T stays in the vault for holders.</span></li>
            <li><strong>A buyout floor</strong><span>The buyout auction must start at your b_min, at least half of T. The first bid opens a {previewAuctionText} auction; a bid in the final hour extends it by one hour.</span></li>
            <li><strong>Cetus fee tier</strong><span>{previewTierText} sets the fee for this vault&apos;s full-range Cetus pool at graduation.</span></li>
            <li><strong>Curve fee</strong><span>A 1% fee on each curve trade splits 50/50 between creator and protocol treasury.</span></li>
          </ol>
        </aside>
      </div>
    </section>
  );
}

// === Page ===

export default function VaultCurvePage() {
  const { account, disconnect } = useWallet();
  const [vaults, setVaults] = useState<VaultCurveVault[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedError, setFeedError] = useState('');
  const [filter, setFilter] = useState<BoardFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(vaultIdFromPath);
  const [createOpen, setCreateOpen] = useState<boolean>(() => isCreatePath());
  const [directVault, setDirectVault] = useState<VaultCurveVault | null>(null);
  const [lastSync, setLastSync] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const configured = Boolean(VAULTCURVE_PACKAGE_ID && VAULTCURVE_REGISTRY_ID);

  const loadFeed = useCallback(async (quiet = false) => {
    if (!configured) {
      setLoading(false);
      return;
    }
    if (!quiet) setLoading(true);
    try {
      const next = await fetchVaultCurveVaults();
      setVaults(next);
      setFeedError('');
      setLastSync(Date.now());
    } catch (reason) {
      setFeedError(errorText(reason));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [configured]);

  useEffect(() => {
    void loadFeed();
    const timer = window.setInterval(() => {
      if (!document.hidden && !createOpen) void loadFeed(true);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadFeed, createOpen]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const previous = document.title;
    document.title = 'VaultCurve — FTW.AG';
    const onPop = () => {
      setSelectedId(vaultIdFromPath());
      setCreateOpen(isCreatePath());
    };
    window.addEventListener('popstate', onPop);
    return () => {
      document.title = previous;
      window.removeEventListener('popstate', onPop);
    };
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setDirectVault(null);
      return;
    }
    if (vaults.some((vault) => vault.id === selectedId)) return;
    let cancelled = false;
    void fetchVaultCurveVault(selectedId)
      .then((vault) => {
        if (!cancelled) setDirectVault(vault);
      })
      .catch((reason) => {
        if (!cancelled) setFeedError(errorText(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, vaults]);

  const selected = useMemo(
    () => vaults.find((vault) => vault.id === selectedId)
      ?? (directVault?.id === selectedId ? directVault : null),
    [vaults, directVault, selectedId],
  );

  const refreshSelected = useCallback(async () => {
    const id = selectedId;
    if (!id) {
      await loadFeed(true);
      return;
    }
    const previous = vaults.find((vault) => vault.id === id) ?? (directVault?.id === id ? directVault : null);
    const previousPrint = previous ? vaultFingerprint(previous) : '';
    let latest: VaultCurveVault | null = null;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        latest = await fetchVaultCurveVault(id);
        if (!previousPrint || vaultFingerprint(latest) !== previousPrint) break;
      } catch {
        // Retry while the fullnode catches up with the transaction.
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    if (!latest) return;
    setVaults((items) => (items.some((vault) => vault.id === id)
      ? items.map((vault) => (vault.id === id ? latest! : vault))
      : [latest!, ...items]));
    setDirectVault(latest);
  }, [directVault, loadFeed, selectedId, vaults]);

  const counts = useMemo(() => ({
    all: vaults.length,
    curve: vaults.filter((vault) => vault.phase === 0).length,
    graduated: vaults.filter((vault) => vault.phase === 1).length,
    lp: vaults.filter((vault) => vault.phase === 3).length,
    exits: vaults.filter((vault) => vault.phase === 2 || vault.phase === 4).length,
  }), [vaults]);

  const filtered = useMemo(() => {
    if (filter === 'curve') return vaults.filter((vault) => vault.phase === 0);
    if (filter === 'graduated') return vaults.filter((vault) => vault.phase === 1);
    if (filter === 'lp') return vaults.filter((vault) => vault.phase === 3);
    if (filter === 'exits') return vaults.filter((vault) => vault.phase === 2 || vault.phase === 4);
    return vaults;
  }, [vaults, filter]);

  function openVault(id: string) {
    window.history.pushState({}, '', `/vaultcurve/vault/${id}`);
    setSelectedId(id);
    setCreateOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goBoard() {
    window.history.pushState({}, '', '/vaultcurve');
    setSelectedId(null);
    setCreateOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openCreate() {
    window.history.pushState({}, '', '/vaultcurve/create');
    setSelectedId(null);
    setCreateOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const handleLaunched = useCallback(async (vaultId: string | null, digest: string, name: string) => {
    setCreateOpen(false);
    setFeedError('');
    if (vaultId) {
      try {
        const vault = await fetchVaultCurveVault(vaultId);
        setVaults((previous) => [vault, ...previous.filter((item) => item.id !== vault.id)]);
      } catch {
        // The board refresh below picks it up once the event index catches up.
      }
      window.history.pushState({}, '', `/vaultcurve/vault/${vaultId}`);
      setSelectedId(vaultId);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      void loadFeed(true);
      return;
    }
    window.history.pushState({}, '', '/vaultcurve');
    setSelectedId(null);
    const next = await fetchVaultCurveVaults().catch(() => [] as VaultCurveVault[]);
    setVaults(next);
    const found = next.find((vault) => vault.name === name && vault.creator.toLowerCase() === (account?.address ?? '').toLowerCase());
    if (found) {
      window.history.pushState({}, '', `/vaultcurve/vault/${found.id}`);
      setSelectedId(found.id);
    } else {
      setFeedError(`Vault created in tx ${shortAddress(digest)}; the board has not indexed it yet. Refresh in a moment.`);
    }
  }, [account?.address, loadFeed]);

  const filters: Array<[BoardFilter, string]> = [
    ['all', 'All'],
    ['curve', 'On the curve'],
    ['graduated', 'Curve complete'],
    ['lp', 'Cetus LP'],
    ['exits', 'Exits'],
  ];

  return (
    <div className="vc-root">
      <header className="vc-nav">
        <a className="vc-brand" href="/" aria-label="FTW.AG home">
          <img src="/brand/ftw-mark-nav-light.png" alt="" width={32} height={32} />
          <span className="vc-brand-name">FTW<span>.AG</span></span>
          <span className="vc-brand-product">VaultCurve</span>
        </a>
        <nav className="vc-links" aria-label="VaultCurve">
          <button type="button" className={!selectedId && !createOpen ? 'is-active' : ''} onClick={goBoard}>Board</button>
          <button type="button" className={createOpen ? 'is-active' : ''} onClick={openCreate}>Create a vault</button>
          <a href="/labs">Legacy Labs</a>
          <a href="/docs">Docs</a>
        </nav>
        <div className="vc-wallet">
          <span className="vc-network">{SUI_NETWORK_LABEL}</span>
          {account ? (
            <>
              <span className="vc-address" title={account.address}>{shortAddress(account.address)}</span>
              <button type="button" className="vc-btn ghost vc-btn-small" onClick={() => void disconnect()}>Disconnect</button>
            </>
          ) : (
            <ConnectButtons compact showEnoki={false} />
          )}
        </div>
      </header>

      <main className="vc-main">
        {selectedId ? (
          selected ? (
            <VaultDetail key={selected.id} vault={selected} account={account?.address ?? null} onBack={goBoard} onRefresh={refreshSelected} />
          ) : loading ? (
            <div className="vc-loading">Reading the vault from chain…</div>
          ) : (
            <section className="vc-empty">
              <p className="vc-eyebrow">NOT FOUND</p>
              <h1>That vault is not here yet.</h1>
              <p className="vc-muted">{feedError || 'It may still be indexing. Give it a moment, or return to the board.'}</p>
              <button type="button" className="vc-btn primary" onClick={goBoard}>Back to the board</button>
            </section>
          )
        ) : createOpen ? (
          account ? (
            <CreatePanel
              onBack={goBoard}
              onLaunched={handleLaunched}
              initialNftId={new URLSearchParams(window.location.search).get('nft') || undefined}
            />
          ) : (
            <ConnectCard onBack={goBoard} />
          )
        ) : (
          <>
            <section className="vc-hero">
              <div className="vc-hero-copy">
                <p className="vc-eyebrow">VAULTCURVE · NFT TOKENIZATION · SUI TESTNET</p>
                <h1>Tokenize one NFT.<br />One million shares.<br /><span>Every holder exits.</span></h1>
                <p className="vc-lede">
                  Launch an NFT on a curve that graduates into a vault-owned Cetus position. A creator-set
                  buyout floor opens an auction; if it settles, every share redeems from the same fixed pool.
                  Basic launch uses the standard terms, and Advanced sets the auction length, creator share, and Cetus fee tier per vault.
                </p>
                <div className="vc-hero-actions">
                  <button type="button" className="vc-btn primary" onClick={openCreate}>Tokenize an NFT <span>↗</span></button>
                  <a className="vc-btn ghost" href="#board">Open the board</a>
                </div>
                {!account && (
                  <div className="vc-hero-connect">
                    <span>Connect to trade, bid, and redeem:</span>
                    <ConnectButtons />
                  </div>
                )}
              </div>
              <div className="vc-hero-proof">
                <div><strong>1,000,000</strong><span>fixed shares in every vault</span></div>
                <div><strong>800k / 200k</strong><span>curve shares / Cetus reserve</span></div>
                <div><strong>72h default</strong><span>buyout auction from the first bid, 1h–30d</span></div>
                <div><strong>1%</strong><span>curve fee, split with the treasury</span></div>
              </div>
            </section>

            {!configured && (
              <p className="vc-error vc-error--box" role="alert">
                VaultCurve v2 contracts are not configured in this build yet. The board will load after VITE_VAULTCURVE_V2_PACKAGE_ID and VITE_VAULTCURVE_V2_REGISTRY_ID are set.
              </p>
            )}
            {feedError && <p className="vc-error vc-error--box" role="alert">{feedError}</p>}

            <section id="board" className="vc-board">
              <div className="vc-section-head">
                <div>
                  <p className="vc-eyebrow">THE BOARD</p>
                  <h2>Every vault and its exit.</h2>
                </div>
                <div className="vc-board-controls">
                  <div className="vc-filters" role="tablist" aria-label="Filter vaults">
                    {filters.map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        role="tab"
                        aria-selected={filter === value}
                        className={filter === value ? 'is-active' : ''}
                        onClick={() => setFilter(value)}
                      >
                        {label} <span>{counts[value]}</span>
                      </button>
                    ))}
                  </div>
                  <button type="button" className="vc-btn ghost vc-btn-small" onClick={() => void loadFeed()} disabled={loading || !configured}>
                    {loading ? 'Syncing…' : 'Sync'}
                  </button>
                </div>
              </div>

              {loading && vaults.length === 0 ? (
                <div className="vc-loading">Reading the chain…</div>
              ) : filtered.length === 0 ? (
                <div className="vc-empty vc-empty--card">
                  <div className="vc-empty-glyph" aria-hidden="true">Ø</div>
                  <div>
                    <h3>{vaults.length === 0 ? 'The board is waiting for its first vault.' : 'No vaults in this lane yet.'}</h3>
                    <p className="vc-muted">
                      {vaults.length === 0
                        ? 'Pick one NFT, set the raise and buyout floor, and publish the share package.'
                        : 'Try another filter, or launch the next vault.'}
                    </p>
                    <button type="button" className="vc-btn primary" onClick={openCreate}>Tokenize an NFT</button>
                  </div>
                </div>
              ) : (
                <div className="vc-grid">
                  {filtered.map((vault) => (
                    <VaultCard key={vault.id} vault={vault} now={now} onOpen={openVault} />
                  ))}
                </div>
              )}
              {lastSync > 0 && <p className="vc-sync">Synced {new Date(lastSync).toLocaleTimeString()}</p>}
            </section>
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
