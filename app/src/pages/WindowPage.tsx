import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IS_MAINNET } from '../config';
import { useWallet } from '../lib/wallet';
import { intentMessage, signatureDomain } from '../lib/agentCanonical';
import { buildWindowIntent } from '../lib/windowIntent';
import { safeImageUrl } from '../lib/safeUrl';
import EnokiLogin from '../components/EnokiLogin';
import { useI18n } from '../lib/i18n';
import { isEnokiWallet } from '@mysten/enoki';
import { walletBrandClass } from '../lib/walletBrand';
import OfferShareCard from '../components/OfferShareCard';
import { suiClient } from '../lib/sui';
import { useOwnedItems, useOwnedTokens } from '../lib/useOwnedItems';
import './window.css';

type Order = { id: string; side: 'buy' | 'sell'; pair: string; give: string; want: string; rate: string; age: string; expiry: string; matches: number; claimCount?: number; image?: string; views?: number; shares?: number; takes?: number; settled?: number; createdAt?: number; verified?: boolean; parentId?: string | null; counterOf?: string | null; state?: string; signer?: string };
type Claim = { id: string; acceptor: string; createdAt: number; expiresMs: number; claimedAt?: number };
const ASSETS: Record<string, { type: string; decimals: number }> = {
  USDC: { type: '0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC', decimals: 6 },
  SUI: { type: '0x2::sui::SUI', decimals: 9 },
  DEEP: { type: '0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP', decimals: 6 },
  WAL: { type: '0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL', decimals: 9 },
  SUIUSDE: { type: '0x41d587e5336f1c86cad50d38a7136db99333bb9bda91cea4ba69115defeb1402::sui_usde::SUI_USDE', decimals: 6 },
};

function sym(type: string) {
  const raw = String(type || '');
  const wrapped = raw.match(/Coin<(.+)>/i)?.[1] || raw;
  const v = wrapped.toLowerCase();
  if (v.includes('::usdc::')) return 'USDC';
  if (v === '0x2::sui::sui' || v.endsWith('::sui::sui')) return 'SUI';
  return v.split('::').pop()?.replace(/>/g, '') || 'ASSET';
}
function amount(value: unknown, symbol: string) {
  if (value == null) return '—';
  const decimals = symbol === 'SUI' ? 9 : symbol === 'USDC' ? 6 : 0;
  const unit = 10n ** BigInt(decimals);
  const n = BigInt(String(value));
  const fraction = (n % unit).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? `${n / unit}.${fraction}` : String(n / unit);
}
function toBase(value: string, decimals: number) {
  const [whole, fraction = ''] = String(value).trim().split('.');
  if (!/^\d+$/.test(whole || '0') || (fraction && !/^\d+$/.test(fraction))) throw new Error('Invalid amount');
  return BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals));
}
function canonical(value: any): string {
  if (value === null) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}
function ageOf(ms: number, tr: (key: any, vars?: Record<string, string | number>) => string) {
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (m < 1) return tr('book.justNow'); if (m < 60) return tr('book.minutesAgo', { n: m });
  const h = Math.floor(m / 60); return h < 24 ? tr('book.hoursAgo', { n: h }) : tr('book.daysAgo', { n: Math.floor(h / 24) });
}

type NotificationAccess = { address: string; timestamp: number; signature: string };
const NOTIFICATION_AUTH_TTL_MS = 11 * 60 * 60 * 1000;
const notificationAuthKey = (address: string) => `ftw-ag:notifications-access:v1:${address.toLowerCase()}`;

function readNotificationAuth(address: string): NotificationAccess | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(notificationAuthKey(address)) || 'null');
    if (
      value?.address === address.toLowerCase() &&
      typeof value.signature === 'string' &&
      Number.isFinite(value.timestamp) &&
      Date.now() - value.timestamp <= NOTIFICATION_AUTH_TTL_MS
    ) return value;
  } catch {}
  return null;
}

function writeNotificationAuth(auth: NotificationAccess) {
  try { window.localStorage.setItem(notificationAuthKey(auth.address), JSON.stringify(auth)); } catch {}
}

function clearNotificationAuth(address: string) {
  try { window.localStorage.removeItem(notificationAuthKey(address)); } catch {}
}

