import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';

const URL = process.env.ROOM_TEST_WS || 'ws://127.0.0.1:8799';
const rfq = () => ({
  side: 'sell',
  assetId: '0x' + 'a'.repeat(64),
  quantity: '1000',
  priceUsdc: '1.25',
  settlementDate: Date.now() + 3 * 24 * 60 * 60 * 1000,
  note: 'Block A',
});

function client() {
  const ws = new WebSocket(URL);
  const queue = [];
  const waiters = [];
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    const idx = waiters.findIndex((w) => w.type === msg.type || w.type === '*');
    if (idx >= 0) {
      const [w] = waiters.splice(idx, 1);
      clearTimeout(w.timer);
      w.resolve(msg);
    } else {
      queue.push(msg);
    }
  });
  const waitFor = (type, ms = 8000) => new Promise((resolve, reject) => {
    const idx = queue.findIndex((m) => type === '*' || m.type === type);
    if (idx >= 0) return resolve(queue.splice(idx, 1)[0]);
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), ms);
    waiters.push({ type, resolve, reject, timer });
  });
  return { ws, waitFor };
}

async function signedClient(keypair) {
  const { ws, waitFor } = client();
  const challenge = await waitFor('auth');
  const address = keypair.toSuiAddress();
  const { signature } = await keypair.signPersonalMessage(new TextEncoder().encode(challenge.nonce));
  ws.send(JSON.stringify({ type: 'auth', address, signature }));
  await waitFor('authed');
  return { ws, waitFor, address };
}

test('invite-only RFQ room broadcasts terms to the guest', async () => {
  const maker = await signedClient(Ed25519Keypair.generate());
  const guestKey = Ed25519Keypair.generate();
  maker.ws.send(JSON.stringify({
    type: 'create',
    settlement: 'v2',
    access: 'allowlist',
    allowlist: [guestKey.toSuiAddress()],
    rfq: rfq(),
  }));
  const created = await maker.waitFor('room');
  assert.equal(created.room.access, 'allowlist');
  assert.equal(created.room.rfq.quantity, '1000');
  assert.equal(created.room.rfq.priceUsdc, '1.25');

  const guest = await signedClient(guestKey);
  guest.ws.send(JSON.stringify({ type: 'join', roomId: created.room.id }));
  const joined = await guest.waitFor('room');
  assert.equal(joined.room.rfq.side, 'sell');
  assert.equal(joined.room.rfq.assetId, '0x' + 'a'.repeat(64));
  maker.ws.close();
  guest.ws.close();
});

test('public RFQ room is rejected', async () => {
  const maker = await signedClient(Ed25519Keypair.generate());
  maker.ws.send(JSON.stringify({ type: 'create', settlement: 'v2', access: 'open', rfq: rfq() }));
  const err = await maker.waitFor('error');
  assert.match(err.error, /invite-only/i);
  maker.ws.close();
});

test('credentialed rooms are retired', async () => {
  const maker = await signedClient(Ed25519Keypair.generate());
  maker.ws.send(JSON.stringify({ type: 'create', settlement: 'v2', access: 'credentialed', rfq: rfq() }));
  const err = await maker.waitFor('error');
  assert.match(err.error, /retired/i);
  maker.ws.close();
});
