/**
 * FTW.AG room coordinator.
 *
 * It only coordinates presence and the two-stage Accept/Confirm. It never
 * holds funds and never signs: the actual swap is the on-chain TradeSession.
 * Identity is a wallet-signed nonce, so a socket cannot claim another address.
 */
import { createServer } from 'node:http';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { cleanRfq } from './rfq.mjs';
import { compareSideTerms } from './session-terms.mjs';
import { normalizeRoomItems } from './room-item.mjs';
import {
  assertRoomMandateCovers,
  verifyRoomMandate,
  verifyRoomMandateRevocation,
} from '../shared/room-mandate.js';
import { notifyIssuer } from './issuer.mjs';
import { networkInterfaces } from 'node:os';
import { WebSocketServer } from 'ws';
import { isValidPersonalMessageSignature } from '@mysten/sui/verify';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { SuiJsonRpcClient } from '@mysten/sui/jsonRpc';
import pg from 'pg';
import { signatureDomain } from '../shared/signature-domain.js';

const PORT = Number(process.env.PORT || 8787);
// A direct (unpooled) Neon URL is required for LISTEN/NOTIFY. If it is absent,
// the room server keeps its single-node SQLite store.
function directRoomDatabaseUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    // Neon's pooler hostname cannot hold a session-level LISTEN connection.
    if (url.hostname.includes('-pooler.')) url.hostname = url.hostname.replace('-pooler.', '.');
    return url.toString();
  } catch {
    return value;
  }
}
const ROOM_PG_URL = directRoomDatabaseUrl(process.env.ROOM_DATABASE_URL || process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || '');
const ROOM_USE_PG = Boolean(ROOM_PG_URL);
let pgPool = null;
let pgListener = null;
const ROOM_TTL_MS = Number(process.env.ROOM_TTL_MS || 24 * 60 * 60 * 1000);
// Each side can list up to five assets total: items plus the optional token leg.
const MAX_ITEMS = 5;
const SUI_NETWORK = process.env.SUI_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
const SUI_NETWORK_DEFAULTS = JSON.parse(readFileSync(new URL('../shared/sui-networks.json', import.meta.url), 'utf8'))[SUI_NETWORK];
const SUI_RPC_URL = process.env.SUI_RPC_URL || SUI_NETWORK_DEFAULTS.rpc;
const rooms = new Map();

// zkLogin signatures can only be verified with a client (it fetches the
// issuer's JWKs); plain Ed25519 works with or without one.
const suiClient = new SuiGrpcClient({ network: SUI_NETWORK, baseUrl: SUI_RPC_URL });
const suinsRpc = new SuiJsonRpcClient({ url: SUI_RPC_URL });
const nameCache = new Map();
const nonces = new Map();
function freshWsNonce(ws) {
  if (ws.nonce) nonces.delete(ws.nonce);
  if (nonces.size >= 20_000) {
    const current = now();
    for (const [key, entry] of nonces) {
      if (entry.used || current - entry.createdAt > 5 * 60 * 1000) nonces.delete(key);
      if (nonces.size <= 15_000) break;
    }
    if (nonces.size >= 20_000) return null;
  }
  const nonce = randomBytes(24).toString('hex');
  nonces.set(nonce, { createdAt: now(), used: false });
  ws.nonce = nonce;
  return nonce;
}
const SESSION_TTL_MS = Math.max(1, Number(process.env.ROOM_SESSION_TTL_HOURS || 168)) * 60 * 60 * 1000;
const DATA_DIR =
  process.env.ROOM_DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), 'data');
const DATA_FILE = join(DATA_DIR, 'rooms.json');
const OFFERS_FILE = join(DATA_DIR, 'offers.json');
const META_FILE = join(DATA_DIR, 'meta.json');
const CHAT_FILE = join(DATA_DIR, 'chat.json');
const CHAT_BACKUP = `${CHAT_FILE}.bak`;
const CHAT_DB_FILE = join(DATA_DIR, 'chat.sqlite');
const CHAT_DB_BACKUP = join(DATA_DIR, 'chat-backup.sqlite');
let chatDb = null;
const ROOM_STATE_DB_FILE = join(DATA_DIR, 'room-state.sqlite');
let roomStateDb = null;
let roomStateSweep = false;
const dirtyRooms = new Set();
const dirtyOffers = new Set();
const CHAT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const CHAT_MAX_PRIVATE_GROUPS = Math.max(1, Number(process.env.CHAT_MAX_PRIVATE_GROUPS || 2000));
const CHAT_TOKEN_TTL_SECONDS = Math.max(300, Number(process.env.CHAT_TOKEN_TTL_HOURS || 24) * 60 * 60);
const ROOM_SCHEMA_VERSION = Number(process.env.ROOM_SCHEMA_VERSION || 2);
const OFFER_TTL_MS = 24 * 60 * 60 * 1000;
const ROOM_MAX = Math.max(1, Number(process.env.ROOM_MAX || 50_000));
const WS_BACKPRESSURE_BYTES = Math.max(64 * 1024, Number(process.env.WS_BACKPRESSURE_BYTES || 1024 * 1024));
const KEEPER_SECRET = process.env.KEEPER_SECRET || '';
const PERMISSION_CHECK_SECRET = process.env.PERMISSION_CHECK_SECRET || '';
const AUTO_SETTLE_ENABLED = process.env.AUTO_SETTLE_ENABLED === 'true';
const APP_URL = (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');
const offers = new Map();
const RECEIPTS_DIR = join(DATA_DIR, 'receipts');
const SUI_GRAPHQL_URL = process.env.SUI_GRAPHQL_URL || SUI_NETWORK_DEFAULTS.graphql;
// Settlement v2 package IDs live in one shared registry consumed by the app,
// room server, agent API and indexer. Sui keeps a type's defining package id
// across upgrades, so the session/event type still points at the original.
const SETTLEMENT_V2 = JSON.parse(readFileSync(new URL('../shared/settlement-v2.json', import.meta.url), 'utf8'));
const V2_PACKAGE_IDS = [...new Set([SETTLEMENT_V2.current, ...SETTLEMENT_V2.legacy])];
const TRADE_EVENT_TYPES = new Set(
  String(process.env.TRADE_EVENT_TYPES || [
    '0xc14edc5c4f3891bff2eccf8deac58a58123622c93f6bd0293a790f784c6b44bd::events::SwapExecuted',
    ...V2_PACKAGE_IDS.map((id) => `${id}::session::SettlementCompleted`),
  ].join(','))
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
);
const TRADE_SESSION_TYPES = new Set(
  String(process.env.TRADE_SESSION_TYPES || [
    '0xc14edc5c4f3891bff2eccf8deac58a58123622c93f6bd0293a790f784c6b44bd::trade::TradeSession',
    '0x2f1d34339313274aabb5aac10dab6e54a15373d5fc3ac68d6b5027abf003bc19::session::TradeSession',
    ...V2_PACKAGE_IDS.map((id) => `${id}::session::TradeSession`),
  ].join(','))
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
);

function isTradeSessionType(type) {
  return TRADE_SESSION_TYPES.has(String(type || '').split('<')[0]);
}

mkdirSync(RECEIPTS_DIR, { recursive: true });

const now = () => Date.now();

let sessionSecret = null;

function getSessionSecret() {
  if (sessionSecret) return sessionSecret;
  const fromEnv = process.env.ROOM_SESSION_SECRET;
  if (fromEnv && fromEnv.length >= 32) {
    sessionSecret = fromEnv;
    return sessionSecret;
  }
  const file = join(DATA_DIR, 'session-secret');
  try {
    const existing = readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) {
      sessionSecret = existing;
      return sessionSecret;
    }
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[room] session secret read failed:', e.message);
  }
  mkdirSync(DATA_DIR, { recursive: true });
  const created = randomBytes(32).toString('hex');
  writeFileSync(file, created, { mode: 0o600 });
  sessionSecret = created;
  return sessionSecret;
}

function signSessionPayload(payload) {
  return createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
}

const SESSION_REVOCATIONS_FILE = join(DATA_DIR, 'session-revocations.json');
const revokedSessionJtis = new Map();
let revocationCacheIncomplete = false;
function pruneRevocations() {
  const current = now();
  for (const [jti, exp] of revokedSessionJtis) if (exp <= current) revokedSessionJtis.delete(jti);
}
function loadRevocations() {
  try {
    const rows = JSON.parse(readFileSync(SESSION_REVOCATIONS_FILE, 'utf8'));
    if (rows && typeof rows === 'object') for (const [jti, exp] of Object.entries(rows)) revokedSessionJtis.set(jti, Number(exp) || 0);
  } catch {}
  pruneRevocations();
}
function persistRevocations() {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(SESSION_REVOCATIONS_FILE, JSON.stringify(Object.fromEntries(revokedSessionJtis)), { mode: 0o600 });
  } catch (e) { console.warn('[room] revocation persist failed:', e.message); }
}
function revokeJti(jti, expMs) {
  if (!jti) return false;
  revokedSessionJtis.set(String(jti), Number(expMs) || now() + SESSION_TTL_MS);
  // The map is only a cache. A cache eviction must not make an unexpired
  // revocation valid again: verification falls back to the shared table.
  while (revokedSessionJtis.size > 10000) {
    const oldest = revokedSessionJtis.keys().next().value;
    revokedSessionJtis.delete(oldest);
    revocationCacheIncomplete = true;
  }
  persistRevocations();
  disconnectSessionsByJti(String(jti));
  if (ROOM_USE_PG) void persistSharedRevocation(String(jti), Number(expMs) || now() + SESSION_TTL_MS);
  return true;
}

async function persistSharedRevocation(jti, expMs) {
  if (!ROOM_USE_PG || !pgPool) return;
  try {
    await pgPool.query(
      `INSERT INTO ftw_session_revocations (jti, expires_at) VALUES ($1, $2)
       ON CONFLICT (jti) DO UPDATE SET expires_at = GREATEST(ftw_session_revocations.expires_at, EXCLUDED.expires_at)`,
      [jti, expMs],
    );
    await pgPool.query('SELECT pg_notify($1, $2)', ['ftw_session_revocations', JSON.stringify({ jti, exp: expMs })]);
  } catch (error) {
    console.warn('[room] shared revocation write failed:', error.message);
  }
}

