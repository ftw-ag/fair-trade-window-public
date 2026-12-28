/**
 * Regression: a normalizing client must not lock a room.
 *
 * A long-lived client used to compare its optimistic basket with the server
 * echo via JSON.stringify. Any field normalization (dropped image, trimmed
 * name, stale-build field) made that comparison fail forever, so the client
 * replayed the same basket on every broadcast. The server treated each replay
 * as a change, bumped the room version, reset acceptance and broadcast again.
 *
 * This test asserts both halves of the fix:
 * - the client's acknowledgement comparison uses trade terms, not byte shape;
 * - an identical server basket is a no-op, with no version bump or fan-out.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { signatureDomain } from '../shared/signature-domain.js';
import { sameOfferItems } from '../src/lib/roomItems.ts';

const port = Number(process.env.ROOM_REPLAY_TEST_PORT || 8796);
const dataDir = mkdtempSync(join(tmpdir(), 'ftw-room-replay-'));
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

class Peer {
  constructor(keypair) {
    this.keypair = keypair;
    this.queue = [];
    this.waiters = [];
    this.ws = new WebSocket(`ws://127.0.0.1:${port}`);
    this.ws.on('message', async (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'auth') {
        const message = `${signatureDomain('ftw-room-auth', { chainId: 'sui:testnet' })}:${msg.nonce}`;
        const { signature } = await this.keypair.signPersonalMessage(new TextEncoder().encode(message));
        this.ws.send(JSON.stringify({ type: 'auth', address: this.keypair.toSuiAddress(), signature }));
        return;
      }
      const index = this.waiters.findIndex((waiter) => waiter.type === msg.type && (!waiter.predicate || waiter.predicate(msg)));
      if (index >= 0) {
        const [waiter] = this.waiters.splice(index, 1);
        waiter.resolve(msg);
      } else {
        this.queue.push(msg);
      }
    });
  }

  wait(type, predicate, ms = 5000) {
    const index = this.queue.findIndex((msg) => msg.type === type && (!predicate || predicate(msg)));
    if (index >= 0) {
      const [found] = this.queue.splice(index, 1);
      return Promise.resolve(found);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), ms);
      this.waiters.push({
        type,
        predicate,
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      });
    });
  }

  roomMessages() {
    return this.queue.filter((msg) => msg.type === 'room');
  }

  send(msg) {
    this.ws.send(JSON.stringify(msg));
  }

  close() {
    this.ws.close();
  }
}

async function waitForHealth() {
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return;
    } catch {}
    await sleep(100);
  }
  throw new Error('room server did not become healthy');
}

async function connect() {
  const peer = new Peer(Ed25519Keypair.generate());
  await peer.wait('authed');
  peer.queue = [];
  return peer;
}

async function main() {
  await waitForHealth();
  const maker = await connect();
  const taker = await connect();

  maker.send({ type: 'create' });
  const created = await maker.wait('room');
  const roomId = created.room.id;
  maker.queue = [];
  taker.queue = [];
  taker.send({ type: 'join', roomId });
  await taker.wait('room', (msg) => msg.room.taker === taker.keypair.toSuiAddress());
  await maker.wait('room', (msg) => msg.room.taker === taker.keypair.toSuiAddress());

  // This is the shape a live older client can send: it includes presentation
  // fields and extra keys that the server canonicalizer strips.
  const pending = [{
    objectId: `0x${'a'.repeat(64)}`,
    type: '0xabc::unknown_item::Item',
    name: '  Trimmed item  ',
    image: '',
    brand: '',
    colour: 'stale-client-only',
    bundle: 0,
  }];

  maker.queue = [];
  taker.queue = [];
  maker.send({ type: 'items', roomId, items: pending });
  const first = await maker.wait('room', (msg) => msg.room.items.maker.length === 1);
  await taker.wait('room', (msg) => msg.room.items.maker.length === 1);
  assert.equal(first.room.version, 3, 'first real change bumps the room once');
  assert.equal('image' in first.room.items.maker[0], false, 'server drops the empty presentation field');
  assert.equal(first.room.items.maker[0].name, 'Trimmed item', 'server owns the trimmed display name');
  assert.equal(JSON.stringify(pending) === JSON.stringify(first.room.items.maker), false, 'byte comparison would never acknowledge');
  assert.equal(sameOfferItems(pending, first.room.items.maker), true, 'trade-term comparison acknowledges the echo');

  // A real acceptance belongs to this exact offer version. A stale client's
  // identical replay must not erase it, or Accept can never stick in a room.
  maker.queue = [];
  taker.queue = [];
  maker.send({ type: 'seen', roomId, version: first.room.version });
  maker.send({ type: 'accept', roomId, version: first.room.version });
  const accepted = await maker.wait('room', (msg) => msg.room.accepted.maker === true);
  await taker.wait('room', (msg) => msg.room.accepted.maker === true);
  assert.equal(accepted.room.version, 3, 'acceptance does not change the offer version');

  // An old client would now replay on every broadcast. The server must ignore
  // the identical normalized basket: no version bump, no socket fan-out.
  maker.queue = [];
  taker.queue = [];
  maker.send({ type: 'items', roomId, items: pending });
  maker.send({ type: 'items', roomId, items: pending });
  await sleep(600);
  assert.deepEqual(maker.roomMessages(), [], 'identical item writes do not echo back to the sender');
  assert.deepEqual(taker.roomMessages(), [], 'identical item writes do not fan out to the room');

  // A resync proves the stored version did not move while the two no-ops ran.
  taker.send({ type: 'join', roomId });
  const afterNoop = await taker.wait('room', (msg) => msg.room.id === roomId);
  assert.equal(afterNoop.room.version, 3, 'identical writes do not bump the room version');
  assert.equal(afterNoop.room.accepted.maker, true, 'identical writes do not erase an acceptance');

  // A real edit still works and is fanned out.
  const changed = [...first.room.items.maker, {
    objectId: `0x${'b'.repeat(64)}`,
    type: '0xabc::unknown_item::Item',
    name: 'Second item',
  }];
  maker.queue = [];
  taker.queue = [];
  maker.send({ type: 'items', roomId, items: changed });
  const second = await maker.wait('room', (msg) => msg.room.items.maker.length === 2);
  await taker.wait('room', (msg) => msg.room.items.maker.length === 2);
  assert.equal(second.room.version, 4, 'a real basket edit still increments the room version once');
  assert.equal(second.room.accepted.maker, false, 'a real basket edit still invalidates the old acceptance');

  maker.close();
  taker.close();
  console.log('room replay regression: passed');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sleep(200);
    child.kill('SIGTERM');
    await sleep(200);
    rmSync(dataDir, { recursive: true, force: true });
  });
