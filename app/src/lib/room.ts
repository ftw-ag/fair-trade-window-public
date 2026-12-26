import { useCallback, useEffect, useRef, useState } from 'react';
import type { RfqTerms, Room, RoomStatus, Side, TradeItem } from './types';
import { useWallet } from './wallet';
import { signatureDomain } from './agentCanonical';
import { trackEvent } from './analytics';

const ENV_WS = (import.meta as any).env?.VITE_ROOM_WS_URL as string | undefined;
const wsProto = typeof location !== 'undefined' && location.protocol === 'https:' ? 'wss' : 'ws';
const wsHost = typeof location !== 'undefined' ? location.hostname : '127.0.0.1';
const LOCAL_WS = `${wsProto}://${wsHost}:8787`;
const DIRECT_WS = 'wss://ftw-ag-room.onrender.com';
// The old same-origin Vercel bridge was retired after the 2026-12-22 security
// review. Use the live room WebSocket directly; keep the env override hook.
const WS_URL = ENV_WS
  ? ENV_WS
  : import.meta.env.PROD
    ? DIRECT_WS
    : LOCAL_WS;
const HEALTH_URL = WS_URL.endsWith('/api/room')
  ? WS_URL.replace(/^ws/, 'http')
  : `${WS_URL.replace(/^ws/, 'http').replace(/\/$/, '')}/health`;

export const ROOM_WS_URL = WS_URL;
export const ROOM_HEALTH_URL = HEALTH_URL;


const SESSION_KEY = (address: string) => `ftw-ag:room-session:${address.toLowerCase()}`;

export function roomSessionToken(address: string): string | null { return readSession(address); }

function readSession(address: string): string | null {
  const key = SESSION_KEY(address);
  try {
    const persistent = window.localStorage.getItem(key);
    if (persistent) return persistent;
  } catch {}
  try {
    const tabSession = window.sessionStorage.getItem(key);
    if (tabSession) {
      try {
        window.localStorage.setItem(key, tabSession);
        window.sessionStorage.removeItem(key);
      } catch {}
      return tabSession;
    }
  } catch {}
  return null;
}

function writeSession(address: string, token: string) {
  try {
    window.localStorage.setItem(SESSION_KEY(address), token);
  } catch {}
  try { window.sessionStorage.removeItem(SESSION_KEY(address)); } catch {}
}

function clearSession(address: string) {
  try { window.localStorage.removeItem(SESSION_KEY(address)); } catch {}
  try { window.sessionStorage.removeItem(SESSION_KEY(address)); } catch {}
}