function disconnectSessionsByJti(jti) {
  for (const ws of wss.clients) {
    if (ws.sessionJti !== jti && ws.chatJti !== jti) continue;
    try { ws.close(4001, 'Session revoked'); } catch {}
  }
}
function parseSessionToken(token) {
  if (typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = signSessionPayload(payload);
  if (signature.length !== expected.length) return null;
  try {
    if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch { return null; }
}
loadRevocations();

function issueSession(address) {
  const payload = Buffer.from(
    JSON.stringify({ a: address, e: now() + SESSION_TTL_MS, j: randomBytes(18).toString('base64url') }),
  ).toString('base64url');
  return `${payload}.${signSessionPayload(payload)}`;
}

async function isSessionRevoked(jti) {
  const id = String(jti || '');
  if (!id) return false;
  if (revokedSessionJtis.has(id)) return true;
  if (!ROOM_USE_PG || !pgPool || !revocationCacheIncomplete) return false;
  try {
    const result = await pgPool.query(
      'SELECT expires_at FROM ftw_session_revocations WHERE jti = $1 AND expires_at > $2',
      [id, now()],
    );
    const row = result.rows[0];
    if (!row) return false;
    if (revokedSessionJtis.size < 10000) revokedSessionJtis.set(id, Number(row.expires_at));
    return true;
  } catch (error) {
    // Unknown revocation state must fail closed.
    console.warn('[room] revocation lookup failed:', error.message);
    return true;
  }
}

async function verifySession(token, address) {
  const data = parseSessionToken(token);
  if (!data || data.a !== address || Number(data.e) <= now()) return false;
  if (data.j && await isSessionRevoked(data.j)) return false;
  return true;
}

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function originOf(value) {
  try { return new URL(String(value || '')).origin.toLowerCase(); } catch { return ''; }
}
const RECEIPT_APP_ORIGINS = new Set([
  originOf(process.env.APP_URL || 'https://ftw-ag-v2.vercel.app'),
  'https://ftw.ag',
  'https://www.ftw.ag',
  'https://ftw-ag-v2.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
].filter(Boolean));

function safeAppUrl(value) {
  const origin = originOf(value);
  if (origin && RECEIPT_APP_ORIGINS.has(origin)) return origin;
  return String(process.env.APP_URL || 'https://ftw-ag-v2.vercel.app').replace(/\/$/, '');
}

const receiptUploads = new Map();
const RECEIPT_UPLOAD_WINDOW_MS = 10 * 60 * 1000;
const RECEIPT_UPLOAD_MAX = 20;
const RECEIPT_MAX_FILES = 5000;

function receiptUploadAllowed(ip) {
  const nowMs = now();
  if (receiptUploads.size > 20_000) {
    for (const [key, list] of receiptUploads) {
      if (!list.length || nowMs - list[list.length - 1] >= RECEIPT_UPLOAD_WINDOW_MS) receiptUploads.delete(key);
      if (receiptUploads.size <= 15_000) break;
    }
  }
  const recent = (receiptUploads.get(ip) || []).filter((at) => nowMs - at < RECEIPT_UPLOAD_WINDOW_MS);
  if (recent.length >= RECEIPT_UPLOAD_MAX) {
    receiptUploads.set(ip, recent);
    return false;
  }
  recent.push(nowMs);
  receiptUploads.set(ip, recent);
  return true;
}
setInterval(() => {
  const current = now();
  for (const [key, list] of receiptUploads) {
    if (!list.length || current - list[list.length - 1] >= RECEIPT_UPLOAD_WINDOW_MS) receiptUploads.delete(key);
  }
}, 60_000).unref();

function isPng(buffer) {
  return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

function cleanItems(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 9).map((item) => ({
    name: String(item?.name || 'item').slice(0, 200),
    type: String(item?.type || '').slice(0, 512),
  }));
}

function receiptPublicUrl(req, digest) {
  return `${publicRoomOrigin(req)}/t/${digest}`;
}

const PUBLIC_ROOM_HOSTS = new Set([
  'ftw.ag',
  'www.ftw.ag',
  'ftw-ag-room.onrender.com',
  'ftw-ag-v2.vercel.app',
  `localhost:${PORT}`,
  `127.0.0.1:${PORT}`,
]);
try { PUBLIC_ROOM_HOSTS.add(new URL(APP_URL).host.toLowerCase()); } catch {}
function publicRoomOrigin(req) {
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
  const host = forwardedHost || String(req.headers.host || '').toLowerCase();
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const proto = forwardedProto === 'https' ? 'https' : 'http';
  if (PUBLIC_ROOM_HOSTS.has(host)) return `${proto}://${host}`;
  return String(process.env.ROOM_PUBLIC_URL || 'https://ftw-ag-room.onrender.com').replace(/\/$/, '');
}

function offerPage(offer) {
  const names = offer.items.map((item) => item.name).join(' · ') || 'a basket';
  const title = `${names} — offered for ${offer.wants}`;
  const description = `${offer.items.length} item(s) on FTW.AG. Direct barter, settled atomically on Sui. No custody, no token.`;
  const image =
    offer.items.find((item) => item.image)?.image ||
    'https://placehold.co/1200x630/0f172a/22d3ee/png?text=FTW.AG';
  const target = `${APP_URL}/?room=${encodeURIComponent(offer.roomId)}&offer=${encodeURIComponent(offer.id)}`;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8" />
<title>${escapeHtml(title)} · FTW.AG</title>
<meta property="og:type" content="website" />
<meta property="og:title" content="${escapeHtml(title)}" />
<meta property="og:description" content="${escapeHtml(description)}" />
<meta property="og:image" content="${escapeHtml(image)}" />
<meta property="og:url" content="${escapeHtml(target)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${escapeHtml(title)}" />
<meta name="twitter:description" content="${escapeHtml(description)}" />
<meta name="twitter:image" content="${escapeHtml(image)}" />
<meta http-equiv="refresh" content="0;url=${escapeHtml(target)}" />
</head><body>
<p>${escapeHtml(title)}</p>
<p><a href="${escapeHtml(target)}">Open this offer on FTW.AG</a></p>
</body></html>`;
}

function getRoomStateDb() {
  if (roomStateDb) return roomStateDb;
  mkdirSync(DATA_DIR, { recursive: true });
  roomStateDb = new DatabaseSync(ROOM_STATE_DB_FILE);
  roomStateDb.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, state TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS offers (id TEXT PRIMARY KEY, state TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS room_state_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  return roomStateDb;
}

function roomStateMigrated() {
  return Boolean(getRoomStateDb().prepare("SELECT 1 AS ok FROM room_state_meta WHERE key = 'json-imported'").get());
}

function loadOffers() {
  try {
    const list = [];
    for (const row of getRoomStateDb().prepare('SELECT state FROM offers').all()) {
      try { list.push(JSON.parse(row.state)); } catch {}
    }
    if (!roomStateMigrated()) {
      try {
        const legacy = JSON.parse(readFileSync(OFFERS_FILE, 'utf8'));
        if (Array.isArray(legacy)) list.push(...legacy);
        roomStateSweep = true;
      } catch (e) {
        if (e.code !== 'ENOENT') console.warn('[room] offers load failed:', e.message);
      }
    }
    for (const offer of list) {
      if (offer && offer.id && offer.roomId) offers.set(offer.id, offer);
    }
    if (offers.size) console.log(`[room] restored ${offers.size} offer(s)`);
  } catch (e) {
    console.warn('[room] offers store read failed:', e.message);
  }
}

function resetIfSchemaChanged() {
  try {
    const meta = JSON.parse(readFileSync(META_FILE, 'utf8'));
    if (Number(meta?.schemaVersion) === ROOM_SCHEMA_VERSION) return false;
  } catch {
    /* missing or unreadable: treat as legacy */
  }
  rooms.clear();
  offers.clear();
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(META_FILE, JSON.stringify({ schemaVersion: ROOM_SCHEMA_VERSION, resetAt: now() }));
    writeFileSync(DATA_FILE, '[]');
    writeFileSync(OFFERS_FILE, '[]');
    const db = getRoomStateDb();
    db.exec('DELETE FROM rooms; DELETE FROM offers; DELETE FROM room_state_meta;');
  } catch (e) {
    console.warn('[room] schema reset write failed:', e.message);
  }
  console.log(`[room] hard reset to schema v${ROOM_SCHEMA_VERSION}; legacy rooms/offers cleared`);
  return true;
}

function hydrateStoredRoom(room, sockets = new Set()) {
  if (!room || typeof room.id !== 'string') return null;
  room.sockets = sockets;
  room.revokedMandates = Array.isArray(room.revokedMandates)
    ? room.revokedMandates.filter((entry) => entry && typeof entry === 'object'
      && typeof entry.mandateId === 'string' && typeof entry.principal === 'string')
    : [];
  room.seen = { maker: 0, taker: 0, ...(room.seen || {}) };
  room.accepted = { maker: false, taker: false, ...(room.accepted || {}) };
  room.acceptVersion = { maker: 0, taker: 0, ...(room.acceptVersion || {}) };
  room.confirmVersion = { maker: 0, taker: 0, ...(room.confirmVersion || {}) };
  room.items = { maker: [], taker: [], ...(room.items || {}) };
  room.settlement = room.settlement === 'v2' ? 'v2' : room.settlement === 'canonical' ? 'canonical' : 'legacy';
  room.autoSettle = AUTO_SETTLE_ENABLED && room.autoSettle === true;
  room.allowlist = Array.isArray(room.allowlist) ? room.allowlist.map((a) => String(a).toLowerCase()) : [];
  room.access = room.access === 'credentialed' ? 'allowlist' : room.access === 'allowlist' && room.allowlist.length > 0 ? 'allowlist' : 'open';
  room.version = Number(room.version) || 1;
  room.createdAt = Number(room.createdAt) || now();
  room.updatedAt = Number(room.updatedAt) || now();
  rooms.set(room.id, room);
  return room;
}

function loadRooms() {
  try {
    const list = [];
    for (const row of getRoomStateDb().prepare('SELECT state FROM rooms').all()) {
      try { list.push(JSON.parse(row.state)); } catch {}
    }
    if (!roomStateMigrated()) {
      try {
        const legacy = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
        if (Array.isArray(legacy)) list.push(...legacy);
        roomStateSweep = true;
      } catch (e) {
        if (e.code !== 'ENOENT') console.warn('[room] load failed:', e.message);
      }
    }
    for (const room of list) hydrateStoredRoom(room);
    if (rooms.size) console.log(`[room] restored ${rooms.size} room(s)`);
  } catch (e) {
    console.warn('[room] room store read failed:', e.message);
  }
}

let persistTimer = null;

function persistNow() {
  try {
    const db = getRoomStateDb();
    const upsertRoom = db.prepare('INSERT INTO rooms (id, state, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at');
    const upsertOffer = db.prepare('INSERT INTO offers (id, state, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state, created_at = excluded.created_at');
    const serializeRoom = ({ sockets, ...room }) => JSON.stringify(room);
    db.exec('BEGIN IMMEDIATE');
    if (roomStateSweep) {
      db.exec('DELETE FROM rooms; DELETE FROM offers;');
      for (const room of rooms.values()) upsertRoom.run(room.id, serializeRoom(room), Number(room.updatedAt) || 0);
      for (const offer of offers.values()) upsertOffer.run(offer.id, JSON.stringify(offer), Number(offer.createdAt) || 0);
    } else {
      for (const id of dirtyRooms) {
        const room = rooms.get(id);
        if (room) upsertRoom.run(id, serializeRoom(room), Number(room.updatedAt) || 0);
        else db.prepare('DELETE FROM rooms WHERE id = ?').run(id);
      }
      for (const id of dirtyOffers) {
        const offer = offers.get(id);
        if (offer) upsertOffer.run(id, JSON.stringify(offer), Number(offer.createdAt) || 0);
        else db.prepare('DELETE FROM offers WHERE id = ?').run(id);
      }
    }
    db.prepare("INSERT INTO room_state_meta (key, value) VALUES ('json-imported', '1') ON CONFLICT(key) DO NOTHING").run();
    db.exec('COMMIT');
    dirtyRooms.clear();
    dirtyOffers.clear();
    roomStateSweep = false;
  } catch (e) {
    try { getRoomStateDb().exec('ROLLBACK'); } catch {}
    console.warn('[room] persist failed:', e.message);
  }
}

function persist(room = null, offerId = null) {
  // In Postgres mode the websocket wrapper writes the whole room atomically.
  if (ROOM_USE_PG) return;
  if (room) dirtyRooms.add(room.id);
  if (offerId) dirtyOffers.add(offerId);
  if (!room && !offerId) roomStateSweep = true;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistNow();
  }, 100);
  persistTimer.unref?.();
}
const PG_CHANNEL = 'ftw_room_changes';
const PG_REVOCATION_CHANNEL = 'ftw_session_revocations';
const PG_CHAT_CHANNEL = 'ftw_chat_changes';
const PG_ROOM_LOCK = '__ftw_room_create__';
// Verify the database certificate by default. PGSSL_INSECURE=1 is an explicit
// break-glass switch for local/emergency use; never leave it set in production.
const pgSsl = process.env.PGSSL === '0'
  ? false
  : { rejectUnauthorized: process.env.PGSSL_INSECURE !== '1' };

async function pgUpsertRoom(client, room) {
  const { sockets, ...state } = room;
  await client.query(
    `INSERT INTO ftw_rooms (id, state, updated_at) VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state, updated_at = EXCLUDED.updated_at`,
    [room.id, JSON.stringify(stripNulStrings(state)), Number(room.updatedAt) || 0],
  );
}

function pgStoredState(room) {
  const { sockets, ...state } = room;
  return JSON.stringify(state);
}

function pgRoomFanoutState(room) {
  const { sockets, seen, ...state } = room;
  return JSON.stringify(state);
}

async function pgUpsertRoomAndCommit(client, room, targetId, notify) {
  const { sockets, ...state } = room;
  const id = client.escapeLiteral(String(room.id));
  const stateJson = client.escapeLiteral(JSON.stringify(stripNulStrings(state)));
  const updatedAt = Number(room.updatedAt) || 0;
  const notifySql = notify
    ? `SELECT pg_notify(${client.escapeLiteral(PG_CHANNEL)}, ${client.escapeLiteral(String(targetId))}) FROM up`
    : 'SELECT 1 FROM up';
  await client.query(`
    WITH up AS (
      INSERT INTO ftw_rooms (id, state, updated_at) VALUES (${id}, ${stateJson}::jsonb, ${updatedAt})
      ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state, updated_at = EXCLUDED.updated_at
      RETURNING 1
    )
    ${notifySql};
    COMMIT;
  `);
}

async function pgUpsertOffer(client, offer) {
  await client.query(
    `INSERT INTO ftw_offers (id, room_id, state, created_at) VALUES ($1, $2, $3::jsonb, $4)
     ON CONFLICT (id) DO UPDATE SET room_id = EXCLUDED.room_id, state = EXCLUDED.state, created_at = EXCLUDED.created_at`,
    [offer.id, String(offer.roomId || ''), JSON.stringify(stripNulStrings(offer)), Number(offer.createdAt) || 0],
  );
}

function stripNulStrings(value) {
  if (typeof value === 'string') return value.replace(/\u0000/g, '');
  if (Array.isArray(value)) return value.map(stripNulStrings);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[key.replace(/\u0000/g, '')] = stripNulStrings(entry);
    return out;
  }
  return value;
}

async function pgApplyRemoteRoom(roomId) {
  const id = String(roomId || '').trim().toUpperCase();
  if (!id) return;
  const [roomResult, offerResult] = await Promise.all([
    pgPool.query('SELECT state FROM ftw_rooms WHERE id = $1', [id]),
    pgPool.query('SELECT state FROM ftw_offers WHERE room_id = $1', [id]),
  ]);
  const old = rooms.get(id);
  const sockets = old?.sockets || new Set();
  const roomOffers = () => [...offers.values()]
    .filter((offer) => String(offer.roomId || '') === id)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const oldSnapshot = old ? { room: publicRoom(old), offers: roomOffers() } : null;
  if (!roomResult.rows[0]) {
    rooms.delete(id);
    return;
  }
  for (const [offerId, offer] of offers) if (String(offer.roomId || '') === id) offers.delete(offerId);
  for (const row of offerResult.rows) {
    const offer = row.state;
    if (offer?.id && offer.roomId) offers.set(offer.id, offer);
  }
  const fresh = hydrateStoredRoom(roomResult.rows[0].state, sockets);
  const oldRevoked = old ? JSON.stringify(old.revokedMandates || []) : null;
  const revokedChanged = fresh && JSON.stringify(fresh.revokedMandates || []) !== oldRevoked;
  const detached = revokedChanged ? retireRevokedMandateSockets(fresh) : 0;
  if (fresh && (detached > 0 || !oldSnapshot || !isDeepStrictEqual(oldSnapshot, { room: publicRoom(fresh), offers: roomOffers() }))) {
    broadcast(fresh);
  }
}

let pgListenerRetry = null;
const roomOperationQueues = new Map();
function serializeRoomOperation(id, task) {
  const key = String(id || '').trim().toUpperCase() || '__room_create__';
  const previous = roomOperationQueues.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(task);
  const guarded = current.catch(() => {}).finally(() => {
    if (roomOperationQueues.get(key) === guarded) roomOperationQueues.delete(key);
  });
  roomOperationQueues.set(key, guarded);
  return current;
}

async function resyncRoomStateFromPostgres() {
  const result = await pgPool.query('SELECT id FROM ftw_rooms');
  const ids = new Set(result.rows.map((row) => String(row.id).toUpperCase()));
  for (const id of ids) {
    await serializeRoomOperation(id, () => pgApplyRemoteRoom(id));
  }
  for (const id of [...rooms.keys()]) {
    if (!ids.has(String(id).toUpperCase())) {
      await serializeRoomOperation(id, () => pgApplyRemoteRoom(id));
    }
  }
}

function scheduleRoomPgListenerReconnect() {
  if (pgListenerRetry) return;
  pgListenerRetry = setTimeout(async () => {
    pgListenerRetry = null;
    try {
      await startRoomPgListener();
      console.log('[room] pg listener reconnected');
    } catch (error) {
      console.warn('[room] pg listener reconnect failed:', error.message);
      scheduleRoomPgListenerReconnect();
    }
  }, 2000);
  pgListenerRetry.unref?.();
}

async function startRoomPgListener() {
  const client = new pg.Client({ connectionString: ROOM_PG_URL, ssl: pgSsl });
  pgListener = client;
  let closed = false;
  const lost = (error) => {
    if (error) console.warn('[room] pg listener error:', error.message);
    if (closed) return;
    closed = true;
    if (pgListener === client) pgListener = null;
    scheduleRoomPgListenerReconnect();
  };
  client.on('notification', (message) => {
    if (message.channel === PG_CHAT_CHANNEL) {
      try {
        const data = JSON.parse(message.payload);
        if (data?.type === 'chat_message' && data.room && data.message) broadcastChat(data.room, data.message);
        else if (data?.type === 'chat_deleted' && data.room && data.id) broadcastChatDeleted(data.room, data.id);
      } catch {}
      return;
    }
    if (message.channel === PG_REVOCATION_CHANNEL) {
      try {
        const data = JSON.parse(message.payload);
        const jti = String(data?.jti || '');
        const exp = Number(data?.exp || 0);
        if (jti && exp > now()) {
          revokedSessionJtis.set(jti, exp);
          disconnectSessionsByJti(jti);
        }
      } catch {}
      return;
    }
    if (message.channel !== PG_CHANNEL) return;
    void serializeRoomOperation(message.payload, () => pgApplyRemoteRoom(message.payload))
      .catch((error) => console.warn('[room] pg notification failed:', error.message));
  });
  client.on('error', lost);
  client.on('end', () => lost());
  await client.connect();
  await client.query(`LISTEN ${PG_CHANNEL}; LISTEN ${PG_REVOCATION_CHANNEL}; LISTEN ${PG_CHAT_CHANNEL}`);
  await resyncRoomStateFromPostgres();
}

async function initRoomPostgres() {
  pgPool = new pg.Pool({
    connectionString: ROOM_PG_URL,
    ssl: pgSsl,
    max: Math.max(1, Number(process.env.ROOM_PG_POOL_MAX || 5)),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pgPool.on('error', (error) => console.warn('[room] pg pool error:', error.message));
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS ftw_rooms (
      id TEXT PRIMARY KEY,
      state JSONB NOT NULL,
      updated_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ftw_offers (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      state JSONB NOT NULL,
      created_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ftw_offers_room_idx ON ftw_offers (room_id);
    CREATE TABLE IF NOT EXISTS ftw_room_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ftw_session_revocations (
      jti TEXT PRIMARY KEY,
      expires_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ftw_rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      reset_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ftw_auth_replays (
      key TEXT PRIMARY KEY,
      expires_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ftw_ws_connection_leases (
      id TEXT PRIMARY KEY,
      ip TEXT NOT NULL,
      expires_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ftw_ws_connection_leases_ip_idx ON ftw_ws_connection_leases (ip);
    CREATE TABLE IF NOT EXISTS ftw_chat_rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      members JSONB NOT NULL DEFAULT '[]'::jsonb,
      creator TEXT,
      visibility TEXT NOT NULL DEFAULT 'members',
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ftw_chat_messages (
      seq BIGSERIAL PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      room TEXT NOT NULL,
      address TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ftw_chat_messages_room_seq ON ftw_chat_messages (room, seq);
    CREATE INDEX IF NOT EXISTS ftw_chat_messages_created ON ftw_chat_messages (created_at);
    CREATE TABLE IF NOT EXISTS ftw_chat_reads (
      address TEXT NOT NULL,
      room TEXT NOT NULL,
      read_at BIGINT NOT NULL,
      PRIMARY KEY (address, room)
    );
  `);

  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [PG_ROOM_LOCK]);
    const meta = await client.query("SELECT 1 AS found FROM ftw_room_meta WHERE key = 'local-imported'");
    if (!meta.rows[0]) {
      // Move the existing single-node state into Postgres exactly once. Keep
      // the local files as a cold backup; Postgres is authoritative after this.
      if (!resetIfSchemaChanged()) {
        loadRooms();
        loadOffers();
      }
      for (const room of rooms.values()) await pgUpsertRoom(client, room);
      for (const offer of offers.values()) await pgUpsertOffer(client, offer);
      // Do not claim migration completion for an empty local directory: a
      // duplicate/blank service must not poison the marker for the real one.
      if (rooms.size || offers.size) {
        await client.query("INSERT INTO ftw_room_meta (key, value) VALUES ('local-imported', '1') ON CONFLICT (key) DO NOTHING");
      }
      await client.query('COMMIT');
      console.log(`[room] Postgres authority; migrated ${rooms.size} room(s), ${offers.size} offer(s)`);
    } else {
      await client.query('COMMIT');
      const [roomRows, offerRows] = await Promise.all([
        pgPool.query('SELECT state FROM ftw_rooms'),
        pgPool.query('SELECT state FROM ftw_offers'),
      ]);
      for (const row of roomRows.rows) hydrateStoredRoom(row.state);
      for (const row of offerRows.rows) if (row.state?.id && row.state?.roomId) offers.set(row.state.id, row.state);
      console.log(`[room] Postgres authority; restored ${rooms.size} room(s), ${offers.size} offer(s)`);
    }
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    client.release();
    throw error;
  }
  client.release();
  // Session tokens must verify on every gateway. Store one shared secret in
  // Postgres unless an explicit common ROOM_SESSION_SECRET is configured.
  if (!process.env.ROOM_SESSION_SECRET) {
    const existing = await pgPool.query("SELECT value FROM ftw_room_meta WHERE key = 'session-secret'");
    if (!existing.rows[0]?.value) {
      const candidate = getSessionSecret();
      await pgPool.query(
        "INSERT INTO ftw_room_meta (key, value) VALUES ('session-secret', $1) ON CONFLICT (key) DO NOTHING",
        [candidate],
      );
    }
    const shared = await pgPool.query("SELECT value FROM ftw_room_meta WHERE key = 'session-secret'");
    if (String(shared.rows[0]?.value || '').length >= 32) sessionSecret = String(shared.rows[0].value);
  }
  const revoked = await pgPool.query('SELECT jti, expires_at FROM ftw_session_revocations');
  for (const row of revoked.rows) {
    if (Number(row.expires_at) > now()) revokedSessionJtis.set(String(row.jti), Number(row.expires_at));
  }
  if (revokedSessionJtis.size > 10000) revocationCacheIncomplete = true;
  await startRoomPgListener();
}

