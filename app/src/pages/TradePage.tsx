import { useCallback, useEffect, useRef, useState } from 'react';
import { Transaction } from '@mysten/sui/transactions';
import { CLOCK_ID, EXPLORER_OBJECT, EXPLORER_TX, SUI_CHAIN_ID, SUI_NETWORK_LABEL, USDC_COIN_TYPE } from '../config';
import { useOwnedTokens, type TokenOption } from '../lib/useOwnedItems';
import { parseDecimalToRaw } from '../lib/milliMath';
import {
  SUI_COIN_TYPE,
  cetusMarketById,
  resolveCetusFund,
} from '../lib/cetusSwap';
import { fetchCetusPoolSqrtPrice } from '../lib/cetusPools';
import CetusFundedTokenLeg from '../components/CetusFundedTokenLeg';
import { useRoom } from '../lib/room';
import { trackEvent } from '../lib/analytics';
import { safeImageUrl } from '../lib/safeUrl';
import RecoverSession from '../components/RecoverSession';
import {
  buildDeposit,
  buildRecover,
  buildRecoverV2,
  buildSetReady,
  fetchSession,
  fetchSharedVersion,
  buildCreateSharedEscrow,
  buildCreateSessionV2,
  buildAttachGuestEscrowId,
  buildSettleWithEscrows,
  buildRefundEscrow,
  quickSideWarning,
  verifyBasket,
  type SessionData,
  normalizeMoveType,
  shortAddress,
  shortType,
  suiClient,
} from '../lib/sui';
import { fetchPaymentCoin } from '../lib/market';
import { fetchAgents } from '../lib/agents';
import { fetchFeePolicy, fetchFeePolicyFor, quoteFee, ruleFor, type FeePolicyView } from '../lib/fees';
import {
  canonicalMode,
  buildCanonicalHostEscrow,
  buildCanonicalCreateSession,
  buildCanonicalAttachGuestEscrow,
  buildCanonicalDeposit,
  buildCanonicalSetReady,
  buildCanonicalSettle,
  buildCanonicalRecover,
  SETTLEMENT_REFS,
  SETTLEMENT_PACKAGE_ID,
} from '../lib/settlementSdk';
import {
  createSessionV2,
  depositV2,
  setReadyV2,
  beginSwapV2,
  takeV2,
  settleV2,
  cancelV2,
  approveCancelV2,
  expireV2,
  withdrawV2,
} from '../lib/settlementV2Sdk';
import { fetchSessionEscrows } from '../lib/dynamicFields';
import type { OwnedItem, Room, Side, TradeItem } from '../lib/types';
import { readRecentRooms, rememberRecentRoom, type RecentRoom } from '../lib/tradeHistory';
import { useWallet } from '../lib/wallet';
import { useI18n } from '../lib/i18n';
import { fetchTape, fetchReputation, type Clear, type Reputation } from '../lib/tape';
import { summarizeItemPrice } from '../lib/prices';
import { valueBasket } from '../lib/valuation';
import { sameOfferItems } from '../lib/roomItems';
import { copyText } from '../lib/clipboard';
import {
  playAccept,
  playCoinPlaced,
  playConfirm,
  playDeposit,
  playItemPlaced,
  playJoinChime,
  playSettle,
  playVictory,
  unlockAudio,
  vibrateJoin,
} from '../lib/chime';
import StageTracker from '../components/StageTracker';
import ItemPreview from '../components/ItemPreview';
import SettlementCard from '../components/SettlementCard';
import FeeGuide from '../components/FeeGuide';
import ReputationLookup from '../components/ReputationLookup';
import ReadyStrip from '../components/ReadyStrip';
import RoomStatusLine from '../components/RoomStatusLine';
import TradeTermsCard from '../components/TradeTermsCard';
import ParticipantsBar from '../components/ParticipantsBar';
import AddressChip from '../components/AddressChip';
import TradeActions from '../components/TradeActions';
import TradeOfferPanel from '../components/TradeOfferPanel';
import TokenIcon from '../components/TokenIcon';
import TokenVerificationBadge from '../components/TokenVerificationBadge';
import LocalOfferGrid from '../components/LocalOfferGrid';
import TokenInspectModal from '../components/TokenInspectModal';
import { tokenVerification, useTokenRecognition } from '../lib/verifiedTokens';
import { findSettlementDigest } from '../lib/settlementProof';
import { BellIcon, StarIcon } from '../components/StatusIcons';
import ItemGrid from '../components/ItemGrid';
import KioskInventoryPanel from '../components/KioskInventoryPanel';
import PriceSheet from '../components/PriceSheet';
import TradePriceCheck from '../components/TradePriceCheck';
import TradeSnapshot from '../components/TradeSnapshot';
import LocalPairing from '../components/LocalPairing';
import {
  MAX_ASSETS_PER_SIDE,
  MAX_ITEM_SLOTS,
  canAddToken,
  itemCount,
  itemObjectIds,
  tokenCount,
} from '../lib/tradeWindowLimits';

// Four item windows per side. The optional token leg is the separate fifth asset.
const MAX_ITEMS = MAX_ITEM_SLOTS;

function formatTokenBalance(balance: bigint, decimals: number): string {
  const value = Number(balance) / 10 ** decimals;
  return value.toLocaleString(undefined, { maximumFractionDigits: Math.min(decimals, 6) });
}

