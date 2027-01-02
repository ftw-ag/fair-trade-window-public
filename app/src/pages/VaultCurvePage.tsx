import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Transaction } from '@mysten/sui/transactions';
import { isEnokiWallet } from '@mysten/enoki';
import { useWallet } from '../lib/wallet';
import { useSignIn } from '../lib/signIn';
import EnokiLogin from '../components/EnokiLogin';
import SiteFooter from '../components/SiteFooter';
import AccountMenu from '../components/AccountMenu';
import VaultCurveChart from '../components/VaultCurveChart';
import VaultCurveFills from '../components/VaultCurveFills';
import GoldEngraving from '../components/GoldEngraving';
import AssetShareLoop from '../components/AssetShareLoop';
import AssetSharesMark from '../components/AssetSharesMark';
import WalletSignInStatus from '../components/WalletSignInStatus';
import { EXPLORER_OBJECT, EXPLORER_TX, IS_MAINNET, SUI_NETWORK_LABEL } from '../config';
import { safeExternalUrl, safeImageUrl } from '../lib/safeUrl';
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
  buildVaultCreateV3Tx,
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
  validateVaultPayoutSplit,
  validateVaultProvenance,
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
const PENDING_KEY = 'ftw-ag:vaultcurve-pending-launch:v2';
const OFFERING_COUNT_KEY = 'ftw-ag:vaultcurve-offerings:v1';
const TARGET_MIN_SUI = 40;
const TARGET_MAX_SUI = 5_000;
const TARGET_STEP_SUI = 10;
const FLOOR_MIN_PCT = 50;
const FLOOR_MAX_PCT = 100;

function readOfferingCount(): number {
  try {
    const raw = Number(window.localStorage.getItem(OFFERING_COUNT_KEY) || '0');
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  } catch {
    return 0;
  }
}

function bumpOfferingCount(): number {
  const next = readOfferingCount() + 1;
  try { window.localStorage.setItem(OFFERING_COUNT_KEY, String(next)); } catch {}
  return next;
}

type BoardFilter = 'all' | 'curve' | 'graduated' | 'lp' | 'exits';
type Stage = 'idle' | 'publishing' | 'creating' | 'done';

type PendingLaunch = {
  shareCoinObjectId: string;
  shareType: string;
  nft: { objectId: string; type: string; name: string; image: string; kioskId?: string; kioskCapId?: string };
  name: string;
  image: string;
  assetDescription: string;
  provenanceUrl: string;
  payoutRecipients: string[];
  payoutBps: string[];
  symbol: string;
  targetRaiseMist: string;
  bMinMist: string;
  deadlineMs: string;
  auctionDurationMs: string;
  creatorRaiseBps: string;
  cetusTickSpacing: number;
  publishedDigest: string;
};