async function handleRoomMessage(ws, msg) {
  if (!ROOM_USE_PG) return handle(ws, msg);
  const type = String(msg?.type || '');
  if (type === 'list_rooms') return handle(ws, msg);
  const create = type === 'create';
  const rawRequestedId = create ? '' : String(msg?.roomId ?? ws.roomId ?? '');
  const requestedId = rawRequestedId.trim().toUpperCase();
  if (!create && rawRequestedId && !/^[A-Z0-9]{4,64}$/.test(requestedId)) return fail(ws, 'Invalid room id.');
  if (!create && !requestedId) return handle(ws, msg);
  const lockKey = create ? PG_ROOM_LOCK : `room:${requestedId}`;
  const client = await pgPool.connect();
  try {
    const lockSql = lockKey.replace(/'/g, "''");
    const incoming = requestedId ? `SELECT state FROM ftw_rooms WHERE id = '${requestedId}';` : '';
    const lockResults = await client.query(
      `BEGIN; SET LOCAL lock_timeout = '15s'; SELECT pg_advisory_xact_lock(hashtextextended('${lockSql}', 0)); ${incoming}`,
    );
    if (requestedId) {
      const result = Array.isArray(lockResults) ? lockResults[lockResults.length - 1] : lockResults;
      if (result.rows[0]) {
        hydrateStoredRoom(result.rows[0].state, rooms.get(requestedId)?.sockets || new Set());
      } else {
        rooms.delete(requestedId);
      }
    }
    const beforeRoom = requestedId ? rooms.get(requestedId) : null;
    const beforeRoomState = beforeRoom ? pgStoredState(beforeRoom) : null;
    const beforeFanoutState = beforeRoom ? pgRoomFanoutState(beforeRoom) : null;
    const beforeOffers = [...offers.values()].filter((offer) => offer.roomId === requestedId).map((offer) => offer.id).sort().join(',');
    await handle(ws, msg, client);
    const targetId = requestedId || ws.roomId || '';
    const room = targetId ? rooms.get(targetId) : null;
    for (const offer of offers.values()) if (offer.roomId === targetId) await pgUpsertOffer(client, offer);
    const afterOffers = [...offers.values()].filter((offer) => offer.roomId === targetId).map((offer) => offer.id).sort().join(',');
    const storedChanged = room ? pgStoredState(room) !== beforeRoomState : beforeRoomState !== null;
    const fanoutChanged = room ? (pgRoomFanoutState(room) !== beforeFanoutState || afterOffers !== beforeOffers) : false;
    let committed = false;
    if (room && storedChanged) {
      await pgUpsertRoomAndCommit(client, room, targetId, fanoutChanged);
      committed = true;
    } else {
      if (room && fanoutChanged) await client.query('SELECT pg_notify($1, $2)', [PG_CHANNEL, targetId]);
    }
    if (!committed) await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function pgDeleteExpiredRooms(roomIds, offerIds, cutoff) {
  if (roomIds.length) {
    await pgPool.query(
      'DELETE FROM ftw_rooms WHERE id = ANY($1::text[]) AND updated_at < $2',
      [roomIds, Number(cutoff) || 0],
    );
  }
  if (offerIds.length) {
    await pgPool.query(
      'DELETE FROM ftw_offers WHERE id = ANY($1::text[]) AND created_at < $2',
      [offerIds, Number(cutoff) || 0],
    );
  }
}

async function pgSyncChangedRoom(room) {
  if (!ROOM_USE_PG) return;
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`room:${room.id}`]);
    await pgUpsertRoom(client, room);
    await client.query('SELECT pg_notify($1, $2)', [PG_CHANNEL, room.id]);
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    console.warn('[room] pg save failed:', error.message);
  } finally {
    client.release();
  }
}

const roomId = () => randomBytes(6).toString('hex').toUpperCase();
function freshRoomId() { let id = roomId(); while (rooms.has(id)) id = roomId(); return id; }
function freshOfferId() { let id = randomBytes(8).toString('hex').toUpperCase(); while (offers.has(id)) id = randomBytes(8).toString('hex').toUpperCase(); return id; }
const validAddress = (a) => typeof a === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(a);
const validAllowlist = (list) => Array.isArray(list) && list.length <= 20;

async function resolveAllowlist(list) {
  if (!validAllowlist(list)) throw new Error('Allowlist must be an array of at most 20 wallets.');
  const out = [];
  for (const raw of list) {
    const value = String(raw || '').trim();
    if (!value) continue;
    if (validAddress(value)) {
      out.push(value.toLowerCase());
      continue;
    }
    if (!/^[a-z0-9][a-z0-9-]*\.sui$/i.test(value)) {
      throw new Error(`Invalid allowlist entry: ${value}`);
    }
    let resolved = null;
    try {
      const response = await suiClient.resolveNameServiceAddress({ name: value.toLowerCase() });
      resolved = typeof response === 'string' ? response : response?.address;
    } catch {}
    if (!resolved || !validAddress(String(resolved))) {
      throw new Error(`SuiNS name not found: ${value}`);
    }
    out.push(String(resolved).toLowerCase());
  }
  return [...new Set(out)];
}
function sideOf(room, address) {
  if (room.maker === address) return 'maker';
  if (room.taker === address) return 'taker';
  return null;
}

// A normal socket is the seated wallet. A delegated socket is the agent's
// authenticated key; its principal is the wallet that owns the seat.
function seatAddress(ws) {
  return ws.principal || ws.address;
}

function clearDelegation(ws) {
  ws.principal = null;
  ws.mandate = null;
  ws.mandateId = null;
}

function retireRevokedMandateSockets(room) {
  const revoked = new Set((Array.isArray(room.revokedMandates) ? room.revokedMandates : [])
    .map((entry) => `${String(entry.mandateId || '').toLowerCase()}:${String(entry.principal || '').toLowerCase()}`));
  let detached = 0;
  for (const socket of [...room.sockets]) {
    if (!socket.mandateId) continue;
    const key = `${String(socket.mandateId).toLowerCase()}:${String(socket.principal || '').toLowerCase()}`;
    if (!revoked.has(key)) continue;
    room.sockets.delete(socket);
    socket.roomId = null;
    clearDelegation(socket);
    send(socket, { type: 'room_ended', reason: 'The room mandate was revoked.' });
    detached += 1;
  }
  return detached;
}

function resetAccepted(room) {
  room.accepted = { maker: false, taker: false };
  room.acceptVersion = { maker: 0, taker: 0 };
  room.confirmVersion = { maker: 0, taker: 0 };
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) : '';
}
function cleanList(value, maxItems, maxLen) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => cleanText(item, maxLen).toLowerCase()).filter(Boolean))].slice(0, maxItems);
}
async function nameFor(address) {
  const key = String(address || '').toLowerCase();
  if (!key) return null;
  const hit = nameCache.get(key);
  if (hit && hit.until > now()) return hit.name;
  try {
    const result = await suinsRpc.defaultNameServiceName({ address: key });
    const name = result?.data?.name || null;
    nameCache.set(key, { name, until: now() + 10 * 60 * 1000 });
    boundCache(nameCache);
    return name;
  } catch {
    nameCache.set(key, { name: null, until: now() + 60 * 1000 });
    boundCache(nameCache);
    return null;
  }
}

async function onchainMessagingPermission(groupId, address, permission) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(groupId) || !/^0x[0-9a-fA-F]{1,64}$/.test(address)) return false;
  const allowed = new Set(['MessagingSender', 'MessagingReader', 'MessagingEditor', 'MessagingDeleter']);
  if (!allowed.has(permission)) return false;
  const group = await suiClient.getObject({ objectId: groupId, include: { json: true } });
  const tableId = group.object?.json?.permissions?.id;
  if (!tableId) return false;
  const raw = address.replace(/^0x/, '').toLowerCase().padStart(64, '0');
  const field = await suiClient.getDynamicField({
    parentId: String(tableId),
    name: { type: 'address', bcs: new Uint8Array(Buffer.from(raw, 'hex')) },
  });
  const fieldId = field.dynamicField?.fieldId;
  if (!fieldId) return false;
  const row = await suiClient.getObject({ objectId: String(fieldId), include: { json: true } });
  const contents = row.object?.json?.value?.contents;
  return Array.isArray(contents) && contents.some((value) => String(value).endsWith(`::${permission}`));
}

function publicRoom(room) {
  return {
    id: room.id,
    maker: room.maker,
    taker: room.taker,
    items: room.items,
    accepted: room.accepted,
    acceptVersion: room.acceptVersion,
    confirmVersion: room.confirmVersion,
    seen: room.seen,
    stage: room.stage,
    access: room.access === 'allowlist' ? 'allowlist' : 'open',
    allowlistCount: Array.isArray(room.allowlist) ? room.allowlist.length : 0,
    settlement: room.settlement === 'v2' ? 'v2' : room.settlement === 'canonical' ? 'canonical' : 'legacy',
    sessionId: room.sessionId,
    deadlineMs: room.deadlineMs ?? null,
    settleDigest: room.settleDigest ?? null,
    version: room.version,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
    name: room.name || '',
    description: room.description || '',
    tags: room.tags || [],
    assets: room.assets || [],
    rfq: room.rfq || null,
    hostName: room.hostName || null,
    listed: room.listed !== false,
  };
}

function send(ws, msg) {
  if (ws.readyState !== 1) return;
  // A slow consumer must not turn into unbounded per-socket buffering.
  if (ws.bufferedAmount > WS_BACKPRESSURE_BYTES) {
    ws.terminate();
    return;
  }
  ws.send(JSON.stringify(msg));
}

function broadcast(room) {
  for (const ws of room.sockets) send(ws, { type: 'room', room: publicRoom(room) });
}

function detachSocketFromRoom(ws) {
  if (!ws.roomId) return;
  const previous = getRoom(ws.roomId);
  if (previous) {
    previous.sockets.delete(ws);
    broadcast(previous);
  }
  ws.roomId = null;
}

function getRoom(id) {
  return rooms.get(String(id || '').toUpperCase()) || null;
}

function touch(room) {
  room.version += 1;
  room.updatedAt = now();
  persist(room);
}

function fail(ws, error) {
  send(ws, { type: 'error', error });
}

