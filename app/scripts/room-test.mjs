/**
 * End-to-end test of the room protocol with two wallet-signed identities.
 * Does not touch the chain: it verifies presence, identity, 2x2 cap, and the
 * two-stage Accept/Confirm handoff.
 */
import { WebSocket } from 'ws';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { signatureDomain } from '../shared/signature-domain.js';

const URL = process.env.ROOM_URL || 'ws://127.0.0.1:8787';
const item = (n) => ({
  objectId: `0x${String(n % 10).repeat(64)}`,
  type: '0xabc::test_nft::TestNFT',
  name: `Test NFT ${n}`,
});

class Client {
  constructor(kp) {
    this.kp = kp;
    this.queue = [];
    this.waiters = [];
    this.ws = new WebSocket(URL);
    this.ws.on('message', async (raw) => {
      const msg = JSON.parse(raw.toString());
      if (process.env.DEBUG_ROOM) {
        console.log('RECV', this.kp.toSuiAddress().slice(0, 6), msg.type, msg.error ?? msg.room?.stage, msg.room?.version, msg.room?.items?.maker?.length, msg.room?.items?.taker?.length);
      }
      if (msg.type === 'auth') {
        const { signature } = await this.kp.signPersonalMessage(
          new TextEncoder().encode(`${signatureDomain('ftw-room-auth', { chainId: `sui:${process.env.SUI_NETWORK || 'testnet'}` })}:${msg.nonce}`),
        );
        this.ws.send(
          JSON.stringify({ type: 'auth', address: this.kp.toSuiAddress(), signature }),
        );
        return;
      }
      const idx = this.waiters.findIndex(
        (w) => w.type === msg.type && (!w.predicate || w.predicate(msg)),
      );
      if (idx >= 0) {
        const [w] = this.waiters.splice(idx, 1);
        w.resolve(msg);
      } else {
        this.queue.push(msg);
      }
    });
  }

  wait(type, predicate, ms = 5000) {
    const idx = this.queue.findIndex(
      (m) => m.type === type && (!predicate || predicate(m)),
    );
    if (idx >= 0) {
      const [found] = this.queue.splice(idx, 1);
      return Promise.resolve(found);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), ms);
      this.waiters.push({
        type,
        predicate,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });
  }

  flush() {
    this.queue = this.queue.filter((m) => m.type !== 'room');
  }

  send(msg) {
    this.ws.send(JSON.stringify(msg));
  }

  close() {
    this.ws.close();
  }
}

const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERT: ${msg}`);
  console.log(`ok  ${msg}`);
};

const maker = Ed25519Keypair.generate();
const taker = Ed25519Keypair.generate();
const a = new Client(maker);
const b = new Client(taker);

await a.wait('authed');
await b.wait('authed');
assert(maker.toSuiAddress() !== taker.toSuiAddress(), 'two distinct wallets authenticate');

a.flush();
b.flush();
a.send({ type: 'create' });
const created = await a.wait('room');
const id = created.room.id;
assert(created.role === 'maker', 'creator is the maker');
assert(!created.room.taker, 'new room has no taker');

a.flush();
b.flush();
b.send({ type: 'join', roomId: id });
await b.wait('room', (m) => m.room.taker === taker.toSuiAddress());
await a.wait('room', (m) => m.room.taker === taker.toSuiAddress());
assert(true, 'join writes the taker address and reaches both sides');

a.flush();
b.flush();
a.send({ type: 'items', roomId: id, items: [item(1)] });
await a.wait('room', (m) => m.room.items.maker.length === 1);
await b.wait('room', (m) => m.room.items.maker.length === 1);
a.flush();
b.flush();
b.send({ type: 'items', roomId: id, items: [item(2)] });
const synced = await b.wait('room', (m) => m.room.items.taker.length === 1);
await a.wait('room', (m) => m.room.items.taker.length === 1);
assert(synced.room.items.maker.length === 1, 'both offers are visible to both sides');

a.flush();
b.flush();
a.send({
  type: 'items',
  roomId: id,
  items: Array.from({ length: 10 }, (_, i) => item(i + 1)),
});
const capError = await a.wait('error');
assert(/4/.test(capError.error), 'server rejects more than 4 items');

a.flush();
b.flush();
a.flush();
b.flush();
a.send({ type: 'items', roomId: id, items: [item(1)] });
const current = await a.wait('room');
await b.wait('room');
const version = current.room.version;
a.flush();
b.flush();
a.send({ type: 'seen', roomId: id, version });
b.send({ type: 'seen', roomId: id, version });
a.send({ type: 'accept', roomId: id, version });
await a.wait('room', (m) => m.room.accepted.maker === true);
b.flush();
a.flush();
b.send({ type: 'accept', roomId: id, version });
const confirmed = await a.wait('room', (m) => m.room.stage === 'confirm');
assert(confirmed.room.accepted.maker && confirmed.room.accepted.taker, 'both accepts open Confirm');

const confirmVersion = confirmed.room.version;
a.flush();
b.flush();
a.send({ type: 'seen', roomId: id, version: confirmVersion });
b.send({ type: 'seen', roomId: id, version: confirmVersion });
a.send({ type: 'confirm', roomId: id, version: confirmVersion });
b.flush();
a.flush();
b.send({ type: 'confirm', roomId: id, version: confirmVersion });
const agreed = await a.wait('room', (m) => m.room.stage === 'agreed');
assert(agreed.room.stage === 'agreed', 'both confirms reach Agreed');

a.flush();
b.flush();
a.send({
  type: 'session',
  roomId: id,
  sessionId: `0x${'ab'.repeat(32)}`,
});
const session = await a.wait('room', (m) => m.room.stage === 'session');
assert(!!session.room.sessionId, 'maker posts the on-chain session id');

a.flush();
b.flush();
b.send({ type: 'ready', roomId: id });
const ready = await a.wait('room', (m) => m.room.stage === 'takerReady');
assert(ready.room.stage === 'takerReady', 'taker ready is visible to the maker');

a.flush();
b.flush();
a.send({ type: 'done', roomId: id });
const done = await a.wait('room', (m) => m.room.stage === 'done');
assert(done.room.stage === 'done', 'maker can complete the room');

a.close();
b.close();
console.log('\nroom protocol: PASS');
process.exit(0);