function TokenLines({
  tokens,
  selectedType,
  onAdd,
  hidden,
  onToggle,
}: {
  tokens: TokenOption[];
  selectedType: string;
  onAdd: (token: TokenOption, amount: number) => Promise<void>;
  hidden: boolean;
  onToggle: () => void;
}) {
  if (tokens.length === 0) {
    return <p className="hint token-lines-empty">No token balances found for this wallet.</p>;
  }
  return (
    <div className="token-lines">
      <div className="token-lines-head">
        <span>Tokens {tokens.length}</span>
        <button type="button" className="token-hide" onClick={onToggle}>
          {hidden ? 'Show' : 'Hide'}
        </button>
      </div>
      {hidden ? (
        <p className="hint token-lines-empty">Tokens hidden.</p>
      ) : (
        <div className="trade-token-grid">
          {tokens.map((token) => (
            <TokenLine
              key={token.type}
              token={token}
              active={normalizeMoveType(token.type) === normalizeMoveType(selectedType)}
              onAdd={onAdd}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function TokenLine({
  token,
  active,
  onAdd,
}: {
  token: TokenOption;
  active: boolean;
  onAdd: (token: TokenOption, amount: number) => Promise<void>;
}) {
  const [amount, setAmount] = useState('');
  useTokenRecognition();
  const [busy, setBusy] = useState(false);
  const [inspectOpen, setInspectOpen] = useState(false);
  const hue = [...token.symbol].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360;
  const verification = tokenVerification(token.type);
  async function submit() {
    setBusy(true);
    try {
      await onAdd(token, Number(amount));
      setAmount('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <article
      className={`trade-token-card${active ? ' active' : ''}`}
      style={{ '--token-hue': `${hue}` } as React.CSSProperties}
    >
      <div className="token-card-top">
        <TokenIcon symbol={token.symbol} verified={verification.verified} />
        <div className="token-card-name">
          <span className="token-card-name-line">
            <strong>{token.symbol}</strong>
            <TokenVerificationBadge verification={verification} />
          </span>
          <small>{token.name}</small>
        </div>
        {active && <span className="token-card-kind badge native">selected</span>}
      </div>
      <div className="trade-token-balance-row">
        <span className="token-card-balance">
          <strong>{formatTokenBalance(token.balance, token.decimals)}</strong>
          <span>available</span>
        </span>
        <span className="token-card-mint">{shortType(token.type)}</span>
      </div>
      <div className="trade-token-add">
        <input
          className="input mono"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          placeholder="0.00"
          inputMode="decimal"
          aria-label={`${token.symbol} amount`}
        />
        <button
          type="button"
          className="btn secondary small"
          disabled={busy || !amount || Number(amount) <= 0}
          onClick={submit}
        >
          {busy ? '…' : active ? 'Set' : 'Add'}
        </button>
      </div>
      <button type="button" className="btn ghost small token-inspect-trigger" onClick={() => setInspectOpen(true)}>Check token</button>

      {inspectOpen && <TokenInspectModal token={{ type: token.type, symbol: token.symbol, name: token.name, decimals: token.decimals, amount: `${formatTokenBalance(token.balance, token.decimals)} ${token.symbol}`, currencyId: token.currencyId }} onClose={() => setInspectOpen(false)} />}
    </article>
  );
}

function friendlyError(message: string): string {
  if (!message) return '';
  if (/reject|denied|cancel|declin/i.test(message)) return 'Wallet rejected the signature. Nothing was sent.';
  if (/insufficient.*gas|gas.*insufficient/i.test(message)) return 'Not enough SUI for gas. Add SUI and retry.';
  if (/timeout|timed out|network|fetch failed|RpcError|429|Too Many Requests/i.test(message)) {
    return 'The RPC timed out or rate-limited. Nothing was signed; retry in a moment.';
  }
  if (/Not enough USDC/i.test(message)) return message;
  if (/MoveAbort/i.test(message)) {
    if (/abort code:?\s*14/i.test(message)) {
      return 'This basket does not match Terminus on chain. Cancel/refund the session, then create a new room.';
    }
    return `The contract rejected this transaction. ${message}`;
  }
  return message;
}

type OpenPrep = {
  policy: FeePolicyView | null;
  hostKey: string;
  hostFee: bigint;
  roomVersion: number;
  taker: string;
};

type DepositPrep = {
  policy: FeePolicyView | null;
  sessionVersion: string;
  fresh: SessionData | null;
  guestFee: bigint;
  feeKey: string;
  mismatch: string | null;
  /** Pool sqrt prices keyed by basket slot for Cetus-funded token legs. */
  fundPrices: Record<number, bigint>;
};

type SettlePrep = {
  fresh: SessionData;
  escrows: { host: string | null; guest: string | null };
  sessionVersion: string;
  policy: FeePolicyView | null;
};

function recentStageLabel(stage: Room['stage']): string {
  if (stage === 'takerReady') return 'Ready to settle';
  if (stage === 'session') return 'Session open';
  if (stage === 'agreed') return 'Both agreed';
  if (stage === 'confirm') return 'Confirming';
  if (stage === 'done') return 'Settled';
  if (stage === 'cancelled') return 'Cancelled';
  return 'Lobby';
}

type RfqDraft = {
  enabled: boolean;
  side: 'buy' | 'sell';
  assetId: string;
  quantity: string;
  priceUsdc: string;
  settlementDate: string;
  issuer: string;
  note: string;
};

export default function TradePage({ address, onViewInventory, onRoomActiveChange, autoSettle = false, localMode = false }: { address: string; onViewInventory?: () => void; onRoomActiveChange?: (active: boolean) => void; autoSettle?: boolean; localMode?: boolean }) {
  const [showUnverified, setShowUnverified] = useState(false);
  const [inventoryVersion, setInventoryVersion] = useState(0);
  const { signAndExecute, account } = useWallet();
  const { t } = useI18n();
  const {
    status,
    room,
    role,
    error,
    clearError,
    reconnect,
    resync,
    signIn,
    signing,
    create,
    setAllowlist,
    join,
    setItems,
    accept,
    confirm,
    decline,
    postSession,
    markCancelled,
    ready,
    notifyDeposit,
    done,
    leave,
    wsUrl,
    verified,
    serverRooms,
  } = useRoom(address);
  const V2 = room?.settlement === 'v2';
  const CANONICAL = room?.settlement ? room.settlement === 'canonical' : canonicalMode();
  const roomActive = Boolean(room);

  // Tell the app shell when the visible trade page is a live room so the
  // desktop dock can move up into the header instead of covering the deal.
  useEffect(() => {
    onRoomActiveChange?.(roomActive);
  }, [roomActive, onRoomActiveChange]);

  const [joinCode, setJoinCode] = useState(() => {
    const q = new URLSearchParams(window.location.search).get('room');
    return q ? q.toUpperCase() : '';
  });
  const [localItems, setLocalItems] = useState<TradeItem[]>([]);
  // The latest local basket waiting for the server to echo it back. A send
  // made during a socket blip must not become a phantom add: it is replayed
  // after reconnect and cleared once the authoritative room matches it.
  const pendingItems = useRef<{ roomId: string; items: TradeItem[] } | null>(null);
  const [cashFlash, setCashFlash] = useState<{
    side: 'maker' | 'taker';
    action: 'added' | 'removed' | 'changed';
    label: string;
  } | null>(null);
  const prevCash = useRef<Record<'maker' | 'taker', { key: string; label: string }> | null>(null);
  const [, setSuiBalance] = useState<bigint | null>(null);
  const [, setUsdcBalance] = useState<bigint | null>(null);
  const { tokens: tokenOptions } = useOwnedTokens(address);
  const [preview, setPreview] = useState<TradeItem | null>(null);
  const [recentRooms, setRecentRooms] = useState<RecentRoom[]>(() =>
    address ? readRecentRooms(address) : [],
  );
  const [showRecentRooms, setShowRecentRooms] = useState(false);
  const [lobbyMobileTab, setLobbyMobileTab] = useState<'create' | 'join'>('create');
  const [recoverOpen, setRecoverOpen] = useState(() => new URLSearchParams(window.location.search).get('recover') === '1');
  const [windowHandoff, setWindowHandoff] = useState<any>(() => { try { const raw = sessionStorage.getItem('ftw-window-handoff'); return raw ? JSON.parse(raw) : null; } catch { return null; } });
  const [itemSheetOpen, setItemSheetOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [tokensHidden, setTokensHidden] = useState(() => {
    try { return localStorage.getItem('ftw-ag:hide-tokens') === '1'; } catch { return false; }
  });
  const [, setInviteOnly] = useState(false);
  const [allowlistInput, setAllowlistInput] = useState('');
  const [rfq] = useState<RfqDraft>(() => ({
    enabled: false,
    side: 'sell',
    assetId: '',
    quantity: '',
    priceUsdc: '',
    settlementDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16),
    issuer: '',
    note: '',
  }));
  const [, setAccessError] = useState('');
  const [accessEditor, setAccessEditor] = useState(false);
  const [accessDraft, setAccessDraft] = useState('');
  const toggleTokens = () => setTokensHidden((value) => {
    const next = !value;
    try { localStorage.setItem('ftw-ag:hide-tokens', next ? '1' : '0'); } catch {}
    return next;
  });
  const [settleCardOpen, setSettleCardOpen] = useState(false);
  const [localCodeCopied, setLocalCodeCopied] = useState(false);
  const localSettleCardShown = useRef(false);

  useEffect(() => {
    if (!localMode || room?.stage !== 'done' || localSettleCardShown.current) return;
    localSettleCardShown.current = true;
    setSettleCardOpen(true);
  }, [localMode, room?.id, room?.stage]);

  const [tape, setTape] = useState<Clear[] | null>(null);
  const [tapeAt, setTapeAt] = useState(0);
  const [priceCheckOpen, setPriceCheckOpen] = useState(false);
  const [snapshotOpen, setSnapshotOpen] = useState(false);
  const [priceItem, setPriceItem] = useState<TradeItem | null>(null);
  const [showFeeGuide, setShowFeeGuide] = useState(false);
  const [orphanEscrow, setOrphanEscrow] = useState('');
  const [withdrawn, setWithdrawn] = useState(false);
  const [withdrawResult, setWithdrawResult] = useState<TradeItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [txNote, setTxNote] = useState('');
  const [localError, setLocalError] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [session, setSession] = useState<SessionData | null>(null);
  useEffect(() => {
    if (!localMode || !room || !role || room.stage === 'done' || session?.status !== 3) return;
    rememberRecentRoom(address, { ...room, stage: 'done', updatedAt: Date.now() }, role);
    if (!localSettleCardShown.current) {
      localSettleCardShown.current = true;
      setSettleCardOpen(true);
    }
  }, [address, localMode, room?.id, room?.stage, role, session?.status]);

  const [agentBlock, setAgentBlock] = useState('');
  const [reputations, setReputations] = useState<Record<string, Reputation | null>>({});
  const [feePolicy, setFeePolicy] = useState<FeePolicyView | null>(null);
  const [openPrep, setOpenPrep] = useState<OpenPrep | null>(null);
  const [depositPrep, setDepositPrep] = useState<DepositPrep | null>(null);
  const [settlePrep, setSettlePrep] = useState<SettlePrep | null>(null);
  const [deposited, setDeposited] = useState(false);
  // Announce the guest's arrival once: a card, a chime, a tab title.
  const [joinNotice, setJoinNotice] = useState<{ address: string; at: number; away: boolean } | null>(null);
  const [soundOn, setSoundOn] = useState(() => localStorage.getItem('ftw:sound') !== 'off');
  const seenTaker = useRef<string | null | undefined>(undefined);
  const seenItems = useRef<{ roomId: string; maker: TradeItem[]; taker: TradeItem[] } | null>(null);
  const seenAccepted = useRef<{ roomId: string; maker: boolean; taker: boolean } | null>(null);
  const seenConfirmed = useRef<{ roomId: string; version: number; maker: number; taker: number } | null>(null);
  const seenStage = useRef<{ roomId: string; stage: Room['stage'] } | null>(null);
  const victoryTimer = useRef<number | null>(null);
  const autoJoinTried = useRef(false);
  const baseTitle = useRef(typeof document === 'undefined' ? '' : document.title);
  const baseFavicon = useRef<string | null>(null);

  function newTrade() {
    leaveRoom();
    create();
  }

  async function copyReceipt() {
    const receipt = {
      app: 'FTW.AG',
      room: room?.id,
      terminus: sessionId,
      settleDigest: room?.settleDigest ?? null,
      address,
      counterparty: room && role ? room[otherRole] : null,
      gave: localItems.map((i) => ({ objectId: i.objectId, type: i.type, name: i.name })),
      received: theirItems.map((i) => ({ objectId: i.objectId, type: i.type, name: i.name })),
      completedAt: room ? new Date(room.updatedAt).toISOString() : null,
      explorer: sessionId ? EXPLORER_OBJECT(sessionId) : null,
    };
    const text = JSON.stringify(receipt, null, 2);
    try {
      await copyText(text);
      setTxNote('Receipt copied.');
    } catch {
      window.prompt('Copy receipt:', text);
    }
  }

  useEffect(() => {
    if (!room) {
      setTape(null);
      return;
    }
    let live = true;
    let timer: number | undefined;
    const load = () => {
      fetchTape()
        .then((list: Clear[]) => {
          if (live) {
            setTape(list);
            setTapeAt(Date.now());
          }
        })
        .catch(() => {})
        .finally(() => {
          if (live) timer = window.setTimeout(load, 15_000);
        });
    };
    load();
    return () => {
      live = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [room?.id]);

  // A shared offer link carries ?room=CODE; joining is the only sensible
  // action, so do it once the wallet is connected and the room socket is ready.
  useEffect(() => {
    if (!address) return;
    if (room && role) rememberRecentRoom(address, room, role);
    const local = readRecentRooms(address);
    const byId = new Map<string, RecentRoom>(local.map((row) => [row.id, row]));
    for (const listed of serverRooms as any[]) {
      const listedRole: Side | null =
        listed.maker === address ? 'maker' : listed.taker === address ? 'taker' : null;
      if (!listedRole) continue;
      byId.set(String(listed.id), {
        id: String(listed.id),
        role: listedRole,
        stage: listed.stage,
        sessionId: listed.sessionId ?? null,
        itemCount:
          (listed.items?.maker?.length ?? 0) + (listed.items?.taker?.length ?? 0),
        updatedAt: Number(listed.updatedAt ?? 0),
      });
    }
    setRecentRooms(
      [...byId.values()]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .filter((row) => row.stage !== 'done' && row.stage !== 'cancelled')
        .slice(0, 12),
    );
  }, [address, room?.id, room?.stage, room?.updatedAt, role, serverRooms]);

  // After a reconnect, retry the pending room-code join once the socket is ready.
  useEffect(() => {
    if (status !== 'ready') autoJoinTried.current = false;
  }, [status]);

  useEffect(() => {
    if (autoJoinTried.current || !address || status !== 'ready' || room || !joinCode) return;
    autoJoinTried.current = true;
    join(joinCode);
  }, [address, status, room, joinCode, join]);

  // Capture the tab identity once so the join flag can be undone exactly.
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    baseFavicon.current = link?.href ?? null;
    return () => {
      document.title = baseTitle.current;
      if (baseFavicon.current) {
        const current = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
        if (current) current.href = baseFavicon.current;
      }
    };
  }, []);

  useEffect(() => {
    if (!room) return;
    const taker = room.taker ?? null;
    if (seenTaker.current === undefined) {
      // First snapshot of this room: never announce someone who was already here.
      seenTaker.current = taker;
      return;
    }
    const previous = seenTaker.current;
    seenTaker.current = taker;
    if (role !== 'maker' || !taker || taker === previous) return;

    const away = document.visibilityState === 'hidden';
    setJoinNotice({ address: taker, at: Date.now(), away });
    if (away) {
      document.title = 'Guest joined · FTW.AG';
      const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (link) {
        link.href =
          'data:image/svg+xml,' +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#0f172a"/><circle cx="16" cy="16" r="7" fill="#f2c14e"/></svg>',
          );
      }
      return;
    }
    if (soundOn) {
      playJoinChime();
      vibrateJoin();
    }
  }, [room?.taker, role, soundOn]);

  // Placement cue for both sides. Coins get a bright ching; items get a
  // low thud. The first snapshot is silent so reloads do not make noise.
  useEffect(() => {
    if (!room) {
      seenItems.current = null;
      return;
    }
    const next = {
      roomId: room.id,
      maker: room.items.maker,
      taker: room.items.taker,
    };
    const previous = seenItems.current;
    seenItems.current = next;
    if (!previous || previous.roomId !== room.id) return;

    const added = (before: TradeItem[], after: TradeItem[]) => {
      const beforeIds = new Set(before.map((item) => item.objectId));
      return after.filter((item) => !beforeIds.has(item.objectId));
    };
    const additions = [...added(previous.maker, next.maker), ...added(previous.taker, next.taker)];
    if (!additions.length || !soundOn) return;
    if (additions.some((item) => item.coin)) playCoinPlaced();
    else playItemPlaced();
  }, [room?.id, room?.items.maker, room?.items.taker, soundOn]);

  // Accept cue for either side. Changes back to false (offer edited) stay silent.
  useEffect(() => {
    if (!room) {
      seenAccepted.current = null;
      return;
    }
    const next = {
      roomId: room.id,
      maker: room.accepted.maker,
      taker: room.accepted.taker,
    };
    const previous = seenAccepted.current;
    seenAccepted.current = next;
    if (!previous || previous.roomId !== room.id) return;
    const justAccepted =
      (!previous.maker && next.maker) || (!previous.taker && next.taker);
    if (justAccepted && soundOn) playAccept();
  }, [room?.id, room?.accepted.maker, room?.accepted.taker, soundOn]);

  // Confirm is a separate, final cue. Editing the offer resets confirmation
  // versions, so only a new confirm at the current version makes noise.
  useEffect(() => {
    if (!room) {
      seenConfirmed.current = null;
      return;
    }
    const next = {
      roomId: room.id,
      version: room.version,
      maker: room.confirmVersion.maker,
      taker: room.confirmVersion.taker,
    };
    const previous = seenConfirmed.current;
    seenConfirmed.current = next;
    if (!previous || previous.roomId !== room.id || previous.version !== next.version) return;
    const justConfirmed =
      (previous.maker !== next.maker && next.maker === next.version) ||
      (previous.taker !== next.taker && next.taker === next.version);
    if (justConfirmed && soundOn) playConfirm();
  }, [room?.id, room?.version, room?.confirmVersion.maker, room?.confirmVersion.taker, soundOn]);

  // Victory only on a transition into done, never on page load of a finished room.
  useEffect(() => {
    if (!room) {
      seenStage.current = null;
      return;
    }
    const previous = seenStage.current;
    seenStage.current = { roomId: room.id, stage: room.stage };
    if (!previous || previous.roomId !== room.id || previous.stage === room.stage) return;
    if (room.stage === 'done') trackEvent('trade_settled');
    if (room.stage !== 'done' || !soundOn) return;
    if (victoryTimer.current) window.clearTimeout(victoryTimer.current);
    victoryTimer.current = window.setTimeout(() => playVictory(), 650);
  }, [room?.id, room?.stage, soundOn]);

  useEffect(() => {
    if (!joinNotice) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !joinNotice.away) return;
      setJoinNotice((current) => (current ? { ...current, away: false } : current));
      document.title = baseTitle.current;
      const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (link && baseFavicon.current) link.href = baseFavicon.current;
    };
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setTimeout(() => setJoinNotice(null), joinNotice.away ? 60_000 : 9_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.clearTimeout(timer);
    };
  }, [joinNotice]);

  // Browsers only allow audio after a gesture; the room actions are gestures.
  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  function toggleSound() {
    setSoundOn((current) => {
      const next = !current;
      localStorage.setItem('ftw:sound', next ? 'on' : 'off');
      if (next) unlockAudio();
      return next;
    });
  }

  function leaveRoom() {
    leave();
    pendingItems.current = null;
    setLocalItems([]);
    setSessionId('');
    setDeposited(false);
    setTxNote('');
    setLocalError('');
    setJoinCode('');
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    window.history.replaceState(null, '', url);
  }

  // Deposit state must come from the session, not local state: a refresh or a
  // second device should never offer a deposit that already happened.
  const syncSession = useCallback(async () => {
    if (!room?.sessionId) {
      setSession(null);
      return;
    }
    try {
      setSession(await fetchSession(room.sessionId));
    } catch {
      /* keep the last known state */
    }
  }, [room?.sessionId]);

  useEffect(() => {
    if (!room?.sessionId) {
      setSession(null);
      return;
    }
    syncSession();
    // Keep watching while a session exists: the room stage is a hint, and only
    // the chain can tell us a trade completed or was cancelled.
    const timer = window.setInterval(syncSession, 6000);
    return () => window.clearInterval(timer);
  }, [room?.sessionId, syncSession]);

  // A deposit can settle the whole trade inside the same transaction. If
  // that happened (or an older client omitted the report), the chain says
  // done while the room still has no settlement digest. Look that transaction
  // up and report it so the receipt and proof link are usable.
  useEffect(() => {
    if (!V2 || status !== 'ready' || !room?.sessionId || room.settleDigest || session?.status !== 3) return;
    let live = true;
    let running = false;
    const recover = async () => {
      if (running) return;
      running = true;
      try {
        const digest = await findSettlementDigest(room.sessionId!);
        if (live && digest) done(digest);
      } finally {
        running = false;
      }
    };
    void recover();
    const timer = window.setInterval(recover, 4000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [V2, status, room?.id, room?.sessionId, room?.settleDigest, session?.status]);

  useEffect(() => {
    if (!room || !role) return;
    const serverItems = room.items[role];
    const pending = pendingItems.current;
    if (pending && pending.roomId === room.id && room.stage === 'lobby') {
      // The server owns the canonical item shape (trimmed names, sanitized
      // images, dropped transport-only fields). Compare what the trade commits
      // to instead of byte equality; otherwise a valid echo never acknowledges
      // the pending basket and is replayed on every room broadcast forever.
      if (sameOfferItems(pending.items, serverItems)) {
        pendingItems.current = null;
        setLocalItems(serverItems);
      } else if (status === 'ready') {
        // The last send did not survive the connection. Do not silently keep
        // an optimistic basket that only this tab can see — replay it.
        setLocalItems(pending.items);
        setItems(pending.items);
      }
      return;
    }
    pendingItems.current = null;
    setLocalItems(serverItems);
  }, [room, role, status]);

  // Recovery after a reconnect or when the tab returns to the foreground.
  // Do not poll while a healthy socket is idle: every resync `join` now goes
  // through the same Postgres room-operation queue as item edits, and a
  // 5-second poll from both phones was delaying real edits by seconds.
  useEffect(() => {
    if (status !== 'ready' || !room?.id) return;
    const pull = () => {
      if (document.visibilityState === 'visible') resync();
    };
    window.addEventListener('focus', pull);
    document.addEventListener('visibilitychange', pull);
    return () => {
      window.removeEventListener('focus', pull);
      document.removeEventListener('visibilitychange', pull);
    };
  }, [status, room?.id, resync]);

  // The collection page reads this to lock items that are already in an offer.
  useEffect(() => {
    try {
      if (localItems.length === 0) {
        window.localStorage.removeItem('ftw:offered');
        return;
      }
      window.localStorage.setItem(
        'ftw:offered',
        JSON.stringify({ at: Date.now(), ids: localItems.map((item) => item.objectId.toLowerCase()) }),
      );
    } catch {
      /* private mode */
    }
  }, [localItems]);

  useEffect(() => {
    if (room?.sessionId) setSessionId(room.sessionId);
  }, [room?.sessionId]);

  useEffect(() => {
    setDeposited(false);
  }, [room?.id]);

  useEffect(() => {
    if (!room?.id) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('room') !== room.id) {
      url.searchParams.set('room', room.id);
      window.history.replaceState(null, '', url);
    }
  }, [room?.id]);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  useEffect(() => {
    if (!room || room.stage === 'lobby') setDeposited(false);
  }, [room?.stage]);

  const onNetwork = !account || account.chains?.includes(SUI_CHAIN_ID);
  const otherRole = role === 'maker' ? 'taker' : 'maker';
  useEffect(() => {
    (CANONICAL ? fetchFeePolicyFor(SETTLEMENT_REFS.policyId) : fetchFeePolicy())
      .then(setFeePolicy)
      .catch(() => setFeePolicy(null));
  }, []);

  useEffect(() => {
    if (openPrep && (!room || room.stage !== 'agreed' || room.version !== openPrep.roomVersion)) {
      setOpenPrep(null);
    }
  }, [room?.stage, room?.version, openPrep]);

  // One acceptance per side is enough. Once both have accepted, prepare the
  // host's signing terms automatically so the next action is the wallet prompt.
  useEffect(() => {
    if (!room || room.stage !== 'agreed' || role !== 'maker' || openPrep || busy) return;
    void prepareSession();
  }, [room?.id, room?.version, room?.stage, role, openPrep, busy]);

  useEffect(() => {
    if (!room?.maker) return;
    let live = true;
    const addresses = [room.maker, room.taker].filter(Boolean) as string[];
    Promise.all(addresses.map(async (address) => [address, await fetchReputation(address)] as const))
      .then((entries) => { if (live) setReputations(Object.fromEntries(entries)); })
      .catch(() => {});
    return () => { live = false; };
  }, [room?.maker, room?.taker]);

  useEffect(() => {
    setInviteOnly(false);
    setAllowlistInput('');
    setAccessEditor(false);
    setAccessError('');
  }, []);

  // Prefetch everything a deposit needs so the wallet prompt can open in the
  // same user gesture as the tap. iOS/Slush blocks popups opened after awaits.
  useEffect(() => {
    if (!room?.sessionId || !role || (room.stage !== 'session' && room.stage !== 'takerReady')) {
      setDepositPrep(null);
      return;
    }
    if (V2) {
      let live = true;
      (async () => {
        try {
          const [fresh, sessionVersion] = await Promise.all([
            fetchSession(room.sessionId!),
            fetchSharedVersion(room.sessionId!),
          ]);
          let mismatch: string | null = fresh ? null : 'Terminus session not found.';
          const basket = room.items[role];
          if (fresh) {
            const expected = role === 'maker' ? fresh.expectedA : fresh.expectedB;
            if (expected.length !== basket.length) mismatch = 'The room basket does not match Terminus. Cancel/refund and create a new room.';
            else for (let i = 0; i < basket.length; i += 1) {
              const want = expected[i], item = basket[i];
              if (item.coin ? want.amount !== BigInt(item.coin.amount) : want.addr.toLowerCase() !== item.objectId.toLowerCase()) {
                mismatch = 'The room basket does not match Terminus. Cancel/refund and create a new room.';
                break;
              }
            }
          }
          const fundPrices: Record<number, bigint> = {};
          if (!mismatch) {
            for (let i = 0; i < basket.length; i += 1) {
              const item = basket[i];
              if (!item.coin?.fund) continue;
              try {
                const { market } = resolveCetusFund(item);
                fundPrices[i] = await fetchCetusPoolSqrtPrice(market.poolId);
              } catch (reason) {
                mismatch = reason instanceof Error ? reason.message : 'The Cetus funding terms are not supported.';
                break;
              }
            }
          }
          if (live) setDepositPrep({ policy: null, sessionVersion, fresh, guestFee: 0n, feeKey: '', mismatch, fundPrices });
        } catch { if (live) setDepositPrep(null); }
      })();
      return () => { live = false; };
    }
    let live = true;
    (async () => {
      try {
        const [fresh, policy, sessionVersion] = await Promise.all([
          fetchSession(room.sessionId!),
          CANONICAL ? fetchFeePolicyFor(SETTLEMENT_REFS.policyId) : fetchFeePolicy(),
          fetchSharedVersion(room.sessionId!),
        ]);
        if (!live) return;
        const key = feeKeyFor(room.items.maker, room.items.taker);
        const guestFee = quoteFee(
          ruleFor(policy, key),
          feeCash(room.items.taker),
          feeItems(room.items.taker),
        );
        // Compare the room basket to the basket committed on chain before
        // asking for a signature. An EItemNotExpected abort is otherwise
        // opaque and can only be fixed by recreating the room.
        let mismatch: string | null = null;
        if (!fresh) {
          mismatch = 'Terminus session not found.';
        } else {
          const expected = role === 'maker' ? fresh.expectedA : fresh.expectedB;
          const basket = room.items[role];
          if (expected.length !== basket.length) {
            mismatch = 'The room basket does not match Terminus. Cancel/refund and create a new room.';
          } else {
            for (let i = 0; i < basket.length; i += 1) {
              const want = expected[i];
              const item = basket[i];
              if (item.coin ? want.amount !== BigInt(item.coin.amount) : want.addr.toLowerCase() !== item.objectId.toLowerCase()) {
                mismatch = 'The room basket does not match Terminus. Cancel/refund and create a new room.';
                break;
              }
            }
          }
        }
        if (!mismatch && room.items[role].some((item) => item.coin?.fund)) {
          mismatch = 'Cetus-funded token legs require a Terminus v2 room.';
        }
        if (live) setDepositPrep({ policy, sessionVersion, fresh, guestFee, feeKey: key, mismatch, fundPrices: {} });
      } catch {
        if (live) setDepositPrep(null);
      }
    })();
    return () => { live = false; };
  }, [room?.sessionId, room?.stage, room?.updatedAt, role]);

  // Same principle for the final settlement button.
  useEffect(() => {
    if (!room?.sessionId || role !== 'maker' || room.stage !== 'takerReady') {
      setSettlePrep(null);
      return;
    }
    if (V2) {
      let live = true;
      (async () => {
        try {
          const [fresh, sessionVersion] = await Promise.all([
            fetchSession(room.sessionId!),
            fetchSharedVersion(room.sessionId!),
          ]);
          if (live && fresh) setSettlePrep({ fresh, escrows: { host: null, guest: null }, sessionVersion, policy: null });
        } catch { if (live) setSettlePrep(null); }
      })();
      return () => { live = false; };
    }
    let live = true;
    (async () => {
      try {
        const [fresh, escrows, sessionVersion, policy] = await Promise.all([
          fetchSession(room.sessionId!),
          fetchSessionEscrows(room.sessionId!, 6),
          fetchSharedVersion(room.sessionId!),
          CANONICAL ? fetchFeePolicyFor(SETTLEMENT_REFS.policyId) : fetchFeePolicy(),
        ]);
        if (!live || !fresh) return;
        setSettlePrep({ fresh, escrows, sessionVersion, policy });
      } catch {
        if (live) setSettlePrep(null);
      }
    })();
    return () => { live = false; };
  }, [room?.sessionId, room?.stage, room?.updatedAt, role]);

  useEffect(() => {
    setWithdrawn(false);
    setWithdrawResult(null);
  }, [room?.id, room?.sessionId]);

  useEffect(() => {
    if (!room?.sessionId || room.stage !== 'cancelled' || !role) return;
    let live = true;
    fetchSessionEscrows(room.sessionId).then((left) => {
      if (live) setOrphanEscrow(left.guest ?? left.host ?? '');
    });
    fetchSession(room.sessionId)
      .then((session) => {
        if (!live || !session) return;
        const side = session.initiator === address ? session.offerA : session.offerB;
        if (side.length === 0) {
          setWithdrawn(true);
          setWithdrawResult(role ? room.items[role] ?? [] : []);
        }
      })
      .catch(() => {});
    return () => { live = false; };
  }, [room?.sessionId, room?.stage, address, role]);

  useEffect(() => {
    if (!room) return;
    const tokenKey = (side: 'maker' | 'taker') => {
      const token = room.items[side].find((item) => item.coin);
      return token ? `${token.objectId}|${token.coin?.amount}|${token.name}` : '';
    };
    const tokenLabel = (side: 'maker' | 'taker') => {
      const token = room.items[side].find((item) => item.coin);
      return token?.name ?? '';
    };
    const next = {
      maker: { key: tokenKey('maker'), label: tokenLabel('maker') },
      taker: { key: tokenKey('taker'), label: tokenLabel('taker') },
    };
    if (!prevCash.current) {
      prevCash.current = next;
      return;
    }
    for (const side of ['maker', 'taker'] as const) {
      const before = prevCash.current[side];
      const after = next[side];
      if (before.key === after.key) continue;
      const action = !before.key && after.key ? 'added' : before.key && !after.key ? 'removed' : 'changed';
      setCashFlash({ side, action, label: after.label || before.label });
      break;
    }
    prevCash.current = next;
  }, [room]);

  useEffect(() => {
    if (!cashFlash) return;
    const timer = window.setTimeout(() => setCashFlash(null), 2000);
    return () => window.clearTimeout(timer);
  }, [cashFlash]);

  useEffect(() => {
    let live = true;
    if (!room) {
      setAgentBlock('');
      return;
    }
    const usdcAmount = (items: TradeItem[]) => {
      const token = items.find((item) => item.coin && /usdc/i.test(item.name));
      return token?.coin ? BigInt(token.coin.amount) : 0n;
    };
    const check = async () => {
      const rows = await fetchAgents().catch(() => []);
      const byAddress = new Map(rows.map((row) => [row.operator.toLowerCase(), row]));
      const sides: ['maker' | 'taker', string, TradeItem[]][] = [
        ['maker', room.maker, room.items.maker],
        ['taker', room.taker ?? '', room.items.taker],
      ];
      for (const [side, who, items] of sides) {
        if (!who) continue;
        const agent = byAddress.get(who.toLowerCase());
        if (!agent) continue;
        const amount = usdcAmount(items);
        const label = side === role ? 'Your agent' : side === 'maker' ? 'Host agent' : 'Guest agent';
        if (!agent.active) return `${label} is suspended.`;
        if (agent.expiresMs > 0 && Date.now() > agent.expiresMs) return `${label} is expired.`;
        if (amount > agent.maxTrade) return `${label} exceeds max trade (${Number(agent.maxTrade) / 1e6} USDC).`;
        if (agent.dailyLimit > 0n && agent.spentToday + amount > agent.dailyLimit) {
          return `${label} exceeds daily limit (${Number(agent.dailyLimit) / 1e6} USDC).`;
        }
      }
      return '';
    };
    check().then((reason) => { if (live) setAgentBlock(reason); });
    return () => { live = false; };
  }, [room, role]);

  const theirItems = room && role ? room.items[otherRole] : [];
  const myOffer = role === 'maker' ? session?.offerA : role === 'taker' ? session?.offerB : null;
  const expectedMine = role && room ? room.items[role].length : 0;
  const chainDeposited =
    session && myOffer && expectedMine > 0 ? myOffer.length >= expectedMine : null;
  const depositedNow = chainDeposited ?? deposited;
  const theirOffer = role === 'maker' ? session?.offerB : role === 'taker' ? session?.offerA : null;
  const expectedTheirs = role && room ? room.items[role === 'maker' ? 'taker' : 'maker'].length : 0;
  const theirDeposited = Boolean(
    session && theirOffer && expectedTheirs > 0 && theirOffer.length >= expectedTheirs,
  );
  const myReady = Boolean(session && (role === 'maker' ? session.aReady : session.bReady));
  const theirReady = Boolean(session && (role === 'maker' ? session.bReady : session.aReady));

  // The escrow records what was deposited, not what was agreed. Flag any
  // deposit that doesn't match the offer before anyone signs ready/settle.
  const theirBasketWarning =
    session && role && room && theirDeposited && theirOffer
      ? quickSideWarning(
          role === 'maker' ? 'The guest' : 'The host',
          theirOffer,
          room.items[role === 'maker' ? 'taker' : 'maker'],
        )
      : null;
  const ownBasketWarning =
    session && role && room && depositedNow && myOffer
      ? quickSideWarning(role === 'maker' ? 'The host' : 'The guest', myOffer, room.items[role])
      : null;
  const basketWarning = theirBasketWarning ?? ownBasketWarning;
  const ownAccepted = room && role ? room.acceptVersion[role] === room.version : false;
  const otherAccepted = room && role ? room.acceptVersion[otherRole] === room.version : false;

  useEffect(() => {
    let live = true;
    suiClient
      .getBalance({ owner: address })
      .then((res: any) => {
        if (live) setSuiBalance(BigInt(res?.balance?.balance ?? 0));
      })
      .catch(() => {});
    suiClient
      .listBalances({ owner: address })
      .then((res: any) => {
        if (!live) return;
        const wanted = normalizeMoveType(USDC_COIN_TYPE);
        const row = (res?.balances ?? []).find(
          (entry: any) => normalizeMoveType(String(entry.coinType)) === wanted,
        );
        setUsdcBalance(row ? BigInt(row.balance ?? 0) : 0n);
      })
      .catch(() => {
        if (live) setUsdcBalance(0n);
      });
    return () => {
      live = false;
    };
  }, [address, txNote]);

  async function addTokenOption(option: TokenOption | undefined, amount: number) {
    if (!room || !role || room.stage !== 'lobby' || busy) return;
    if (!option) {
      setLocalError('No token balance available for this wallet.');
      return;
    }
    const usdcType = normalizeMoveType(USDC_COIN_TYPE);
    const isUsdc = normalizeMoveType(option.type) === usdcType;
    if (!V2 && !isUsdc) {
      setLocalError('Pre-v2 rooms support USDC cash only.');
      return;
    }
    const existing = localItems.find((item) => item.coin);
    if (existing) {
      const existingInner = normalizeMoveType(existing.type.match(/Coin<(.+)>/)?.[1] ?? '');
      if (existingInner !== normalizeMoveType(option.type)) {
        setLocalError('Only one token type per side.');
        return;
      }
    }
    if (!existing && !canAddToken(localItems)) {
      setLocalError('Each side holds up to four items plus one token.');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setLocalError(`Enter an amount of ${option.symbol}.`);
      return;
    }
    const units = BigInt(Math.round(amount * 10 ** option.decimals));
    if (units > option.balance) {
      setLocalError(`Not enough ${option.symbol}.`);
      return;
    }
    let sourceId = `0x${'0'.repeat(64)}`;
    let fromBalance = true;
    if (isUsdc && !V2) {
      const coin = await fetchPaymentCoin(address, units);
      if (coin) sourceId = coin;
    }
    const coinType = normalizeMoveType(option.type);
    const item: TradeItem = {
      objectId: sourceId,
      type: `0x2::coin::Coin<${coinType}>`,
      name: `${amount} ${option.symbol}`,
      coin: { amount: units.toString(), decimals: option.decimals, fromBalance },
    };
    const next = existing
      ? localItems.map((row) => (row === existing ? item : row))
      : [...localItems, item];
    pendingItems.current = { roomId: room.id, items: next };
    setLocalItems(next);
    setItems(next);
  }

  function addCetusFundedToken(input: {
    marketId: string;
    amount: string;
    maxIn: string;
    slippageBps: number;
  }) {
    if (!room || !role || room.stage !== 'lobby' || busy) return;
    setLocalError('');
    if (!V2) {
      setLocalError('Cetus-funded token legs require a Terminus v2 room.');
      return;
    }
    if (localItems.some((item) => item.coin)) {
      setLocalError('Remove the current token leg before adding a Cetus-funded leg.');
      return;
    }
    if (localItems.length >= MAX_ASSETS_PER_SIDE) {
      setLocalError('Each side holds up to four items plus one token.');
      return;
    }
    const market = cetusMarketById(input.marketId);
    if (!market) {
      setLocalError('Choose a supported Cetus market.');
      return;
    }
    const units = parseDecimalToRaw(input.amount, market.decimals);
    if (units == null || units <= 0n) {
      setLocalError(`Enter a positive ${market.symbol} amount with at most ${market.decimals} decimals.`);
      return;
    }
    const maxIn = parseDecimalToRaw(input.maxIn, 9);
    if (maxIn == null || maxIn <= 0n) {
      setLocalError('Enter a positive maximum SUI spend.');
      return;
    }
    if (!Number.isInteger(input.slippageBps) || input.slippageBps < 1 || input.slippageBps > 5_000) {
      setLocalError('Choose a slippage guard between 0.01% and 50%.');
      return;
    }
    const coinType = normalizeMoveType(market.tokenType);
    const item: TradeItem = {
      objectId: `0x${'0'.repeat(64)}`,
      type: `0x2::coin::Coin<${coinType}>`,
      name: `${input.amount.trim()} ${market.symbol}`,
      coin: {
        amount: units.toString(),
        decimals: market.decimals,
        fund: {
          venue: 'cetus',
          market: market.id,
          poolId: market.poolId,
          inputType: SUI_COIN_TYPE,
          maxIn: maxIn.toString(),
          slippageBps: input.slippageBps,
        },
      },
    };
    const next = [...localItems, item];
    pendingItems.current = { roomId: room.id, items: next };
    setLocalItems(next);
    setItems(next);
  }

  async function adjustCash(delta: number) {
    const existing = localItems.find((item) => item.coin);
    if (!existing?.coin) return;
    const inner = normalizeMoveType(existing.type.match(/Coin<(.+)>/)?.[1] ?? '');
    const option = tokenOptions.find((token) => normalizeMoveType(token.type) === inner);
    const decimals = existing.coin.decimals;
    const current = Number(existing.coin.amount) / 10 ** decimals;
    const next = Math.round((current + delta) * 10 ** decimals) / 10 ** decimals;
    if (next <= 0) {
      removeToken(existing);
      return;
    }
    await addTokenOption(option, next);
  }

  function removeToken(item: TradeItem) {
    if (!room || !role || room.stage !== 'lobby' || busy) return;
    const next = localItems.filter((i) => i.objectId !== item.objectId);
    pendingItems.current = { roomId: room.id, items: next };
    setLocalItems(next);
    setItems(next);
  }

  function toggleItem(item: OwnedItem) {
    if (!room || !role || room.stage !== 'lobby' || busy) return;
    setLocalError('');
    const exists = localItems.some((i) => i.objectId === item.objectId);
    const next = exists
      ? localItems.filter((i) => i.objectId !== item.objectId)
      : [
          ...localItems,
          {
            objectId: item.objectId,
            type: item.type,
            name: item.name,
            image: item.image,
            brand: item.brand,
            bundle: item.bundle,
          },
        ];
    if (itemCount(next) > MAX_ITEMS || next.length > MAX_ASSETS_PER_SIDE) {
      setLocalError('Each side holds up to four items plus one token.');
      return;
    }
    pendingItems.current = { roomId: room.id, items: next };
    setLocalItems(next);
    setItems(next);
  }

  function removeOfferItem(item: TradeItem) {
    if (!room || room.stage !== 'lobby' || busy) return;
    const next = localItems.filter((row) => row !== item);
    pendingItems.current = { roomId: room.id, items: next };
    setLocalItems(next);
    setItems(next);
  }

  async function runTx(build: (tx: Transaction) => void, label: string): Promise<any> {
    setBusy(true);
    setLocalError('');
    setTxNote(`${label}…`);
    try {
      const tx = new Transaction();
      if (address) tx.setSender(address);
      build(tx);
      setTxNote(`${label} · confirm in wallet…`);
      const res = await signAndExecute(tx);
      setTxNote(`${label} · submitted ${res.digest.slice(0, 8)}… confirming`);
      const full: any = await suiClient.waitForTransaction({
        digest: res.digest,
        include: { effects: true, events: true, objectTypes: true },
      });
      if (full?.$kind !== 'Transaction') {
        throw new Error(`${label} failed: ${JSON.stringify(full?.FailedTransaction?.status ?? full)}`);
      }
      const status = full.Transaction?.effects?.status;
      if (status && status.success === false) {
        throw new Error(
          `${label} reverted: ${status.error ?? 'transaction failed'} · tx ${res.digest}`,
        );
      }
      setTxNote(`${label} · ${res.digest}`);
      return { digest: res.digest, full };
    } catch (e) {
      const message =
        e instanceof Error
          ? e.message || `${label} was rejected by the network. Open the wallet activity for details.`
          : String(e);
      setLocalError(message);
      setTxNote('');
      throw e;
    } finally {
      setBusy(false);
    }
  }

  async function prepareSession() {
    if (!room || role !== 'maker' || !room.taker || room.stage !== 'agreed' || busy) return;
    setLocalError('');
    setOpenPrep(null);
    try {
      if (V2) {
        const policy = feePolicy ?? await fetchFeePolicy();
        const hostKey = feeKeyFor(room.items.maker, room.items.taker);
        const hostFee = quoteFee(
          ruleFor(policy, hostKey),
          feeCash([...room.items.maker, ...room.items.taker]),
          feeItems([...room.items.maker, ...room.items.taker]),
        );
        setOpenPrep({ policy, hostKey, hostFee, roomVersion: room.version, taker: room.taker });
        setTxNote('Terminus v2 terms prepared. Nothing has been signed yet.');
        return;
      }
      if (CANONICAL && [...room.items.maker, ...room.items.taker].some((item) => item.coin && !/usdc/i.test(item.name))) {
        throw new Error('Canonical settlement supports USDC cash only. Remove the non-USDC token and create the room again.');
      }
      const policy = feePolicy ?? await (CANONICAL ? fetchFeePolicyFor(SETTLEMENT_REFS.policyId) : fetchFeePolicy());
      const hostKey = feeKeyFor(room.items.maker, room.items.taker);
      const hostFee = quoteFee(
        ruleFor(policy, hostKey),
        feeCash(room.items.maker),
        feeItems(room.items.maker),
      );
      setOpenPrep({
        policy,
        hostKey,
        hostFee,
        roomVersion: room.version,
        taker: room.taker,
      });
      setTxNote('Terminus terms prepared. Nothing has been signed yet.');
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function startSession() {
    if (!room || role !== 'maker' || !room.taker || room.stage !== 'agreed' || busy) return;
    if (!openPrep) {
      setLocalError('Review the Terminus terms first.');
      return;
    }
    if (openPrep.roomVersion !== room.version || openPrep.taker !== room.taker) {
      setOpenPrep(null);
      setLocalError('The offer changed. Review Terminus again.');
      return;
    }
    try {
      if (V2) {
        // The v2 contract derives the fee from the committed basket.
        const res = await runTx((tx) => {
          createSessionV2(tx, {
            counterparty: room.taker!,
            ttlMs: 24 * 60 * 60 * 1000,
            maker: room.items.maker,
            taker: room.items.taker,
            // The contract derives the fee; attach exactly the quoted amount
            // (or one unit for a zero-fee session) so fees above 1 USDC work.
            feeCoin: tx.coin({
              balance: openPrep.hostFee > 0n ? openPrep.hostFee : 1n,
              type: USDC_COIN_TYPE,
            }),
          });
        }, 'Opening Terminus v2');
        const txObj = res.full?.Transaction ?? res.full;
        const id = Object.entries(txObj?.objectTypes ?? {}).find(([, t]) =>
          String(t).includes('::session::TradeSession'),
        )?.[0];
        if (!id) throw new Error('Terminus v2 session id not found.');
        setSessionId(String(id));
        postSession(String(id), Date.now() + 24 * 60 * 60 * 1000);
        setOpenPrep(null);
        return;
      }
      const { policy, hostKey, hostFee } = openPrep;
      // No awaits before runTx: the wallet prompt inherits this tap.
      const res = await runTx(
        (tx) => {
          if (CANONICAL) {
            const escrow = buildCanonicalHostEscrow(tx, {
              policySharedVersion: policy!.initialSharedVersion,
              cash: feeCash(room.items.maker),
              items: feeItems(room.items.maker),
              counterparty: room.taker!,
              feeCoin: tx.coin({ balance: hostFee, type: USDC_COIN_TYPE }),
              key: hostKey,
            });
            return buildCanonicalCreateSession(tx, {
              taker: room.taker!,
              ttlMs: 24 * 60 * 60 * 1000,
              maker: room.items.maker,
              takerItems: room.items.taker,
              escrowId: escrow,
            });
          }
          const escrow = buildCreateSharedEscrow(
            tx,
            policy!.initialSharedVersion,
            feeCash(room.items.maker),
            feeItems(room.items.maker),
            room.taker!,
            tx.coin({ balance: hostFee, type: USDC_COIN_TYPE }),
            hostKey,
          );
          return buildCreateSessionV2(
            tx,
            room.taker!,
            24 * 60 * 60 * 1000,
            room.items.maker,
            room.items.taker,
            escrow,
          );
        },
        CANONICAL ? 'Opening canonical Terminus' : 'Opening Terminus',
      );
      const txObj = res.full?.Transaction ?? res.full;
      const event = (txObj?.events ?? []).find((e: any) =>
        String(e.eventType ?? e.type).endsWith('::trade::SessionCreated'),
      );
      const id =
        event?.json?.session_id ??
        (event?.parsedJson as any)?.session_id ??
        Object.entries(txObj?.objectTypes ?? {}).find(([, t]) =>
          String(t).endsWith('::trade::TradeSession'),
        )?.[0];
      if (!id) throw new Error('Terminus event not found.');
      setSessionId(String(id));
      postSession(String(id), Date.now() + 24 * 60 * 60 * 1000);
      setOpenPrep(null);
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function depositAndReady() {
    if (!room || !role || !room.sessionId) return;
    if (!depositPrep) {
      setLocalError('Preparing the deposit. Tap again in a moment.');
      return;
    }
    try {
      const prep = depositPrep;
      if (prep.mismatch) {
        setLocalError(prep.mismatch);
        await syncSession();
        return;
      }
      // No awaits before runTx: the wallet popup must inherit this click.
      const res = await runTx((tx) => {
        if (V2) {
          room.items[role].forEach((item, slot) => {
            depositV2(tx, {
              sessionId: room.sessionId!,
              sessionVersion: prep.sessionVersion,
              item,
              slot,
              sender: address,
              poolSqrtPrice: prep.fundPrices[slot],
            });
          });
          // Set readiness in the same transaction as the deposit.
          setReadyV2(tx, { sessionId: room.sessionId!, sessionVersion: prep.sessionVersion });

          // If the other side was already ready, this deposit is the second
          // side. Settle in this same wallet transaction: one host signature
          // and one guest signature instead of a separate host settle.
          const otherReady = role === 'maker' ? prep.fresh?.bReady : prep.fresh?.aReady;
          if (otherReady) {
            const ticket = beginSwapV2(tx, {
              sessionId: room.sessionId!,
              sessionVersion: prep.sessionVersion,
            });
            const ownRefs = room.items[role].map((item, slot) => ({
              keySeq: slot,
              itemType: item.type,
            }));
            const otherRefs = role === 'maker' ? prep.fresh?.offerB ?? [] : prep.fresh?.offerA ?? [];
            for (const ref of ownRefs) {
              takeV2(tx, {
                sessionId: room.sessionId!,
                sessionVersion: prep.sessionVersion,
                ticket,
                side: role === 'maker' ? 0 : 1,
                keySeq: BigInt(ref.keySeq),
                type: ref.itemType,
              });
            }
            for (const ref of otherRefs) {
              takeV2(tx, {
                sessionId: room.sessionId!,
                sessionVersion: prep.sessionVersion,
                ticket,
                side: role === 'maker' ? 1 : 0,
                keySeq: BigInt(ref.keySeq),
                type: ref.itemType,
              });
            }
            settleV2(tx, { sessionId: room.sessionId!, sessionVersion: prep.sessionVersion, ticket });
          }
          return;
        }
        if (CANONICAL) {
          if (role === 'taker') {
            const escrow = buildCanonicalHostEscrow(tx, {
              policySharedVersion: prep.policy!.initialSharedVersion,
              cash: feeCash(room.items.taker),
              items: feeItems(room.items.taker),
              counterparty: room.maker,
              feeCoin: tx.coin({ balance: prep.guestFee, type: USDC_COIN_TYPE }),
              key: prep.feeKey,
            });
            buildCanonicalAttachGuestEscrow(tx, {
              sessionId: room.sessionId!,
              sessionSharedVersion: prep.sessionVersion,
              escrowId: escrow,
            });
          }
          room.items[role].forEach((item, slot) => {
            buildCanonicalDeposit(tx, {
              sessionId: room.sessionId!,
              sessionSharedVersion: prep.sessionVersion,
              item,
              slot,
            });
          });
          if (role === 'taker') {
            buildCanonicalSetReady(tx, {
              sessionId: room.sessionId!,
              sessionSharedVersion: prep.sessionVersion,
              ready: true,
            });
          }
          return;
        }
        if (role === 'taker') {
          const escrow = buildCreateSharedEscrow(
            tx,
            prep.policy!.initialSharedVersion,
            feeCash(room.items.taker),
            feeItems(room.items.taker),
            room.maker,
            tx.coin({ balance: prep.guestFee, type: USDC_COIN_TYPE }),
            prep.feeKey,
          );
          buildAttachGuestEscrowId(tx, room.sessionId!, escrow, prep.sessionVersion);
        }
        room.items[role].forEach((item, slot) => buildDeposit(tx, room.sessionId!, item, slot, false));
        if (role === 'taker') buildSetReady(tx, room.sessionId!);
      }, canSettleOnDeposit ? 'Depositing and settling Terminus' : role === 'taker' ? 'Depositing to Terminus and marking ready' : 'Depositing to Terminus');
      notifyDeposit();
      if (role === 'taker') ready();
      setDeposited(true);
      if (soundOn) playDeposit();
      await syncSession();
      if (canSettleOnDeposit) done(res.digest);
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function markReady() {
    if (!room?.sessionId) return;
    try {
      const fresh = await fetchSession(room.sessionId);
      const mismatch = fresh
        ? await verifyBasket(fresh, room.items.maker, room.items.taker)
        : 'Terminus session not found.';
      if (mismatch) {
        setLocalError(mismatch);
        await syncSession();
        return;
      }
      await runTx((tx) => buildSetReady(tx, room.sessionId!), 'Marking ready');
      ready();
      await syncSession();
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function settleTrade() {
    if (!room || role !== 'maker' || !room.sessionId || room.stage !== 'takerReady') return;
    if (!depositedNow) {
      setLocalError('Deposit your items first — then settle in one step.');
      return;
    }
    if (!settlePrep) {
      setLocalError('Preparing settlement. Tap again in a moment.');
      return;
    }
    try {
      const { fresh, escrows, sessionVersion, policy } = settlePrep;
      if (!fresh) {
        setLocalError('Terminus session not found.');
        return;
      }
      if (!fresh.bReady) {
        setLocalError('The guest is not marked ready on Terminus yet.');
        await syncSession();
        return;
      }
      if (!V2 && (!escrows.host || !escrows.guest)) {
        setLocalError('Fee escrows are not attached yet. Ask the guest to retry deposit.');
        return;
      }
      // No awaits before runTx: preserve the tap activation for the wallet.
      const res = await runTx((tx) => {
        if (V2) {
          // The host may already be ready from the deposit transaction. Calling
          // set_ready again on a LOCKED session aborts with EWrongStatus.
          if (!fresh.aReady) {
            setReadyV2(tx, { sessionId: room.sessionId!, sessionVersion });
          }
          const ticket = beginSwapV2(tx, { sessionId: room.sessionId!, sessionVersion });
          for (const [side, refs] of [[0, fresh.offerA], [1, fresh.offerB]] as const) {
            for (const ref of refs) {
              takeV2(tx, {
                sessionId: room.sessionId!,
                sessionVersion,
                ticket,
                side,
                keySeq: BigInt(ref.keySeq),
                type: ref.itemType,
              });
            }
          }
          settleV2(tx, { sessionId: room.sessionId!, sessionVersion, ticket });
          return;
        }
        if (CANONICAL) {
          // The maker has not marked ready yet; do it in the settle PTB.
          buildCanonicalSetReady(tx, {
            sessionId: room.sessionId!,
            sessionSharedVersion: sessionVersion,
            ready: true,
          });
          const ticket = tx.moveCall({
            target: `${SETTLEMENT_PACKAGE_ID}::trade::begin_swap`,
            arguments: [
              tx.sharedObjectRef({ objectId: room.sessionId!, mutable: true, initialSharedVersion: sessionVersion }),
              tx.object(CLOCK_ID),
            ],
          });
          for (const [side, refs] of [[0, fresh.offerA], [1, fresh.offerB]] as const) {
            for (const ref of refs) {
              tx.moveCall({
                target: `${SETTLEMENT_PACKAGE_ID}::trade::take_and_deliver`,
                typeArguments: [normalizeMoveType(ref.itemType)],
                arguments: [
                  tx.sharedObjectRef({ objectId: room.sessionId!, mutable: true, initialSharedVersion: sessionVersion }),
                  ticket,
                  tx.pure.u8(side),
                  tx.pure.u64(ref.keySeq),
                ],
              });
            }
          }
          buildCanonicalSettle(tx, {
            sessionId: room.sessionId!,
            sessionSharedVersion: sessionVersion,
            ticket,
            policySharedVersion: policy!.initialSharedVersion,
            hostEscrowId: escrows.host!,
            guestEscrowId: escrows.guest!,
          });
          return;
        }
        buildSetReady(tx, room.sessionId!);
        buildSettleWithEscrows(
          tx,
          room.sessionId!,
          { maker: fresh.offerA, taker: fresh.offerB },
          escrows.host!,
          escrows.guest!,
          sessionVersion,
          policy!.initialSharedVersion,
        );
      }, CANONICAL ? 'Settling canonical Terminus' : 'Settling Terminus');
      if (soundOn) playSettle();
      done(res.digest);
      if (localMode) {
        if (role) rememberRecentRoom(address, { ...room!, stage: 'done', updatedAt: Date.now() }, role);
        setSettleCardOpen(true);
      }
      await syncSession();
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function cancelAndRefund() {
    if (!room?.sessionId) return;
    try {
      const session = await fetchSession(room.sessionId);
      if (!session) throw new Error('Terminus session not found.');

      if (V2) {
        const version = await fetchSharedVersion(room.sessionId);
        const side = session.initiator === address ? 'a' : session.counterparty === address ? 'b' : null;
        if (!side) throw new Error('You are not a participant in this session.');
        const refs = side === 'a' ? session.offerA : session.offerB;
        const withdrawOwn = (tx: Transaction) => {
          for (const ref of refs) {
            withdrawV2(tx, { sessionId: room.sessionId!, sessionVersion: version, keySeq: BigInt(ref.keySeq), type: ref.itemType });
          }
        };
        if (session.status === 3) throw new Error('This session is already complete.');
        if (session.status === 4) {
          await runTx((tx) => withdrawOwn(tx), 'Withdrawing your items');
          setDeposited(false); setWithdrawn(true); setWithdrawResult(role ? room.items[role] ?? [] : []);
          setTxNote('Items returned to your wallet.');
          return;
        }
        if (session.status === 1) {
          if (Date.now() >= session.deadlineMs) {
            await runTx((tx) => { expireV2(tx, { sessionId: room.sessionId!, sessionVersion: version }); withdrawOwn(tx); }, 'Expiring and withdrawing');
          } else {
            await runTx((tx) => approveCancelV2(tx, { sessionId: room.sessionId!, sessionVersion: version }), 'Approving cancel');
            setTxNote('Cancel requested. The other side can still settle until both approve; after the deadline you can expire and withdraw.');
          }
          await syncSession();
          return;
        }
        if (session.status === 0) {
          if (Date.now() >= session.deadlineMs) {
            await runTx((tx) => { expireV2(tx, { sessionId: room.sessionId!, sessionVersion: version }); withdrawOwn(tx); }, 'Expiring and withdrawing');
          } else {
            await runTx((tx) => { cancelV2(tx, { sessionId: room.sessionId!, sessionVersion: version }); withdrawOwn(tx); }, 'Cancelling and refunding');
          }
          setDeposited(false); setWithdrawn(true); setWithdrawResult(role ? room.items[role] ?? [] : []);
          markCancelled();
          setTxNote('Cancelled and refunded.');
          await syncSession();
          return;
        }
        throw new Error('This session cannot be recovered.');
      }

      // Withdraw-only path: skip escrow discovery entirely. This is the
      // common path after a cancel and should be one RPC + one signature.
      if (session.status === 4 || room.stage === 'cancelled') {
        const returned = role ? room.items[role] ?? [] : [];
        await runTx((tx) => {
          buildRecover(tx, session, address);
        }, 'Returning your items');
        setDeposited(false);
        setWithdrawn(true);
        setWithdrawResult(returned);
        setTxNote('Items returned to your wallet.');
        return;
      }

      // Cancel/expire: one fast escrow read, not the six-attempt indexer retry.
      const escrows = session.feeAmount === 0n
        ? await fetchSessionEscrows(room.sessionId, 1)
        : { host: null, guest: null };
      const sessionVersion = escrows.host ? await fetchSharedVersion(room.sessionId) : '';
      await runTx((tx) => {
        if (CANONICAL) {
          buildCanonicalRecover(tx, session, address, escrows.host!, escrows.guest, sessionVersion);
        } else if (session.feeAmount === 0n && escrows.host) {
          buildRecoverV2(tx, session, address, escrows.host, escrows.guest, sessionVersion);
        } else {
          buildRecover(tx, session, address);
        }
      }, CANONICAL ? 'Cancelling canonical Terminus' : 'Cancelling and refunding');
      setDeposited(false);
      markCancelled();
      const left = await fetchSessionEscrows(room.sessionId, 1);
      setOrphanEscrow(left.guest ?? left.host ?? '');
      setTxNote('Refunded. Your items were returned to your wallet.');
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
    }
  }








  if (localMode && !room) {
    return <LocalPairing status={status} error={error} signing={signing} onHost={() => create('v2', [], 'open', { listed: false, name: 'Local trade' })} onJoin={(code) => join(code)} onSignIn={() => void signIn()} />;
  }

  if (!room) {
    return (
      <main className={`lobby lobby-tab-${lobbyMobileTab}`}>
        <header className="lobby-mobile-hero">
          <h1 className="lobby-mobile-title">FAIR TRADE<br />WINDOW</h1>
        </header>
        <div className="lobby-card otc-hero lobby-square-card">
          <div className="lobby-brand">FAIR TRADE <span>WINDOW</span></div>
          <div className="lobby-square-grabber" aria-hidden="true" />
          {windowHandoff && (
            <div className="intent-handoff-banner" role="status">
              <div><span className="eyebrow">OFFER TERMS · FOR REFERENCE</span><strong>{windowHandoff.give} → {windowHandoff.want}</strong><small>{windowHandoff.pair} · {windowHandoff.rate} · {windowHandoff.age} · Build the same basket and sign a Trade Window to settle.</small></div>
              <button className="btn ghost small" onClick={() => { sessionStorage.removeItem('ftw-window-handoff'); setWindowHandoff(null); }}>Dismiss</button>
            </div>
          )}
          <div className="lobby-mobile-tabs" role="group" aria-label={t('lobby.newTrade')}>
            <button type="button" className={lobbyMobileTab === 'create' ? 'on' : ''} aria-pressed={lobbyMobileTab === 'create'} onClick={() => setLobbyMobileTab('create')}>
              {t('lobby.createTab')}
            </button>
            <button type="button" className={lobbyMobileTab === 'join' ? 'on' : ''} aria-pressed={lobbyMobileTab === 'join'} onClick={() => setLobbyMobileTab('join')}>
              {t('lobby.join')}
            </button>
          </div>
          <div className="lobby-square-grid">
            <button
              className="btn ghost lobby-recover lobby-square-recover"
              onClick={() => { setShowRecentRooms(false); setRecoverOpen(true); }}
              data-testid="recover-open"
            >
              {t('lobby.recoverSession')}
            </button>
            <button
              className="btn ghost lobby-previous lobby-square-previous"
              aria-expanded={showRecentRooms}
              aria-controls={showRecentRooms ? 'previous-rooms' : undefined}
              onClick={() => setShowRecentRooms((value) => !value)}
            >
              {t('lobby.previousRooms')}{recentRooms.length ? ` (${recentRooms.length})` : ''}
            </button>
            <div className="lobby-square-center">
              <button className="lobby-create lobby-square-create" data-testid="create-room" onClick={createRoom} disabled={status !== 'ready'}>
                {t('lobby.createTrade')}
              </button>
              <button
                type="button"
                className="lobby-create lobby-square-create lobby-mobile-action"
                data-testid="lobby-mobile-action"
                onClick={() => { if (lobbyMobileTab === 'create') createRoom(); else join(joinCode); }}
                disabled={status !== 'ready' || (lobbyMobileTab === 'join' && !joinCode.trim())}
              >
                {lobbyMobileTab === 'create' ? t('lobby.createTrade') : t('lobby.joinRoom')}
              </button>
              {status === 'connecting' && <p className="hint">Connecting to room server…</p>}
              {status === 'authing' && (
                <div className="room-signin">
                  <button className="btn primary" onClick={signIn} disabled={signing}>
                    {signing ? t('lobby.openingWallet') : t('lobby.signIn')}
                  </button>
                  <span className="hint">{t('lobby.signatureNote')}</span>
                </div>
              )}
              {status === 'error' && (
                <>
                  <p className="hint">Room server disconnected at {wsUrl}.</p>
                  <button className="btn secondary small" onClick={reconnect}>
                    Reconnect
                  </button>
                </>
              )}
              {(error || localError) && <div className="error">{error || localError}</div>}
            </div>
            <div className="lobby-square-join">
              <label className="lobby-square-legend" htmlFor="lobby-room-code">{t('lobby.joinARoom')}</label>
              <div className="lobby-square-join-row">
                <input
                  id="lobby-room-code"
                  className="input mono"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12))}
                  placeholder={t('lobby.roomCodePlaceholder')}
                  autoComplete="off"
                  maxLength={12}
                />
                <button
                  className="lobby-join btn secondary"
                  data-testid="join-room"
                  onClick={() => join(joinCode)}
                  disabled={status !== 'ready' || !joinCode.trim()}
                >
                  {t('lobby.join')}
                </button>
              </div>
            </div>
            <div className="lobby-square-lookup">
              <ReputationLookup compact />
            </div>
          </div>
          {showRecentRooms && (
            <div className="recent-rooms" id="previous-rooms">
              <div className="recent-rooms-head">
                <h3>Previous rooms</h3>
                <span className="hint">{recentRooms.length} room{recentRooms.length === 1 ? '' : 's'}</span>
                <button type="button" className="recent-rooms-collapse" onClick={() => setShowRecentRooms(false)}>Collapse</button>
              </div>
              {recentRooms.length === 0 && (
                <p className="hint">No previous rooms for this wallet yet.</p>
              )}
              {recentRooms.map((recent) => {
                const escrowed = Boolean(recent.sessionId) && recent.stage !== 'done' && recent.stage !== 'cancelled';
                return (
                  <button
                    key={recent.id}
                    type="button"
                    className={`recent-room${escrowed ? ' escrowed' : ''}`}
                    onClick={() => {
                      setJoinCode(recent.id);
                      join(recent.id);
                    }}
                    disabled={status !== 'ready'}
                    aria-label={`Rejoin room ${recent.id} · ${recentStageLabel(recent.stage)}`}
                  >
                    <span className="recent-room-main">
                      <span className="recent-room-code mono">{recent.id}</span>
                      <span className="recent-room-stage">
                        {recentStageLabel(recent.stage)}
                        {escrowed ? ' · escrow open' : ''}
                      </span>
                    </span>
                    <span className="recent-room-meta">
                      {recent.role === 'maker' ? 'maker' : 'guest'}
                      {recent.itemCount ? ` · ${recent.itemCount} item${recent.itemCount === 1 ? '' : 's'}` : ''}
                    </span>
                    <span className="recent-room-action" aria-hidden="true">›</span>
                  </button>
                );
              })}
            </div>
          )}
          <a className="btn secondary local-mode-button lobby-square-local" href="/local">Local mode</a>
          {recoverOpen && <RecoverSession address={address} onClose={() => setRecoverOpen(false)} />}

        </div>
      </main>
    );
  }

  // Before a session exists the room owns the stage (lobby/confirm/agreed).
  // Once Terminus exists, its status is authoritative: a peer can send any room
  // message, but it cannot fake a completed or cancelled session.
  const chainStage: Room['stage'] | null = session
    ? session.status === 3
      ? 'done'
      : session.status === 4
        ? 'cancelled'
        : session.status === 1 || session.bReady
          ? 'takerReady'
          : 'session'
    : null;
  const roomStage = room.stage;
  const stage: Room['stage'] = !room.sessionId
    ? roomStage
    : chainStage ?? roomStage;
  const canSettleOnDeposit = Boolean(
    V2 &&
    depositPrep?.fresh &&
    (role === 'maker' ? depositPrep.fresh.bReady : depositPrep.fresh.aReady)
  );

  const mineRef = valueBasket(localItems, tape ?? []);
  const theirsRef = valueBasket(theirItems, tape ?? []);
  const refUsdc = (value: bigint) =>
    (Number(value) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 2 });
  const feeUsdc = (value: bigint) =>
    (Number(value) / 1e6).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const feeCash = (items: TradeItem[]) =>
    items.reduce((sum, item) => {
      if (!item.coin || !/usdc/i.test(item.name)) return sum;
      try { return sum + BigInt(item.coin.amount); } catch { return sum; }
    }, 0n);
  const feeItems = (items: TradeItem[]) => items.filter((item) => !item.coin).length;
  async function refundOrphanEscrow() {
    if (!room || !orphanEscrow) return;
    try {
      await runTx((tx) => buildRefundEscrow(tx, orphanEscrow), 'Refunding fee escrow');
      setOrphanEscrow('');
      setTxNote('Fee escrow returned to its payer.');
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
    }
  }

  const feeKeyFor = (a: TradeItem[], b: TradeItem[]) => {
    const all = [...a, ...b];
    if (all.some((item) => item.type?.includes('::slab::Slab<'))) return 'slab';
    if (all.some((item) => /suins/i.test(item.type ?? ''))) return 'sns';
    // Canonical derives the fee key from any deposited cash, not only USDC.
    if (all.some((item) => item.coin)) return 'default';
    return 'barter';
  };
  const feeForSide = (items: TradeItem[]) => {
    if (!feePolicy) return null;
    const key = feeKeyFor(localItems, theirItems);
    return quoteFee(ruleFor(feePolicy, key), feeCash(items), feeItems(items));
  };
  const feeForTotal = () => {
    if (!feePolicy) return null;
    const key = feeKeyFor(localItems, theirItems);
    return quoteFee(
      ruleFor(feePolicy, key),
      feeCash([...localItems, ...theirItems]),
      feeItems([...localItems, ...theirItems]),
    );
  };
  function createRoom() {
    setAccessError('');
    const list = allowlistInput
      .split(/[,\s]+/)
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    const access = 'open';
    if (rfq.enabled) {
      if (access === 'open') {
        setAccessError('RFQ rooms must be invite-only.');
        return;
      }
      if (!/^0x[0-9a-f]{1,64}$/i.test(rfq.assetId)) {
        setAccessError('RFQ asset must be a Sui object ID.');
        return;
      }
      if (!/^[1-9][0-9]*$/.test(rfq.quantity)) {
        setAccessError('RFQ quantity must be a positive whole number.');
        return;
      }
      if (!/^(0|[1-9][0-9]*)(\.[0-9]{1,6})?$/.test(rfq.priceUsdc) || Number(rfq.priceUsdc) <= 0) {
        setAccessError('RFQ price must be a positive USDC amount.');
        return;
      }
      const settlementDate = new Date(rfq.settlementDate).getTime();
      if (!Number.isFinite(settlementDate) || settlementDate <= Date.now()) {
        setAccessError('RFQ settlement date must be in the future.');
        return;
      }
      if (rfq.issuer && !/^0x[0-9a-f]{1,64}$/i.test(rfq.issuer)) {
        setAccessError('RFQ issuer must be a Sui address.');
        return;
      }
    }
    if (access === 'open') {
      create('v2', [], 'open', { autoSettle });
      return;
    }
    if (access === 'allowlist' && list.length === 0) {
      setAccessError('Add at least one wallet address for an invite-only room.');
      return;
    }
    if (list.length > 20) {
      setAccessError('Invite lists are limited to 20 wallets.');
      return;
    }
    if (list.some((value) => !/^0x[0-9a-f]{1,64}$/i.test(value) && !/^[a-z0-9][a-z0-9-]*\.sui$/i.test(value))) {
      setAccessError('Every invite must be a Sui address or name.sui.');
      return;
    }
    const meta: Parameters<typeof create>[3] = { autoSettle };
    if (rfq.enabled) {
      meta.rfq = {
        side: rfq.side,
        assetId: rfq.assetId.toLowerCase(),
        quantity: rfq.quantity,
        priceUsdc: rfq.priceUsdc,
        settlementDate: new Date(rfq.settlementDate).getTime(),
        ...(rfq.issuer ? { issuer: rfq.issuer.toLowerCase() } : {}),
        ...(rfq.note.trim() ? { note: rfq.note.trim() } : {}),
      };
    }
    create('v2', list, access, meta);
  }

  function saveInvites() {
    setAccessError('');
    const list = accessDraft
      .split(/[,\s]+/)
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    if (list.length > 20) {
      setAccessError('Invite lists are limited to 20 wallets.');
      return;
    }
    if (list.some((value) => !/^0x[0-9a-f]{1,64}$/i.test(value) && !/^[a-z0-9][a-z0-9-]*\.sui$/i.test(value))) {
      setAccessError('Every invite must be a Sui address or name.sui.');
      return;
    }
    setAllowlist(list);
    setAccessEditor(false);
  }

  const openInventory = () => {
    if (tokensHidden) setTokensHidden(false);
    try { localStorage.setItem('ftw-ag:hide-tokens', '0'); } catch {}
    if (window.matchMedia('(max-width: 600px)').matches) {
      setItemSheetOpen(true);
      return;
    }
    const target = document.getElementById('trade-inventory');
    if (!target) return;
    const rect = target.getBoundingClientRect();
    // Do not keep yanking the page while the inventory is already on screen.
    if (rect.top < window.innerHeight && rect.bottom > 0) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const openCetusAdvanced = () => {
    if (tokensHidden) setTokensHidden(false);
    try { localStorage.setItem('ftw-ag:hide-tokens', '0'); } catch {}
    setAdvancedOpen(true);
    if (window.matchMedia('(max-width: 600px)').matches) {
      setItemSheetOpen(true);
      window.setTimeout(() => {
        document.querySelector('.mobile-item-sheet details.cetus-leg')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
      return;
    }
    window.setTimeout(() => {
      document.querySelector('.trade-inventory details.cetus-leg')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 30);
  };

  async function shareRoomLink() {
    const url = window.location.href;
    if (navigator.share) {
      await navigator.share({ title: 'Trade on FTW.AG', text: room?.id ? `Join room ${room.id} on FTW.AG.` : 'Join this trade on FTW.AG.', url }).catch(() => {});
      return;
    }
    await copyText(url).catch(() => {});
    setTxNote('Room link copied.');
  }

  const roomActions = (
    <div className="inventory-room-actions">
      <div className="mobile-inventory-brand">FAIR TRADE <span>WINDOW</span></div>
      <div className="inventory-room-code">
        <span>{t('room.roomCode')}</span>
        <button
          type="button"
          className="mono"
          title="Click to copy room code"
          aria-label={`Room code ${room.id}. Click to copy.`}
          onClick={() => copyText(room.id).then(() => setTxNote('Room code copied.')).catch(() => {})}
        >
          {room.id}
        </button>
      </div>
      <button type="button" className="btn ghost" onClick={() => setPriceCheckOpen(true)}>{t('room.priceCheck')}</button>
      <button type="button" className="btn ghost room-notify" onClick={toggleSound} aria-label={soundOn ? 'Mute sound effects' : 'Unmute sound effects'} title={soundOn ? 'Sound effects on' : 'Sound effects off'}>
        <BellIcon muted={!soundOn} />
      </button>
      <button type="button" className="btn ghost" onClick={() => void shareRoomLink()}>Share link</button>
      <button type="button" className="btn ghost" onClick={() => setSnapshotOpen(true)}>Snapshot</button>
      <button type="button" className="btn ghost inventory-leave" onClick={leaveRoom}>Leave room</button>
    </div>
  );

  const inventorySection = (
    <section className="inventory trade-inventory" id="trade-inventory">
      <div className="inventory-head">
        <h2>{t('room.yourInventory')}</h2>
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <button
            type="button"
            className={`btn ghost small open-market-toggle${showUnverified ? ' on' : ''}`}
            aria-pressed={showUnverified}
            onClick={() => setShowUnverified((value) => !value)}
          >
            {showUnverified ? t('room.showingUnverified') : t('room.verifiedOnly')}
          </button>
          <span className="hint">
            {itemCount(localItems)}/{MAX_ITEMS} items + {tokenCount(localItems) ? '1 token' : 'no token'}
          </span>
        </div>
      </div>
      <p className="hint">
        {stage === 'lobby'
          ? t('room.tapAdd')
          : t('room.offerLocked')}
      </p>
      <ItemGrid
        key={`desktop-${inventoryVersion}`}
        address={address}
        selectedIds={itemObjectIds(localItems)}
        max={MAX_ITEMS}
        disabled={stage !== 'lobby'}
        onToggle={toggleItem}
        onPreview={setPreview}
        permissionless={showUnverified}
      />
      <KioskInventoryPanel address={address} onChanged={() => setInventoryVersion((value) => value + 1)} />
      <TokenLines
        tokens={tokenOptions}
        selectedType={localItems.find((item) => item.coin)?.type.match(/Coin<(.+)>/)?.[1] ?? ''}
        onAdd={addTokenOption}
        hidden={tokensHidden}
        onToggle={toggleTokens}
      />
      <CetusFundedTokenLeg
        disabled={stage !== 'lobby' || Boolean(busy)}
        v2={V2}
        hasToken={localItems.some((item) => item.coin)}
        open={advancedOpen}
        onOpenChange={setAdvancedOpen}
        onAdd={addCetusFundedToken}
      />
      {roomActions}
    </section>
  );

  return (
    <main className={`trade-page classic-layout${localMode ? ' local-mode' : ''}`}>
      {windowHandoff && (
        <div className="intent-handoff-banner" role="status">
          <div><span className="eyebrow">OFFER TERMS · FOR REFERENCE</span><strong>{windowHandoff.give} → {windowHandoff.want}</strong><small>{windowHandoff.pair} · {windowHandoff.rate} · {windowHandoff.age} · Build the same basket and sign a Trade Window to settle.</small></div>
          <button className="btn ghost small" onClick={() => { sessionStorage.removeItem('ftw-window-handoff'); setWindowHandoff(null); }}>Dismiss</button>
        </div>
      )}
      {cashFlash && (
        <div className={`cash-flash ${cashFlash.action}`}>
          <strong>
            {cashFlash.side === role ? 'You' : role === 'maker' ? 'Guest' : 'Host'}
          </strong>{' '}
          {cashFlash.action === 'added' ? 'added' : cashFlash.action === 'removed' ? 'removed' : 'changed'}{' '}
          <span>{cashFlash.label}</span>
        </div>
      )}


      {joinNotice && (
        <div className={`join-banner${joinNotice.away ? ' away' : ''}`} role="status" aria-live="polite">
          <span className="join-badge" aria-hidden="true"><StarIcon /></span>
          <div className="join-copy">
            <strong>{joinNotice.away ? 'Your guest joined while you were away' : 'Guest is here'}</strong>
            <span className="hint">
              <span className="mono">{shortAddress(joinNotice.address)}</span> · build the offer and let them respond.
            </span>
          </div>
          <button className="btn ghost small" onClick={() => setJoinNotice(null)}>
            Dismiss
          </button>
        </div>
      )}


      {!onNetwork && (
        <div className="error">Switch your Sui wallet to {SUI_NETWORK_LABEL} before trading.</div>
      )}
      {!verified && (
        <div className="note-box">
          Room identity is unverified. On-chain settlement still
          requires your wallet’s signature.
        </div>
      )}
      {(error || localError) && (
        <div className="error" onClick={() => { clearError(); setLocalError(''); }}>
          {friendlyError(error || localError)}
        </div>
      )}

      {stage === 'done' ? (
        <section className="complete">
          <div className="complete-check">✓</div>
          <h2>Trade complete</h2>
          <p className="lede">Every item was delivered atomically. Terminus is settled.</p>
          <div className="receipt">
            <div>
              <div className="hint">Protocol fee (USDC)</div>
              <strong>{V2 ? (feeForTotal() != null ? `${feeUsdc(role === 'maker' ? feeForTotal()! : 0n)} (${role === 'maker' ? 'maker pays' : 'guest pays nothing'})` : '—') : (feeForSide(localItems) != null ? feeUsdc(feeForSide(localItems)!) : '—')}</strong>
            </div>
            <div>
              <div className="hint">You gave</div>
              {localItems.length === 0 && <div className="hint">—</div>}
              {localItems.map((item) => (
                <button key={item.objectId} className="receipt-item" onClick={() => setPreview(item)}>
                  {item.name}
                  {item.bundle ? <span className="bundle-tag">bundle {item.bundle}</span> : null}
                </button>
              ))}
            </div>
            <div>
              <div className="hint">You received</div>
              {theirItems.length === 0 && <div className="hint">—</div>}
              {theirItems.map((item) => (
                <button key={item.objectId} className="receipt-item" onClick={() => setPreview(item)}>
                  {item.name}
                  {item.bundle ? <span className="bundle-tag">bundle {item.bundle}</span> : null}
                </button>
              ))}
            </div>
          </div>
          <div className="receipt-meta">
            <div>
              <span className="hint">Terminus</span>{' '}
              {sessionId ? (
                <a className="mono" href={EXPLORER_OBJECT(sessionId)} target="_blank" rel="noreferrer">
                  {shortAddress(sessionId)}
                </a>
              ) : (
                '—'
              )}
            </div>
            <div>
              <span className="hint">Settlement tx</span>{' '}
              {room.settleDigest ? (
                <a className="mono" href={EXPLORER_TX(room.settleDigest)} target="_blank" rel="noreferrer">
                  {shortAddress(room.settleDigest)}
                </a>
              ) : (
                <span className="hint">waiting for the maker’s digest…</span>
              )}
            </div>
            <div>
              <span className="hint">Counterparty</span>{' '}
              <AddressChip address={room[otherRole] as string} />
            </div>
            <div>
              <span className="hint">Completed</span>{' '}
              <span>{new Date(room.updatedAt).toLocaleString()}</span>
            </div>
          </div>
          <div className="row" style={{ justifyContent: 'center' }}>
            <button className="btn secondary" onClick={() => setSettleCardOpen(true)}>
              Share settlement card
            </button>
            <button className="btn primary" onClick={newTrade} disabled={busy}>
              Start another trade
            </button>
            <button className="btn secondary" onClick={leaveRoom}>
              Back to home
            </button>
            <button className="btn ghost" onClick={copyReceipt}>
              Copy receipt
            </button>
            {sessionId && (
              <a className="btn ghost" href={EXPLORER_OBJECT(sessionId)} target="_blank" rel="noreferrer">
                View Terminus
              </a>
            )}
          </div>
          {txNote && <p className="hint">{txNote}</p>}
        </section>
      ) : (
      <section className="trade-window">
        {!localMode && (!online || status !== 'ready') && (
          <div className={`room-connection-banner${status === 'error' ? ' is-error' : ''}`} role={status === 'error' ? 'alert' : 'status'} aria-live="polite">
            {!online ? 'You are offline. Nothing will send until the connection returns.' : status === 'error' ? (
              <>Room connection lost. <button type="button" className="btn secondary small" onClick={reconnect}>Reconnect</button></>
            ) : 'Reconnecting to the room…'}
          </div>
        )}

        {localMode && (
          <header className="local-swap-head">
            <span className="local-swap-brand">FTW.AG <small>LOCAL TRADE</small></span>
            <span className="local-swap-with">with <b>{shortAddress(room[otherRole] ?? '')}</b></span>
            <button type="button" className="local-swap-end" onClick={leaveRoom}>End</button>
          </header>
        )}

        <div className="room-topbar">
          <div className="room-topbar-leave-row">
            <div className="room-topbar-tools">
              <button
                type="button"
                className="room-topbar-code"
                title="Click to copy room code"
                onClick={() => copyText(room.id).then(() => setTxNote('Room code copied.')).catch(() => {})}
              >
                <span>{t('room.roomCode')}</span>
                <strong className="mono">{room.id}</strong>
              </button>
              <button type="button" className="btn ghost small" onClick={() => setPriceCheckOpen(true)}>{t('room.priceCheck')}</button>
              <button type="button" className="btn ghost small" onClick={() => void shareRoomLink()}>{t('room.shareLink')}</button>
              <button type="button" className="btn ghost small" onClick={() => setSnapshotOpen(true)}>{t('room.snapshot')}</button>
              <button
                type="button"
                className="btn ghost small room-topbar-sound"
                onClick={toggleSound}
                aria-label={soundOn ? 'Mute sound effects' : 'Unmute sound effects'}
                title={soundOn ? 'Sound effects on' : 'Sound effects off'}
              >
                <BellIcon muted={!soundOn} />
              </button>
            </div>
            <button type="button" className="btn secondary small room-topbar-leave" onClick={leaveRoom}>
              ← {t('room.leave')}
            </button>
          </div>
          <ParticipantsBar room={room} role={role} reputations={reputations} joinNotice={Boolean(joinNotice)} />

          {room.sessionId && (stage === 'session' || stage === 'takerReady') && (
            <ReadyStrip hostReady={Boolean(session?.aReady)} guestReady={Boolean(session?.bReady)} youReady={myReady} />
          )}
          <RoomStatusLine
            stage={stage}
            deadlineMs={room.deadlineMs}
            locked={session?.status === 1}
            withdrawn={withdrawn}
          />

          {room.access === 'allowlist' ? (
            <div className="room-access">
              <div className="room-access-badge">
                <span>Invite-only</span>
                <span className="hint">{(room.allowlistCount ?? 0)} approved wallet{(room.allowlistCount ?? 0) === 1 ? '' : 's'}</span>
              </div>
              {accessEditor && role === 'maker' && stage === 'lobby' && (
                <div className="invite-editor">
                  <input
                    className="input mono"
                    value={accessDraft}
                    onChange={(event) => setAccessDraft(event.target.value)}
                    placeholder="0xwallet or name.sui, …"
                    aria-label="Edit approved wallets"
                  />
                  <button type="button" className="btn secondary small" onClick={saveInvites}>Save invites</button>
                </div>
              )}
            </div>
          ) : null}
        </div>

        {stage === 'confirm' && (
          <div className="trade-title-row">
            <div className="trade-title">{t('room.areYouSure')}</div>
          </div>
        )}
        <div className="trade-sub">
          {stage === 'confirm' && 'This is the final offer. Both sides must accept.'}
          {stage === 'agreed' && 'Both accepted. The host signs Terminus.'}
          {stage === 'session' && 'Terminus live. Deposit your items and mark ready.'}
          {stage === 'takerReady' && 'Both ready. The second deposit can settle; the host fallback is available.'}
        </div>

        <div className="mobile-room-status">
          <div className="mobile-inventory-brand mobile-room-brand">FAIR TRADE <span>WINDOW</span></div>
          <span className="mobile-party"><i className={room.taker ? 'on' : 'off'} /> {t('room.host')}</span>
          <span className="mobile-party"><i className={room.taker ? 'on' : 'off'} /> {t('room.guest')}</span>
          <button
            type="button"
            className="mobile-room-code mono"
            title={room.id}
            aria-label={`Copy room code ${room.id}`}
            onClick={() => copyText(room.id).then(() => setTxNote('Room code copied.')).catch(() => {})}
          >
            {room.id}
          </button>
        </div>

        {room.taker && room[otherRole] && (
          <div className="mobile-room-peer">
            <span className="participant-role">{otherRole === 'maker' ? t('room.host') : t('room.guest')}</span>
            <AddressChip address={room[otherRole] as string} />
          </div>
        )}

        <div className="mobile-room-tools">
          <button type="button" onClick={() => setPriceCheckOpen(true)}>{t('room.priceCheck')}</button>
          <button type="button" onClick={() => void shareRoomLink()}>{t('room.shareLink')}</button>
          <button type="button" onClick={() => setSnapshotOpen(true)}>{t('room.snapshot')}</button>
          <button
            type="button"
            className="mobile-room-sound"
            onClick={toggleSound}
            aria-label={soundOn ? 'Mute sound effects' : 'Unmute sound effects'}
            aria-pressed={soundOn}
            title={soundOn ? 'Sound effects on' : 'Sound effects off'}
          >
            <BellIcon muted={!soundOn} size={12} /> {soundOn ? 'Sound on' : 'Sound off'}
          </button>
          <button type="button" onClick={leaveRoom}>{t('room.leave')}</button>
        </div>

        <div className="sides">
          <TradeOfferPanel
            title="Your offer"
            accepted={ownAccepted}
            total={mineRef.priced ? `${mineRef.coverage === 'full' ? '' : '~'}${refUsdc(mineRef.total)} USDC` : '—'}
            unpriced={mineRef.unpriced}
            items={localItems}
            editable={stage === 'lobby'}
            maxItems={MAX_ITEMS}
            onRemove={stage === 'lobby' ? (item) => toggleItem(item as OwnedItem) : undefined}
            onPreview={setPreview}
            onAdd={stage === 'lobby' ? openInventory : undefined}
            tokenOnAdd={openInventory}
            tokenOnAdvanced={openCetusAdvanced}
            tokenOnRemove={removeToken}
            tokenOnQuickAdjust={adjustCash}
            tokenFlash={cashFlash?.side === role ? cashFlash.action : undefined}
          />
          <div className="vs">⇄</div>
          <TradeOfferPanel
            title="Their offer"
            accepted={otherAccepted}
            total={theirsRef.priced ? `${theirsRef.coverage === 'full' ? '' : '~'}${refUsdc(theirsRef.total)} USDC` : '—'}
            unpriced={theirsRef.unpriced}
            items={theirItems}
            editable={false}
            maxItems={MAX_ITEMS}
            onPreview={setPreview}
            tokenFlash={cashFlash?.side !== role ? cashFlash?.action : undefined}
          />
        </div>

        {basketWarning && (
          <div className="error">
            {basketWarning} Do not deposit, mark ready, or settle — nothing has been signed.
          </div>
        )}
        {agentBlock && <div className="error">Agent policy: {agentBlock} Settlement is blocked.</div>}

        {['confirm', 'agreed', 'session', 'takerReady'].includes(stage) && (
          <TradeTermsCard
            localItems={localItems}
            theirItems={theirItems}
            youFee={V2 ? (feeForTotal() != null ? `${feeUsdc(role === 'maker' ? feeForTotal()! : 0n)} USDC` : null) : (feeForSide(localItems) != null ? `${feeUsdc(feeForSide(localItems)!)} USDC` : null)}
            themFee={V2 ? (feeForTotal() != null ? `${feeUsdc(role === 'maker' ? 0n : feeForTotal()!)} USDC` : null) : (feeForSide(theirItems) != null ? `${feeUsdc(feeForSide(theirItems)!)} USDC` : null)}
            youGuide={mineRef.priced ? `~${refUsdc(mineRef.total)}` : null}
            themGuide={theirsRef.priced ? `~${refUsdc(theirsRef.total)}` : null}
            onShowFee={() => setShowFeeGuide(true)}
          />
        )}

        <TradeActions
          stage={stage}
          role={role}
          room={room}
          myItemCount={localItems.length}
          session={session}
          v2={V2}
          openPrepHostFee={openPrep ? openPrep.hostFee : null}
          hasDepositPrep={Boolean(depositPrep)}
          hasSettlePrep={Boolean(settlePrep)}
          canSettleOnDeposit={canSettleOnDeposit}
          depositedNow={depositedNow}
          theirDeposited={theirDeposited}
          myReady={myReady}
          theirReady={theirReady}
          busy={busy}
          agentBlock={agentBlock}
          basketWarning={basketWarning}
          withdrawn={withdrawn}
          withdrawResult={withdrawResult}
          orphanEscrow={orphanEscrow}
          onAccept={accept}
          onConfirm={confirm}
          onDecline={decline}
          onStartSession={startSession}
          onDeposit={depositAndReady}
          onMarkReady={markReady}
          onSettle={settleTrade}
          onCancelAndRefund={cancelAndRefund}
          onNewTrade={newTrade}
          onLeave={leaveRoom}
          onViewInventory={onViewInventory}
          onRefundOrphanEscrow={refundOrphanEscrow}
        />

        {txNote && <p className="hint mono">{txNote}</p>}
        {sessionId && <p className="hint mono">Terminus {shortAddress(sessionId)}</p>}
      </section>
      )}

      {itemSheetOpen && (
        <div className={`mobile-sheet-backdrop${localMode ? ' local-inventory-backdrop' : ''}`} onClick={() => setItemSheetOpen(false)}>
          <div className={`mobile-item-sheet${localMode ? ' local-inventory' : ''}`} onClick={(event) => event.stopPropagation()}>
            <header>
              <div>
                <p className="eyebrow">{t('room.yourInventory')}</p>
                <h2>{t('room.yourInventory')}</h2>
              </div>
              <button className="btn ghost small" onClick={() => setItemSheetOpen(false)}> {t('room.done')}</button>
            </header>
            <p className="hint">{itemCount(localItems)}/{MAX_ITEMS} items + {tokenCount(localItems) ? '1 token' : 'no token'} · tap to add or remove</p>
            <button
              type="button"
              className={`btn ghost small open-market-toggle${showUnverified ? ' on' : ''}`}
              aria-pressed={showUnverified}
              onClick={() => setShowUnverified((value) => !value)}
            >
              {showUnverified ? t('room.showingUnverified') : t('room.verifiedOnly')}
            </button>
            <ItemGrid
              key={`mobile-${inventoryVersion}`}
              address={address}
              selectedIds={itemObjectIds(localItems)}
              max={MAX_ITEMS}
              disabled={stage !== 'lobby'}
              onToggle={toggleItem}
              onPreview={setPreview}
              permissionless={showUnverified}
            />
            <KioskInventoryPanel address={address} onChanged={() => setInventoryVersion((value) => value + 1)} />
            <TokenLines
              tokens={tokenOptions}
              selectedType={localItems.find((item) => item.coin)?.type.match(/Coin<(.+)>/)?.[1] ?? ''}
              onAdd={addTokenOption}
              hidden={tokensHidden}
              onToggle={toggleTokens}
            />
            <CetusFundedTokenLeg
              disabled={stage !== 'lobby' || Boolean(busy)}
              v2={V2}
              hasToken={localItems.some((item) => item.coin)}
              open={advancedOpen}
              onOpenChange={setAdvancedOpen}
              onAdd={addCetusFundedToken}
            />
            {roomActions}
          </div>
        </div>
      )}

      {preview && <ItemPreview item={preview} onClose={() => setPreview(null)} />}
      <FeeGuide open={showFeeGuide} onClose={() => setShowFeeGuide(false)} policy={feePolicy} />



      <StageTracker room={room} role={role} />

      {stage !== 'done' && inventorySection}

      {priceCheckOpen && (
        <TradePriceCheck
          mine={localItems}
          theirs={theirItems}
          tape={tape}
          onClose={() => setPriceCheckOpen(false)}
          onOpenItem={(item) => setPriceItem(item)}
        />
      )}

      {priceItem && (() => {
        const price = summarizeItemPrice(priceItem, tape);
        return price ? (
          <PriceSheet
            item={priceItem}
            price={price}
            updatedAt={tapeAt}
            onClose={() => setPriceItem(null)}
          />
        ) : null;
      })()}

      {recoverOpen && <RecoverSession address={address} onClose={() => setRecoverOpen(false)} />}

      {snapshotOpen && room && (
        <TradeSnapshot gave={localItems} received={theirItems} roomId={room.id} onClose={() => setSnapshotOpen(false)} />
      )}
      {localMode && room && (
        <div className="local-swap-screen">
          {(!online || status !== 'ready') && (
            <div className={`room-connection-banner local-connection-banner${status === 'error' ? ' is-error' : ''}`} role={status === 'error' ? 'alert' : 'status'} aria-live="polite">
              {!online ? 'You are offline. Nothing will send until the connection returns.' : status === 'error' ? (
                <>Room connection lost. <button type="button" className="btn secondary small" onClick={reconnect}>Reconnect</button></>
              ) : 'Reconnecting to the room…'}
            </div>
          )}
          <header className="local-swap-top">
            <span className="local-swap-wordmark">FTW<span>.AG</span></span>
            <span className="local-swap-mode">LOCAL TRADE</span>
            <button type="button" className="local-swap-end" onClick={leaveRoom}>End</button>
          </header>
          <div className="local-swap-peer">Trading with <b>{shortAddress(room[otherRole] ?? '')}</b></div>

          <section className="local-swap-hero">
            <div className="local-swap-label">THEIR OFFER</div>
            <LocalOfferGrid items={theirItems} onPreview={setPreview} />
          </section>

          <section className="local-swap-you">
            <div className="local-swap-you-head"><span>YOU OFFER</span><button type="button" className="local-swap-room-code mono" title="Copy room code" onClick={() => copyText(room.id).then(() => { setLocalCodeCopied(true); window.setTimeout(() => setLocalCodeCopied(false), 1400); }).catch(() => {})}>{localCodeCopied ? 'Copied' : room.id}</button></div>
            <div className="local-swap-tray">
              {localItems.map((item, index) => (
                <div className="local-swap-thumb-wrap" key={`${item.objectId}-${item.type}-${index}`}>
                  <button type="button" className="local-swap-thumb" onClick={() => setPreview(item)}>
                    {item.image ? <img src={safeImageUrl(item.image)} alt="" /> : item.coin ? <TokenIcon symbol={(item.name.split(' ').pop() || '').toUpperCase()} /> : <span>{item.name.slice(0, 2)}</span>}
                    <small>{item.name}</small>
                  </button>
                  {stage === 'lobby' && (
                    <button type="button" className="local-swap-remove" aria-label={`Remove ${item.name}`} title={`Remove ${item.name}`} onClick={() => removeOfferItem(item)}>×</button>
                  )}
                </div>
              ))}
              <button type="button" className={`local-swap-empty${localItems.length ? ' has-items' : ''}`} onClick={openInventory}>+ Add</button>
            </div>
          </section>

          <div className="local-swap-actions">
            <TradeActions
              stage={stage}
              role={role}
              room={room}
              myItemCount={localItems.length}
              session={session}
              v2={V2}
              openPrepHostFee={openPrep ? openPrep.hostFee : null}
              hasDepositPrep={Boolean(depositPrep)}
              hasSettlePrep={Boolean(settlePrep)}
              canSettleOnDeposit={canSettleOnDeposit}
              depositedNow={depositedNow}
              theirDeposited={theirDeposited}
              myReady={myReady}
              theirReady={theirReady}
              busy={busy}
              agentBlock={agentBlock}
              basketWarning={basketWarning}
              withdrawn={withdrawn}
              withdrawResult={withdrawResult}
              orphanEscrow={orphanEscrow}
              onAccept={accept}
              onConfirm={confirm}
              onDecline={decline}
              onStartSession={startSession}
              onDeposit={depositAndReady}
              onMarkReady={markReady}
              onSettle={settleTrade}
              onCancelAndRefund={cancelAndRefund}
              onNewTrade={newTrade}
              onLeave={leaveRoom}
              onViewInventory={onViewInventory}
              onRefundOrphanEscrow={refundOrphanEscrow}
            />
          </div>
        </div>
      )}


      {settleCardOpen && (
        <SettlementCard
          address={address}
          gave={localItems}
          received={theirItems}
          counterparty={room[otherRole] ?? ''}
          sessionId={sessionId}
          txDigest={room.settleDigest ?? undefined}
          receiptBase={(import.meta as any).env?.VITE_RECEIPT_BASE || wsUrl.replace(/^ws/, 'http')}
          roomId={room.id}
          onClose={() => setSettleCardOpen(false)}
        />
      )}
    </main>
  );
}
