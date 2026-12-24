import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { signatureDomain } from '../shared/signature-domain.js';

const port = Number(process.env.ROOM_TEST_PORT || 8794);
const dataDir = mkdtempSync(join(tmpdir(), 'ftw-room-security-'));
const child = spawn(process.execPath, ['server/room.mjs'], {
  env: {
    ...process.env,
    PORT: String(port),
    ROOM_DATA_DIR: dataDir,
    ROOM_DATABASE_URL: '',
    DATABASE_URL_UNPOOLED: '',
    DATABASE_URL: '',
    PERMISSION_CHECK_SECRET: '',
    TRUST_PROXY_HOPS: '0',
  },
  stdio: 'ignore',
});

let failed = false;
const check = (ok, label, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed = true;
};

async function waitForHealth() {
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('room server did not become healthy');
}

function rawStatus(path) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.setTimeout(2000, () => req.destroy(new Error('request hung')));
    req.on('error', reject);
    req.end();
  });
}

async function oversizedSocketIsRejected() {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/room`);
    const timer = setTimeout(() => {
      ws.terminate();
      resolve(false);
    }, 3000);
    ws.on('message', (raw) => {
      try {
        if (JSON.parse(raw.toString()).type === 'auth') ws.send('x'.repeat(70_000));
      } catch {}
    });
    ws.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 1009);
    });
    ws.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

async function domainBoundSocketAuthAccepted(keypair) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/room`);
    const timer = setTimeout(() => { ws.terminate(); resolve(false); }, 8000);
    ws.on('message', async (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.type !== 'auth' || !msg.nonce) return;
      const message = `${signatureDomain('ftw-room-auth', { chainId: 'sui:testnet' })}:${msg.nonce}`;
      const { signature } = await keypair.signPersonalMessage(new TextEncoder().encode(message));
      ws.send(JSON.stringify({ type: 'auth', address: keypair.toSuiAddress(), signature }));
    });
    ws.on('message', (raw) => {
      try {
        if (JSON.parse(raw.toString()).type === 'authed') {
          clearTimeout(timer);
          ws.close();
          resolve(true);
        }
      } catch {}
    });
    ws.on('error', () => { clearTimeout(timer); resolve(false); });
  });
}

async function freshSessionToken(keypair) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/room`);
    const timer = setTimeout(() => { ws.terminate(); resolve(null); }, 8000);
    const finish = (value) => { clearTimeout(timer); try { ws.close(); } catch {} resolve(value); };
    ws.on('message', async (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.type !== 'auth' || !msg.nonce) return;
      const message = `${signatureDomain('ftw-room-auth', { chainId: 'sui:testnet' })}:${msg.nonce}`;
      const { signature } = await keypair.signPersonalMessage(new TextEncoder().encode(message));
      ws.send(JSON.stringify({ type: 'auth', address: keypair.toSuiAddress(), signature }));
    });
    ws.on('message', (raw) => {
      try { const msg = JSON.parse(raw.toString()); if (msg.type === 'authed') finish(msg.sessionToken || null); } catch {}
    });
    ws.on('error', () => finish(null));
  });
}

async function tokenResumeCanCreate(keypair, token) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/room`);
    const timer = setTimeout(() => { ws.terminate(); resolve(false); }, 12000);
    let stage = 0;
    const finish = (value) => { clearTimeout(timer); try { ws.close(); } catch {} resolve(value); };
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.type === 'auth') {
        ws.send(JSON.stringify({ type: 'auth', address: keypair.toSuiAddress(), token }));
        return;
      }
      if (msg.type === 'authed' && stage === 0) {
        stage = 1;
        ws.send(JSON.stringify({ type: 'create', name: 'Prompt-free resume test', description: '', access: 'open' }));
        return;
      }
      if (msg.type === 'room' && stage === 1) finish(true);
      if (msg.type === 'error' && stage === 1) finish(false);
    });
    ws.on('error', () => finish(false));
  });
}

try {
  await waitForHealth();

  const permissions = await fetch(`http://127.0.0.1:${port}/api/permissions`, {
    signal: AbortSignal.timeout(2000),
  }).catch((error) => ({ status: 0, error }));
  check(permissions.status === 404, 'missing permission secret returns a response instead of hanging', `status ${permissions.status}`);

  const malformed = await rawStatus('http://[').catch(() => 0);
  check(malformed === 400, 'malformed request target is rejected', `status ${malformed}`);

  const keypair = Ed25519Keypair.generate();
  const address = keypair.toSuiAddress();
  const origin = 'http://127.0.0.1:4173';
  const timestamp = Math.floor(Date.now() / 1000);
  const nonce = 'a'.repeat(32);
  const message = `${signatureDomain('ftw-chat-auth', { chainId: 'sui:testnet' })}:${origin}:${address}:${timestamp}:${nonce}`;
  const { signature } = await keypair.signPersonalMessage(new TextEncoder().encode(message));
  const chatAuth = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ address, signature, timestamp, origin, nonce }),
  };
  const firstAuth = await fetch(`http://127.0.0.1:${port}/api/chat/auth`, chatAuth);
  check(firstAuth.status === 200, 'a fresh chat-auth signature is accepted', `status ${firstAuth.status}`);
  const replayAuth = await fetch(`http://127.0.0.1:${port}/api/chat/auth`, chatAuth);
  check(replayAuth.status === 401, 'the same chat-auth signature cannot mint a second token', `status ${replayAuth.status}`);
  check(await domainBoundSocketAuthAccepted(keypair), 'websocket auth uses a domain- and network-bound nonce');
  const sessionToken = await freshSessionToken(keypair);
  check(Boolean(sessionToken), 'fresh websocket auth returns a session token');
  check(await tokenResumeCanCreate(keypair, sessionToken), 'a token-resumed room session can create a room without another wallet signature');

  check(await oversizedSocketIsRejected(), 'oversized websocket frame closes with 1009');
  await new Promise((resolve) => setTimeout(resolve, 300));
  check((await fetch(`http://127.0.0.1:${port}/health`)).status === 200, 'room stays healthy after oversized frame');
} finally {
  child.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 300));
  rmSync(dataDir, { recursive: true, force: true });
}

if (failed) {
  console.error('\nroom security regression: FAILED');
  process.exit(1);
}
console.log('\nroom security regression: passed');
