#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function loadLocalEnv() {
  for (const name of ['.env.local', '.env']) {
    const file = path.join(appDir, name);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line || line.startsWith('#') || !line.includes('=')) continue;
      const index = line.indexOf('=');
      const key = line.slice(0, index).trim();
      let value = line.slice(index + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      if (key && process.env[key] === undefined) process.env[key] = value;
    }
  }
}

loadLocalEnv();
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required. Run `vercel env pull .env.local --environment=production` from app/.');
  process.exit(1);
}
const argDays = process.argv.find((arg) => arg.startsWith('--days='));
const days = Math.max(1, Math.min(365, Number(argDays?.slice(7) || process.env.ANALYTICS_DAYS || 7) || 7));
const eventNames = ['page_view', 'wallet_connected', 'room_created', 'room_joined', 'trade_settled'];

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const totals = await db.query(
    `SELECT event, count(*)::int AS events, count(DISTINCT visitor_id)::int AS visitors
     FROM ftw_analytics_events
     WHERE created_at >= now() - ($1::text || ' days')::interval
     GROUP BY event`,
    [days],
  );
  const byEvent = new Map(totals.rows.map((row) => [row.event, row]));
  console.log(`FTW.AG first-party analytics — last ${days} days (UTC)`);
  console.log('event'.padEnd(18), 'events'.padStart(8), 'visitors'.padStart(9));
  for (const name of eventNames) {
    const row = byEvent.get(name) || { events: 0, visitors: 0 };
    console.log(name.padEnd(18), String(row.events).padStart(8), String(row.visitors).padStart(9));
  }
  const daily = await db.query(
    `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
            count(*) FILTER (WHERE event = 'page_view')::int AS page_view,
            count(*) FILTER (WHERE event = 'wallet_connected')::int AS wallet_connected,
            count(*) FILTER (WHERE event = 'room_created')::int AS room_created,
            count(*) FILTER (WHERE event = 'room_joined')::int AS room_joined,
            count(*) FILTER (WHERE event = 'trade_settled')::int AS trade_settled
     FROM ftw_analytics_events
     WHERE created_at >= now() - ($1::text || ' days')::interval
     GROUP BY 1 ORDER BY 1`,
    [days],
  );
  console.log('\nUTC day'.padEnd(12), ...eventNames.map((name) => name.slice(0, 14).padStart(16)));
  for (const row of daily.rows) {
    console.log(row.day.padEnd(12), ...eventNames.map((name) => String(row[name] ?? 0).padStart(16)));
  }
} finally {
  await db.end();
}