async function handle(ws, msg, dbClient = null) {
  if (!ws.address) return fail(ws, 'Sign the nonce first.');

  if (msg.type === 'attach_mandate') {
    if (ws.mandateId) return fail(ws, 'A room mandate is already attached to this socket.');
    if (ws.roomId) return fail(ws, 'Leave the current room before attaching a room mandate.');
    const mandate = msg.mandate;
    if (!mandate || typeof mandate !== 'object' || Array.isArray(mandate)) return fail(ws, 'A room mandate is required.');
    if (String(mandate.agent || '').toLowerCase() !== String(ws.address).toLowerCase()) {
      return fail(ws, 'That room mandate is for a different agent.');
    }
    try {
      await verifyRoomMandate(mandate, { now: now(), client: suiClient, verifySignature: isValidPersonalMessageSignature });
    } catch (error) {
      return fail(ws, error instanceof Error ? error.message : 'Invalid room mandate.');
    }
    const target = getRoom(mandate.roomId);
    if (!target) return fail(ws, 'Room not found.');
    if (target.stage !== 'lobby') return fail(ws, 'Delegated offers are only available in the lobby.');
    const principal = String(mandate.principal).toLowerCase();
    const revoked = (Array.isArray(target.revokedMandates) ? target.revokedMandates : [])
      .some((entry) => String(entry.mandateId || '').toLowerCase() === String(mandate.id).toLowerCase()
        && String(entry.principal || '').toLowerCase() === principal);
    if (revoked) return fail(ws, 'That room mandate has been revoked.');
    const linkedSide = sideOf(target, principal);
    if (!linkedSide) return fail(ws, 'The mandate principal is not a room participant.');
    if (mandate.seat !== linkedSide) return fail(ws, 'The mandate seat does not match the principal.');
    const otherSeat = linkedSide === 'maker' ? 'taker' : 'maker';
    if (!target[otherSeat] || String(target[otherSeat]).toLowerCase() !== String(mandate.counterparty).toLowerCase()) {
      return fail(ws, 'The mandate counterparty does not match the room.');
    }
    if (!mandate.actions.includes('offer')) return fail(ws, 'This room mandate does not authorize offers.');
    ws.principal = principal;
    ws.mandate = mandate;
    ws.mandateId = String(mandate.id).toLowerCase();
    ws.roomId = target.id;
    target.sockets.add(ws);
    send(ws, {
      type: 'mandate_attached',
      roomId: target.id,
      role: linkedSide,
      principal,
      agent: ws.address,
      mandateId: ws.mandateId,
    });
    send(ws, { type: 'room', room: publicRoom(target), role: linkedSide });
    return;
  }

  if (msg.type === 'revoke_mandate') {
    if (ws.mandateId) return fail(ws, 'A delegated agent cannot revoke a mandate.');
    const revocation = msg.revocation;
    if (!revocation || typeof revocation !== 'object' || Array.isArray(revocation)) {
      return fail(ws, 'A room mandate revocation is required.');
    }
    try {
      await verifyRoomMandateRevocation(revocation, {
        client: suiClient,
        verifySignature: isValidPersonalMessageSignature,
      });
    } catch (error) {
      return fail(ws, error instanceof Error ? error.message : 'Invalid room mandate revocation.');
    }
    if (String(revocation.principal || '').toLowerCase() !== String(ws.address).toLowerCase()) {
      return fail(ws, 'A room mandate revocation must come from its principal.');
    }
    const target = getRoom(revocation.roomId);
    if (!target) return fail(ws, 'Room not found.');
    if (target.maker !== ws.address && target.taker !== ws.address) {
      return fail(ws, 'The revocation principal is not a room participant.');
    }
    if (msg.roomId && String(msg.roomId).toUpperCase() !== target.id) {
      return fail(ws, 'Revocation roomId does not match the room.');
    }
    const mandateId = String(revocation.mandateId).toLowerCase();
    const principal = String(revocation.principal).toLowerCase();
    if (!Array.isArray(target.revokedMandates)) target.revokedMandates = [];
    const alreadyRevoked = target.revokedMandates.some((entry) => (
      String(entry.mandateId || '').toLowerCase() === mandateId
      && String(entry.principal || '').toLowerCase() === principal
    ));
    if (!alreadyRevoked) target.revokedMandates.push(revocation);
    const detached = retireRevokedMandateSockets(target);
    send(ws, {
      type: 'mandate_revoked',
      roomId: target.id,
      mandateId,
      detached,
    });
    if (detached > 0) broadcast(target);
    if (!alreadyRevoked) persist(target);
    return;
  }

  if (ws.mandateId && !['seen', 'items', 'accept', 'leave'].includes(msg.type)) {
    return fail(ws, 'A delegated agent can only negotiate the offer and accept within its mandate.');
  }

  if (msg.type === 'list_rooms') {
    const listedFor = seatAddress(ws);
    const mine = [...rooms.values()]
      .filter((room) => room.maker === listedFor || room.taker === listedFor)
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
      .slice(0, 12)
      .map((room) => ({
        ...publicRoom(room),
        role: room.maker === listedFor ? 'maker' : 'taker',
      }));
    send(ws, { type: 'rooms', rooms: mine });
    return;
  }

  if (msg.type === 'create') {
    if (!await rateLimit(`ws-create:addr:${ws.address}`, 10, 10 * 60 * 1000, dbClient) || !await rateLimit(`ws-create:ip:${ws.ip || 'unknown'}`, 30, 10 * 60 * 1000, dbClient)) {
      return fail(ws, 'Too many room creations. Try again later.');
    }
    if (rooms.size >= ROOM_MAX) return fail(ws, 'Room limit reached. Try again later.');
    const rawAllowlist = msg.allowlist == null ? [] : msg.allowlist;
    if (!validAllowlist(rawAllowlist)) return fail(ws, 'Invite list must contain at most 20 wallets.');
    let resolvedAllowlist;
    try {
      resolvedAllowlist = await resolveAllowlist(rawAllowlist);
    } catch (e) {
      return fail(ws, e instanceof Error ? e.message : 'Invite list could not be resolved.');
    }
    const allowlist = resolvedAllowlist.filter((a) => a !== ws.address.toLowerCase());
    const requestedAccess = msg.access === 'credentialed' ? 'credentialed' : msg.access === 'allowlist' ? 'allowlist' : null;
    if (requestedAccess === 'credentialed') return fail(ws, 'Credentialed rooms have been retired. Use invite-only.');
    const access = requestedAccess === 'allowlist' || allowlist.length > 0
      ? 'allowlist'
      : 'open';
    if (access === 'allowlist' && allowlist.length === 0) return fail(ws, 'Invite-only rooms need at least one wallet.');
    let rfq = null;
    if (msg.rfq != null) {
      if (access === 'open') return fail(ws, 'RFQ rooms must be invite-only.');
      try { rfq = cleanRfq(msg.rfq); } catch (e) { return fail(ws, e instanceof Error ? e.message : 'RFQ terms are invalid.'); }
    }
    const name = cleanText(msg.name, 60);
    const description = cleanText(msg.description, 240);
    const tags = cleanList(msg.tags, 6, 24);
    const assets = cleanList(msg.assets, 6, 24);
    let hostName = null;
    if (typeof msg.hostName === 'string' && /^[a-z0-9][a-z0-9-]*\.sui$/i.test(msg.hostName.trim())) {
      const resolved = await nameFor(ws.address);
      if (resolved && resolved.toLowerCase() === msg.hostName.trim().toLowerCase()) hostName = resolved.toLowerCase();
    }
    if (ws.roomId) detachSocketFromRoom(ws);
    const room = {
      id: freshRoomId(),
      maker: ws.address,
      taker: null,
      name,
      description,
      tags,
      assets,
      rfq,
      hostName,
      listed: msg.listed !== false,
      access,
      allowlist,
      items: { maker: [], taker: [] },
      accepted: { maker: false, taker: false },
      acceptVersion: { maker: 0, taker: 0 },
      confirmVersion: { maker: 0, taker: 0 },
      seen: { maker: 0, taker: 0 },
      revokedMandates: [],
      stage: 'lobby',
      settlement: msg.settlement === 'v2' ? 'v2' : msg.settlement === 'canonical' ? 'canonical' : 'legacy',
      sessionId: null,
      autoSettle: AUTO_SETTLE_ENABLED && msg.autoSettle === true,
      deadlineMs: null,
      settleDigest: null,
      version: 1,
      createdAt: now(),
      updatedAt: now(),
      sockets: new Set([ws]),
    };
    rooms.set(room.id, room);
    persist(room);
    ws.roomId = room.id;
    send(ws, { type: 'room', room: publicRoom(room), role: 'maker' });
    return;
  }

  if (msg.type === 'join') {
    const room = getRoom(msg.roomId);
    if (!room) return fail(ws, 'Room not found.');
    if (ws.roomId && ws.roomId !== room.id) detachSocketFromRoom(ws);
    if (room.maker === ws.address) {
      ws.roomId = room.id;
      room.sockets.add(ws);
      send(ws, { type: 'room', room: publicRoom(room), role: 'maker' });
      return;
    }
    if (room.taker === ws.address) {
      ws.roomId = room.id;
      room.sockets.add(ws);
      send(ws, { type: 'room', room: publicRoom(room), role: 'taker' });
      broadcast(room);
      return;
    }
    if (room.access === 'allowlist' && !(room.allowlist || []).includes(ws.address.toLowerCase())) {
      return fail(ws, 'This room is invite-only. Ask the host to add your wallet.');
    }
    if (room.taker && room.taker !== ws.address) return fail(ws, 'Room already has two wallets.');
    if (room.stage !== 'lobby') return fail(ws, 'Trade already started.');
    if (!room.taker) {
      room.taker = ws.address;
      resetAccepted(room);
      touch(room);
    }
    ws.roomId = room.id;
    room.sockets.add(ws);
    send(ws, { type: 'room', room: publicRoom(room), role: 'taker' });
    broadcast(room);
    return;
  }

  if (msg.type === 'leave') {
    const leftRoom = getRoom(msg.roomId) || (ws.roomId ? getRoom(ws.roomId) : null);
    if (!leftRoom || !leftRoom.sockets.has(ws)) return fail(ws, 'You are not in that room.');
    leftRoom.sockets.delete(ws);
    if (ws.mandateId) {
      // An agent leaving ends its own attachment only. The principal keeps
      // the seat and continues to own whatever offer was published.
      clearDelegation(ws);
      ws.roomId = null;
      send(ws, { type: 'left' });
      broadcast(leftRoom);
      return;
    }
    const leavingPrincipal = seatAddress(ws);
    const guestOrHostLeavingLobby = leftRoom.stage === 'lobby'
      && (leftRoom.taker === leavingPrincipal || leftRoom.maker === leavingPrincipal);
    if (guestOrHostLeavingLobby) {
      // The guest or host explicitly left before terms were locked. Free the
      // guest seat so a different wallet can join, and drop the guest's basket
      // so it is not inherited by the next guest. The host keeps their offer.
      const previousGuest = leftRoom.taker;
      const hostLeft = leftRoom.maker === leavingPrincipal;
      leftRoom.taker = null;
      leftRoom.items.taker = [];
      leftRoom.seen = { maker: 0, taker: 0 };
      resetAccepted(leftRoom);
      leftRoom.sessionId = null;
      leftRoom.deadlineMs = null;
      if (hostLeft && previousGuest) {
        for (const socket of [...leftRoom.sockets]) {
          if (seatAddress(socket) !== previousGuest) continue;
          leftRoom.sockets.delete(socket);
          socket.roomId = null;
          clearDelegation(socket);
          send(socket, { type: 'room_ended', reason: 'The host left the room.' });
        }
      }
      // Other tabs or a delegated agent for the leaving seat must not keep
      // acting as the principal after an explicit lobby leave.
      for (const socket of [...leftRoom.sockets]) {
        if (seatAddress(socket) !== leavingPrincipal) continue;
        leftRoom.sockets.delete(socket);
        socket.roomId = null;
        clearDelegation(socket);
        send(socket, { type: 'room_ended', reason: 'The seat owner left the room.' });
      }
    }
    touch(leftRoom);
    broadcast(leftRoom);
    ws.roomId = null;
    send(ws, { type: 'left' });
    return;
  }

  if (msg.type === 'offer_publish') {
    const room = getRoom(msg.roomId);
    if (!room) return fail(ws, 'Room not found.');
    if (room.maker !== ws.address) return fail(ws, 'Only the host publishes an offer.');
    if (!await rateLimit(`ws-offer:addr:${ws.address}`, 20, 10 * 60 * 1000, dbClient)) {
      return fail(ws, 'Too many offer publishes. Try again later.');
    }
    if (room.stage !== 'lobby') return fail(ws, 'That room already started.');
    if (room.items.maker.length === 0) return fail(ws, 'Add at least one item first.');
    const wants = cleanText(msg.wants, 120);
    if (!wants) return fail(ws, 'Say what you want in return.');
    const id = freshOfferId();
    offers.set(id, {
      id,
      maker: room.maker,
      roomId: room.id,
      items: room.items.maker,
      wants,
      note: cleanText(msg.note, 160),
      createdAt: now(),
    });
    room.keepUntil = now() + OFFER_TTL_MS;
    persist(room, id);
    send(ws, { type: 'offer_created', id });
    return;
  }

  const room = getRoom(msg.roomId) || (ws.roomId ? getRoom(ws.roomId) : null);
  if (!room) return fail(ws, 'Room not found.');
  const side = sideOf(room, seatAddress(ws));
  if (!side) return fail(ws, 'You are not in this room.');

  if (msg.type === 'seen') {
    room.seen[side] = Number(msg.version) || 0;
    return;
  }

  if (msg.type === 'set_allowlist') {
    const room = getRoom(msg.roomId);
    if (!room) return fail(ws, 'Room not found.');
    if (room.maker !== ws.address) return fail(ws, 'Only the host can edit invites.');
    if (room.stage !== 'lobby') return fail(ws, 'Invites are frozen after the trade starts.');
    const raw = Array.isArray(msg.allowlist) ? msg.allowlist : [];
    if (!validAllowlist(raw)) return fail(ws, 'Invite list must contain at most 20 wallets.');
    let resolved;
    try {
      resolved = await resolveAllowlist(raw);
    } catch (e) {
      return fail(ws, e instanceof Error ? e.message : 'Invite list could not be resolved.');
    }
    room.allowlist = resolved.filter((a) => a !== ws.address.toLowerCase());
    room.access = room.allowlist.length ? 'allowlist' : 'open';
    touch(room);
    broadcast(room);
    return;
  }

  if (msg.type === 'items') {
    if (ws.mandateId) {
      try {
        assertRoomMandateCovers(ws.mandate, {
          action: 'offer',
          room: { id: room.id, maker: room.maker, taker: room.taker },
          items: msg.items,
        });
      } catch (error) {
        return fail(ws, error instanceof Error ? error.message : 'Room mandate rejected that offer.');
      }
    }
    if (room.stage !== 'lobby') return fail(ws, 'Offer is frozen.');
    const items = normalizeRoomItems(msg.items, MAX_ITEMS);
    if (!items) return fail(ws, `Offer must contain valid unique items (max ${MAX_ITEMS}).`);
    // A client whose optimistic copy does not match the server's canonical
    // shape may resend the same basket after every broadcast. An identical
    // basket must be a no-op: bumping the version and fanning it out creates a
    // self-sustaining message storm, resets acceptance, and can lock the room.
    if (isDeepStrictEqual(room.items[side], items)) return;
    room.items[side] = items;
    resetAccepted(room);
    room.stage = 'lobby';
    room.sessionId = null;
    touch(room);
    broadcast(room);
    return;
  }

  if (msg.type === 'accept') {
    if (room.stage !== 'lobby') return fail(ws, 'Not in the offer stage.');
    if (Number(msg.version) !== room.version) return fail(ws, 'Offer changed; review it again.');
    if (room.seen[side] !== room.version) return fail(ws, 'You have not seen the latest offer.');
    if (room.items[side].length === 0) return fail(ws, 'Add at least one item.');
    if (ws.mandateId) {
      const otherSide = side === 'maker' ? 'taker' : 'maker';
      try {
        assertRoomMandateCovers(ws.mandate, {
          action: 'accept',
          room: { id: room.id, maker: room.maker, taker: room.taker },
          items: room.items[side],
          receiveItems: room.items[otherSide],
        });
      } catch (error) {
        return fail(ws, error instanceof Error ? error.message : 'Room mandate rejected that acceptance.');
      }
    }
    room.accepted[side] = true;
    room.acceptVersion[side] = room.version;
    if (
      room.accepted.maker &&
      room.accepted.taker &&
      room.acceptVersion.maker === room.version &&
      room.acceptVersion.taker === room.version
    ) {
      room.stage = 'agreed';
    }
    // Accepting must not change the offer version: the second side has to be
    // able to accept the exact same offer version.
    room.updatedAt = now();
    persist(room);
    broadcast(room);
    return;
  }

  if (msg.type === 'confirm') {
    if (room.stage !== 'confirm') return fail(ws, 'Not in the confirmation stage.');
    if (Number(msg.version) !== room.version) return fail(ws, 'Offer changed; review it again.');
    if (room.seen[side] !== room.version) return fail(ws, 'You have not seen the latest offer.');
    room.confirmVersion[side] = room.version;
    if (
      room.confirmVersion.maker === room.version &&
      room.confirmVersion.taker === room.version
    ) {
      room.stage = 'agreed';
    }
    room.updatedAt = now();
    persist(room);
    broadcast(room);
    return;
  }

  if (msg.type === 'decline') {
    if (room.stage !== 'confirm') return fail(ws, 'Not confirming.');
    resetAccepted(room);
    room.stage = 'lobby';
    touch(room);
    broadcast(room);
    return;
  }

  if (msg.type === 'session') {
    if (side !== 'maker') return fail(ws, 'Only the maker creates the session.');
    if (room.stage !== 'agreed') return fail(ws, 'Both sides must confirm first.');
    if (typeof msg.sessionId !== 'string' || !/^0x[0-9a-fA-F]+$/.test(msg.sessionId)) {
      return fail(ws, 'Invalid session id.');
    }
    const sessionCheck = await verifySessionForRoom(room, msg.sessionId);
    if (!sessionCheck.ok) return fail(ws, sessionCheck.error || 'Session does not match this room.');
    room.sessionId = msg.sessionId;
    room.deadlineMs = typeof msg.deadlineMs === 'number' ? msg.deadlineMs : null;
    room.stage = 'session';
    touch(room);
    broadcast(room);
    return;
  }

  if (msg.type === 'ready') {
    if (side !== 'taker') return fail(ws, 'Only the taker marks ready.');
    if (room.stage !== 'session') return fail(ws, 'Session is not live.');
    room.stage = 'takerReady';
    touch(room);
    broadcast(room);
    return;
  }

  if (msg.type === 'cancelled') {
    if (room.stage !== 'agreed' && room.stage !== 'session' && room.stage !== 'takerReady') {
      return fail(ws, 'Nothing to cancel in this stage.');
    }
    room.stage = 'cancelled';
    touch(room);
    broadcast(room);
    return;
  }

  if (msg.type === 'done') {
    // Either participant can report the settlement: either side can be the
    // second depositor whose transaction settles in the same PTB. The digest
    // is checked on-chain below, so this does not trust the sender.
    if (room.stage === 'done' && room.settleDigest === msg.digest) {
      send(ws, { type: 'room', room: publicRoom(room) });
      return;
    }
    if (room.stage !== 'takerReady' && room.stage !== 'session') {
      return fail(ws, 'Terminus is not at a stage that can complete.');
    }
    if (!room.sessionId) return fail(ws, 'No on-chain session to verify.');
    if (typeof msg.digest !== 'string' || !/^[A-Za-z0-9]{20,120}$/.test(msg.digest)) {
      return fail(ws, 'A settlement transaction digest is required.');
    }
    try {
      const onChain = await suiClient.getObject({ objectId: room.sessionId, include: { json: true } });
      if (Number(onChain.object?.json?.status) !== 3) {
        return fail(ws, 'Settlement is not complete on chain. Refusing to mark the room done.');
      }
      if (!(await hasVerifiedSettlementEvent(msg.digest, room.sessionId))) {
        return fail(ws, 'That transaction is not a verified settlement for this session.');
      }
    } catch {
      return fail(ws, 'Could not verify settlement on chain. Refusing to mark the room done.');
    }
    room.stage = 'done';
    if (typeof msg.digest === 'string' && /^[0-9a-zA-Z]+$/.test(msg.digest)) {
      room.settleDigest = msg.digest;
    }
    touch(room);
    broadcast(room);
    void notifyIssuer(room);
    return;
  }

  if (msg.type === 'set_rfq_state') {
    if (!room.rfq) return fail(ws, 'This room has no RFQ terms.');
    if (!side) return fail(ws, 'Only a room participant can update RFQ state.');
    const next = { ...room.rfq };
    if (msg.escrowId != null) {
      const value = cleanText(msg.escrowId, 80).toLowerCase();
      if (!/^0x[0-9a-f]{1,64}$/.test(value)) return fail(ws, 'Invalid escrow object ID.');
      next.escrowId = value;
    }
    if (msg.approvalId != null) {
      const value = cleanText(msg.approvalId, 80).toLowerCase();
      if (!/^0x[0-9a-f]{1,64}$/.test(value)) return fail(ws, 'Invalid approval object ID.');
      next.approvalId = value;
    }
    for (const key of ['escrowTxDigest', 'fundTxDigest', 'approvalTxDigest', 'settleTxDigest', 'cancelTxDigest']) {
      if (msg[key] == null) continue;
      const value = cleanText(msg[key], 80);
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,64}$/.test(value)) return fail(ws, `Invalid ${key}.`);
      next[key] = value;
    }
    room.rfq = next;
    touch(room);
    broadcast(room);
    return;
  }

  if (msg.type === 'deposited') {
    if (room.stage !== 'session' && room.stage !== 'takerReady') return fail(ws, 'Session is not live.');
    touch(room);
    broadcast(room);
    return;
  }

  if (msg.type === 'reset') {
    if (room.sessionId) return fail(ws, 'This trade has a Terminus session. Cancel or expire it first.');
    if (room.stage !== 'lobby' && room.stage !== 'cancelled') {
      return fail(ws, 'Only an idle room can be reset.');
    }
    room.stage = 'lobby';
    resetAccepted(room);
    touch(room);
    broadcast(room);
    return;
  }

  fail(ws, 'Unknown message.');
}

