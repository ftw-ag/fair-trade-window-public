/**
 * FTW security monitor.
 *
 * Polls the proposal events that start the 48-hour fee/config timelock, plus
 * direct authority and UpgradeCap mutations that have no delay. Transports are
 * deliberately generic so the monitor can run without the app server.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SuiGrpcClient } from '@mysten/sui/grpc';

const NETWORK = process.env.SUI_NETWORK || 'testnet';
const SUI_GRPC_URL = process.env.SUI_GRPC_URL || 'https://fullnode.testnet.sui.io:443';
const STATE_FILE = process.env.STATE_FILE || '/tmp/ftw-security-monitor-state.json';
const DRY_RUN = process.env.DRY_RUN === '1';
const FORMAT = (process.env.ALERT_FORMAT || 'slack').toLowerCase();
const WEBHOOK = process.env.ALERT_WEBHOOK_URL || '';
const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_CHAT = process.env.TELEGRAM_CHAT_ID || '';
const POLL_MS = Math.max(5_000, Number(process.env.POLL_MS || 15_000));
const HEARTBEAT_MS = Math.max(60_000, Number(process.env.HEARTBEAT_MS || 6 * 60 * 60 * 1000));
const MULTISIG = '0x448c31b2c45059637fed544babd89239433bbf60847afd00891d8369f7080d0a';

const PACKAGE = '0x39446d71ea909bc947914e2154b9a229468232f0c87181f5890a60583aee6f32';
const FEE_TIMELOCK = '0xfb7d50976ca4705e9fd210cc84ac0eaba77123a7aefa7fbe59f1fd51fdb8c50d';
const CONFIG_TIMELOCK = '0x92ce60d6e7a620b06727a56a7ba71221ca84b6d1b1c39a34fb656d0b8bc2d000';
const UPGRADE_CAP = '0x9b9d074358d485d8cf2c55573501203fa094c7d75d2a3344670d6107208039e5';
const FEE_POLICY = '0xfef9a0ec19df5817908f0e5ecd53832db7eeced876d50c5eb149dd98511b6712';
const PROTOCOL_CONFIG = '0x1ea5aa7287955ccf8a6fbcb37a1cd2cb955ee14af1c1dd7db233206be822f495';

const EVENT_MODULES_FINAL = [
  '0xdc33d7988d94fe6a4c9c1a52895074935a73aeca17287f83f49a687b9b78b81f::fee_timelock',
  '0x39446d71ea909bc947914e2154b9a229468232f0c87181f5890a60583aee6f32::config_timelock',
  '0x8bc89a9e2ed08abeda4b7c0dac2b43390f34f583ee84a30f0b3193fa16eace09::config',
  '0x8bc89a9e2ed08abeda4b7c0dac2b43390f34f583ee84a30f0b3193fa16eace09::fees',
];

const client = new SuiGrpcClient({ network: NETWORK, baseUrl: SUI_GRPC_URL });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadState() {
  try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { return { cursors: {}, objects: {}, lastHeartbeat: 0, seen: [] }; }
}
function saveState(state) {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  const trimmed = { ...state, seen: (state.seen || []).slice(-500) };
  writeFileSync(STATE_FILE, JSON.stringify(trimmed, null, 2));
}
function seenKey(event) { return `${event.eventType}:${event.transactionDigest}:${event.eventIndex ?? ''}`; }

async function deliver(title, text) {
  const line = `${title}\n${text}`;
  if (DRY_RUN) { console.log(`[DRY RUN]\n${line}`); return; }
  if (FORMAT === 'telegram') {
    if (!TELEGRAM_TOKEN || !TELEGRAM_CHAT) throw new Error('TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required.');
    const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: TELEGRAM_CHAT, text: line.slice(0, 4000), disable_web_page_preview: true }),
    });
    if (!res.ok) throw new Error(`Telegram alert failed: ${res.status}`);
    return;
  }
  if (!WEBHOOK) throw new Error('ALERT_WEBHOOK_URL is required.');
  const payload = FORMAT === 'discord' ? { content: line.slice(0, 1900) }
    : FORMAT === 'generic' ? { title, text, severity: 'security', source: 'ftw-security-monitor' }
    : { text: line };
  const res = await fetch(WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  if (!res.ok) throw new Error(`Alert webhook failed: ${res.status}`);
}

function eventSummary(event) {
  const json = event.json || {};
  const type = String(event.eventType || '');
  const parts = [type];
  for (const key of ['proposal_id', 'kind', 'execute_after_ms', 'timelock', 'policy', 'admin', 'treasury', 'paused', 'version', 'old_admin', 'new_admin']) {
    if (json[key] != null) parts.push(`${key}=${json[key]}`);
  }
  parts.push(`tx=${event.transactionDigest}`);
  return parts.join(' ');
}

function relevantEvent(type) {
  return /FeeProposal|ConfigProposal|FeeChanged|AdminChanged|TimelockCreated/.test(type);
}

async function pollEvents(state) {
  for (const module of EVENT_MODULES_FINAL) {
    let cursor = state.cursors[module] || null;
    for (let page = 0; page < 10; page += 1) {
      let response;
      try {
        response = await client.listEvents({ filter: { emitModule: module }, limit: 50, after: cursor, order: 'ascending' });
      } catch (error) {
        console.error(`[monitor] event query failed for ${module}:`, error instanceof Error ? error.message : error);
        break;
      }
      const events = response.events || [];
      if (!events.length) break;
      for (const event of events) {
        const key = seenKey(event);
        if ((state.seen || []).includes(key)) continue;
        state.seen = [...(state.seen || []), key].slice(-500);
        if (relevantEvent(String(event.eventType || ''))) {
          const proposal = /ProposalCreated/.test(String(event.eventType));
          const title = proposal ? 'Proposal created — 48h timelock started' : 'Timelock/config event';
          await deliver(`SECURITY: ${title}`, eventSummary(event)).catch((error) => console.error(error.message));
        }
      }
      if (response.endCursor) {
        cursor = response.endCursor;
        state.cursors[module] = cursor;
      }
      if (!response.hasNextPage) break;
    }
  }
}

async function objectSnapshot() {
  const specs = [
    ['upgradeCap', UPGRADE_CAP, ['package', 'policy', 'version']],
    ['feePolicy', FEE_POLICY, ['admin', 'version']],
    ['protocolConfig', PROTOCOL_CONFIG, ['admin', 'treasury', 'paused', 'version']],
    ['feeTimelock', FEE_TIMELOCK, ['admin', 'policy', 'delay_ms', 'cap']],
    ['configTimelock', CONFIG_TIMELOCK, ['admin', 'config', 'delay_ms', 'cap']],
  ];
  const result = {};
  for (const [name, id, fields] of specs) {
    try {
      const object = await client.getObject({ objectId: id, include: { json: true, type: true } });
      const json = object.object?.json || {};
      result[name] = { id, type: object.object?.type || '', values: Object.fromEntries(fields.map((field) => [field, json[field] ?? null])) };
    } catch (error) {
      result[name] = { id, error: error instanceof Error ? error.message : 'unreadable' };
    }
  }
  return result;
}

async function pollObjects(state) {
  const current = await objectSnapshot();
  if (!state.objects || !Object.keys(state.objects).length) { state.objects = current; return; }
  for (const name of Object.keys(current)) {
    const before = JSON.stringify(state.objects[name]?.values ?? null);
    const after = JSON.stringify(current[name]?.values ?? null);
    if (before !== after) {
      await deliver(`SECURITY: ${name} changed`, `${name}\nbefore=${before}\nafter=${after}`).catch((error) => console.error(error.message));
    }
  }
  state.objects = current;
}

async function main() {
  const state = loadState();
  if (!DRY_RUN && !(FORMAT === 'telegram' ? TELEGRAM_TOKEN && TELEGRAM_CHAT : WEBHOOK)) {
    throw new Error('No alert transport configured.');
  }
  console.log(`[monitor] started network=${NETWORK} dry=${DRY_RUN} format=${FORMAT}`);
  await deliver('FTW security monitor started', `network=${NETWORK} poll=${POLL_MS}ms heartbeat=${HEARTBEAT_MS}ms`).catch((error) => console.error(error.message));
  for (;;) {
    try {
      await pollEvents(state);
      await pollObjects(state);
      const now = Date.now();
      if (now - Number(state.lastHeartbeat || 0) >= HEARTBEAT_MS) {
        await deliver('FTW security monitor heartbeat', 'No authority or timelock state change detected in this interval.');
        state.lastHeartbeat = now;
      }
      saveState(state);
    } catch (error) {
      console.error('[monitor] poll failed:', error instanceof Error ? error.message : error);
    }
    await sleep(POLL_MS);
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
