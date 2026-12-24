import pg from 'pg';

const ALLOWED_EVENTS = new Set([
  'page_view',
  'wallet_connected',
  'room_created',
  'room_joined',
  'trade_settled',
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES = 4096;

let pool;
let schemaPromise;

function getPool() {
  if (!process.env.DATABASE_URL) return null;
  if (!pool) {
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 2,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
    });
    pool.on('error', (error) => console.error('[analytics] pg pool error:', error.message));
  }
  return pool;
}

function ensureSchema(db) {
  if (!schemaPromise) {
    schemaPromise = db.query(`
      CREATE TABLE IF NOT EXISTS ftw_analytics_events (
        id BIGSERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        event TEXT NOT NULL,
        page TEXT NOT NULL DEFAULT 'home',
        visitor_id TEXT
      );
      CREATE INDEX IF NOT EXISTS ftw_analytics_events_created_idx
        ON ftw_analytics_events (created_at);
      CREATE INDEX IF NOT EXISTS ftw_analytics_events_event_created_idx
        ON ftw_analytics_events (event, created_at);
      CREATE INDEX IF NOT EXISTS ftw_analytics_events_visitor_created_idx
        ON ftw_analytics_events (visitor_id, created_at);
    `).catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

function reply(response, status, body) {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-content-type-options', 'nosniff');
  response.end(body ? JSON.stringify(body) : '');
}

async function requestJson(request) {
  if (Buffer.isBuffer(request.body)) return JSON.parse(request.body.toString('utf8'));
  if (request.body && typeof request.body === 'object') return request.body;
  if (typeof request.body === 'string') return JSON.parse(request.body);
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) throw new Error('Body too large');
    chunks.push(chunk);
  }
  if (!total) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function sameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.host;
  } catch {
    return false;
  }
}

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('allow', 'POST');
    return reply(response, 405, { error: 'Method not allowed.' });
  }
  if (!sameOrigin(request)) return reply(response, 403, { error: 'Cross-origin analytics writes are not accepted.' });

  let body;
  try {
    body = await requestJson(request);
  } catch {
    return reply(response, 400, { error: 'Invalid analytics payload.' });
  }

  const event = String(body?.event || '');
  if (!ALLOWED_EVENTS.has(event)) return reply(response, 400, { error: 'Unknown analytics event.' });
  const visitorId = String(body?.visitorId || '');
  if (!UUID.test(visitorId)) return reply(response, 400, { error: 'Invalid visitor id.' });
  const page = String(body?.page || 'home').replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || 'home';

  const db = getPool();
  if (!db) return reply(response, 503, { error: 'Analytics storage is not configured.' });
  try {
    await ensureSchema(db);
    const recent = await db.query(
      "SELECT count(*)::int AS count FROM ftw_analytics_events WHERE visitor_id = $1 AND created_at > now() - interval '1 minute'",
      [visitorId],
    );
    if (recent.rows[0].count >= 80) return reply(response, 429, { error: 'Too many analytics events.' });
    await db.query(
      'INSERT INTO ftw_analytics_events (event, page, visitor_id) VALUES ($1, $2, $3)',
      [event, page, visitorId],
    );
    return reply(response, 204, null);
  } catch (error) {
    console.error('[analytics] write failed:', error.message);
    return reply(response, 503, { error: 'Analytics storage is temporarily unavailable.' });
  }
}