export default function WindowPage({ embedded = false }: { embedded?: boolean }) {
  const embed = embedded || (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('embed') === '1');
  const { account, wallets, connect, connectTestWallet, signPersonalMessage } = useWallet();
  const { items: ownedItems } = useOwnedItems(account?.address, 48);
  const { tokens: ownedTokens } = useOwnedTokens(account?.address);
  const { t } = useI18n();
  const [side, setSide] = useState<'all' | 'buy' | 'sell'>('all');
  const [bookView, setBookView] = useState<'browse' | 'create'>('browse');
  const [live, setLive] = useState<Order[] | null>(null);
  const [feedState, setFeedState] = useState<'loading' | 'live' | 'error'>('loading');
  const orderLoadSeq = useRef(0);
  const notificationAuthRef = useRef<NotificationAccess | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [offerMode, setOfferMode] = useState<'item' | 'coin'>('item');
  const [selectedItemId, setSelectedItemId] = useState('');
  const [askAmount, setAskAmount] = useState('');
  const [askSymbol, setAskSymbol] = useState('USDC');
  const [give, setGive] = useState('USDC');
  const [, setWant] = useState('SUI');
  const [giveAmount, setGiveAmount] = useState('');
  const [wantAmount, setWantAmount] = useState('');
  const [expiry, setExpiry] = useState('24');
  const [selected, setSelected] = useState<Order | null>(null);
  const [shareCard, setShareCard] = useState<Order | null>(null);
  const [shareNotice] = useState('');
  const [counterOrder, setCounterOrder] = useState<Order | null>(null);
  const [acceptTarget, setAcceptTarget] = useState<Order | null>(null);
  const [acceptNotice, setAcceptNotice] = useState('');
  const [claims, setClaims] = useState<Claim[]>([]);
  const [claimsOrder, setClaimsOrder] = useState<Order | null>(null);
  const [claimNotice, setClaimNotice] = useState('');
  const [claimBusy, setClaimBusy] = useState(false);
  const [thread, setThread] = useState<any>(null);
  const [threadOrder, setThreadOrder] = useState<Order | null>(null);
  const [balances, setBalances] = useState<Record<string, bigint>>({});
  const [notifications, setNotifications] = useState<any[]>([]);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [pushStatus, setPushStatus] = useState('');
  const [pushBusy, setPushBusy] = useState(false);
  const [devOpen, setDevOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const coinChoices = useMemo(() => {
    const map = new Map<string, { symbol: string; type: string; decimals: number; balance: bigint }>();
    for (const [symbol, asset] of Object.entries(ASSETS)) map.set(symbol, { symbol, ...asset, balance: 0n });
    for (const token of ownedTokens) {
      map.set(token.symbol, { symbol: token.symbol, type: token.type, decimals: token.decimals, balance: token.balance });
    }
    return [...map.values()].sort((a, b) => (a.symbol === 'USDC' ? -1 : a.symbol === 'SUI' ? 0 : b.symbol === 'USDC' ? 1 : b.symbol === 'SUI' ? 0 : a.symbol.localeCompare(b.symbol)));
  }, [ownedTokens]);
  const giveCoinChoices = coinChoices.filter((token) => token.balance > 0n);
  const assetOf = (symbol: string) => coinChoices.find((token) => token.symbol === symbol) ?? ASSETS[symbol];

  useEffect(() => {
    if (giveCoinChoices.length > 0 && !giveCoinChoices.some((token) => token.symbol === give)) {
      setGive(giveCoinChoices[0].symbol);
    }
  }, [giveCoinChoices, give]);

  function parseLeg(value: string) { const match = value.match(/([\d,.]+)\s*(USDC|SUI)/i); return match ? { amount: match[1].replace(/,/g, ''), symbol: match[2].toUpperCase() } : null; }

  function takeOther(order: Order) {
    const giveLeg = parseLeg(order.give);
    const wantLeg = parseLeg(order.want);
    if (giveLeg && wantLeg) { setGive(wantLeg.symbol); setWant(giveLeg.symbol); setGiveAmount(wantLeg.amount); setWantAmount(giveLeg.amount); }
    setCounterOrder(order);
  }

  const loadOrders = useCallback(async () => {
    const seq = ++orderLoadSeq.current;
    try {
      const res = await fetch('/ftw-intents?limit=50');
      if (!res.ok) throw new Error('feed unavailable');
      const body = await res.json();
      const rows: Order[] = await Promise.all((body.intents ?? []).map(async (row: any) => {
        const intent = row.intent || {};
        const g = intent.give?.[0] || {};
        const gs = sym(g.type);
        const ws = sym(intent.want?.coinType || intent.want?.type);
        const ga = BigInt(String(g.amount || 0));
        const wa = BigInt(String(intent.want?.price || intent.want?.minAmount || 0));
        const createdAt = Number(intent.createdAt || row.receivedAt || Date.now());
        let matches: number | null = typeof row.matchCount === 'number' ? row.matchCount : null;
        if (matches === null) {
          try { const m = await fetch(`/ftw-intents/${row.id}/matches`); if (m.ok) matches = Number((await m.json()).count ?? 0); } catch {}
        }
        return { id: row.id, side: intent.kind === 'bid' ? 'buy' : 'sell', pair: `${gs} / ${ws}`, give: `${amount(ga, gs)} ${gs}`, want: `${amount(wa, ws)} ${ws}`, rate: gs === 'USDC' && ws === 'SUI' && ga ? (Number(wa) / Number(ga) * 1e6 / 1e9).toFixed(4) : gs === 'SUI' && ws === 'USDC' && ga ? (Number(wa) / Number(ga) * 1e3).toFixed(4) : '—', age: ageOf(createdAt, t), expiry: intent.expiresMs ? new Date(Number(intent.expiresMs)).toLocaleString() : '—', matches: matches ?? 0, claimCount: Number(row.claimCount || 0), views: Number(row.views || 0), shares: Number(row.shares || 0), takes: Number(row.takes || 0), settled: Number(row.settled || 0), verified: Boolean(row.ownershipVerified || row.ownership?.verified), createdAt: Number(intent.createdAt || row.receivedAt || 0), image: safeImageUrl(g.image || intent.give?.[0]?.image), parentId: intent.parentId || row.parentId || null, counterOf: intent.counterOf || row.counterOf || null, state: intent.state || row.state || 'open', signer: intent.signer || row.object?.owner };
      }));
      if (seq !== orderLoadSeq.current) return;
      setLive(rows);
      setFeedState('live');
    } catch {
      if (seq !== orderLoadSeq.current) return;
      setFeedState('error');
    }
  }, [t]);
  async function loadNotifications() {
    if (!account?.address) { setNotifications([]); return; }
    try {
      const address = account.address.toLowerCase();
      let auth = notificationAuthRef.current;
      if (!auth || auth.address !== address || Date.now() - auth.timestamp > NOTIFICATION_AUTH_TTL_MS) {
        auth = readNotificationAuth(address);
      }
      if (!auth || auth.address !== address || Date.now() - auth.timestamp > NOTIFICATION_AUTH_TTL_MS) {
        const timestamp = Date.now();
        const message = `${signatureDomain('ftw-notifications-access')}:${address}:${timestamp}`;
        const signed = await signPersonalMessage(new TextEncoder().encode(message));
        auth = { address, timestamp, signature: signed.signature };
        writeNotificationAuth(auth);
      }
      notificationAuthRef.current = auth;
      const res = await fetch(`/ftw-notifications?address=${encodeURIComponent(account.address)}&limit=50`, {
        headers: {
          'x-ftw-address': auth.address,
          'x-ftw-signature': auth.signature,
          'x-ftw-timestamp': String(auth.timestamp),
        },
      });
      if (res.status === 401 || res.status === 403) {
        clearNotificationAuth(address);
        notificationAuthRef.current = null;
      }
      if (!res.ok) return;
      const body = await res.json();
      setNotifications(body.notifications ?? []);
    } catch {}
  }

  useEffect(() => { void loadNotifications(); const timer = window.setInterval(() => { void loadNotifications(); }, 30_000); return () => window.clearInterval(timer); }, [account?.address, signPersonalMessage]);

  async function markNotificationsRead() {
    if (!account?.address) return;
    try {
      const auth = notificationAuthRef.current;
      if (!auth) return;
      await fetch('/ftw-notifications/read', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-ftw-address': auth.address,
          'x-ftw-signature': auth.signature,
          'x-ftw-timestamp': String(auth.timestamp),
        },
        body: JSON.stringify({ address: account.address }),
      });
      setNotifications((rows) => rows.map((row) => ({ ...row, readAt: row.readAt || Date.now() })));
    } catch {}
  }

  useEffect(() => {
    void loadOrders();
    const pull = () => {
      if (document.visibilityState === 'visible') void loadOrders();
    };
    const timer = window.setInterval(pull, 30_000);
    window.addEventListener('focus', pull);
    document.addEventListener('visibilitychange', pull);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', pull);
      document.removeEventListener('visibilitychange', pull);
    };
  }, [loadOrders]);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('offer');
    if (!id || !live) return;
    const row = live.find((item) => item.id === id);
    if (row) setSelected(row);
  }, [live]);
  function shareOrder(order: Order) {
    setShareCard(order);
  }
  useEffect(() => {
    let active = true;
    if (!account?.address) { setBalances({}); return () => { active = false; }; }
    (async () => {
      const next: Record<string, bigint> = {};
      for (const [symbol, asset] of Object.entries(ASSETS)) {
        try { const listed: any = await (suiClient as any).core.listCoins({ owner: account.address, coinType: asset.type }); next[symbol] = (listed.objects ?? []).reduce((sum: bigint, row: any) => sum + BigInt(row.balance ?? 0), 0n); } catch {}
      }
      if (active) setBalances(next);
    })();
    return () => { active = false; };
  }, [account?.address]);
  const orders = (live ?? []).filter((o) => side === 'all' || o.side === side);
  const canClaimSelected = Boolean(
    selected &&
      selected.state !== 'matched' &&
      (!account?.address || String(selected.signer || '').toLowerCase() !== account.address.toLowerCase()),
  );

  async function acceptOrder(order: Order) {
    setAcceptNotice('');
    try {
      if (!account?.address) throw new Error('Connect a wallet to request this offer.');
      const createdAt = Date.now();
      const expiresMs = Date.now() + 3600000;
      const origin = window.location.origin;
      const claim = { schema: 'ftw.intent-claim/v1', intentId: order.id, acceptor: account.address, createdAt, expiresMs, origin };
      const message = `${signatureDomain('ftw-intent-claim')}:${canonical(claim)}`;
      const signed = await signPersonalMessage(new TextEncoder().encode(message));
      const res = await fetch(`/ftw-intents/${order.id}/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ acceptor: account.address, signature: signed.signature, createdAt, expiresMs, origin }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Request failed.');
      setAcceptNotice('Request sent. The offer owner can choose one claimant.');
      setLive((rows) => rows ? rows.map((row) => row.id === order.id ? { ...row, claimCount: body.claimCount ?? (row.claimCount || 0) + 1 } : row) : rows);
      await loadOrders();
    } catch (error) { setAcceptNotice(error instanceof Error ? error.message : String(error)); }
  }


  async function acceptClaim(claim: Claim) {
    if (!claimsOrder || !account?.address || claimBusy) return;
    setClaimBusy(true); setClaimNotice('');
    try {
      const createdAt = Date.now();
      const origin = window.location.origin;
      const proof = { schema: 'ftw-intent-claim-accept/v1', intentId: claimsOrder.id, claimId: claim.id, owner: account.address, createdAt, origin };
      const signed = await signPersonalMessage(new TextEncoder().encode(`${signatureDomain('ftw-intent-claim-accept')}:${canonical(proof)}`));
      const res = await fetch(`/ftw-intents/${claimsOrder.id}/claims/${claim.id}/accept`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner: account.address, signature: signed.signature, createdAt, origin }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not accept claim.');
      sessionStorage.setItem('ftw-window-handoff', JSON.stringify({ ...claimsOrder, claimant: claim.acceptor }));
      setLive((rows) => rows ? rows.map((row) => row.id === claimsOrder.id ? { ...row, state: 'matched' } : row) : rows);
      setClaimNotice('Claim accepted. Opening the trade page…');
      window.setTimeout(() => { window.location.href = '/'; }, 600);
    } catch (error) { setClaimNotice(error instanceof Error ? error.message : String(error)); }
    finally { setClaimBusy(false); }
  }

  async function openClaims(order: Order) {
    setClaimNotice('');
    try {
      const res = await fetch(`/ftw-intents/${order.id}/claims`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not load claims.');
      setClaims(Array.isArray(body.claims) ? body.claims : []);
      setClaimsOrder(order);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function openThread(order: Order) {
    try {
      const res = await fetch(`/ftw-intents/${order.id}/thread`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Thread unavailable.');
      setThread(body);
      setThreadOrder(order);
    } catch (error) { setAcceptNotice(error instanceof Error ? error.message : String(error)); }
  }

  async function enablePush() {
    setPushBusy(true); setPushStatus('');
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('This browser does not support Web Push.');
      if (!account?.address) throw new Error('Connect a wallet first.');
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notification permission was not granted.');
      const keyRes = await fetch('/ftw-push/public-key');
      const keyBody = await keyRes.json();
      if (!keyBody.publicKey) throw new Error('Web Push is not configured yet.');
      const registration = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const raw = Uint8Array.from(atob(keyBody.publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
      const subscriptionJson = subscription.toJSON();
      const timestamp = Date.now();
      const message = `${signatureDomain('ftw-push-subscribe')}:${account.address.toLowerCase()}:${timestamp}:${subscriptionJson.endpoint}:${subscriptionJson.keys?.p256dh}:${subscriptionJson.keys?.auth}`;
      const signed = await signPersonalMessage(new TextEncoder().encode(message));
      const res = await fetch('/ftw-push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: account.address, subscription: subscriptionJson, timestamp, signature: signed.signature }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not save the push subscription.');
      setPushStatus('Push notifications are on for this device.');
    } catch (error) { setPushStatus(error instanceof Error ? error.message : String(error)); }
    finally { setPushBusy(false); }
  }

  async function publish(e: React.FormEvent) {
    e.preventDefault(); setNotice(''); setBusy(true);
    try {
      if (!account?.address) throw new Error('Connect a wallet first.');
      const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
      if (offerMode === 'item') {
        const item = ownedItems.find((row) => row.objectId === selectedItemId);
        if (!item) throw new Error('Choose an item to offer.');
        const askAsset = assetOf(askSymbol);
        const wantBase = toBase(askAmount, askAsset.decimals);
        if (wantBase <= 0n) throw new Error('Set an asking price.');
        const intent = buildWindowIntent({
          give: [{ objectId: item.objectId, type: item.type, amount: '1', name: item.name, image: item.image || '' }],
          want: { coinType: askAsset.type, price: String(wantBase) },
          expiresMs: Date.now() + Number(expiry) * 3600000,
          signer: account.address,
          nonce,
          createdAt: Date.now(),
          origin: window.location.origin,
        });
        const signed = await signPersonalMessage(new TextEncoder().encode(intentMessage(intent)));
        const res = await fetch('/ftw-intents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ intent, signature: signed.signature }) });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`Publish failed: ${body.error || 'Publish failed.'}`);
        const card = { id: String(body.id), side: 'sell' as const, pair: `${item.name} / USDC`, give: item.name, want: `${askAmount} ${askSymbol}`, rate: '—', age: '', expiry: new Date(Number(intent.expiresMs)).toLocaleString(), matches: 0, image: safeImageUrl(item.image), signer: account.address, state: 'open', createdAt: intent.createdAt };
        setNotice('Offer signed. Share the card.');
        await loadOrders();
        setShareCard(card);
        setBookView('browse');
        return;
      }
      if (give === askSymbol) throw new Error('Choose two different assets.');
      const g = assetOf(give), w = assetOf(askSymbol);
      const giveBase = toBase(giveAmount, g.decimals), wantBase = toBase(askAmount, w.decimals);
      if (giveBase <= 0n || wantBase <= 0n) throw new Error('Amounts must be greater than zero.');
      const listed: any = await (suiClient as any).core.listCoins({ owner: account.address, coinType: g.type });
      const objects = listed.objects ?? [];
      const available = objects.reduce((sum: bigint, row: any) => sum + BigInt(row.balance ?? 0), 0n);
      const coin = objects.find((row: any) => BigInt(row.balance ?? 0) >= giveBase);
      if (!coin) throw new Error(`You need ${giveAmount} ${give}. Available: ${amount(available, give)} ${give}.`);
      const intent = buildWindowIntent({
        give: [{ objectId: coin.objectId, type: `0x2::coin::Coin<${g.type}>`, amount: String(giveBase) }],
        want: { coinType: w.type, price: String(wantBase) },
        expiresMs: Date.now() + Number(expiry) * 3600000,
        signer: account.address,
        nonce,
        createdAt: Date.now(),
        origin: window.location.origin,
        ...(counterOrder ? { parentId: counterOrder.id } : {}),
      });
      const signed = await signPersonalMessage(new TextEncoder().encode(intentMessage(intent)));
      const res = await fetch('/ftw-intents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ intent, signature: signed.signature }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`Publish failed: ${body.error || 'Publish failed.'}`);
      const card = { id: String(body.id), side: 'sell' as const, pair: `${give} / ${askSymbol}`, give: `${giveAmount} ${give}`, want: `${askAmount} ${askSymbol}`, rate: '—', age: '', expiry: new Date(Number(intent.expiresMs)).toLocaleString(), matches: 0, signer: account.address, state: 'open', createdAt: intent.createdAt };
      setNotice(`Offer signed · ${body.id?.slice(0, 10) ?? 'signed'}… No gas spent.`);
      setCounterOrder(null); await loadOrders(); setShareCard(card); setBookView('browse');
    } catch (err) { setNotice(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  }

  const assetChoice = offerMode === 'item' ? `item:${selectedItemId}` : `token:${give}`;
  function chooseAsset(value: string) {
    if (value.startsWith('item:')) {
      setOfferMode('item'); setSelectedItemId(value.slice(5));
    } else {
      setOfferMode('coin'); setGive(value.slice(6));
    }
  }

  const draftItem = ownedItems.find((item) => item.objectId === selectedItemId);
  const draftGive = offerMode === 'item' ? (draftItem?.name || 'Choose an item') : `${giveAmount || '0'} ${give}`;
  const draftWant = `${askAmount || '0'} ${askSymbol}`;
  const draftImage = offerMode === 'item' ? draftItem?.image : undefined;
  const draftReady = offerMode === 'item' ? Boolean(draftItem && Number(askAmount) > 0) : Number(giveAmount) > 0 && Number(wantAmount) > 0;

  return (
    <main className={`window-page${embed ? ' window-embed' : ''} window-book-view-${bookView}`}>
      <header className="window-nav"><a href="/" className="window-brand">FTW<span>.AG</span><small>THE BOOK</small></a><a className="window-local-link" href="/local">Local mode</a><a href="/">← Trade</a></header>
      <div className="window-tools">
        <button className="window-notify" onClick={() => { setNotifyOpen(true); void markNotificationsRead(); }}>Alerts{notifications.some((row) => !row.readAt) ? <span>{notifications.filter((row) => !row.readAt).length}</span> : null}</button>
        <button className="window-tools-toggle" onClick={() => setToolsOpen((value) => !value)} aria-expanded={toolsOpen} aria-label="More offer tools">•••</button>
        {toolsOpen && (
          <div className="window-tools-menu">
            <button onClick={() => { setInfoOpen(true); setToolsOpen(false); }}>How offers work</button>
            <button onClick={() => { setAgentOpen(true); setToolsOpen(false); }}>{t('book.agent')}</button>
            <button onClick={() => { setDevOpen((value) => !value); setToolsOpen(false); }}>{t('book.dev')}</button>
          </div>
        )}
      </div>
      {devOpen && <pre className="window-dev-json">{JSON.stringify({ side, live: live?.length ?? 0, selected: selected?.id ?? null }, null, 2)}</pre>}
      <header className="window-book-head">
        <div>
          <p className="window-eyebrow">OFFERS</p>
          <h1 className="window-book-title">{bookView === 'browse' ? 'Open offers.' : 'Make an offer.'}</h1>
          <p className="window-sub">{bookView === 'browse' ? t('book.browseLong') : 'Say what you give and what you want. Signing costs no gas and moves no funds.'}</p>
        </div>
        <div className="window-book-tabs" role="group" aria-label="Offers view">
          <button type="button" aria-pressed={bookView === 'browse'} className={bookView === 'browse' ? 'on' : ''} onClick={() => { setBookView('browse'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Browse</button>
          <button type="button" aria-pressed={bookView === 'create'} className={bookView === 'create' ? 'on' : ''} onClick={() => { setBookView('create'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>New offer</button>
        </div>
      </header>
        <section className="window-place window-create" style={{ display: bookView === 'create' ? undefined : 'none' }}>
          {!account && <div className="window-connect"><span>{t('book.connectFirst')}</span>{wallets.filter((w) => !isEnokiWallet(w)).slice(0,2).map((w: any) => <button key={w.name} className={`window-sign wallet-connect ${walletBrandClass(w.name)}`} onClick={() => void connect(w)}>Connect {w.name}</button>)}{!IS_MAINNET && <button className="window-sign test-wallet-cta" onClick={() => connectTestWallet()}>{t('book.useTest')}</button>}<EnokiLogin compact /></div>}
          {counterOrder && <div className="window-counter"><div><span>{t('book.countering')}</span><strong>{counterOrder.give} → {counterOrder.want}</strong></div><button onClick={() => setCounterOrder(null)}>×</button></div>}
          <div className="window-create-grid">
            <div className="window-create-form">
              <form onSubmit={publish}>
                <label>{t('book.youGive')}
                  <select value={assetChoice} onChange={(e) => chooseAsset(e.target.value)}>
                    <option value="">Choose what you’re offering…</option>
                    {ownedItems.length > 0 && <optgroup label="Your items">{ownedItems.map((item) => <option key={item.objectId} value={`item:${item.objectId}`}>{item.name}</option>)}</optgroup>}
                    <optgroup label="Your tokens">{(giveCoinChoices.length ? giveCoinChoices : coinChoices).map((token) => <option key={token.symbol} value={`token:${token.symbol}`}>{token.symbol}{token.balance > 0n ? ` · ${amount(token.balance, token.symbol)}` : ''}</option>)}</optgroup>
                  </select>
                </label>
                {offerMode === 'coin' && <label>Amount<input required type="number" step="any" value={giveAmount} onChange={(e) => setGiveAmount(e.target.value)} placeholder={t('book.amount')} /></label>}
                <label>{t('book.youWant')}<div className="window-ask-row"><input required type="number" step="any" value={askAmount} onChange={(e) => setAskAmount(e.target.value)} placeholder="1,250" /><select value={askSymbol} onChange={(e) => setAskSymbol(e.target.value)}>{coinChoices.map((token) => <option key={token.symbol} value={token.symbol}>{token.symbol}</option>)}</select></div></label>
                {ownedItems.length === 0 && offerMode === 'item' && <p className="window-note">No items in this wallet yet. Choose a token or move an item into Inventory first.</p>}
                <div className="window-form-row single"><label>{t('book.expiry')}<select value={expiry} onChange={(e) => setExpiry(e.target.value)}><option value="1">1h</option><option value="6">6h</option><option value="24">24h</option><option value="168">7d</option></select></label></div>
                <p className="window-note">{t('book.publicNotice')}</p>
                <button className="window-sign" type="submit" disabled={busy}>{busy ? t('book.signing') : t('book.sign')}</button>
              </form>
              {notice && <p className="window-note" role="status">{notice}</p>}
              {shareNotice && <p className="window-note" role="status">{shareNotice}</p>}
            </div>
            <aside className="window-create-preview">
              <div className="window-create-preview-head"><span>LIVE CARD</span><span>{draftReady ? 'READY TO SIGN' : 'FILL THE TERMS'}</span></div>
              <div className="offer-share-card offer-draft">
                <div className="offer-share-glow" />
                <div className="offer-share-top">
                  <span className="offer-share-brand"><img src="/brand/ftw-mark-nav-light.png?v=20261217" alt="" />FTW<span>.AG</span></span>
                  <span className="offer-share-label">DRAFT · SUI</span>
                </div>
                <div className="offer-share-body">
                  <div className="offer-share-image">
                    {draftImage ? <img src={draftImage} alt={draftGive} onError={(e) => { e.currentTarget.src = '/brand/ftw-mark-nav-light.png?v=20261217'; e.currentTarget.style.objectFit = 'contain'; e.currentTarget.style.padding = '24%'; }} /> : <div className="offer-share-placeholder"><img src="/brand/ftw-mark-nav-light.png?v=20261217" alt="" /></div>}
                  </div>
                  <div className="offer-share-terms">
                    <p className="offer-share-kicker">OFFERING</p>
                    <h2>{draftGive}</h2>
                    <p className="offer-share-kicker">ASKING</p>
                    <h3>{draftWant}</h3>
                  </div>
                </div>
                <div className="offer-share-foot"><span>SIGN & SHARE</span><span className="offer-share-link">ftw.ag/offer/…</span></div>
              </div>
              <p className="window-create-caption">This is the card your buyer sees. It updates with every choice.</p>
            </aside>
          </div>
        </section>

        <section className="window-find" id="open-offers" style={{ display: bookView === 'browse' ? undefined : 'none' }}>
          {shareNotice && <p className="window-note" role="status">{shareNotice}</p>}
          <div className="window-filters"><button className={side === 'all' ? 'on' : ''} onClick={() => setSide('all')}> {t('book.all')}</button><button className={side === 'buy' ? 'on' : ''} onClick={() => setSide('buy')}> {t('book.buy')}</button><button className={side === 'sell' ? 'on' : ''} onClick={() => setSide('sell')}> {t('book.sell')}</button><span>{feedState === 'loading' ? t('chat.loading') : feedState === 'error' ? t('book.feedError') : live?.length ? t('book.live') : t('book.noLive')}</span><button type="button" className="window-refresh" onClick={() => void loadOrders()}>{t('wallet.refresh')}</button></div>
          <div className="window-offers-grid">
            {orders.map((o) => (
              <article className="offer-card" key={o.id}>
                <header className="offer-card-head">
                  <div>
                    <b className={`offer-card-side ${o.side}`}>{o.side === 'sell' ? t('book.sell') : t('book.buy')}</b>
                    <span className="offer-card-pair">{o.pair}</span>
                  </div>
                </header>
                <div className="offer-card-body">
                  <div className="offer-card-image">
                    {o.image
                      ? <img src={o.image} alt={o.give} onError={(e) => { e.currentTarget.src = '/brand/ftw-mark-nav-light.png?v=20261217'; e.currentTarget.style.objectFit = 'contain'; e.currentTarget.style.padding = '18%'; }} />
                      : <img src="/brand/ftw-mark-nav-light.png?v=20261217" alt="" />}
                  </div>
                  <div className="offer-card-terms">
                    <div>
                      <span>OFFERING</span>
                      <strong>{o.give}</strong>
                      {(() => { const leg = parseLeg(o.give); return account && leg && balances[leg.symbol] != null ? <small>Wallet: {amount(balances[leg.symbol], leg.symbol)} {leg.symbol}</small> : null; })()}
                    </div>
                    <div>
                      <span>ASKING</span>
                      <strong>{o.want}</strong>
                    </div>
                  </div>
                </div>
                <footer className="offer-card-foot">
                  <div className="offer-card-meta">
                    <span>{o.verified ? '✓ owner checked' : 'unverified'}</span><i>·</i><span>{o.age}</span>
                    {o.expiry && <><i>·</i><span>{o.expiry}</span></>}
                    {o.matches > 0 && <><i>·</i><button className="offer-card-match" onClick={() => setSelected(o)}>{o.matches} match{o.matches > 1 ? 'es' : ''}</button></>}
                    {(o.parentId || orders.some((child) => child.parentId === o.id)) && <><i>·</i><button className="offer-card-match" onClick={() => openThread(o)}>Thread</button></>}
                  </div>
                  <div className="offer-card-actions">
                    {o.state === 'matched' ? <span className="window-owned-tag">Matched in Book</span> : account && o.signer?.toLowerCase() === account.address.toLowerCase() ? <span className="window-owned-tag">Your offer</span> : <button className="window-view" onClick={() => setSelected(o)}>View</button>}
                    {account && o.signer?.toLowerCase() === account.address.toLowerCase() && Number(o.claimCount || 0) > 0 && (
                      <button className="window-view" onClick={() => void openClaims(o)}>Claims · {o.claimCount}</button>
                    )}
                    <button className="window-view window-share" onClick={() => void shareOrder(o)}>{t('book.share')}</button>
                  </div>
                </footer>
              </article>
            ))}
          </div>
          <p className="window-foot">{t('book.everyRow')}</p>
        </section>
      {selected && (
        <div className="window-overlay" onClick={() => setSelected(null)}>
          <div className="window-match-sheet" onClick={(e) => e.stopPropagation()}>
            <button className="window-close" onClick={() => setSelected(null)}>×</button>
            <p className="window-eyebrow">OFFER DETAILS</p>
            <h2>{selected.give} <em>for</em> {selected.want}</h2>
            <p className="window-sub">Placed {selected.age} · expires {selected.expiry} · {selected.matches} reciprocal match{selected.matches > 1 ? 'es' : ''}.</p>
            <div className="window-sheet-terms"><div><span>Rate</span><strong>{selected.rate}</strong></div><div><span>Pair</span><strong>{selected.pair}</strong></div></div>
            <div className="window-sheet-trust">
              <div><span>Owner check</span><strong>{selected.verified ? 'Owner, type and amount checked' : 'Preview / unverified'}</strong></div>
              <div><span>Signed by</span><strong className="mono">{selected.signer ? `${selected.signer.slice(0, 8)}…${selected.signer.slice(-4)}` : '—'}</strong></div>
              <div><span>Status</span><strong>{selected.state === 'matched' ? 'Matched in Book' : 'Open'}</strong></div>
              <div><span>Created</span><strong>{selected.createdAt ? new Date(selected.createdAt).toLocaleString() : '—'}</strong></div>
              <div><span>Expires</span><strong>{selected.expiry}</strong></div>
              <div><span>Offer ID</span><strong className="mono">{selected.id.slice(0, 10)}…</strong></div>
            </div>
            {canClaimSelected && (
              <button
                className="window-sign"
                onClick={() => {
                  const order = selected;
                  setSelected(null);
                  setAcceptNotice('');
                  setAcceptTarget(order);
                }}
              >
                Request to take · no gas
              </button>
            )}
            <button
              className={canClaimSelected ? 'window-secondary' : 'window-sign'}
              onClick={() => { sessionStorage.setItem('ftw-window-handoff', JSON.stringify(selected)); window.location.href = '/'; }}
            >
              {t('book.openTrade')} →
            </button>
            <button className="window-info" onClick={() => void shareOrder(selected)}>{t('book.share')}</button>
            <p className="window-note">{t('book.tradeNote')}</p>
          </div>
        </div>
      )}

      {notifyOpen && (
        <div className="window-overlay" onClick={() => setNotifyOpen(false)}>
          <div className="window-agent-sheet" onClick={(e) => e.stopPropagation()}>
            <button className="window-close" onClick={() => setNotifyOpen(false)}>×</button>
            <p className="window-eyebrow">NOTIFICATIONS</p>
            <h2>What changed.</h2>
            <div className="window-notify-list">
              {notifications.length === 0 && <p className="window-note">No notifications yet. Claims and counters appear here.</p>}
              {notifications.map((row) => <div key={row.id} className="window-notify-row"><span className={`window-notify-dot${row.readAt ? ' read' : ''}`} /><div><strong>{row.type === 'offer.accepted' ? 'Your offer was accepted' : row.type === 'offer.countered' ? 'New counter on your offer' : row.type === 'offer.claimed' ? 'New claim on your offer' : row.type === 'offer.claimAccepted' ? 'Claim accepted' : row.type === 'offer.claimWon' ? 'Your claim was accepted' : row.type}</strong><small>{row.actor?.slice(0, 10)}… · {new Date(row.createdAt).toLocaleString()}</small></div></div>)}
            </div>
            {notifications.length > 0 && <button className="window-info" onClick={() => void markNotificationsRead()}>Mark all read</button>}
            <button className="window-info" disabled={pushBusy} onClick={() => void enablePush()}>{pushBusy ? 'Enabling…' : 'Enable push notifications'}</button>
            {pushStatus && <p className="window-note" role="status">{pushStatus}</p>}
            <p className="window-note">On iPhone, add FTW to your Home Screen first. Android Chrome supports Web Push directly.</p>
          </div>
        </div>
      )}

      {infoOpen && (
        <div className="window-overlay" onClick={() => setInfoOpen(false)}>
          <div className="window-agent-sheet window-info-sheet" onClick={(e) => e.stopPropagation()}>
            <button className="window-close" onClick={() => setInfoOpen(false)}>×</button>
            <p className="window-eyebrow">HOW OFFERS WORKS</p>
            <h2>Every action, explained.</h2>
            <div className="window-info-list">
              <div><strong>Offer</strong><p>A wallet-signed intent. It says what you give and what you want. Publishing costs no gas, moves no funds and locks nothing.</p></div>
              <div><strong>Claim</strong><p>Sign a request to take these terms. The offer owner can choose one claimant. A claim is recorded in the Book; it opens no window and moves no funds.</p></div>
              <div><strong>Counter</strong><p>You propose different terms. It creates a child offer linked to the original. Nothing opens and nothing settles automatically.</p></div>
              <div><strong>Thread</strong><p>The history of an offer and its counters. Each reply is a separate signed intent in the Book.</p></div>
              <div><strong>Expiry</strong><p>The offer stops accepting claims after this time.</p></div>
              <div><strong>Public Book</strong><p>Offers are public here. Don’t put private information in an offer.</p></div>
              <div><strong>Trade Window</strong><p>A separate on-chain session. Both sides build and sign it and deposit their assets; it settles both sides together or returns them.</p></div>
            </div>
            <div className="window-fee-block">
              <p className="window-eyebrow">SETTLEMENT FEE</p>
              <div className="window-fee-grid"><div><span>Base</span><strong>0.25 USDC</strong></div><div><span>Rate</span><strong>10 bps above 500 USDC</strong></div><div><span>Cap</span><strong>2,000,000 USDC</strong></div><div><span>Per item</span><strong>0</strong></div><div><span>Paid by</span><strong>Maker</strong></div></div>
              <div className="window-fee-examples"><span>$100 → $0.25</span><span>$5,000 → $4.75</span><span>$25,000 → $24.75</span></div>
              <p className="window-note">The fee applies only when a trade settles. Signing an offer or claim costs no gas and no fee.</p>
            </div>
          </div>
        </div>
      )}

      {agentOpen && (
        <div className="window-overlay" onClick={() => setAgentOpen(false)}>
          <div className="window-agent-sheet" onClick={(e) => e.stopPropagation()}>
            <button className="window-close" onClick={() => setAgentOpen(false)}>×</button>
            <p className="window-eyebrow">MCP CONNECTION</p>
            <h2>Paste this into your agent.</h2>
            <p className="window-sub">Use the FTW intent server as a remote MCP connection. No API key. No custody.</p>
            <div className="window-agent-endpoint"><span>Endpoint</span><code>https://ftw.ag/mcp</code></div>
            <pre className="window-agent-code">{`{
  "mcpServers": {
    "ftw": {
      "type": "http",
      "url": "https://ftw.ag/mcp"
    }
  }
}`}</pre>
            <button className="window-sign" onClick={() => { navigator.clipboard.writeText(JSON.stringify({ mcpServers: { ftw: { type: 'http', url: 'https://ftw.ag/mcp' } } }, null, 2)).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }).catch(() => {}); }}>{copied ? 'Copied' : 'Copy MCP config'}</button>
            <p className="window-note">For stdio-only clients: <code>npx -y mcp-remote https://ftw.ag/mcp</code></p>
          </div>
        </div>
      )}

      {shareCard && (
        <OfferShareCard
          offer={{ id: shareCard.id, give: shareCard.give, want: shareCard.want, image: shareCard.image, signer: shareCard.signer, expiry: shareCard.expiry, views: shareCard.views, shares: shareCard.shares, takes: shareCard.takes, settled: shareCard.settled, createdAt: shareCard.createdAt }}
          onClose={() => setShareCard(null)}
        />
      )}

      {claimsOrder && (
        <div className="window-overlay" onClick={() => setClaimsOrder(null)}>
          <div className="window-match-sheet" onClick={(e) => e.stopPropagation()}>
            <button className="window-close" onClick={() => setClaimsOrder(null)}>×</button>
            <p className="window-eyebrow">CLAIM QUEUE</p>
            <h2>{claimsOrder.give} <em>for</em> {claimsOrder.want}</h2>
            <p className="window-sub">Choose one claimant. The others stay in the queue and can counter or follow your next offer.</p>
            {claimNotice && <p className="window-note" role="status">{claimNotice}</p>}
            <div className="window-claims-list">
              {claims.length === 0 && <p className="window-note">No claims yet.</p>}
              {claims.map((claim) => (
                <div className="window-claim-row" key={claim.id}>
                  <div><strong>{claim.acceptor.slice(0, 10)}…</strong><small>{new Date(claim.claimedAt || claim.createdAt).toLocaleString()}</small></div>
                  <button className="window-sign" disabled={claimBusy} onClick={() => void acceptClaim(claim)}>Accept claim</button>
                </div>
              ))}
            </div>
            <button className="window-secondary" onClick={() => { const order = claimsOrder; setClaimsOrder(null); void shareOrder(order); }}>Share offer</button>
          </div>
        </div>
      )}

      {acceptTarget && (
        <div className="window-overlay" onClick={() => setAcceptTarget(null)}>
          <div className="window-match-sheet" onClick={(e) => e.stopPropagation()}>
            <button className="window-close" onClick={() => setAcceptTarget(null)}>×</button>
            <p className="window-eyebrow">REQUEST TO TAKE</p>
            <h2>{acceptTarget.give} <em>for</em> {acceptTarget.want}</h2>
            <p className="window-sub">Request to take this offer. The owner chooses one claimant; signing is free and moves no funds.</p>
            <div className="window-sheet-terms"><div><span>Rate</span><strong>{acceptTarget.rate}</strong></div><div><span>Placed</span><strong>{acceptTarget.age}</strong></div></div>
            {!account && <div className="window-connect"><span>Connect a wallet to request this offer.</span>{wallets.filter((w) => !isEnokiWallet(w)).slice(0,2).map((wallet: any) => <button key={wallet.name} className={`window-sign wallet-connect ${walletBrandClass(wallet.name)}`} onClick={() => void connect(wallet)}>Connect {wallet.name}</button>)}{!IS_MAINNET && <button className="window-sign test-wallet-cta" onClick={() => connectTestWallet()}>Use test wallet</button>}<EnokiLogin compact /></div>}
            {acceptNotice && <p className="window-note">{acceptNotice}</p>}
            <button className="window-sign" disabled={!account || acceptNotice.startsWith('Request sent')} onClick={() => acceptOrder(acceptTarget)}>{acceptNotice.startsWith('Request sent') ? 'Request sent' : 'Request to take · no gas'}</button>
            <button className="window-secondary" onClick={() => { const order = acceptTarget; setAcceptTarget(null); takeOther(order); }}>Counter instead</button>
          </div>
        </div>
      )}

      {thread && (
        <div className="window-overlay" onClick={() => setThread(null)}>
          <div className="window-match-sheet" onClick={(e) => e.stopPropagation()}>
            <button className="window-close" onClick={() => setThread(null)}>×</button>
            <p className="window-eyebrow">INTENT THREAD</p>
            <h2>From offer to counter.</h2>
            <div className="window-thread-list">{thread.nodes?.map((node: any) => { const intent = node.intent || {}; const give = intent.give?.[0] || {}; const gs = sym(give.type); const ws = sym(intent.want?.coinType || intent.want?.type); return <div key={node.id} className="window-thread-node" style={{ marginLeft: node.parentId ? 18 : 0 }}><span className="window-thread-dot" /><div><strong>{node.id === thread.nodes[0]?.id ? 'Original intent' : 'Counter'} · {node.state || 'open'}</strong><small>{amount(give.amount, gs)} {gs} → {amount(intent.want?.price || intent.want?.minAmount, ws)} {ws}</small></div></div>; })}</div>
            <button className="window-sign" onClick={() => { const order = threadOrder; setThread(null); if (order) takeOther(order); }}>Counter this thread</button>
            <p className="window-note">Each reply is a signed child object. Nothing is settled until both sides reach the trade room.</p>
          </div>
        </div>
      )}

    </main>
  );
}