function readBody(req, limit = 4_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function receiptHtml(receipt, base) {
  const image = `${base}/v1/trade/${receipt.digest}.png`;
  const title = 'Settled on FTW.AG';
  const gave = (receipt.gave || []).map((item) => item.name || 'item').join(' · ');
  const received = (receipt.received || []).map((item) => item.name || 'item').join(' · ');
  const desc = `${gave || 'item'} ⇄ ${received || 'item'} · atomic settlement on Terminus`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(desc)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(desc)}">
<meta name="twitter:image" content="${escapeHtml(image)}">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(desc)}">
<meta property="og:image" content="${escapeHtml(image)}">
<style>
body{margin:0;background:#0b0805;color:#f5efe3;font-family:Inter,system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;padding:24px}
.card{max-width:760px;width:100%}
img{width:100%;border-radius:14px;border:1px solid rgba(232,182,76,.25);display:block}
p{color:#a89c86;font-size:14px;line-height:1.5}
a{color:#e8b64c}
</style></head><body><main class="card"><img src="${escapeHtml(image)}" alt="FTW settlement card"><p>${escapeHtml(desc)}</p><p><a href="https://suiscan.xyz/testnet/tx/${encodeURIComponent(receipt.digest)}">Verify on Suiscan</a> · <a href="${escapeHtml(safeAppUrl(receipt.appUrl))}">Trade on FTW</a></p></main></body></html>`;
}

const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS ||
    'https://ftw-ag-v2.vercel.app,http://127.0.0.1:4173,http://localhost:4173,http://127.0.0.1:5199,http://localhost:5199').split(','),
);
function parseLegacyChat(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (parsed && Array.isArray(parsed.rooms) && parsed.messages && typeof parsed.messages === 'object') return parsed;
  } catch {}
  return null;
}

function ensureChatDb() {
  if (chatDb) return chatDb;
  mkdirSync(DATA_DIR, { recursive: true });
  chatDb = new DatabaseSync(CHAT_DB_FILE);
  chatDb.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS chat_rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      members TEXT NOT NULL DEFAULT '[]',
      creator TEXT,
      visibility TEXT NOT NULL DEFAULT 'members',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      room TEXT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
      address TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_messages_room_seq ON chat_messages(room, seq);
    CREATE INDEX IF NOT EXISTS chat_messages_created ON chat_messages(created_at);
    CREATE TABLE IF NOT EXISTS chat_reads (
      address TEXT NOT NULL,
      room TEXT NOT NULL,
      read_at INTEGER NOT NULL,
      PRIMARY KEY (address, room)
    );
  `);
  const columns = chatDb.prepare('PRAGMA table_info(chat_rooms)').all();
  if (!columns.some((column) => column.name === 'visibility')) {
    chatDb.exec("ALTER TABLE chat_rooms ADD COLUMN visibility TEXT NOT NULL DEFAULT 'members'");
  }
  const publicDefaults = ['general', 'nfts', 'gaming', 'block-trades'];
  chatDb.prepare(`UPDATE chat_rooms SET visibility = 'public' WHERE id IN (${publicDefaults.map(() => '?').join(',')}) AND creator IS NULL`).run(...publicDefaults);
  const count = Number(chatDb.prepare('SELECT COUNT(*) AS c FROM chat_rooms').get().c || 0);
  if (count === 0) {
    const legacy = parseLegacyChat(CHAT_FILE) || parseLegacyChat(CHAT_BACKUP);
    const rooms = legacy?.rooms || [
      { id: 'general', name: 'General', kind: 'group', createdAt: now() },
      { id: 'nfts', name: 'NFTs', kind: 'group', createdAt: now() },
      { id: 'gaming', name: 'Gaming', kind: 'group', createdAt: now() },
      { id: 'block-trades', name: 'Block Trades', kind: 'group', createdAt: now() },
    ];
    const insertRoom = chatDb.prepare('INSERT OR IGNORE INTO chat_rooms (id,name,kind,members,creator,created_at,visibility) VALUES (?,?,?,?,?,?,?)');
    const insertMessage = chatDb.prepare('INSERT OR IGNORE INTO chat_messages (id,room,address,text,created_at) VALUES (?,?,?,?,?)');
    const insertRead = chatDb.prepare('INSERT OR REPLACE INTO chat_reads (address,room,read_at) VALUES (?,?,?)');
    chatDb.exec('BEGIN');
    try {
      for (const room of rooms) {
        insertRoom.run(String(room.id), String(room.name || room.id), String(room.kind || 'group'), JSON.stringify(room.members || []), room.creator || null, Number(room.createdAt || now()), room.visibility || (publicDefaults.includes(String(room.id)) ? 'public' : 'members'));
      }
      for (const [roomId, messages] of Object.entries(legacy?.messages || {})) {
        for (const message of Array.isArray(messages) ? messages : []) {
          insertMessage.run(String(message.id || randomBytes(12).toString('hex')), String(roomId), String(message.address || ''), String(message.text || ''), Number(message.createdAt || now()));
        }
      }
      for (const [address, reads] of Object.entries(legacy?.reads || {})) {
        for (const [roomId, readAt] of Object.entries(reads || {})) insertRead.run(address, roomId, Number(readAt || 0));
      }
      chatDb.exec('COMMIT');
      console.log(`[chat] migrated ${rooms.length} rooms to SQLite`);
    } catch (error) {
      chatDb.exec('ROLLBACK');
      console.error('[chat] migration failed:', error.message);
      throw error;
    }
  }
  const defaults = [
    { id: 'general', name: 'General' },
    { id: 'nfts', name: 'NFTs' },
    { id: 'gaming', name: 'Gaming' },
    { id: 'block-trades', name: 'Block Trades' },
  ];
  const insertDefault = chatDb.prepare('INSERT OR IGNORE INTO chat_rooms (id,name,kind,members,creator,created_at,visibility) VALUES (?,?,?,?,?,?,?)');
  for (const room of defaults) insertDefault.run(room.id, room.name, 'group', '[]', null, now(), 'public');
  return chatDb;
}

function backupChatDb() {
  if (!chatDb) return;
  const tmp = `${CHAT_DB_BACKUP}.tmp`;
  try {
    // Keep deleted/expired messages out of the backup copy.
    pruneChatMessages();
    if (existsSync(tmp)) unlinkSync(tmp);
    chatDb.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    renameSync(tmp, CHAT_DB_BACKUP);
  } catch (error) {
    console.warn('[chat] backup failed:', error.message);
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch {}
  }
}
setInterval(backupChatDb, 6 * 60 * 60 * 1000).unref();

function dbRoom(row) {
  if (!row) return null;
  let members = [];
  try { members = JSON.parse(row.members || '[]'); } catch {}
  return { id: row.id, name: row.name, kind: row.kind, members, creator: row.creator || undefined, visibility: row.visibility || 'members', createdAt: Number(row.created_at) };
}

function pgRoom(row) {
  if (!row) return null;
  let members = row.members;
  if (typeof members === 'string') {
    try { members = JSON.parse(members); } catch { members = []; }
  }
  if (!Array.isArray(members)) members = [];
  return { id: row.id, name: row.name, kind: row.kind, members, creator: row.creator || undefined, visibility: row.visibility || 'members', createdAt: Number(row.created_at) };
}

async function chatRoomById(id) {
  if (ROOM_USE_PG) {
    const result = await pgPool.query('SELECT * FROM ftw_chat_rooms WHERE id = $1', [String(id || '')]);
    return pgRoom(result.rows[0]);
  }
  return dbRoom(ensureChatDb().prepare('SELECT * FROM chat_rooms WHERE id = ?').get(String(id || '')));
}

async function chatRoomsFor(address) {
  if (ROOM_USE_PG) {
    const empty = Promise.resolve({ rows: [] });
    const [roomResult, lastResult, readResult, unreadResult] = await Promise.all([
      pgPool.query('SELECT * FROM ftw_chat_rooms ORDER BY created_at ASC'),
      pgPool.query('SELECT DISTINCT ON (room) room,id,address,text,created_at AS "createdAt" FROM ftw_chat_messages ORDER BY room, seq DESC'),
      address ? pgPool.query('SELECT room, read_at FROM ftw_chat_reads WHERE address = $1', [address]) : empty,
      address ? pgPool.query(`
        SELECT m.room, COUNT(*)::int AS c
        FROM ftw_chat_messages m
        LEFT JOIN ftw_chat_reads r ON r.room = m.room AND r.address = $1
        WHERE m.address <> $1 AND m.created_at > COALESCE(r.read_at, 0)
        GROUP BY m.room
      `, [address]) : empty,
    ]);
    const lastByRoom = new Map(lastResult.rows.map((row) => {
      const { room, ...message } = row;
      return [room, { ...message, createdAt: Number(message.createdAt) }];
    }));
    const unreadByRoom = new Map(unreadResult.rows.map((row) => [row.room, Number(row.c || 0)]));
    return roomResult.rows
      .map(pgRoom)
      .filter((room) => room.visibility === 'public' || (address && chatRoomFor(room, address)))
      .map((room) => ({
        ...room,
        lastMessage: lastByRoom.get(room.id) || null,
        unread: address ? (unreadByRoom.get(room.id) || 0) : 0,
      }));
  }
  const db = ensureChatDb();
  return db.prepare('SELECT * FROM chat_rooms ORDER BY created_at ASC').all()
    .map(dbRoom)
    .filter((room) => room.visibility === 'public' || (address && chatRoomFor(room, address)))
    .map((room) => {
      const lastMessage = db.prepare('SELECT id,address,text,created_at AS createdAt FROM chat_messages WHERE room = ? ORDER BY seq DESC LIMIT 1').get(room.id) || null;
      const lastRead = address ? Number(db.prepare('SELECT read_at FROM chat_reads WHERE address = ? AND room = ?').get(address, room.id)?.read_at || 0) : 0;
      const unread = address ? Number(db.prepare('SELECT COUNT(*) AS c FROM chat_messages WHERE room = ? AND created_at > ? AND address <> ?').get(room.id, lastRead, address)?.c || 0) : 0;
      return { ...room, lastMessage, unread };
    });
}

async function chatMessages(roomId, limit = 200, before = null) {
  const bounded = Math.min(Math.max(Number(limit) || 200, 1), 500);
  if (ROOM_USE_PG) {
    const result = before
      ? await pgPool.query('SELECT seq,id,address,text,created_at AS "createdAt" FROM ftw_chat_messages WHERE room = $1 AND seq < $2 ORDER BY seq DESC LIMIT $3', [roomId, Number(before), bounded])
      : await pgPool.query('SELECT seq,id,address,text,created_at AS "createdAt" FROM ftw_chat_messages WHERE room = $1 ORDER BY seq DESC LIMIT $2', [roomId, bounded]);
    const messages = result.rows.reverse().map((row) => ({ ...row, seq: Number(row.seq), createdAt: Number(row.createdAt) }));
    const oldest = messages[0]?.seq || 0;
    const more = oldest ? await pgPool.query('SELECT 1 FROM ftw_chat_messages WHERE room = $1 AND seq < $2 LIMIT 1', [roomId, oldest]) : null;
    return { messages, hasMore: Boolean(more?.rowCount), before: oldest || null };
  }
  const db = ensureChatDb();
  const rows = before
    ? db.prepare('SELECT seq,id,address,text,created_at AS createdAt FROM chat_messages WHERE room = ? AND seq < ? ORDER BY seq DESC LIMIT ?').all(roomId, Number(before), bounded)
    : db.prepare('SELECT seq,id,address,text,created_at AS createdAt FROM chat_messages WHERE room = ? ORDER BY seq DESC LIMIT ?').all(roomId, bounded);
  const messages = rows.reverse();
  const oldest = messages[0]?.seq || 0;
  const hasMore = oldest ? Boolean(db.prepare('SELECT 1 AS x FROM chat_messages WHERE room = ? AND seq < ? LIMIT 1').get(roomId, oldest)) : false;
  return { messages, hasMore, before: oldest || null };
}

function pruneChatMessages() {
  try {
    const cutoff = now() - CHAT_RETENTION_MS;
    ensureChatDb().prepare('DELETE FROM chat_messages WHERE created_at < ?').run(cutoff);
  } catch (error) {
    console.warn('[chat] retention sweep failed:', error.message);
  }
}

async function insertChatMessage(roomId, address, text) {
  const message = { id: randomBytes(12).toString('hex'), address, text, createdAt: now() };
  if (ROOM_USE_PG) {
    await pgPool.query('INSERT INTO ftw_chat_messages (id,room,address,text,created_at) VALUES ($1,$2,$3,$4,$5)', [message.id, roomId, address, text, message.createdAt]);
    await pgPool.query('DELETE FROM ftw_chat_messages WHERE room = $1 AND seq NOT IN (SELECT seq FROM ftw_chat_messages WHERE room = $2 ORDER BY seq DESC LIMIT 5000)', [roomId, roomId]);
    await pgPool.query('DELETE FROM ftw_chat_messages WHERE created_at < $1', [now() - CHAT_RETENTION_MS]);
    await pgPool.query('SELECT pg_notify($1, $2)', [PG_CHAT_CHANNEL, JSON.stringify({ type: 'chat_message', room: roomId, message })]);
    return message;
  }
  const db = ensureChatDb();
  db.prepare('INSERT INTO chat_messages (id,room,address,text,created_at) VALUES (?,?,?,?,?)').run(message.id, roomId, address, text, message.createdAt);
  db.prepare('DELETE FROM chat_messages WHERE room = ? AND seq NOT IN (SELECT seq FROM chat_messages WHERE room = ? ORDER BY seq DESC LIMIT 5000)').run(roomId, roomId);
  pruneChatMessages();
  return message;
}

function purgeChatSubscriber(roomId, address) {
  const set = chatSubscribers.get(roomId);
  if (!set) return;
  for (const ws of [...set]) {
    if (ws.chatAddress !== address) continue;
    set.delete(ws);
    ws.chatRooms?.delete(roomId);
  }
  if (!set.size) chatSubscribers.delete(roomId);
}

function purgeChatRoom(roomId) {
  const set = chatSubscribers.get(roomId);
  if (!set) return;
  for (const ws of [...set]) ws.chatRooms?.delete(roomId);
  chatSubscribers.delete(roomId);
}

function broadcastChat(roomId, message) {
  const set = chatSubscribers.get(roomId);
  if (!set) return;
  for (const ws of set) send(ws, { type: 'chat_message', room: roomId, message });
}

async function createChatGroup(name, members, creator) {
  const id = `group:${randomBytes(8).toString('hex')}`;
  const room = { id, name, kind: 'private-group', members, creator, visibility: 'members', createdAt: now() };
  if (ROOM_USE_PG) {
    await pgPool.query('INSERT INTO ftw_chat_rooms (id,name,kind,members,creator,created_at,visibility) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)', [id, name, room.kind, JSON.stringify(members), creator, room.createdAt, room.visibility]);
    return room;
  }
  ensureChatDb().prepare('INSERT INTO chat_rooms (id,name,kind,members,creator,created_at,visibility) VALUES (?,?,?,?,?,?,?)').run(id, name, room.kind, JSON.stringify(members), creator, room.createdAt, room.visibility);
  return room;
}

async function findChatDm(members) {
  const id = `dm:${members[0]}:${members[1]}`;
  return await chatRoomById(id);
}

async function createChatDm(members) {
  const id = `dm:${members[0]}:${members[1]}`;
  const room = { id, name: 'Private DM', kind: 'dm', members, visibility: 'members', createdAt: now() };
  if (ROOM_USE_PG) {
    await pgPool.query('INSERT INTO ftw_chat_rooms (id,name,kind,members,creator,created_at,visibility) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)', [id, room.name, room.kind, JSON.stringify(members), null, room.createdAt, room.visibility]);
    return room;
  }
  ensureChatDb().prepare('INSERT INTO chat_rooms (id,name,kind,members,creator,created_at,visibility) VALUES (?,?,?,?,?,?,?)').run(id, room.name, room.kind, JSON.stringify(members), null, room.createdAt, room.visibility);
  return room;
}

async function updateChatMembers(room, members) {
  if (ROOM_USE_PG) {
    await pgPool.query('UPDATE ftw_chat_rooms SET members = $1::jsonb WHERE id = $2', [JSON.stringify(members), room.id]);
    return { ...room, members };
  }
  ensureChatDb().prepare('UPDATE chat_rooms SET members = ? WHERE id = ?').run(JSON.stringify(members), room.id);
  return { ...room, members };
}

async function deleteChatRoom(roomId) {
  purgeChatRoom(roomId);
  if (ROOM_USE_PG) {
    await pgPool.query('DELETE FROM ftw_chat_messages WHERE room = $1', [roomId]);
    await pgPool.query('DELETE FROM ftw_chat_reads WHERE room = $1', [roomId]);
    await pgPool.query('DELETE FROM ftw_chat_rooms WHERE id = $1', [roomId]);
    return;
  }
  ensureChatDb().prepare('DELETE FROM chat_messages WHERE room = ?').run(roomId);
  ensureChatDb().prepare('DELETE FROM chat_reads WHERE room = ?').run(roomId);
  ensureChatDb().prepare('DELETE FROM chat_rooms WHERE id = ?').run(roomId);
}

async function deleteChatMessage(roomId, messageId) {
  if (ROOM_USE_PG) {
    const result = await pgPool.query('DELETE FROM ftw_chat_messages WHERE room = $1 AND id = $2', [roomId, messageId]);
    if (result.rowCount > 0) {
      await pgPool.query('SELECT pg_notify($1, $2)', [PG_CHAT_CHANNEL, JSON.stringify({ type: 'chat_deleted', room: roomId, id: messageId })]);
    }
    return result.rowCount > 0;
  }
  return ensureChatDb().prepare('DELETE FROM chat_messages WHERE room = ? AND id = ?').run(roomId, messageId).changes > 0;
}

function broadcastChatDeleted(roomId, messageId) {
  const set = chatSubscribers.get(roomId);
  if (!set) return;
  for (const ws of set) send(ws, { type: 'chat_deleted', room: roomId, id: messageId });
}

async function updateChatCreator(room, creator) {
  if (ROOM_USE_PG) {
    await pgPool.query('UPDATE ftw_chat_rooms SET creator = $1 WHERE id = $2', [creator || null, room.id]);
    return { ...room, creator: creator || undefined };
  }
  ensureChatDb().prepare('UPDATE chat_rooms SET creator = ? WHERE id = ?').run(creator || null, room.id);
  return { ...room, creator: creator || undefined };
}

async function markChatRead(address, roomId, at) {
  if (ROOM_USE_PG) {
    await pgPool.query(
      'INSERT INTO ftw_chat_reads (address,room,read_at) VALUES ($1,$2,$3) ON CONFLICT (address,room) DO UPDATE SET read_at = EXCLUDED.read_at',
      [address, roomId, Number(at) || now()],
    );
    return;
  }
  ensureChatDb().prepare('INSERT INTO chat_reads (address,room,read_at) VALUES (?,?,?) ON CONFLICT(address,room) DO UPDATE SET read_at = excluded.read_at').run(address, roomId, Number(at) || now());
}

async function chatMessageAuthor(roomId, messageId) {
  if (ROOM_USE_PG) {
    const result = await pgPool.query('SELECT address FROM ftw_chat_messages WHERE id = $1 AND room = $2', [String(messageId), roomId]);
    return result.rows[0]?.address || null;
  }
  const row = ensureChatDb().prepare('SELECT address FROM chat_messages WHERE id = ? AND room = ?').get(String(messageId), roomId);
  return row?.address || null;
}

async function initChatPostgres() {
  const existing = await pgPool.query('SELECT COUNT(*)::int AS c FROM ftw_chat_rooms');
  if (Number(existing.rows[0]?.c || 0) === 0) {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('chat-import', 0))");
      const again = await client.query('SELECT COUNT(*)::int AS c FROM ftw_chat_rooms');
      if (Number(again.rows[0]?.c || 0) === 0) {
        const db = ensureChatDb();
        const rooms = db.prepare('SELECT * FROM chat_rooms ORDER BY created_at ASC').all();
        const messages = db.prepare('SELECT id,room,address,text,created_at FROM chat_messages ORDER BY seq ASC').all();
        const reads = db.prepare('SELECT address,room,read_at FROM chat_reads').all();
        for (const room of rooms) {
          await client.query(
            'INSERT INTO ftw_chat_rooms (id,name,kind,members,creator,created_at,visibility) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7) ON CONFLICT (id) DO NOTHING',
            [room.id, room.name, room.kind, room.members || '[]', room.creator || null, Number(room.created_at) || now(), room.visibility || 'members'],
          );
        }
        for (const message of messages) {
          await client.query(
            'INSERT INTO ftw_chat_messages (id,room,address,text,created_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING',
            [message.id, message.room, message.address, message.text, Number(message.created_at) || now()],
          );
        }
        for (const read of reads) {
          await client.query(
            'INSERT INTO ftw_chat_reads (address,room,read_at) VALUES ($1,$2,$3) ON CONFLICT (address,room) DO NOTHING',
            [read.address, read.room, Number(read.read_at) || 0],
          );
        }
        console.log(`[chat] migrated ${rooms.length} room(s) and ${messages.length} message(s) to Postgres`);
      }
      await client.query('COMMIT');
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }
  const defaults = [
    { id: 'general', name: 'General' },
    { id: 'nfts', name: 'NFTs' },
    { id: 'gaming', name: 'Gaming' },
    { id: 'block-trades', name: 'Block Trades' },
  ];
  for (const room of defaults) {
    await pgPool.query(
      "INSERT INTO ftw_chat_rooms (id,name,kind,members,creator,created_at,visibility) VALUES ($1,$2,'group','[]'::jsonb,NULL,$3,'public') ON CONFLICT (id) DO NOTHING",
      [room.id, room.name, now()],
    );
  }
}