export function useRoom(address: string | null) {
  const { signPersonalMessage, isTestWallet } = useWallet();
  const wsRef = useRef<WebSocket | null>(null);
  const signRef = useRef(signPersonalMessage);
  signRef.current = signPersonalMessage;
  const signingRef = useRef(false);

  const [status, setStatus] = useState<RoomStatus>('idle');
  const [room, setRoom] = useState<Room | null>(null);
  const [role, setRole] = useState<Side | null>(null);
  const [error, setError] = useState('');
  const [verified, setVerified] = useState(true);
  const [retry, setRetry] = useState(0);
  const reconnectAttemptsRef = useRef(0);
  const [offerId, setOfferId] = useState<string | null>(null);
  const [authNonce, setAuthNonce] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const authNonceRef = useRef<string | null>(null);
  const roomRef = useRef<Room | null>(null);
  const pendingRoomEventRef = useRef<'room_created' | 'room_joined' | null>(null);
  const [serverRooms, setServerRooms] = useState<Room[]>([]);

  useEffect(() => {
    if (!address) {
      setStatus('idle');
      setRoom(null);
      setRole(null);
      return;
    }

    let disposed = false;
    let authFailed = false;
    let tokenTried = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    // Wake Render before opening the socket; cold starts can exceed a mobile
    // browser's WebSocket timeout.
    fetch(HEALTH_URL, { cache: 'no-store', mode: 'no-cors' }).catch(() => {});
    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;
    setStatus('connecting');
    setError('');
    setAuthNonce(null);
    setSigning(false);
    if (!roomRef.current) {
      setRoom(null);
      setRole(null);
    }

    const connectTimer = setTimeout(() => {
      if (!disposed && ws.readyState !== WebSocket.OPEN) {
        setError('');
        ws.close();
      }
    }, 90_000);

    ws.onopen = () => {
      clearTimeout(connectTimer);
      // Wait for the server's auth challenge before showing the sign-in action.
      // A remembered session should resume without flashing an actionable button.
      if (!disposed) setError('');
    };

    ws.onmessage = async (event) => {
      let msg: any;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }

      if (msg.type === 'auth') {
        const token = readSession(address);
        if (token && !tokenTried) {
          tokenTried = true;
          ws.send(JSON.stringify({ type: 'auth', address, token }));
          return;
        }
        if (msg.tokenInvalid) clearSession(address);
        // No valid remembered session. Ask for one explicit signature; after
        // that the HMAC session token keeps this device signed in for 7 days.
        if (!disposed) {
          const nonce = String(msg.nonce);
          setAuthNonce(nonce);
          authNonceRef.current = nonce;
          (ws as any).__authNonce = nonce;
          setStatus('authing');
          setError('');
        }
        return;
      }

      if (msg.type === 'authed') {
        if (!disposed) {
          reconnectAttemptsRef.current = 0;
          setStatus('ready');
          setAuthNonce(null);
          authNonceRef.current = null;
          setVerified(msg.verified !== false);
          if (typeof msg.sessionToken === 'string') writeSession(address, msg.sessionToken);
          if (roomRef.current?.id) {
            ws.send(JSON.stringify({ type: 'join', roomId: roomRef.current.id }));
          } else {
            ws.send(JSON.stringify({ type: 'list_rooms' }));
          }
        }
        return;
      }

      if (msg.type === 'offer_created') {
        if (!disposed) setOfferId(String(msg.id ?? ''));
        return;
      }

      if (msg.type === 'room_ended') {
        pendingRoomEventRef.current = null;
        roomRef.current = null;
        if (!disposed) {
          setRoom(null);
          setRole(null);
          setError(String(msg.reason || 'The host left the room.'));
        }
        return;
      }

      if (msg.type === 'room') {
        if (disposed) return;
        const roomEvent = pendingRoomEventRef.current;
        pendingRoomEventRef.current = null;
        roomRef.current = msg.room as Room;
        setRoom(msg.room as Room);
        setRole(
          (msg.role as Side | undefined) ??
            (msg.room?.maker === address
              ? 'maker'
              : msg.room?.taker === address
                ? 'taker'
                : null),
        );
        setError('');
        if (roomEvent) trackEvent(roomEvent);
        return;
      }

      if (msg.type === 'rooms') {
        if (!disposed) setServerRooms(Array.isArray(msg.rooms) ? (msg.rooms as Room[]) : []);
        return;
      }

      if (msg.type === 'error') {
        pendingRoomEventRef.current = null;
        // Older room-server deployments do not know `list_rooms`; the local
        // wallet history still works, so do not surface that compatibility gap.
        if (String(msg.error ?? '') === 'Unknown message.') return;
        if (String(msg.error ?? '') === 'Nonce expired.') {
          authNonceRef.current = null;
          setAuthNonce(null);
          setStatus('connecting');
          setError('');
          try { ws.close(); } catch {}
          return;
        }
        if (!disposed) setError(String(msg.error ?? 'Room error'));
      }
    };

    ws.onerror = () => {
      // onclose owns the retry state; onerror can fire on transient drops.
    };

    ws.onclose = () => {
      authNonceRef.current = null;
      setAuthNonce(null);
      clearTimeout(connectTimer);
      if (disposed || authFailed) return;
      wsRef.current = null;
      const attempt = reconnectAttemptsRef.current;
      if (attempt < 8) {
        reconnectAttemptsRef.current = attempt + 1;
        const delay = [800, 1600, 3000, 5000, 8000, 12000, 16000, 20000][attempt] ?? 20000;
        setStatus('connecting');
        setError('');
        retryTimer = setTimeout(() => {
          if (!disposed) setRetry((value) => value + 1);
        }, delay);
        return;
      }
      setStatus('error');
      setError('Room server unavailable. Tap Reconnect to try again.');
    };

    const onOnline = () => {
      if (!disposed) {
        reconnectAttemptsRef.current = 0;
        setRetry((value) => value + 1);
      }
    };
    window.addEventListener('online', onOnline);

    return () => {
      disposed = true;
      window.removeEventListener('online', onOnline);
      clearTimeout(connectTimer);
      if (retryTimer) clearTimeout(retryTimer);
      ws.close();
      wsRef.current = null;
    };
  }, [address, retry]);

  const send = useCallback((msg: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setError('Not connected to the room server.');
      return;
    }
    ws.send(JSON.stringify(msg));
  }, []);

  const withRoom = useCallback(
    (fn: (room: Room) => void) => {
      if (room) fn(room);
    },
    [room],
  );

  // Idempotent snapshot pull: a join for the room this socket is already in.
  // Used after reconnects and by the trade window's foreground heartbeat so a
  // missed broadcast can never leave one side looking at a stale basket.
  const resync = useCallback(() => {
    const ws = wsRef.current;
    const current = roomRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !current?.id) return;
    ws.send(JSON.stringify({ type: 'join', roomId: current.id }));
  }, []);

  const markSeen = useCallback(() => {
    const current = roomRef.current;
    if (!current) return;
    send({ type: 'seen', roomId: current.id, version: current.version });
  }, [send]);

  const signIn = useCallback(async () => {
    const ws = wsRef.current;
    const nonce = (ws as any)?.__authNonce ?? authNonceRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setError('Room connection is not open. Tap Reconnect.');
      setStatus('error');
      return;
    }
    if (!nonce) {
      ws.send(JSON.stringify({ type: 'request_nonce' }));
      setError('Preparing sign-in. Tap Sign in again.');
      return;
    }
    if (signingRef.current) return;
    signingRef.current = true;
    setStatus('authing');
    setSigning(true);
    setError('');
    const timer = window.setTimeout(() => {
      signingRef.current = false;
      setSigning(false);
      setError('Wallet did not open a prompt. Reopen the app inside Slush and tap Sign in again.');
      setStatus('error');
    }, 20_000);
    try {
      // Keep an app-owned history entry before asking the wallet. A wallet/OAuth
      // return that uses the browser back gesture should land on this room, not
      // on the page the user visited before opening FTW.
      try {
        if (!(window.history.state as any)?.ftwRoomAuth) {
          window.history.pushState({ ...(window.history.state || {}), ftwRoomAuth: true }, '', window.location.href);
        }
      } catch {}
      const { signature } = await signRef.current(new TextEncoder().encode(`${signatureDomain('ftw-room-auth')}:${nonce}`));
      window.clearTimeout(timer);
      signingRef.current = false;
      setSigning(false);
      ws.send(JSON.stringify({ type: 'auth', address, signature }));
    } catch (e) {
      window.clearTimeout(timer);
      signingRef.current = false;
      setSigning(false);
      setError(e instanceof Error ? e.message : String(e));
      setStatus('error');
    }
  }, [address, authNonce]);

  const autoSignedNonce = useRef<string | null>(null);
  useEffect(() => {
    if (!isTestWallet || !authNonce || autoSignedNonce.current === authNonce) return;
    autoSignedNonce.current = authNonce;
    void signIn();
  }, [authNonce, isTestWallet, signIn]);

  return {
    status,
    room,
    role,
    error,
    clearError: () => setError(''),
    reconnect: () => {
      reconnectAttemptsRef.current = 0;
      setRetry((value) => value + 1);
    },
    resync,
    create: (settlement: 'v2' | 'canonical' | 'legacy' = 'v2', allowlist: string[] = [], access: 'open' | 'allowlist' = 'open', meta: { name?: string; description?: string; tags?: string[]; assets?: string[]; hostName?: string; listed?: boolean; autoSettle?: boolean; rfq?: RfqTerms } = {}) => {
      pendingRoomEventRef.current = 'room_created';
      send({ type: 'create', settlement, allowlist, access, ...meta });
    },
    setAllowlist: (allowlist: string[]) => withRoom((r) => send({ type: 'set_allowlist', roomId: r.id, allowlist })),
    setRfqState: (state: { escrowId?: string; approvalId?: string; escrowTxDigest?: string; fundTxDigest?: string; approvalTxDigest?: string; settleTxDigest?: string; cancelTxDigest?: string }) => withRoom((r) => send({ type: 'set_rfq_state', roomId: r.id, ...state })),
    join: (roomId: string) => {
      pendingRoomEventRef.current = 'room_joined';
      send({ type: 'join', roomId: roomId.trim().toUpperCase() });
    },
    leave: () => {
      send({ type: 'leave' });
      roomRef.current = null;
      setRoom(null);
      setRole(null);
      setError('');
    },
    setItems: (items: TradeItem[]) => withRoom((r) => send({ type: 'items', roomId: r.id, items })),
    markSeen,
    accept: () =>
      withRoom((r) => {
        send({ type: 'seen', roomId: r.id, version: r.version });
        send({ type: 'accept', roomId: r.id, version: r.version });
      }),
    confirm: () =>
      withRoom((r) => {
        send({ type: 'seen', roomId: r.id, version: r.version });
        send({ type: 'confirm', roomId: r.id, version: r.version });
      }),
    decline: () => withRoom((r) => send({ type: 'decline', roomId: r.id })),
    postSession: (sessionId: string, deadlineMs?: number) =>
      withRoom((r) => send({ type: 'session', roomId: r.id, sessionId, deadlineMs })),
    markCancelled: () => withRoom((r) => send({ type: 'cancelled', roomId: r.id })),
    ready: () => withRoom((r) => send({ type: 'ready', roomId: r.id })),
    notifyDeposit: () => withRoom((r) => send({ type: 'deposited', roomId: r.id })),
    done: (digest?: string) =>
      withRoom((r) => send({ type: 'done', roomId: r.id, digest })),
    reset: () => withRoom((r) => send({ type: 'reset', roomId: r.id })),
    offerId,
    serverRooms,
    refreshRooms: () => send({ type: 'list_rooms' }),
    publishOffer: (wants: string, note: string) =>
      withRoom((r) => send({ type: 'offer_publish', roomId: r.id, wants, note })),
    clearOffer: () => setOfferId(null),
    wsUrl: WS_URL,
    verified,
    signIn,
    signing,
  };
}