type PayoutRow = { recipient: string; percent: string };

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
    value.assetDescription ??= '';
    value.provenanceUrl ??= '';
    value.payoutRecipients ??= [];
    value.payoutBps ??= [];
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
      <button type="button" className="vc-back" onClick={onBack}>← Offerings</button>
      <div className="vc-card vc-connect-card">
        <p className="vc-eyebrow">OPEN AN OFFERING</p>
        <h1>Connect a wallet to offer shares.</h1>
        <p className="vc-lede">Connect to open an asset-share offering. Two signatures.</p>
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
        Unwinding returns the asset to the creator and fixes the curve SUI for pro-rata redemption.
        Unsold curve shares and the 200,000 treasury shares are excluded.
      </p>
      <button
        type="button"
        className="vc-btn vc-btn-wide"
        disabled={!account || Boolean(busy)}
        onClick={() => {
          if (!window.confirm('Unwind this vault? The asset returns to the creator and holders redeem from the remaining curve SUI.')) return;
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
        The curve sold 800,000 shares. The creator was paid {bpsPercentText(vault.creatorRaiseBps)}% of
        the raise. Completion adds half the raise plus the 200,000 reserve shares to a
        liquidity position owned by the vault. Any gap between the creator share and
        the reserve stays with holders. Anyone can call it.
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
    if (!window.confirm('Settle the buyout? This removes the liquidity, fixes the exit rate, and sends the asset to the winner.')) return;
    await run('Settle buyout', () => buildVaultSettleBuyoutTx(vault));
  }

  async function redeemSole() {
    if (!account) return;
    if (!window.confirm('Redeem as sole holder? This unwinds the pool and sends the asset and all SUI to your wallet. It is final.')) return;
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
              <h3>Redeem all shares for the asset</h3>
            </div>
          </div>
          <p className="vc-muted">
            With no active auction, a holder of every share can unwind the pool and receive the asset
            plus remaining SUI. Rounding dust is capped at one share.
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
          The asset and all SUI went to the redeeming holder.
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
  const provenanceLink = safeExternalUrl(vault.provenanceUrl);
  const chartSold = progress;
  const chartRaise = vault.targetRaiseMist > 0n
    ? Math.min(100, Number((vault.curveQuote * 10_000n) / vault.targetRaiseMist) / 100)
    : 0;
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
      <button type="button" className="vc-back" onClick={onBack}>← Offerings</button>

      <header className="vc-card vc-detail-head">
        <Art image={vault.imageUrl} name={vault.name} size="is-large" />
        <div className="vc-detail-title">
          <p className="vc-eyebrow">OFFERING #{vault.sequence} · {timeAgo(vault.createdAtMs)}</p>
          <h1>{vault.name || 'Untitled vault'}</h1>
          <div className="vc-detail-tags">
            <span className={`vc-badge ${phaseTone(vault.phase)}`}>{phaseLabel(vault.phase)}</span>
            <span className="vc-chip">Creator {shortAddress(vault.creator)}</span>
            <span className="vc-chip">{vault.packageId === VAULTCURVE_PACKAGE_ID ? 'Current version' : 'Earlier version'}</span>
            {vault.phase === 0 && (
              <span className="vc-chip">{expired ? 'Deadline passed' : `Ends in ${timeLeft(Number(vault.deadlineMs), now)}`}</span>
            )}
            {vault.phase === 3 && (
              <span className="vc-chip">{vault.auctionHighBid > 0n ? (now >= Number(vault.auctionEndMs) ? 'Auction ended' : 'Auction live') : 'No auction bids'}</span>
            )}
          </div>
          <p className="vc-detail-sub">
            One asset is locked in this vault. Its 1,000,000 shares trade on the curve and back every exit.
          </p>
        </div>
        <div className="vc-detail-links">
          <a href={EXPLORER_OBJECT(vault.id)} target="_blank" rel="noreferrer">Vault ↗</a>
          <a href={EXPLORER_OBJECT(vault.nftId)} target="_blank" rel="noreferrer">Asset record ↗</a>
          {vault.poolId && <a href={EXPLORER_OBJECT(vault.poolId)} target="_blank" rel="noreferrer">Cetus pool ↗</a>}
        </div>
      </header>

      {(vault.assetDescription || provenanceLink) && (
        <section className="vc-card vc-asset-story">
          <img
            className="vc-asset-seal"
            src="/brand/ftw-asset-shares-seal.svg"
            alt=""
            width={88}
            height={88}
            aria-hidden="true"
          />
          <div>
            <p className="vc-eyebrow">WHAT THE SHARES REPRESENT</p>
            <p>{vault.assetDescription || 'The asset record is linked below.'}</p>
          </div>
          {provenanceLink && (
            <a href={provenanceLink} target="_blank" rel="noreferrer">
              Provenance / documents ↗
            </a>
          )}
        </section>
      )}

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

      {vault.phase === 0 && (
        <div className="vc-card vc-detail-chart">
          <div className="vc-chart-title">
            <p className="vc-eyebrow">RAISE CURVE</p>
            <span>{formatSui(vault.curveQuote, 2)} / {formatSui(vault.targetRaiseMist, 2)} SUI</span>
          </div>
          <VaultCurveChart
            soldPercent={chartSold}
            raisePercent={chartRaise}
            targetLabel={`${formatSui(vault.targetRaiseMist, 2)} SUI`}
          />
        </div>
      )}

      <VaultCurveFills
        vaultId={vault.id}
        packageId={vault.packageId}
        refreshToken={`${vault.curveBase}:${vault.curveQuote}:${vault.phase}`}
      />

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
            <p className="vc-eyebrow">HOW IT WORKS</p>
            <ol className="vc-steps">
              <li><strong>Curve</strong><span>800,000 shares sell on a curve. The last sale pays the creator {bpsPercentText(vault.creatorRaiseBps)}% of the raise.</span></li>
              <li><strong>Liquidity</strong><span>Half the raise and 200,000 shares fund a Cetus pool. Any gap stays with holders.</span></li>
              <li><strong>Buyout</strong><span>Bids start at b_min and run {durationText(vault.auctionDurationMs)}. Settlement fixes the exit pool.</span></li>
              <li><strong>Full owner</strong><span>With no auction, a holder of every circulating share can take the asset and all SUI.</span></li>
            </ol>
          </section>
          <section className="vc-card vc-side-card">
            <p className="vc-eyebrow">CONTRACT FACTS</p>
            <dl className="vc-facts">
              <div><dt>Vault</dt><dd><code>{shortAddress(vault.id)}</code></dd></div>
              <div><dt>Asset type</dt><dd><code>{shortType(vault.nftType)}</code></dd></div>
              <div><dt>Share type</dt><dd><code>{shortType(vault.shareType)}</code></dd></div>
              <div><dt>Curve inventory</dt><dd>{formatShares(vault.curveBase, 2)} shares</dd></div>
              <div><dt>Treasury shares</dt><dd>{formatShares(vault.treasuryShares, 4)}</dd></div>
              <div><dt>Retired shares</dt><dd>{formatShares(vault.retiredShares, 0)}</dd></div>
              <div><dt>Creator raise share</dt><dd>{bpsPercentText(vault.creatorRaiseBps)}% of raise</dd></div>
              <div><dt>Auction duration</dt><dd>{durationText(vault.auctionDurationMs)} from the first bid</dd></div>
              <div><dt>Cetus fee tier</dt><dd>{cetusTierText(vault.cetusTickSpacing)}</dd></div>
              <div><dt>Deadline</dt><dd>{dateText(vault.deadlineMs)}</dd></div>
              {vault.poolId && <div><dt>Cetus pool</dt><dd><code>{shortAddress(vault.poolId)}</code></dd></div>}
            </dl>
          </section>
          {vault.payouts.length > 0 && (
            <section className="vc-card vc-side-card">
              <p className="vc-eyebrow">CREATOR PROCEEDS</p>
              <p className="vc-hint">Curve fees and the creator&apos;s raise share are paid automatically to these wallets.</p>
              <ul className="vc-payout-list">
                {vault.payouts.map((payout) => (
                  <li key={payout.recipient}>
                    <code>{shortAddress(payout.recipient)}</code>
                    <b>{bpsPercentText(payout.bps)}%</b>
                  </li>
                ))}
              </ul>
            </section>
          )}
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
  const [assetDescription, setAssetDescription] = useState('');
  const [provenanceUrl, setProvenanceUrl] = useState('');
  const [payoutRows, setPayoutRows] = useState<PayoutRow[]>([{ recipient: '', percent: '100' }]);
  const [target, setTarget] = useState('100');
  const [floorPct, setFloorPct] = useState(String(FLOOR_MIN_PCT));
  const [days, setDays] = useState('30');
  const [mode, setMode] = useState<'basic' | 'advanced'>('basic');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [auctionHours, setAuctionHours] = useState('72');
  const [creatorShare, setCreatorShare] = useState('50');
  const [tickSpacing, setTickSpacing] = useState('200');
  const [tiers, setTiers] = useState<VaultCurveCetusTier[]>(VAULTCURVE_CETUS_TIER_FALLBACKS);
  const [tiersLive, setTiersLive] = useState(false);
  const [pending, setPending] = useState<PendingLaunch | null>(() => readPending());
  const [stage, setStage] = useState<Stage>('idle');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [offeringCount, setOfferingCount] = useState(() => readOfferingCount());
  const celebrated = useRef(false);

  const configured = Boolean(VAULTCURVE_PACKAGE_ID && VAULTCURVE_REGISTRY_ID);
  const selectedNft = nfts.find((item) => item.objectId === nftId) ?? null;

  useEffect(() => {
    if (!account) return;
    setPayoutRows((rows) => (
      rows.length === 1 && !rows[0].recipient.trim()
        ? [{ recipient: account.address, percent: '100' }]
        : rows
    ));
  }, [account?.address]);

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
    setName((nft.name || 'Asset Shares').slice(0, 64));
    setImage((nft.image || '').slice(0, 512));
    setSymbol(defaultSymbol(nft.name || 'Asset'));
    setAssetDescription((nft.name ? `Shares in ${nft.name}.` : 'Shares in this asset.').slice(0, 280));
    setProvenanceUrl(EXPLORER_OBJECT(nft.objectId).slice(0, 512));
  }

  useEffect(() => {
    if (nftId || nfts.length === 0) return;
    const match = initialNftId ? nfts.find((nft) => nft.objectId === initialNftId) : undefined;
    if (match) pickNft(match);
    else if (nfts.length === 1) pickNft(nfts[0]);
    // Preselect the linked asset, or the only eligible asset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialNftId, nftId, nfts]);

  useEffect(() => {
    if (stage !== 'done' || celebrated.current) return;
    celebrated.current = true;
    setOfferingCount(bumpOfferingCount());
  }, [stage]);

  function payoutSplitForLaunch(): { recipients: string[]; bps: bigint[] } {
    if (mode === 'basic') {
      if (!account) throw new Error('Connect a wallet first.');
      return validateVaultPayoutSplit([account.address], [10_000n]);
    }
    const filled = payoutRows.filter((row) => row.recipient.trim() || row.percent.trim());
    if (filled.length === 0) throw new Error('Add at least one creator payout recipient.');
    if (filled.length > 5) throw new Error('A creator payout can have at most five recipients.');
    const recipients: string[] = [];
    const bps: bigint[] = [];
    for (const [index, row] of filled.entries()) {
      const recipient = row.recipient.trim().toLowerCase();
      if (!/^0x[0-9a-f]{64}$/.test(recipient)) {
        throw new Error(`Payout recipient ${index + 1} needs a full 0x-prefixed Sui address.`);
      }
      const percent = Number(row.percent);
      if (!Number.isFinite(percent) || percent <= 0) {
        throw new Error(`Payout recipient ${index + 1} needs a positive percentage.`);
      }
      const value = Math.round(percent * 100);
      if (Math.abs(percent * 100 - value) > 1e-6) {
        throw new Error('Use at most two decimal places in payout percentages.');
      }
      recipients.push(recipient);
      bps.push(BigInt(value));
    }
    return validateVaultPayoutSplit(recipients, bps);
  }

  function updatePayoutRow(index: number, patch: Partial<PayoutRow>) {
    setPayoutRows((rows) => rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  }

  function addPayoutRow() {
    setPayoutRows((rows) => (rows.length >= 5 ? rows : [...rows, { recipient: '', percent: '' }]));
  }

  function removePayoutRow(index: number) {
    setPayoutRows((rows) => (rows.length <= 1 ? rows : rows.filter((_, rowIndex) => rowIndex !== index)));
  }

  function collected(): { launch: Omit<PendingLaunch, 'shareCoinObjectId' | 'shareType' | 'publishedDigest'>; targetMist: bigint; bMinMist: bigint; deadlineMs: bigint } {
    if (!account) throw new Error('Connect a wallet first.');
    if (!selectedNft) throw new Error('Choose an asset to put in the vault.');
    if (!name.trim()) throw new Error('Name this offering.');
    if (name.trim().length > 64) throw new Error('Names are limited to 64 characters.');
    if (!/^[A-Z0-9]{1,8}$/.test(symbol)) throw new Error('The share symbol must be 1–8 letters or digits.');
    if (image.length > 512) throw new Error('The image URL is too long.');
    const provenance = validateVaultProvenance(assetDescription, provenanceUrl);
    const payouts = payoutSplitForLaunch();
    let targetMist: bigint;
    try {
      targetMist = parseDecimalToRaw(target, 9);
    } catch (reason) {
      throw new Error(errorText(reason));
    }
    if (targetMist < MIN_TARGET_RAISE_MIST) throw new Error(`The raise target must be at least ${TARGET_MIN_SUI} SUI.`);
    if (targetMist > BigInt(TARGET_MAX_SUI) * 1_000_000_000n) throw new Error(`The raise target can be at most ${TARGET_MAX_SUI.toLocaleString()} SUI.`);
    const floorValue = Number(floorPct);
    if (!Number.isInteger(floorValue) || floorValue < FLOOR_MIN_PCT || floorValue > FLOOR_MAX_PCT) {
      throw new Error(`Choose a buyout floor between ${FLOOR_MIN_PCT}% and ${FLOOR_MAX_PCT}% of the raise.`);
    }
    const bMinMist = (targetMist * BigInt(floorValue)) / 100n;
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
        assetDescription: provenance.description,
        provenanceUrl: provenance.provenanceUrl,
        payoutRecipients: payouts.recipients,
        payoutBps: payouts.bps.map((value) => value.toString()),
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
      const tx = buildVaultCreateV3Tx({
        nftType: value.nft.type,
        nftId: value.nft.objectId,
        ...(value.nft.kioskId && value.nft.kioskCapId ? { kioskId: value.nft.kioskId, kioskCapId: value.nft.kioskCapId } : {}),
        shareCoinObjectId: value.shareCoinObjectId,
        shareCoinType: value.shareType,
        name: value.name,
        image: value.image,
        assetDescription: value.assetDescription,
        provenanceUrl: value.provenanceUrl,
        payoutRecipients: value.payoutRecipients,
        payoutBps: value.payoutBps.map((bps) => BigInt(bps)),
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
      setNote('Offering live. Opening it now…');
      await new Promise((resolve) => window.setTimeout(resolve, 900));
      await onLaunched(vaultId, result.digest, value.name);
    } catch (reason) {
      setStage('idle');
      setError(`${errorText(reason)} Your share coin is in your wallet; use Open offering to retry.`);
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
        <button type="button" className="vc-back" onClick={onBack}>← Offerings</button>
        <div className="vc-create-grid">
          <div className="vc-card vc-create-card">
            <p className="vc-eyebrow">ONE CONFIRMATION LEFT</p>
            <h1>Open the offering for {pending.name}</h1>
            <p className="vc-lede">
              Shares are ready in your wallet. One confirmation opens the vault and locks {pending.nft.name || 'the asset'}.
            </p>
            <dl className="vc-quote">
              <div><dt>Share ticker</dt><dd>${pending.symbol}</dd></div>
              <div><dt>Share coin</dt><dd><code>{shortAddress(pending.shareCoinObjectId)}</code></dd></div>
              <div><dt>Share type</dt><dd><code>{shortType(pending.shareType)}</code></dd></div>
              <div><dt>Asset backing</dt><dd>{pending.assetDescription || '—'}</dd></div>
              <div><dt>Payout split</dt><dd>{pending.payoutRecipients.length} wallet{pending.payoutRecipients.length === 1 ? '' : 's'}</dd></div>
              <div><dt>Raise target</dt><dd>{formatSui(BigInt(pending.targetRaiseMist), 2)} SUI</dd></div>
              <div><dt>Buyout floor</dt><dd>{formatSui(BigInt(pending.bMinMist), 2)} SUI</dd></div>
              <div><dt>Auction starts after</dt><dd>{durationText(BigInt(pending.auctionDurationMs))}</dd></div>
              <div><dt>Creator raise share</dt><dd>{bpsPercentText(BigInt(pending.creatorRaiseBps))}% of raise</dd></div>
              <div><dt>Cetus fee tier</dt><dd>{cetusTierText(pending.cetusTickSpacing)}</dd></div>
              <div><dt>Published transaction</dt><dd><a href={EXPLORER_TX(pending.publishedDigest)} target="_blank" rel="noreferrer">View ↗</a></dd></div>
            </dl>
            {error && <p className="vc-error vc-error--box" role="alert">{error}</p>}
            {note && <p className="vc-success vc-success--box" role="status">{note}</p>}
            <div className="vc-form-actions">
              <button type="button" className="vc-btn primary" onClick={() => void createFromPending(pending)} disabled={Boolean(stage !== 'idle')}>
                {stage === 'creating' ? 'Opening offering…' : 'Open offering'}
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
                Discard
              </button>
            </div>
            <p className="vc-hint">Removes this draft. The share coin stays in your wallet.</p>
          </div>
        </div>
      </section>
    );
  }

  const previewAuctionHours = mode === 'advanced' ? Number(auctionHours) : 72;
  const previewCreatorPercent = mode === 'advanced' ? Number(creatorShare) : 50;
  const previewTickSpacing = mode === 'advanced' ? Number(tickSpacing) : 200;
  const payoutTotal = mode === 'advanced'
    ? payoutRows.reduce((sum, row) => sum + (Number(row.percent) || 0), 0)
    : 100;
  const previewAuctionText = Number.isFinite(previewAuctionHours) && previewAuctionHours >= 1 && previewAuctionHours <= 720
    ? durationText(BigInt(Math.round(previewAuctionHours * 3_600_000)))
    : 'the chosen duration';
  const previewCreatorText = Number.isFinite(previewCreatorPercent) && previewCreatorPercent >= 0 && previewCreatorPercent <= 50
    ? `${Number(previewCreatorPercent.toFixed(2))}%`
    : 'the chosen share';
  const previewTier = tiers.find((tier) => tier.tickSpacing === previewTickSpacing);
  let provenanceReady = false;
  try {
    validateVaultProvenance(assetDescription, provenanceUrl);
    provenanceReady = true;
  } catch {
    provenanceReady = false;
  }
  const detailsReady = Boolean(
    name.trim()
    && name.trim().length <= 64
    && /^[A-Z0-9]{1,8}$/.test(symbol)
    && image.length <= 512
    && provenanceReady,
  );
  let formReady = false;
  try {
    collected();
    formReady = true;
  } catch {}
  const readinessSteps = [
    { label: 'Asset', done: Boolean(selectedNft) },
    { label: 'Details', done: detailsReady },
    { label: 'Terms', done: formReady },
  ];
  const completedSteps = readinessSteps.filter((step) => step.done).length;
  const progressPct = Math.round((completedSteps / readinessSteps.length) * 100);
  const builderLevel = 1 + Math.floor(offeringCount / 3);
  const levelProgress = ((offeringCount % 3) / 3) * 100;
  const nextLevelIn = 3 - (offeringCount % 3);
  const chartTarget = Number(target);
  const chartTargetLabel = Number.isFinite(chartTarget) && chartTarget > 0
    ? `${chartTarget.toLocaleString()} SUI`
    : undefined;

  return (
    <section className="vc-create">
      <button type="button" className="vc-back" onClick={onBack}>← Offerings</button>
      <div className="vc-create-grid">
        <div className="vc-card vc-create-card">
          <AssetSharesMark label="Asset Shares" sublabel="New offering" size={40} compact />
          <h1>Offer shares in an asset</h1>
          <p className="vc-lede">Pick an asset, set the terms, and launch. We create the shares and the vault.</p>
          {!configured && (
            <p className="vc-error vc-error--box" role="alert">
              VaultCurve v3 contracts are not configured in this build yet. Set VITE_VAULTCURVE_V3_PACKAGE_ID and VITE_VAULTCURVE_V3_REGISTRY_ID.
            </p>
          )}

          <div className="vc-launch-game" aria-label={`Offering progress: ${progressPct}%`}>
            <div className="vc-launch-game-head">
              <div>
                <span className="vc-eyebrow">YOUR PROGRESS</span>
                <strong>
                  {completedSteps}/3 · {progressPct}%
                  {formReady && <span className="vc-ready-badge">Ready</span>}
                </strong>
              </div>
              <div className="vc-level">
                <div><span>Builder level {builderLevel}</span><span>{nextLevelIn} to next</span></div>
                <div className="vc-level-bar"><i style={{ width: `${levelProgress}%` }} /></div>
              </div>
            </div>
            <div className="vc-launch-meter"><i style={{ width: `${progressPct}%` }} /></div>
            <div className="vc-launch-steps">
              {readinessSteps.map((step) => (
                <span key={step.label} className={step.done ? 'is-done' : ''}>
                  {step.done ? '✓' : '○'} {step.label}
                </span>
              ))}
            </div>
          </div>

          <div className="vc-form-section">
            <div className="vc-form-label">
              <span>1</span>
              <div><strong>Choose the asset</strong><small>It stays in the vault and backs the shares.</small></div>
            </div>
            {nftLoading ? (
              <p className="vc-muted">Reading your assets…</p>
            ) : nftError ? (
              <p className="vc-inline-error">{nftError}</p>
            ) : nfts.length === 0 ? (
              <p className="vc-muted">No eligible assets in this wallet.</p>
            ) : (
              <div className="vc-nft-grid" role="radiogroup" aria-label="Choose an asset">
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
                    <span>{nft.name || 'Untitled asset'}</span>
                    <small>{nft.locked ? 'In kiosk' : shortType(nft.type)}</small>
                  </button>
                ))}
              </div>
            )}
            {nfts.length > 48 && <p className="vc-hint">Showing 48 of {nfts.length} assets.</p>}
            {selectedNft && (
              <p className="vc-hint">
                Shares will be called <strong>{name}</strong> (${symbol}). Details are filled from the asset.
              </p>
            )}
          </div>

            <div className="vc-form-section">
              <div className="vc-form-label">
                <span>2</span>
              <div><strong>Set the terms</strong><small>Three choices. Everything else has sensible defaults.</small></div>
            </div>
            <div className="vc-slider-grid">
              <label className="vc-slider-field">
                <span>Raise target <b>{Number(target).toLocaleString()} SUI</b></span>
                <input
                  type="range"
                  min={TARGET_MIN_SUI}
                  max={TARGET_MAX_SUI}
                  step={TARGET_STEP_SUI}
                  value={Number(target)}
                  onChange={(event) => setTarget(event.target.value)}
                  disabled={Boolean(stage !== 'idle')}
                />
              </label>
              <label className="vc-slider-field">
                <span>Minimum buyout <b>{floorPct}% · {(Number(target) * Number(floorPct) / 100).toLocaleString(undefined, { maximumFractionDigits: 0 })} SUI</b></span>
                <input
                  type="range"
                  min={FLOOR_MIN_PCT}
                  max={FLOOR_MAX_PCT}
                  step={1}
                  value={Number(floorPct)}
                  onChange={(event) => setFloorPct(event.target.value)}
                  disabled={Boolean(stage !== 'idle')}
                />
              </label>
              <label className="vc-slider-field">
                <span>Offer window <b>{days} days</b></span>
                <input
                  type="range"
                  min={MIN_LAUNCH_DAYS}
                  max={MAX_LAUNCH_DAYS}
                  step={1}
                  value={Number(days)}
                  onChange={(event) => setDays(event.target.value)}
                  disabled={Boolean(stage !== 'idle')}
                />
              </label>
            </div>
            <p className="vc-hint">A buyout pays every holder and transfers the asset to the buyer. It must be at least half the raise.</p>
            <div className="vc-customize-row">
              <button
                type="button"
                className={`vc-customize-toggle${detailsOpen ? ' is-open' : ''}`}
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen((open) => !open)}
                disabled={Boolean(stage !== 'idle')}
              >
                Customize share details <span aria-hidden="true">{detailsOpen ? '−' : '+'}</span>
              </button>
              <button
                type="button"
                className={`vc-customize-toggle${mode === 'advanced' ? ' is-open' : ''}`}
                aria-expanded={mode === 'advanced'}
                onClick={() => setMode(mode === 'advanced' ? 'basic' : 'advanced')}
                disabled={Boolean(stage !== 'idle')}
              >
                Advanced terms <span aria-hidden="true">{mode === 'advanced' ? '−' : '+'}</span>
              </button>
            </div>
            {detailsOpen && (
              <div className="vc-advanced-panel">
                <p className="vc-eyebrow">SHARE DETAILS</p>
                <div className="vc-form-grid">
                  <label className="vc-field">
                    <span>Offering name</span>
                    <input value={name} maxLength={64} onChange={(event) => setName(event.target.value)} disabled={Boolean(stage !== 'idle')} />
                  </label>
                  <label className="vc-field">
                    <span>Share ticker</span>
                    <input
                      value={symbol}
                      maxLength={8}
                      onChange={(event) => setSymbol(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                      disabled={Boolean(stage !== 'idle')}
                    />
                  </label>
                  <label className="vc-field vc-field-wide">
                    <span>Image URL <em>optional</em></span>
                    <input value={image} maxLength={512} placeholder="https://…" onChange={(event) => setImage(event.target.value)} disabled={Boolean(stage !== 'idle')} />
                  </label>
                  <label className="vc-field vc-field-wide">
                    <span>What the shares represent</span>
                    <textarea
                      value={assetDescription}
                      maxLength={280}
                      rows={2}
                      placeholder="What is the asset, and what does one share represent?"
                      onChange={(event) => setAssetDescription(event.target.value)}
                      disabled={Boolean(stage !== 'idle')}
                    />
                  </label>
                  <label className="vc-field vc-field-wide">
                    <span>Provenance / documents URL</span>
                    <input
                      value={provenanceUrl}
                      maxLength={512}
                      placeholder="https://…"
                      onChange={(event) => setProvenanceUrl(event.target.value)}
                      disabled={Boolean(stage !== 'idle')}
                    />
                  </label>
                </div>
                <p className="vc-hint">Stored on-chain with the vault. The explorer link is prefilled; replace it with your own documents if you have them.</p>
              </div>
            )}
            {mode === 'advanced' && (
              <div className="vc-advanced-panel">
                <p className="vc-eyebrow">ADVANCED</p>
                <div className="vc-slider-grid">
                  <label className="vc-slider-field">
                    <span>Auction length <b>{auctionHours} h</b></span>
                    <input
                      type="range"
                      min={1}
                      max={720}
                      step={1}
                      value={Number(auctionHours)}
                      onChange={(event) => setAuctionHours(event.target.value)}
                      disabled={Boolean(stage !== 'idle')}
                    />
                  </label>
                  <label className="vc-slider-field">
                    <span>Creator share <b>{creatorShare}%</b></span>
                    <input
                      type="range"
                      min={0}
                      max={50}
                      step={1}
                      value={Number(creatorShare)}
                      onChange={(event) => setCreatorShare(event.target.value)}
                      disabled={Boolean(stage !== 'idle')}
                    />
                  </label>
                  <label className="vc-field vc-slider-select">
                    <span>Fee tier</span>
                    <select
                      value={tickSpacing}
                      onChange={(event) => setTickSpacing(event.target.value)}
                      disabled={Boolean(stage !== 'idle')}
                    >
                      {tiers.map((tier) => (
                        <option key={tier.tickSpacing} value={String(tier.tickSpacing)}>
                          {tier.label} · tick {tier.tickSpacing}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="vc-hint">
                  Auction starts with the first bid. Creator share is paid on completion. {tiersLive ? 'Live fee tiers.' : 'Cached fee tiers.'}
                </p>
                <div className="vc-creator-payout">
                  <div className="vc-form-label">
                    <div>
                      <strong>Creator payout split</strong>
                      <small>Curve fees and the creator raise share go to these wallets automatically.</small>
                    </div>
                  </div>
                  {payoutRows.map((row, index) => (
                    <div className="vc-payout-row" key={index}>
                      <label className="vc-field">
                        <span>Wallet {index + 1}</span>
                        <input
                          value={row.recipient}
                          placeholder="0x…"
                          spellCheck={false}
                          autoComplete="off"
                          onChange={(event) => updatePayoutRow(index, { recipient: event.target.value })}
                          disabled={Boolean(stage !== 'idle')}
                        />
                      </label>
                      <label className="vc-field">
                        <span>Share</span>
                        <div className="vc-input-wrap">
                          <input
                            value={row.percent}
                            inputMode="decimal"
                            placeholder="0"
                            onChange={(event) => updatePayoutRow(index, { percent: event.target.value })}
                            disabled={Boolean(stage !== 'idle')}
                          />
                          <span>%</span>
                        </div>
                      </label>
                      <button
                        type="button"
                        className="vc-payout-remove"
                        onClick={() => removePayoutRow(index)}
                        disabled={Boolean(stage !== 'idle') || payoutRows.length <= 1}
                        aria-label={`Remove payout wallet ${index + 1}`}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  <div className="vc-payout-foot">
                    <span className={payoutTotal === 100 ? 'is-ready' : 'needs-adjust'}>
                      Total {Number(payoutTotal.toFixed(2))}%{payoutTotal !== 100 ? ' · adjust to 100%' : ' · ready'}
                    </span>
                    <button
                      type="button"
                      className="vc-btn ghost"
                      onClick={addPayoutRow}
                      disabled={Boolean(stage !== 'idle') || payoutRows.length >= 5}
                    >
                      + Add wallet
                    </button>
                  </div>
                  <p className="vc-hint">Up to five unique wallets. Every recipient needs a share above zero.</p>
                </div>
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
              {stage === 'publishing' && 'Creating shares…'}
              {stage === 'creating' && 'Opening the offering…'}
              {stage === 'done' && 'Opening the offering…'}
              {stage === 'idle' && 'Launch this offering'}
            </button>
            <span className="vc-hint">Two wallet confirmations: create the shares, then open the vault.</span>
          </div>
        </div>

        <aside className="vc-card vc-how">
          <div className="vc-chart-title">
            <p className="vc-eyebrow">RAISE CURVE</p>
            <span>{chartTargetLabel || 'Set a target'}</span>
          </div>
          <VaultCurveChart soldPercent={0} raisePercent={0} targetLabel={chartTargetLabel} />
          <ol className="vc-steps vc-steps-short">
            <li><strong>1,000,000 shares</strong><span>800,000 offered. 200,000 back liquidity.</span></li>
            <li><strong>{previewAuctionText} auction</strong><span>First bid sets the clock. Highest bid wins the asset.</span></li>
            <li><strong>{previewCreatorText} creator share</strong><span>Paid when the raise completes.</span></li>
          </ol>
          <p className="vc-hint">{previewTier ? `${previewTier.label} fee` : 'Standard fee'} · price rises 1× → 4× as shares sell.</p>
        </aside>
      </div>
      {stage === 'done' && (
        <div className="vc-confetti" aria-hidden="true">
          {Array.from({ length: 18 }, (_, index) => (
            <i key={index} style={{ '--i': index } as CSSProperties} />
          ))}
        </div>
      )}
    </section>
  );
}

// === Page ===

export default function VaultCurvePage() {
  const { account, disconnect, wallet } = useWallet();
  const { signedIn } = useSignIn();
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
      setFeedError(`Offering created in tx ${shortAddress(digest)}; the offerings list has not indexed it yet. Refresh in a moment.`);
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
          <button type="button" className={!selectedId && !createOpen ? 'is-active' : ''} onClick={goBoard}>Offerings</button>
          <button type="button" className={createOpen ? 'is-active' : ''} onClick={openCreate}>New offering</button>
          <a href="/docs">Docs</a>
        </nav>
        <div className="vc-wallet">
          <span className="vc-network">{SUI_NETWORK_LABEL}</span>
          {account ? (
            <AccountMenu
              address={account.address}
              zkLogin={Boolean(wallet && isEnokiWallet(wallet as any))}
              onLogout={() => void disconnect()}
            />
          ) : (
            <ConnectButtons compact showEnoki={false} />
          )}
        </div>
      </header>

      <main className="vc-main">
        {account && !signedIn ? (
          <WalletSignInStatus />
        ) : (
          <>
        {selectedId ? (
          selected ? (
            <VaultDetail key={selected.id} vault={selected} account={account?.address ?? null} onBack={goBoard} onRefresh={refreshSelected} />
          ) : loading ? (
            <div className="vc-loading">Reading the vault from chain…</div>
          ) : (
            <section className="vc-empty">
              <p className="vc-eyebrow">NOT FOUND</p>
              <h1>That vault is not here yet.</h1>
              <p className="vc-muted">{feedError || 'It may still be indexing. Give it a moment.'}</p>
              <button type="button" className="vc-btn primary" onClick={goBoard}>Back to offerings</button>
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
              <GoldEngraving className="vc-hero-engraving" />
              <div className="vc-hero-copy">
                <AssetSharesMark sublabel="VaultCurve · Sui testnet" size={48} />
                <h1>Offer shares in a real asset,<br /><span>with a built-in exit.</span></h1>
                <AssetShareLoop className="vc-hero-loop" />
                <div className="vc-hero-actions">
                  <button type="button" className="vc-btn primary" onClick={openCreate}>Start an offering <span>↗</span></button>
                  <a className="vc-btn ghost" href="#board">View offerings</a>
                </div>
                {!account && (
                  <div className="vc-hero-connect">
                    <span>Connect to buy, bid, or exit:</span>
                    <ConnectButtons />
                  </div>
                )}
              </div>
              <div className="vc-hero-proof">
                <div><strong>1,000,000</strong><span>shares per asset</span></div>
                <div><strong>800k / 200k</strong><span>offered / liquidity</span></div>
                <div><strong>72h default</strong><span>buyout auction</span></div>
                <div><strong>1%</strong><span>trading fee</span></div>
              </div>
            </section>

            {!configured && (
              <p className="vc-error vc-error--box" role="alert">
                VaultCurve v3 contracts are not configured in this build yet. Offerings will load after VITE_VAULTCURVE_V3_PACKAGE_ID and VITE_VAULTCURVE_V3_REGISTRY_ID are set.
              </p>
            )}
            {feedError && <p className="vc-error vc-error--box" role="alert">{feedError}</p>}

            <section id="board" className="vc-board">
              <div className="vc-section-head">
                <div>
                  <p className="vc-eyebrow">OFFERINGS</p>
                  <h2>Open offerings.</h2>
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
                    <h3>{vaults.length === 0 ? 'No offerings yet.' : 'Nothing here yet.'}</h3>
                    <p className="vc-muted">
                      {vaults.length === 0
                        ? 'Offer shares in an asset in a few clicks.'
                        : 'Try another filter.'}
                    </p>
                    <button type="button" className="vc-btn primary" onClick={openCreate}>Start an offering</button>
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
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