function issueChatSession(address) {
  const exp = Math.floor(now() / 1000) + CHAT_TOKEN_TTL_SECONDS;
  const payload = Buffer.from(
    JSON.stringify({ a: address, e: exp, s: 'chat', j: randomBytes(18).toString('base64url') }),
  ).toString('base64url');
  return { token: `${payload}.${signSessionPayload(payload)}`, exp };
}

async function verifyChatSession(token) {
  const data = parseSessionToken(token);
  if (!data) return null;
  if (data.s !== 'chat' || Number(data.e) <= Math.floor(now() / 1000)) return null;
  if (data.j && await isSessionRevoked(data.j)) return null;
  return data;
}

async function chatAddress(req) {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return (await verifyChatSession(token))?.a || null;
}

function chatRoomFor(room, address) {
  if (!room) return false;
  if (room.visibility === 'public') return true;
  return Array.isArray(room.members) && room.members.includes(address);
}

function allowOrigin(req) {
  const origin = String(req.headers.origin || '');
  return ALLOWED_ORIGINS.has(origin) ? origin : 'https://ftw-ag-v2.vercel.app';
}

const rateBuckets = new Map();
const usedChatAuth = new Map();
const chatSubscribers = new Map();
const TRUST_PROXY_HOPS = Math.max(0, Number(process.env.TRUST_PROXY_HOPS || 0));
function clientIp(req) {
  const cf = String(req.headers['cf-connecting-ip'] || '').trim();
  if (/^[0-9a-fA-F:.]+$/.test(cf)) return cf;
  const socketIp = String(req.socket?.remoteAddress || 'unknown');
  if (!TRUST_PROXY_HOPS) return socketIp;
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map((value) => value.trim()).filter(Boolean);
  if (!forwarded.length) return socketIp;
  return forwarded[Math.max(0, forwarded.length - TRUST_PROXY_HOPS - 1)] || socketIp;
}
async function rateLimit(key, limit, windowMs, dbClient = null) {
  const sharedClient = dbClient || pgPool;
  if (ROOM_USE_PG && sharedClient) {
    try {
      const current = Date.now();
      const result = await sharedClient.query(
        `INSERT INTO ftw_rate_limits (key, count, reset_at) VALUES ($1, 1, $2)
         ON CONFLICT (key) DO UPDATE SET
           count = CASE WHEN ftw_rate_limits.reset_at <= $3 THEN 1 ELSE ftw_rate_limits.count + 1 END,
           reset_at = CASE WHEN ftw_rate_limits.reset_at <= $3 THEN $2 ELSE ftw_rate_limits.reset_at END
         RETURNING count`,
        [key, current + windowMs, current],
      );
      return Number(result.rows[0]?.count || 0) <= limit;
    } catch (error) {
      console.warn('[room] shared rate bucket failed:', error.message);
    }
  }
  const current = now();
  if (rateBuckets.size > 20_000) {
    for (const [bucketKey, bucket] of rateBuckets) {
      if (bucket.reset <= current) rateBuckets.delete(bucketKey);
      if (rateBuckets.size <= 15_000) break;
    }
  }
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.reset <= current) {
    rateBuckets.set(key, { count: 1, reset: current + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}
function boundCache(cache, max = 5000) {
  if (cache.size <= max) return;
  const target = Math.floor(max * 0.8);
  for (const key of cache.keys()) {
    cache.delete(key);
    if (cache.size <= target) break;
  }
}

function tooMany(res, req, retrySeconds = 60) {
  res.writeHead(429, {
    'content-type': 'application/json',
    'retry-after': String(retrySeconds),
    'access-control-allow-origin': allowOrigin(req),
  });
  res.end(JSON.stringify({ error: 'rate limit exceeded' }));
}
setInterval(() => {
  const current = Date.now();
  for (const [key, bucket] of rateBuckets) if (bucket.reset <= current) rateBuckets.delete(key);
  for (const [key, expiry] of usedChatAuth) if (expiry <= current) usedChatAuth.delete(key);
}, 60_000).unref();

async function hasVerifiedSettlementEvent(digest, sessionId) {
  if (!/^[A-Za-z0-9]{20,120}$/.test(digest)) return false;
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(sessionId)) return false;
  try {
    const response = await fetch(SUI_GRAPHQL_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: `query($digest: String!) {
          transaction(digest: $digest) {
            effects {
              status
              events { nodes { contents { type { repr } json } } }
            }
          }
        }`,
        variables: { digest },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return false;
    const payload = await response.json();
    const tx = payload?.data?.transaction;
    if (!tx || tx.effects?.status !== 'SUCCESS') return false;
    const events = tx.effects?.events?.nodes || [];
    return events.some((event) => {
      const type = String(event?.contents?.type?.repr || '');
      const data = event?.contents?.json || {};
      return TRADE_EVENT_TYPES.has(type) &&
        String(data.session_id || '').toLowerCase() === sessionId.toLowerCase();
    });
  } catch {
    return false;
  }
}

async function verifySessionForRoom(room, sessionId) {
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(sessionId)) return { ok: false, error: 'Invalid session id.' };
  if (!room.taker) return { ok: false, error: 'Room has no counterparty.' };
  try {
    const onChain = await suiClient.getObject({ objectId: sessionId, include: { json: true, type: true } });
    const object = onChain.object;
    if (!object || !isTradeSessionType(object.type)) {
      return { ok: false, error: 'Object is not a supported TradeSession.' };
    }
    const json = object.json || {};
    const maker = String(json.maker ?? json.initiator ?? '').toLowerCase();
    const counterparty = String(json.counterparty ?? '').toLowerCase();
    if (maker !== String(room.maker).toLowerCase() || counterparty !== String(room.taker).toLowerCase()) {
      return { ok: false, error: 'Session parties do not match this room.' };
    }
    const status = Number(json.status ?? -1);
    if (status === 3) return { ok: false, error: 'Session is already settled.' };
    if (status === 4) return { ok: false, error: 'Session is already cancelled.' };
    // V2 sessions carry the expected item types and coin amounts. Compare each
    // side independently: A is the maker basket, B is the taker basket. Legacy
    // v1 sessions do not carry expected item terms, so only participant checks
    // apply there.
    const hasExpectedTerms = Array.isArray(json.expected_a) && Array.isArray(json.expected_b);
    if (!hasExpectedTerms) return { ok: true };
    if (!compareSideTerms(room.items?.maker, json.expected_a)) {
      return { ok: false, error: 'Session maker terms do not match this room.' };
    }
    if (!compareSideTerms(room.items?.taker, json.expected_b)) {
      return { ok: false, error: 'Session taker terms do not match this room.' };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not verify the session on chain.' };
  }
}

async function verifySettlement(digest, sessionId) {
  return hasVerifiedSettlementEvent(digest, sessionId);
}

async function handleHttp(req, res) {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'invalid request target' }));
    return;
  }
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-frame-options', 'DENY');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/api/rooms' && req.method === 'GET') {
    if (!await rateLimit(`rooms-list:ip:${clientIp(req)}`, 120, 60_000)) { tooMany(res, req, 60); return; }
    const q = String(url.searchParams.get('q') || '').toLowerCase().slice(0, 80);
    const tag = String(url.searchParams.get('tag') || '').toLowerCase().slice(0, 24);
    const asset = String(url.searchParams.get('asset') || '').toLowerCase().slice(0, 24);
    const gate = String(url.searchParams.get('gate') || '').toLowerCase();
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 30), 1), 60);
    const list = [...rooms.values()]
      .filter((room) => !['done', 'cancelled'].includes(room.stage))
      .filter((room) => room.listed !== false)
      .filter((room) => !q || `${room.name || ''} ${room.description || ''} ${(room.tags || []).join(' ')} ${(room.assets || []).join(' ')}`.toLowerCase().includes(q))
      .filter((room) => !tag || (room.tags || []).includes(tag))
      .filter((room) => !asset || (room.assets || []).includes(asset))
      .filter((room) => !gate || room.access === gate)
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
      .slice(0, limit);
    const rows = await Promise.all(list.map(async (room) => {
      const hostName = room.hostName || await nameFor(room.maker);
      return {
        id: room.id,
        name: room.name || `Room ${room.id}`,
        description: room.description || '',
        host: room.maker,
        hostName,
        taker: room.taker,
        access: room.access,
        gate: room.access === 'allowlist' ? 'Invite list' : 'Open',
        participants: (room.maker ? 1 : 0) + (room.taker ? 1 : 0),
        online: new Set([...room.sockets].map((socket) => seatAddress(socket)).filter(Boolean)).size,
        tags: room.tags || [],
        assets: room.assets || [],
        stage: room.stage,
        createdAt: room.createdAt,
        updatedAt: room.updatedAt,
      };
    }));
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify({ rooms: rows }));
    return;
  }

  if (url.pathname === '/api/identity' && req.method === 'GET') {
    if (!await rateLimit(`identity:ip:${clientIp(req)}`, 120, 60 * 1000)) { tooMany(res, req, 60); return; }
    const address = String(url.searchParams.get('address') || '').toLowerCase();
    if (!/^0x[0-9a-f]{1,64}$/.test(address)) {
      res.writeHead(400, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'invalid address' }));
      return;
    }
    const name = await nameFor(address);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=300', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify({ address, name }));
    return;
  }

  if (url.pathname.startsWith('/api/chat/') && req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': allowOrigin(req), 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'authorization, content-type' });
    res.end();
    return;
  }

  if (url.pathname === '/api/session/revoke' && req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': allowOrigin(req), 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' });
    res.end();
    return;
  }

  if (url.pathname === '/api/session/revoke' && req.method === 'POST') {
    if (!await rateLimit(`revoke:ip:${clientIp(req)}`, 60, 60 * 1000)) { tooMany(res, req, 60); return; }
    let body;
    try { body = JSON.parse((await readBody(req, 8_000)).toString('utf8')); } catch { body = null; }
    const token = String(body?.token || '');
    const data = parseSessionToken(token);
    if (data?.j) revokeJti(data.j, data.s === 'chat' ? Number(data.e) * 1000 : Number(data.e));
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify({ revoked: Boolean(data?.j) }));
    return;
  }

  if (url.pathname === '/api/chat/auth' && req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': allowOrigin(req), 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' });
    res.end();
    return;
  }

  if (url.pathname === '/api/chat/auth' && req.method === 'POST') {
    let body;
    try { body = JSON.parse((await readBody(req, 16_000)).toString('utf8')); } catch { body = null; }
    const address = String(body?.address || '').toLowerCase();
    const signature = String(body?.signature || '');
    const timestamp = Number(body?.timestamp || 0);
    const origin = String(body?.origin || '');
    const nonce = String(body?.nonce || '');
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (!/^0x[0-9a-f]{1,64}$/.test(address) || !signature || !ALLOWED_ORIGINS.has(origin) || !Number.isFinite(timestamp) || Math.abs(nowSeconds - timestamp) > 300) {
      res.writeHead(400, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'invalid auth payload' }));
      return;
    }
    if (!nonce || !/^[0-9a-f]{16,64}$/i.test(nonce)) {
      res.writeHead(400, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'invalid auth nonce' }));
      return;
    }
    if (!await rateLimit(`auth:ip:${clientIp(req)}`, 20, 5 * 60 * 1000) || !await rateLimit(`auth:addr:${address}`, 10, 60 * 1000)) {
      tooMany(res, req, 60);
      return;
    }
    const message = `${signatureDomain('ftw-chat-auth', { chainId: `sui:${SUI_NETWORK}` })}:${origin}:${address}:${timestamp}:${nonce}`;
    const authKey = createHash('sha256').update(message).update('\0').update(signature).digest('hex');
    if ((usedChatAuth.get(authKey) || 0) > Date.now()) {
      res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'chat auth signature already used' }));
      return;
    }
    try {
      const valid = await isValidPersonalMessageSignature(new TextEncoder().encode(message), signature, { address, client: suiClient });
      if (!valid) {
        res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
        res.end(JSON.stringify({ error: 'invalid signature' }));
        return;
      }
    } catch {
      res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'could not verify signature' }));
      return;
    }
    const authExpiry = (Math.max(nowSeconds, timestamp) + 10 * 60) * 1000;
    if (ROOM_USE_PG && pgPool) {
      try {
        const reserved = await pgPool.query(
          `INSERT INTO ftw_auth_replays (key, expires_at) VALUES ($1, $2)
           ON CONFLICT (key) DO UPDATE SET expires_at = EXCLUDED.expires_at
           WHERE ftw_auth_replays.expires_at <= $3
           RETURNING key`,
          [authKey, authExpiry, Date.now()],
        );
        if (!reserved.rowCount) {
          res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
          res.end(JSON.stringify({ error: 'chat auth signature already used' }));
          return;
        }
      } catch (error) {
        console.warn('[room] shared chat-auth replay write failed:', error.message);
        res.writeHead(503, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
        res.end(JSON.stringify({ error: 'could not record chat auth' }));
        return;
      }
    }
    usedChatAuth.set(authKey, authExpiry);
    const session = issueChatSession(address);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify({ token: session.token, address, expiresAt: session.exp }));
    return;
  }

  if (url.pathname === '/api/chat/rooms' && req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': allowOrigin(req), 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'authorization, content-type' });
    res.end();
    return;
  }

  if (url.pathname === '/api/chat/rooms' && req.method === 'GET') {
    if (!await rateLimit(`chat-rooms:ip:${clientIp(req)}`, 120, 60_000)) { tooMany(res, req, 60); return; }
    const address = await chatAddress(req);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify({ rooms: await chatRoomsFor(address) }));
    return;
  }

  if (url.pathname === '/api/chat/rooms' && req.method === 'POST') {
    const address = await chatAddress(req);
    if (!address) {
      res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'auth required' }));
      return;
    }
    if (!await rateLimit(`rooms:${address}`, 20, 60 * 60 * 1000)) {
      tooMany(res, req, 300);
      return;
    }
    let body;
    try { body = JSON.parse((await readBody(req, 16_000)).toString('utf8')); } catch { body = null; }
    const db = ROOM_USE_PG ? null : ensureChatDb();
    if (String(body?.kind || '') === 'group') {
      const name = String(body?.name || '').trim().slice(0, 48);
      const invited = Array.isArray(body?.members) ? body.members.map((item) => String(item).toLowerCase()) : [];
      const members = [...new Set([address, ...invited])].filter((item) => /^0x[0-9a-f]{1,64}$/.test(item)).slice(0, 12);
      if (!name || members.length < 2) {
        res.writeHead(400, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
        res.end(JSON.stringify({ error: 'group name and at least one member required' }));
        return;
      }
      const owned = ROOM_USE_PG
        ? Number((await pgPool.query('SELECT COUNT(*)::int AS c FROM ftw_chat_rooms WHERE kind = $1 AND creator = $2', ['private-group', address])).rows[0]?.c || 0)
        : Number(db.prepare('SELECT COUNT(*) AS c FROM chat_rooms WHERE kind = ? AND creator = ?').get('private-group', address).c || 0);
      if (owned >= 20) {
        res.writeHead(429, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
        res.end(JSON.stringify({ error: 'private group limit reached' }));
        return;
      }
      const groups = ROOM_USE_PG
        ? Number((await pgPool.query("SELECT COUNT(*)::int AS c FROM ftw_chat_rooms WHERE kind = 'private-group'")).rows[0]?.c || 0)
        : Number(db.prepare("SELECT COUNT(*) AS c FROM chat_rooms WHERE kind = 'private-group'").get().c || 0);
      if (groups >= CHAT_MAX_PRIVATE_GROUPS) {
        res.writeHead(429, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
        res.end(JSON.stringify({ error: 'chat private-group capacity reached' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ room: await createChatGroup(name, members, address) }));
      return;
    }
    const peer = String(body?.peer || '').toLowerCase();
    if (!/^0x[0-9a-f]{1,64}$/.test(peer) || peer === address) {
      res.writeHead(400, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'valid peer required' }));
      return;
    }
    const members = [address, peer].sort();
    const existingDm = await findChatDm(members);
    if (!existingDm) {
      const dmCount = ROOM_USE_PG
        ? Number((await pgPool.query("SELECT COUNT(*)::int AS c FROM ftw_chat_rooms WHERE kind = 'dm'")).rows[0]?.c || 0)
        : Number(db.prepare("SELECT COUNT(*) AS c FROM chat_rooms WHERE kind = 'dm'").get().c || 0);
      if (dmCount >= 10000) {
        res.writeHead(429, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
        res.end(JSON.stringify({ error: 'DM limit reached' }));
        return;
      }
    }
    const room = existingDm || await createChatDm(members);
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify({ room }));
    return;
  }

  if (url.pathname === '/api/chat/rooms/members' && req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': allowOrigin(req), 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'authorization, content-type' });
    res.end();
    return;
  }

  if (url.pathname === '/api/chat/read' && req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': allowOrigin(req), 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'authorization, content-type' });
    res.end();
    return;
  }

  if (url.pathname === '/api/chat/rooms/members' && req.method === 'POST') {
    const address = await chatAddress(req);
    if (!address) {
      res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'auth required' }));
      return;
    }
    if (!await rateLimit(`members:${address}`, 30, 60 * 60 * 1000)) {
      tooMany(res, req, 300);
      return;
    }
    let body;
    try { body = JSON.parse((await readBody(req, 8_000)).toString('utf8')); } catch { body = null; }
    const room = await chatRoomById(body?.room);
    const member = String(body?.address || '').toLowerCase();
    if (!room || room.kind !== 'private-group') {
      res.writeHead(404, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'private group not found' }));
      return;
    }
    if (!Array.isArray(room.members) || !room.members.includes(address)) {
      res.writeHead(403, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'only group members can add people' }));
      return;
    }
    if (!/^0x[0-9a-f]{1,64}$/.test(member)) {
      res.writeHead(400, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'invalid address' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify({ room: await updateChatMembers(room, [...new Set([...(room.members || []), member])].slice(0, 12)) }));
    return;
  }

  if (url.pathname === '/api/chat/rooms/leave' && req.method === 'POST') {
    const address = await chatAddress(req);
    if (!address) { res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) }); res.end(JSON.stringify({ error: 'auth required' })); return; }
    if (!await rateLimit(`leave:${address}`, 20, 60 * 60 * 1000)) { tooMany(res, req, 300); return; }
    let body; try { body = JSON.parse((await readBody(req, 4_000)).toString('utf8')); } catch { body = null; }
    const room = await chatRoomById(body?.room);
    if (!room || !Array.isArray(room.members) || !room.members.includes(address)) {
      res.writeHead(404, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'room not found' }));
      return;
    }
    const members = room.members.filter((member) => member !== address);
    if (members.length === 0) await deleteChatRoom(room.id);
    else {
      const updated = await updateChatMembers(room, members);
      if (room.creator === address) await updateChatCreator(updated, members[0]);
    }
    purgeChatSubscriber(room.id, address);
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/api/chat/rooms/remove' && req.method === 'POST') {
    const address = await chatAddress(req);
    if (!address) { res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) }); res.end(JSON.stringify({ error: 'auth required' })); return; }
    if (!await rateLimit(`remove:${address}`, 30, 60 * 60 * 1000)) { tooMany(res, req, 300); return; }
    let body; try { body = JSON.parse((await readBody(req, 4_000)).toString('utf8')); } catch { body = null; }
    const room = await chatRoomById(body?.room);
    const member = String(body?.address || '').toLowerCase();
    if (!room || room.kind !== 'private-group') { res.writeHead(404, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) }); res.end(JSON.stringify({ error: 'private group not found' })); return; }
    if (room.creator !== address) { res.writeHead(403, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) }); res.end(JSON.stringify({ error: 'only the creator can remove people' })); return; }
    if (member === room.creator) { res.writeHead(400, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) }); res.end(JSON.stringify({ error: 'creator cannot be removed' })); return; }
    const updated = await updateChatMembers(room, room.members.filter((item) => item !== member));
    purgeChatSubscriber(room.id, member);
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify({ room: updated }));
    return;
  }

  if (url.pathname === '/api/chat/messages/delete' && req.method === 'POST') {
    const address = await chatAddress(req);
    if (!address) { res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) }); res.end(JSON.stringify({ error: 'auth required' })); return; }
    if (!await rateLimit(`delete:${address}`, 30, 60 * 60 * 1000)) { tooMany(res, req, 300); return; }
    let body; try { body = JSON.parse((await readBody(req, 4_000)).toString('utf8')); } catch { body = null; }
    const room = await chatRoomById(body?.room);
    if (!chatRoomFor(room, address)) { res.writeHead(403, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) }); res.end(JSON.stringify({ error: 'forbidden' })); return; }
    const author = await chatMessageAuthor(room.id, String(body?.id || ''));
    if (!author) { res.writeHead(404, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) }); res.end(JSON.stringify({ error: 'message not found' })); return; }
    if (author !== address && room.creator !== address) { res.writeHead(403, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) }); res.end(JSON.stringify({ error: 'not allowed' })); return; }
    await deleteChatMessage(room.id, String(body.id));
    if (!ROOM_USE_PG) broadcastChatDeleted(room.id, String(body.id));
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/api/chat/read' && req.method === 'POST') {
    const address = await chatAddress(req);
    if (!address) {
      res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'auth required' }));
      return;
    }
    if (!await rateLimit(`read:${address}`, 120, 60 * 1000)) {
      tooMany(res, req, 60);
      return;
    }
    let body;
    try { body = JSON.parse((await readBody(req, 4_000)).toString('utf8')); } catch { body = null; }
    const room = await chatRoomById(body?.room);
    if (!chatRoomFor(room, address)) {
      res.writeHead(403, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'forbidden' }));
      return;
    }
    await markChatRead(address, room.id, body?.at);
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/api/chat/messages' && req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': allowOrigin(req), 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'authorization, content-type' });
    res.end();
    return;
  }

  if (url.pathname === '/api/chat/messages' && req.method === 'GET') {
    const address = await chatAddress(req);
    const room = await chatRoomById(url.searchParams.get('room'));
    if (!room || !(room.visibility === 'public' || (address && chatRoomFor(room, address)))) {
      res.writeHead(403, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'forbidden' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': allowOrigin(req) });
    res.end(JSON.stringify(await chatMessages(room.id, url.searchParams.get('limit'), url.searchParams.get('before'))));
    return;
  }

  if (url.pathname === '/api/chat/messages' && req.method === 'POST') {
    const address = await chatAddress(req);
    if (!address) {
      res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'auth required' }));
      return;
    }
    if (!await rateLimit(`msg:${address}`, 30, 60 * 1000)) {
      tooMany(res, req, 60);
      return;
    }
    let body;
    try { body = JSON.parse((await readBody(req, 20_000)).toString('utf8')); } catch { body = null; }
    const room = await chatRoomById(body?.room);
    const text = String(body?.text || '').trim().slice(0, 4000);
    if (!chatRoomFor(room, address)) {
      res.writeHead(403, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'forbidden' }));
      return;
    }
    if (!text) {
      res.writeHead(400, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'empty message' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
    const message = await insertChatMessage(room.id, address, text);
    if (!ROOM_USE_PG) broadcastChat(room.id, message);
    res.end(JSON.stringify({ message }));
    return;
  }

  if (url.pathname === '/api/permissions' && req.method === 'GET') {
    if (!PERMISSION_CHECK_SECRET || req.headers['x-permission-secret'] !== PERMISSION_CHECK_SECRET) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
      return;
    }
    const groupId = String(url.searchParams.get('group_id') || '');
    const address = String(url.searchParams.get('address') || '');
    const permission = String(url.searchParams.get('permission') || '');
    try {
      const allowed = await onchainMessagingPermission(groupId, address, permission);
      res.writeHead(allowed ? 200 : 403, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ allowed }));
    } catch {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'permission lookup failed' }));
    }
    return;
  }

  if (url.pathname === '/keeper/sessions') {
    if (!KEEPER_SECRET || req.headers['x-keeper-secret'] !== KEEPER_SECRET) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
      return;
    }
    const active = [...rooms.values()]
      .filter((room) =>
        AUTO_SETTLE_ENABLED &&
        room.autoSettle &&
        room.settlement === 'v2' &&
        room.sessionId &&
        room.stage !== 'done' &&
        room.stage !== 'cancelled'
      )
      .map((room) => ({
        roomId: room.id,
        sessionId: room.sessionId,
        stage: room.stage,
        deadlineMs: room.deadlineMs,
      }));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ sessions: active }));
    return;
  }

  if (url.pathname === '/keeper/done' && req.method === 'POST') {
    if (!KEEPER_SECRET || req.headers['x-keeper-secret'] !== KEEPER_SECRET) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
      return;
    }
    try {
      const body = JSON.parse((await readBody(req)).toString());
      const sessionId = String(body.sessionId || '');
      const digest = String(body.digest || '');
      if (!/^0x[0-9a-fA-F]+$/.test(sessionId) || !/^[A-Za-z0-9]{20,120}$/.test(digest)) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid receipt' }));
        return;
      }
      const room = [...rooms.values()].find((row) => row.sessionId === sessionId);
      if (!room) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'room not found' }));
        return;
      }
      // The secret authenticates the keeper, but it must not be able to mark
      // an open session complete. Confirm the on-chain object first.
      const onChain = await suiClient.getObject({ objectId: sessionId, include: { json: true } });
      if (Number(onChain.object?.json?.status) !== 3) {
        res.writeHead(409, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'session not complete on chain' }));
        return;
      }
      if (!(await hasVerifiedSettlementEvent(digest, sessionId))) {
        res.writeHead(409, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'that transaction did not settle this session' }));
        return;
      }
      room.stage = 'done';
      room.settleDigest = digest;
      touch(room);
      if (ROOM_USE_PG) await pgSyncChangedRoom(room);
      broadcast(room);
      void notifyIssuer(room);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid body' }));
    }
    return;
  }
  const offerMatch = url.pathname.match(/^\/o\/([A-Za-z0-9]+)$/);
  if (offerMatch) {
    const offer = offers.get(offerMatch[1].toUpperCase());
    if (!offer) {
      res.writeHead(404, { 'content-security-policy': "default-src 'none'; img-src 'self' data: https:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'", 'content-type': 'text/html' });
      res.end('<!doctype html><title>Offer not found</title><p>This offer has expired.</p>');
      return;
    }
    res.writeHead(200, { 'content-security-policy': "default-src 'none'; img-src 'self' data: https:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'", 'content-type': 'text/html; charset=utf-8' });
    res.end(offerPage(offer));
    return;
  }
  const apiMatch = url.pathname.match(/^\/api\/offers\/([A-Za-z0-9]+)$/);
  if (apiMatch) {
    const offer = offers.get(apiMatch[1].toUpperCase());
    res.writeHead(offer ? 200 : 404, {
      'content-type': 'application/json',
      'access-control-allow-origin': allowOrigin(req),
    });
    res.end(JSON.stringify(offer ?? { error: 'not found' }));
    return;
  }
  const receiptMatch = url.pathname.match(/^\/t\/([A-Za-z0-9]+)$/);
  if (receiptMatch) {
    const digest = receiptMatch[1];
    const file = join(RECEIPTS_DIR, `${digest}.json`);
    if (!existsSync(file)) {
      res.writeHead(404, { 'content-security-policy': "default-src 'none'; img-src 'self' data: https:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'", 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>Receipt not found</title><p>This receipt has not been published yet.</p>');
      return;
    }
    const receipt = JSON.parse(readFileSync(file, 'utf8'));
    if (receipt.verified !== true) {
      res.writeHead(404, { 'content-security-policy': "default-src 'none'; img-src 'self' data: https:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'", 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>Receipt not verified</title><p>This receipt is not verified.</p>');
      return;
    }
    const base = publicRoomOrigin(req);
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=60',
      'content-security-policy': "default-src 'none'; img-src 'self' data: https:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    });
    res.end(receiptHtml(receipt, base));
    return;
  }

  const imageMatch = url.pathname.match(/^\/v1\/trade\/([A-Za-z0-9]+)\.png$/);
  if (imageMatch) {
    const file = join(RECEIPTS_DIR, `${imageMatch[1]}.png`);
    if (!existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=300' });
    res.end(readFileSync(file));
    return;
  }


  if (url.pathname === '/api/receipts' && req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': allowOrigin(req),
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
    });
    res.end();
    return;
  }

  if (url.pathname === '/api/receipts' && req.method === 'POST') {
    res.setHeader('access-control-allow-origin', allowOrigin(req));
    const ip = clientIp(req);
    if (!receiptUploadAllowed(ip)) {
      res.writeHead(429, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
      res.end(JSON.stringify({ error: 'rate limit exceeded' }));
      return;
    }
    readBody(req)
      .then(async (body) => {
        const receipt = JSON.parse(body.toString('utf8'));
        const digest = String(receipt.digest || '');
        if (!/^[A-Za-z0-9]{20,120}$/.test(digest)) throw new Error('bad digest');
        const sessionId = String(receipt.sessionId || '');
        const roomId = String(receipt.roomId || '');
        const address = String(receipt.address || '').toLowerCase();
        const roomToken = String(receipt.roomToken || '');
        const receiptRoom = getRoom(roomId);
        const participant = receiptRoom && [receiptRoom.maker, receiptRoom.taker]
          .filter(Boolean)
          .some((wallet) => String(wallet).toLowerCase() === address);
        if (!/^0x[0-9a-f]{1,64}$/.test(address) || !roomToken || !participant || !(await verifySession(roomToken, address))) {
          throw new Error('receipt requires a room participant session');
        }
        if (String(receiptRoom.sessionId || '').toLowerCase() !== sessionId.toLowerCase()) {
          throw new Error('receipt session does not belong to this room');
        }
        if (!(await verifySettlement(digest, sessionId))) {
          throw new Error('settlement not verified on Sui');
        }
        const role = String(receiptRoom.maker).toLowerCase() === address ? 'maker' : 'taker';
        const otherRole = role === 'maker' ? 'taker' : 'maker';
        const gave = receiptRoom.items?.[role] || [];
        const received = receiptRoom.items?.[otherRole] || [];
        const counterparty = receiptRoom[otherRole] || '';
        const pngPath = join(RECEIPTS_DIR, `${digest}.png`);
        const jsonPath = join(RECEIPTS_DIR, `${digest}.json`);

        // Receipts are immutable. A valid earlier receipt is returned instead
        // of overwritten, so a third party cannot replace the image or copy.
        if (existsSync(jsonPath) && existsSync(pngPath)) {
          res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
          res.end(JSON.stringify({ url: receiptPublicUrl(req, digest), immutable: true }));
          return;
        }

        if (typeof receipt.image !== 'string' || !receipt.image.startsWith('data:image/png;base64,')) {
          throw new Error('bad image');
        }
        const png = Buffer.from(receipt.image.slice('data:image/png;base64,'.length), 'base64');
        if (png.length > 3_000_000) throw new Error('image too large');
        if (!isPng(png)) throw new Error('not a PNG');
        const imageHash = createHash('sha256').update(png).digest('hex');
        if (String(receipt.imageHash || '').toLowerCase() !== imageHash) throw new Error('image hash mismatch');
        const signature = String(receipt.signature || '');
        if (!/^[A-Za-z0-9+/=]+$/.test(signature)) throw new Error('receipt signature required');
        const signedMessage = `${signatureDomain('ftw-receipt', { chainId: `sui:${SUI_NETWORK}` })}:${digest}:${sessionId}:${roomId}:${address}:${imageHash}`;
        const signed = await isValidPersonalMessageSignature(new TextEncoder().encode(signedMessage), signature, { address, client: suiClient }).catch(() => false);
        if (!signed) throw new Error('invalid receipt signature');
        if (readdirSync(RECEIPTS_DIR).length >= RECEIPT_MAX_FILES) throw new Error('receipt storage is full');
        writeFileSync(pngPath, png, { flag: 'wx' });
        writeFileSync(jsonPath, JSON.stringify({
          digest,
          sessionId: sessionId.slice(0, 200),
          gave: cleanItems(gave),
          received: cleanItems(received),
          counterparty: String(counterparty).slice(0, 200),
          appUrl: safeAppUrl(receipt.appUrl),
          imageHash,
          signature,
          verified: true,
          createdAt: Date.now(),
        }), { flag: 'wx' });
        res.writeHead(201, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
        res.end(JSON.stringify({ url: receiptPublicUrl(req, digest) }));
      })
      .catch((error) => {
        res.writeHead(400, { 'content-type': 'application/json', 'access-control-allow-origin': allowOrigin(req) });
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'bad request' }));
      });
    return;
  }

  res.writeHead(404).end();
}

const http = createServer((req, res) => {
  void handleHttp(req, res).catch((error) => {
    console.error('[room] request failed', error);
    try {
      if (!res.headersSent) {
        res.writeHead(500, {
          'content-type': 'application/json',
          'access-control-allow-origin': allowOrigin(req),
        });
      }
      if (!res.writableEnded) res.end(JSON.stringify({ error: 'server error' }));
    } catch {
      try { res.destroy(); } catch {}
    }
  });
});
http.requestTimeout = 30_000;
http.headersTimeout = 15_000;

const wss = new WebSocketServer({ server: http, maxPayload: 64 * 1024, perMessageDeflate: false });

process.on('uncaughtException', (error) => {
  console.error('[room] uncaught exception', error);
  // Let the supervisor restart a clean process (e.g. a failed listen).
  process.exit(1);
});
process.on('unhandledRejection', (error) => {
  console.error('[room] unhandled rejection', error);
});

// Render's proxy drops idle sockets. Ping every 25s and terminate dead peers.
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (Number(ws.sessionExpiresAt || Infinity) <= now() || Number(ws.chatExpiresAt || Infinity) <= now()) {
      try { ws.close(4002, 'Session expired'); } catch {}
      continue;
    }
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    if (ws.leaseId && ROOM_USE_PG && pgPool) {
      void pgPool.query(
        'UPDATE ftw_ws_connection_leases SET expires_at = $2 WHERE id = $1',
        [ws.leaseId, Date.now() + 120_000],
      ).catch((error) => console.warn('[room] ws lease renew failed:', error.message));
    }
    try {
      ws.ping();
    } catch {}
  }
}, 25_000);
heartbeat.unref();

const wsConnectionsByIp = new Map();
const WS_MAX_PER_IP = Number(process.env.WS_MAX_PER_IP || 8);

async function reserveWsConnection(ip) {
  const id = randomBytes(12).toString('hex');
  const current = Date.now();
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`ws:${ip}`]);
    await client.query('DELETE FROM ftw_ws_connection_leases WHERE expires_at <= $1', [current]);
    const count = await client.query('SELECT count(*)::int AS n FROM ftw_ws_connection_leases WHERE ip = $1', [ip]);
    if (Number(count.rows[0]?.n || 0) >= WS_MAX_PER_IP) {
      await client.query('ROLLBACK');
      return null;
    }
    await client.query('INSERT INTO ftw_ws_connection_leases (id, ip, expires_at) VALUES ($1, $2, $3)', [id, ip, current + 120_000]);
    await client.query('COMMIT');
    return id;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}
async function releaseWsConnection(id) {
  if (!id || !ROOM_USE_PG || !pgPool) return;
  try { await pgPool.query('DELETE FROM ftw_ws_connection_leases WHERE id = $1', [id]); } catch (error) {
    console.warn('[room] ws lease release failed:', error.message);
  }
}

wss.on('connection', async (ws, req) => {
  const ip = clientIp(req);
  const requestOrigin = String(req.headers.origin || '').toLowerCase();
  if (requestOrigin && !ALLOWED_ORIGINS.has(requestOrigin)) {
    try { ws.close(1008, 'Origin not allowed'); } catch {}
    return;
  }
  ws.on('error', (error) => {
    // ws emits 'error' for oversized/invalid frames; without a listener the
    // process-level uncaughtException handler would restart the whole room.
    console.warn('[room] websocket error', error instanceof Error ? error.message : String(error));
    try { ws.terminate(); } catch {}
  });
  if (ROOM_USE_PG) {
    let leaseId;
    try {
      leaseId = await reserveWsConnection(ip);
    } catch (error) {
      console.warn('[room] ws lease reservation failed:', error.message);
      try { ws.close(1011, 'Connection capacity unavailable'); } catch {}
      return;
    }
    if (!leaseId) {
      try { ws.close(1013, 'Too many connections from this address.'); } catch {}
      return;
    }
    ws.leaseId = leaseId;
  }
  if (ws.readyState !== 1) {
    void releaseWsConnection(ws.leaseId);
    return;
  }
  const active = wsConnectionsByIp.get(ip) || 0;
  if (active >= WS_MAX_PER_IP) {
    void releaseWsConnection(ws.leaseId);
    try { ws.close(1013, 'Too many connections from this address.'); } catch {}
    return;
  }
  wsConnectionsByIp.set(ip, active + 1);
  ws.ip = ip;
  ws.isAlive = true;
  ws.chatRooms = new Set();
  ws.on('pong', () => {
    ws.isAlive = true;
  });
  const nonce = freshWsNonce(ws);
  if (!nonce) {
    void releaseWsConnection(ws.leaseId);
    const left = (wsConnectionsByIp.get(ip) || 1) - 1;
    if (left > 0) wsConnectionsByIp.set(ip, left);
    else wsConnectionsByIp.delete(ip);
    try { ws.close(1013, 'Too many pending sign-ins.'); } catch {}
    return;
  }
  send(ws, { type: 'auth', nonce });
  ws.on('close', () => {
    void releaseWsConnection(ws.leaseId);
    for (const roomId of ws.chatRooms || []) {
      const set = chatSubscribers.get(roomId);
      if (set) { set.delete(ws); if (!set.size) chatSubscribers.delete(roomId); }
    }
  });

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = stripNulStrings(JSON.parse(raw.toString()));
    } catch {
      return fail(ws, 'Invalid message.');
    }

    const windowStart = Number(ws.msgWindowStart || 0);
    if (now() - windowStart > 10_000) {
      ws.msgWindowStart = now();
      ws.msgCount = 0;
    }
    ws.msgCount = Number(ws.msgCount || 0) + 1;
    if (ws.msgCount > 80) {
      ws.close(1008, 'Rate limit exceeded.');
      return;
    }

    if (msg.type === 'chat_subscribe') {
      const session = await verifyChatSession(String(msg.token || ''));
      const room = session ? await chatRoomById(msg.room) : null;
      if (!session || !room || !chatRoomFor(room, session.a)) return fail(ws, 'Chat subscription denied.');
      if (ws.chatAddress && ws.chatAddress !== session.a) return fail(ws, 'Chat identity is fixed for this connection.');
      ws.chatJti = session.j || null;
      ws.chatExpiresAt = Number(session.e) * 1000;
      ws.chatRooms.add(room.id);
      ws.chatAddress = session.a;
      const set = chatSubscribers.get(room.id) || new Set();
      set.add(ws);
      chatSubscribers.set(room.id, set);
      send(ws, { type: 'chat_subscribed', room: room.id });
      return;
    }

    if (msg.type === 'request_nonce') {
    const nonce = freshWsNonce(ws);
    if (!nonce) return fail(ws, 'Too many pending sign-ins. Try again shortly.');
    send(ws, { type: 'auth', nonce });
    return;
  }

  if (msg.type === 'auth') {
      if (!validAddress(msg.address)) return fail(ws, 'Invalid address.');

      // Reuse a signed session so reloads and tab switches do not prompt the
      // wallet again. Tokens are random, bound to the address, and expire.
      if (typeof msg.token === 'string') {
        if (await verifySession(msg.token, msg.address)) {
          ws.verified = true;
          ws.address = msg.address;
          const session = parseSessionToken(msg.token) || {};
          ws.sessionJti = session.j || null;
          ws.sessionExpiresAt = Number(session.e) || 0;
          send(ws, {
            type: 'authed',
            address: ws.address,
            verified: ws.verified,
            sessionToken: msg.token,
          });
          return;
        }
        // Stale token: issue a fresh nonce and fall through to signature auth.
        const nonce = freshWsNonce(ws);
        if (!nonce) return fail(ws, 'Too many pending sign-ins. Try again shortly.');
        send(ws, { type: 'auth', nonce, tokenInvalid: true });
        return;
      }

      const entry = nonces.get(ws.nonce);
      if (!entry || entry.used || now() - entry.createdAt > 2 * 60 * 1000) {
        return fail(ws, 'Nonce expired.');
      }
      if (typeof msg.signature !== 'string') {
        return fail(ws, 'Invalid signature payload.');
      }
      entry.used = true;
      let valid = false;
      try {
        valid = await isValidPersonalMessageSignature(
          new TextEncoder().encode(`${signatureDomain('ftw-room-auth', { chainId: `sui:${SUI_NETWORK}` })}:${ws.nonce}`),
          msg.signature,
          { address: msg.address, client: suiClient },
        );
      } catch (e) {
        // Only environmental failures throw (e.g. a JWK/epoch lookup). Don't
        // report those as a bad signature — ask the user to retry.
        console.warn(
          'room signature check failed:',
          msg.address,
          e instanceof Error ? e.message : String(e),
        );
        return fail(ws, 'Could not verify the signature right now. Try again.');
      }
      if (!valid) {
        // The room carries the consent state, so an unverified address would
        // let anyone act as either side. Reject instead of degrading.
        console.warn('room signature rejected:', msg.address);
        return fail(ws, 'Signature does not match that address.');
      }
      ws.verified = true;
      ws.address = msg.address;
      const sessionToken = issueSession(ws.address);
      const session = parseSessionToken(sessionToken) || {};
      ws.sessionJti = session.j || null;
      ws.sessionExpiresAt = Number(session.e) || 0;
      send(ws, { type: 'authed', address: ws.address, verified: ws.verified, sessionToken });
      return;
    }

    if (!ws.address) return fail(ws, 'Sign the nonce first.');
    if (ws.sessionJti && (Number(ws.sessionExpiresAt) <= now() || await isSessionRevoked(ws.sessionJti))) {
      return fail(ws, 'Session expired. Sign in again.');
    }
    try {
      const operationKey = msg.type === 'create'
        ? '__room_create__'
        : String(msg.roomId || ws.roomId || '');
      await serializeRoomOperation(operationKey, () => handleRoomMessage(ws, msg));
    } catch (e) {
      console.error('[room]', e);
      fail(ws, 'Server error.');
    }
  });

  ws.on('close', () => {
    const remaining = (wsConnectionsByIp.get(ip) || 1) - 1;
    if (remaining > 0) wsConnectionsByIp.set(ip, remaining);
    else wsConnectionsByIp.delete(ip);
    if (!ws.roomId) return;
    const room = getRoom(ws.roomId);
    if (!room) return;
    room.sockets.delete(ws);
    broadcast(room);
  });
});

setInterval(() => {
  const cutoff = now() - ROOM_TTL_MS;
  let removed = false;
  const removedRoomIds = [];
  const removedOfferIds = [];
  for (const [id, room] of rooms) {
    // A room with an open on-chain session may still need cancel/refund.
    // Never age it out just because both wallets closed the tab.
    const escrowOpen =
      Boolean(room.sessionId) && room.stage !== 'done' && room.stage !== 'cancelled';
    if (!escrowOpen && room.updatedAt < cutoff && (!room.keepUntil || room.keepUntil < now())) {
      rooms.delete(id);
      removedRoomIds.push(id);
      removed = true;
    }
  }
  for (const [id, offer] of offers) {
    if (now() - offer.createdAt > OFFER_TTL_MS) { offers.delete(id); removedOfferIds.push(id); removed = true; }
  }
  if (ROOM_USE_PG) {
    if (removed) void pgDeleteExpiredRooms(removedRoomIds, removedOfferIds, cutoff).catch((error) => console.warn('[room] pg prune failed:', error.message));
  } else if (removed) persist();
  for (const [nonce, entry] of nonces) {
    if (now() - entry.createdAt > 5 * 60 * 1000) nonces.delete(nonce);
  }
  for (const [jti, expiry] of revokedSessionJtis) {
    if (Number(expiry) <= now()) revokedSessionJtis.delete(jti);
  }
  if (ROOM_USE_PG && pgPool) {
    const current = Date.now();
    void pgPool.query('DELETE FROM ftw_rate_limits WHERE reset_at <= $1', [current]).catch((error) => console.warn('[room] rate-limit prune failed:', error.message));
    void pgPool.query('DELETE FROM ftw_session_revocations WHERE expires_at <= $1', [current]).catch((error) => console.warn('[room] revocation prune failed:', error.message));
    void pgPool.query('DELETE FROM ftw_auth_replays WHERE expires_at <= $1', [current]).catch((error) => console.warn('[room] auth replay prune failed:', error.message));
    void pgPool.query('DELETE FROM ftw_ws_connection_leases WHERE expires_at <= $1', [current]).catch((error) => console.warn('[room] ws lease prune failed:', error.message));
  }
}, 60_000).unref();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    persistNow();
    process.exit(0);
  });
}

if (ROOM_USE_PG) {
  await initRoomPostgres();
  await initChatPostgres();
  setInterval(() => {
    void pgPool.query('DELETE FROM ftw_chat_messages WHERE created_at < $1', [now() - CHAT_RETENTION_MS])
      .catch((error) => console.warn('[chat] Postgres retention sweep failed:', error.message));
  }, 60 * 60 * 1000).unref();
} else if (!resetIfSchemaChanged()) {
  loadRooms();
  loadOffers();
  if (roomStateSweep) persistNow();
}

pruneChatMessages();
setInterval(pruneChatMessages, 60 * 60 * 1000).unref?.();

http.listen(PORT, () => {
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((n) => n && n.family === 'IPv4' && !n.internal)?.address;
  console.log(`FTW.AG room server on :${PORT}${lan ? ` — phone can use ws://${lan}:${PORT}` : ''}`);
});
