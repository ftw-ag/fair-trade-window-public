import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { signatureDomain } from '../shared/signature-domain.js';
import { createRoomMandate, createRoomMandateRevocation } from '../shared/room-mandate.js';

const port = Number(process.env.ROOM_MANDATE_TEST_PORT || 8795);
const dataDir = mkdtempSync(join(tmpdir(), 'ftw-room-mandate-'));
function spawnServer() {
  return spawn(process.execPath, ['server/room.mjs'], {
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
}
let child = spawnServer();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const assert = (condition, label, detail = '') => {
  if (!condition) throw new Error(`ASSERT: ${label}${detail ? ` — ${detail}` : ''}`);
  console.log(`PASS  ${label}`);
};

class Client {
  constructor(kp) {
    this.kp = kp;
    this.queue = [];
    this.waiters = [];
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/api/room`);
    this.ws.on('error', () => {});
    this.ws.on('message', async (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.type === 'auth') {
        const message = `${signatureDomain('ftw-room-auth', { chainId: 'sui:testnet' })}:${msg.nonce}`;
        const { signature } = await this.kp.signPersonalMessage(new TextEncoder().encode(message));
        this.ws.send(JSON.stringify({ type: 'auth', address: this.kp.toSuiAddress(), signature }));
        return;
      }
      const index = this.waiters.findIndex((w) => w.type === msg.type && (!w.predicate || w.predicate(msg)));
      if (index >= 0) {
        const [waiter] = this.waiters.splice(index, 1);
        waiter.resolve(msg);
      } else {
        this.queue.push(msg);
      }
    });
  }

  wait(type, predicate, ms = 5000) {
    const index = this.queue.findIndex((m) => m.type === type && (!predicate || predicate(m)));
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = {
        type,
        predicate,
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new Error(`timeout waiting for ${type}`));
      }, ms);
      this.waiters.push(waiter);
    });
  }

  send(msg) {
    this.ws.send(JSON.stringify(msg));
  }

  drain(type) {
    this.queue = this.queue.filter((m) => m.type !== type);
  }

  close() {
    this.ws.close();
  }
}

const wallet = (kp) => ({
  address: kp.toSuiAddress(),
  signPersonalMessage: (message) => kp.signPersonalMessage(message),
});
const item = (n) => ({
  objectId: `0x${String(n).repeat(64)}`,
  type: '0xabc::test_nft::TestNFT',
  name: `Test NFT ${n}`,
});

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

async function apiRoom(roomId) {
  const response = await fetch(`http://127.0.0.1:${port}/api/rooms?limit=100`);
  const body = await response.json();
  return (body.rooms || []).find((room) => room.id === roomId) || null;
}

async function roomVersion(client, roomId) {
  client.send({ type: 'list_rooms' });
  const listed = await client.wait('rooms');
  return listed.rooms.find((room) => room.id === roomId)?.version;
}

async function roomFromList(client, roomId) {
  client.send({ type: 'list_rooms' });
  const listed = await client.wait('rooms');
  return listed.rooms.find((room) => room.id === roomId) || null;
}

let failed = false;
try {
  await waitForHealth();

  const maker = Ed25519Keypair.generate();
  const taker = Ed25519Keypair.generate();
  const agentKey = Ed25519Keypair.generate();
  const makerKp = new Client(maker);
  const takerKp = new Client(taker);
  const agent = new Client(agentKey);
  await Promise.all([makerKp.wait('authed'), takerKp.wait('authed'), agent.wait('authed')]);
  makerKp.drain('rooms');
  takerKp.drain('rooms');
  agent.drain('rooms');
  const extras = [];

  makerKp.send({ type: 'create', name: 'Delegated offer test', description: '', access: 'open' });
  const created = await makerKp.wait('room');
  const roomId = created.room.id;
  assert(created.role === 'maker', 'creator is the maker');

  takerKp.send({ type: 'join', roomId });
  await takerKp.wait('room', (m) => m.room.taker === taker.toSuiAddress());
  await makerKp.wait('room', (m) => m.room.taker === taker.toSuiAddress());
  makerKp.send({ type: 'items', roomId, items: [item(1)] });
  await makerKp.wait('room', (m) => m.room.items.maker.length === 1);
  takerKp.send({ type: 'items', roomId, items: [item(2)] });
  await takerKp.wait('room', (m) => m.room.items.taker.length === 1);
  assert(true, 'host and guest have one item each before delegation');

  const mandate = await createRoomMandate(wallet(taker), {
    agent: agentKey.toSuiAddress(),
    roomId,
    seat: 'taker',
    counterparty: maker.toSuiAddress(),
    actions: ['offer'],
    maxItems: 1,
    assets: [{ objectId: item(2).objectId, type: item(2).type }],
    expiresMs: Date.now() + 60_000,
  });

  agent.send({ type: 'items', roomId, items: [item(2)] });
  const beforeAttach = await agent.wait('error');
  assert(/not in this room/i.test(beforeAttach.error), 'an agent cannot edit a room before attaching a mandate');

  agent.send({ type: 'attach_mandate', roomId, mandate });
  const attached = await agent.wait('mandate_attached');
  assert(attached.role === 'taker' && attached.principal === taker.toSuiAddress(), 'the agent attaches to the principal taker seat');
  const attachedRoom = await agent.wait('room');
  assert(attachedRoom.room.taker === taker.toSuiAddress(), 'the agent sees the room after attaching');
  assert((await apiRoom(roomId)).online === 2, 'an attached agent does not inflate the online seat count');

  const wrongAgent = new Client(Ed25519Keypair.generate());
  extras.push(wrongAgent);
  await wrongAgent.wait('authed');
  wrongAgent.send({ type: 'attach_mandate', roomId, mandate });
  assert(/different agent/i.test((await wrongAgent.wait('error')).error), 'an agent cannot attach another agent key mandate');

  const wrongSeatKp = Ed25519Keypair.generate();
  const wrongSeat = new Client(wrongSeatKp);
  extras.push(wrongSeat);
  await wrongSeat.wait('authed');
  const wrongSeatMandate = await createRoomMandate(wallet(taker), {
    agent: wrongSeatKp.toSuiAddress(),
    roomId,
    seat: 'maker',
    counterparty: maker.toSuiAddress(),
    actions: ['offer'],
    maxItems: 1,
    assets: [{ objectId: item(2).objectId, type: item(2).type }],
    expiresMs: Date.now() + 60_000,
  });
  wrongSeat.send({ type: 'attach_mandate', roomId, mandate: wrongSeatMandate });
  assert(/seat does not match/i.test((await wrongSeat.wait('error')).error), 'a mandate for the wrong seat is rejected');

  const lateKp = Ed25519Keypair.generate();
  const late = new Client(lateKp);
  extras.push(late);
  await late.wait('authed');
  const lateMandate = await createRoomMandate(wallet(taker), {
    agent: lateKp.toSuiAddress(),
    roomId,
    seat: 'taker',
    counterparty: maker.toSuiAddress(),
    actions: ['offer'],
    maxItems: 1,
    assets: [{ objectId: item(2).objectId, type: item(2).type }],
    expiresMs: Date.now() + 150,
  });
  await sleep(220);
  late.send({ type: 'attach_mandate', roomId, mandate: lateMandate });
  assert(/expired/i.test((await late.wait('error')).error), 'an expired mandate cannot attach');

  const versionBeforeClear = attachedRoom.room.version;
  makerKp.drain('room');
  takerKp.drain('room');
  // The delegated offer below must be a real basket change. An identical
  // basket is intentionally a server no-op, so clear the principal's basket
  // first before the agent puts the same asset back through its mandate.
  takerKp.send({ type: 'items', roomId, items: [] });
  const clearedOffer = await makerKp.wait('room', (m) => m.room.version > versionBeforeClear && m.room.items.taker.length === 0);
  await takerKp.wait('room', (m) => m.room.version === clearedOffer.room.version);
  const versionBeforeOffer = clearedOffer.room.version;
  agent.send({ type: 'items', roomId, items: [item(2)] });
  const validOffer = await makerKp.wait('room', (m) => m.room.version > versionBeforeOffer);
  assert(validOffer.room.items.taker.length === 1 && validOffer.room.items.taker[0].objectId === item(2).objectId, 'delegated offer within the mandate is accepted');

  const versionBeforeBadOffer = validOffer.room.version;
  agent.send({ type: 'items', roomId, items: [item(3)] });
  const badOffer = await agent.wait('error');
  assert(/does not allow that asset/i.test(badOffer.error), 'the server rejects an asset outside the mandate');
  assert((await roomVersion(makerKp, roomId)) === versionBeforeBadOffer, 'a rejected delegated offer does not mutate the room');

  agent.send({ type: 'items', roomId, items: [{ ...item(2), type: '0xabc::other::TestNFT' }] });
  const wrongType = await agent.wait('error');
  assert(/type does not match/i.test(wrongType.error), 'the server rejects an asset type substitution');

  agent.send({ type: 'seen', roomId, version: versionBeforeBadOffer });
  agent.send({ type: 'accept', roomId, version: versionBeforeBadOffer });
  const blockedAccept = await agent.wait('error');
  assert(/does not authorize accept/i.test(blockedAccept.error), 'a mandate without accept cannot accept a trade');

  const beforeAgentLeave = await apiRoom(roomId);
  agent.send({ type: 'leave', roomId });
  await agent.wait('left');
  await sleep(100);
  const afterAgentLeave = await apiRoom(roomId);
  assert(afterAgentLeave.taker === taker.toSuiAddress(), 'agent disconnect does not clear the principal seat');
  assert(afterAgentLeave.online === 2, 'agent disconnect leaves the two seats present');

  agent.drain('room');
  agent.send({ type: 'attach_mandate', roomId, mandate });
  await agent.wait('mandate_attached');
  await agent.wait('room');

  const hostAgentKp = Ed25519Keypair.generate();
  const hostAgent = new Client(hostAgentKp);
  extras.push(hostAgent);
  await hostAgent.wait('authed');
  const hostMandate = await createRoomMandate(wallet(maker), {
    agent: hostAgentKp.toSuiAddress(),
    roomId,
    seat: 'maker',
    counterparty: taker.toSuiAddress(),
    actions: ['offer'],
    maxItems: 1,
    assets: [{ objectId: item(1).objectId, type: item(1).type }],
    expiresMs: Date.now() + 60_000,
  });
  hostAgent.send({ type: 'attach_mandate', roomId, mandate: hostMandate });
  await hostAgent.wait('mandate_attached');
  await hostAgent.wait('room');

  makerKp.send({ type: 'leave', roomId });
  await makerKp.wait('left');
  await Promise.all([
    takerKp.wait('room_ended'),
    agent.wait('room_ended'),
    hostAgent.wait('room_ended'),
  ]);
  await sleep(150);
  const afterHostLeave = await apiRoom(roomId);
  assert(afterHostLeave.taker === null, 'host leave clears the guest seat');
  assert(afterHostLeave.online === 0, 'host leave retires the guest and delegated sockets');
  agent.send({ type: 'items', roomId, items: [item(2)] });
  const afterRemoval = await agent.wait('error');
  assert(/not in this room/i.test(afterRemoval.error), 'a retired agent cannot keep using the old attachment');

  // Second room: delegated acceptance is exact and requires an authorized
  // receive basket in addition to the outgoing offer allowlist.
  for (const client of [makerKp, takerKp, agent]) client.drain('room');
  makerKp.send({ type: 'create', name: 'Delegated accept test', description: '', access: 'open' });
  const acceptCreated = await makerKp.wait('room');
  const acceptRoomId = acceptCreated.room.id;
  takerKp.send({ type: 'join', roomId: acceptRoomId });
  await makerKp.wait('room', (m) => m.room.taker === taker.toSuiAddress());
  makerKp.send({ type: 'items', roomId: acceptRoomId, items: [item(1)] });
  await makerKp.wait('room', (m) => m.room.items.maker.length === 1);
  takerKp.send({ type: 'items', roomId: acceptRoomId, items: [item(2)] });
  const acceptBase = await makerKp.wait('room', (m) => m.room.items.taker.length === 1);
  const acceptVersion = acceptBase.room.version;

  const wrongReceiveMandate = await createRoomMandate(wallet(taker), {
    agent: agentKey.toSuiAddress(),
    roomId: acceptRoomId,
    seat: 'taker',
    counterparty: maker.toSuiAddress(),
    actions: ['offer', 'accept'],
    maxItems: 1,
    assets: [{ objectId: item(2).objectId, type: item(2).type }],
    receiveAssets: [{ objectId: item(3).objectId, type: item(3).type }],
    expiresMs: Date.now() + 60_000,
  });
  agent.send({ type: 'attach_mandate', roomId: acceptRoomId, mandate: wrongReceiveMandate });
  await agent.wait('mandate_attached');
  await agent.wait('room');
  agent.send({ type: 'seen', roomId: acceptRoomId, version: acceptVersion });
  agent.send({ type: 'accept', roomId: acceptRoomId, version: acceptVersion });
  const wrongReceive = await agent.wait('error');
  assert(/does not allow that asset/i.test(wrongReceive.error), 'delegated accept rejects a receive asset outside receiveAssets');
  assert((await roomFromList(makerKp, acceptRoomId)).accepted.taker === false, 'a rejected delegated accept leaves acceptance unset');

  agent.send({ type: 'leave', roomId: acceptRoomId });
  await agent.wait('left');
  const acceptMandate = await createRoomMandate(wallet(taker), {
    agent: agentKey.toSuiAddress(),
    roomId: acceptRoomId,
    seat: 'taker',
    counterparty: maker.toSuiAddress(),
    actions: ['offer', 'accept'],
    maxItems: 1,
    assets: [{ objectId: item(2).objectId, type: item(2).type }],
    receiveAssets: [{ objectId: item(1).objectId, type: item(1).type }],
    expiresMs: Date.now() + 60_000,
  });
  agent.drain('room');
  agent.send({ type: 'attach_mandate', roomId: acceptRoomId, mandate: acceptMandate });
  await agent.wait('mandate_attached');
  const acceptAttachedRoom = await agent.wait('room');
  agent.send({ type: 'seen', roomId: acceptRoomId, version: acceptAttachedRoom.room.version });
  agent.send({ type: 'accept', roomId: acceptRoomId, version: acceptAttachedRoom.room.version });
  const accepted = await makerKp.wait('room', (m) => m.room.accepted.taker === true);
  assert(accepted.room.accepted.maker === false && accepted.room.stage === 'lobby', 'delegated accept sets the taker acceptance with the exact receive basket');

  const revocation = await createRoomMandateRevocation(wallet(taker), {
    roomId: acceptRoomId,
    mandateId: acceptMandate.id,
  });
  agent.send({ type: 'revoke_mandate', roomId: acceptRoomId, revocation });
  const agentRevoke = await agent.wait('error');
  assert(/delegated agent/i.test(agentRevoke.error), 'a delegated agent cannot revoke its own mandate');

  makerKp.send({ type: 'revoke_mandate', roomId: acceptRoomId, revocation });
  const wrongSender = await makerKp.wait('error');
  assert(/must come from its principal/i.test(wrongSender.error), 'another wallet cannot submit the principal revocation');

  const makerRevocation = await createRoomMandateRevocation(wallet(maker), {
    roomId: acceptRoomId,
    mandateId: acceptMandate.id,
  });
  makerKp.send({ type: 'revoke_mandate', roomId: acceptRoomId, revocation: makerRevocation });
  const makerRevoked = await makerKp.wait('mandate_revoked');
  assert(makerRevoked.detached === 0, 'another wallet\'s revocation for the same mandate id cannot detach the agent');

  takerKp.send({ type: 'revoke_mandate', roomId: acceptRoomId, revocation });
  const revokedAck = await takerKp.wait('mandate_revoked');
  assert(revokedAck.mandateId === acceptMandate.id && revokedAck.detached === 1, 'the principal revocation detaches the attached agent');
  await agent.wait('room_ended');
  agent.send({ type: 'attach_mandate', roomId: acceptRoomId, mandate: acceptMandate });
  const revokedAttach = await agent.wait('error');
  assert(/revoked/i.test(revokedAttach.error), 'a revoked mandate cannot attach again');

  await sleep(250);
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  await exited;
  child = spawnServer();
  await waitForHealth();
  const afterRestart = new Client(agentKey);
  extras.push(afterRestart);
  await afterRestart.wait('authed');
  afterRestart.send({ type: 'attach_mandate', roomId: acceptRoomId, mandate: acceptMandate });
  const persisted = await afterRestart.wait('error');
  assert(/revoked/i.test(persisted.error), 'a revoked mandate stays revoked after room server restart');

  makerKp.close();
  takerKp.close();
  agent.close();
  for (const client of extras) client.close();
} catch (error) {
  failed = true;
  console.error(`FAIL  ${error instanceof Error ? error.message : String(error)}`);
} finally {
  child.kill('SIGTERM');
  await sleep(300);
  rmSync(dataDir, { recursive: true, force: true });
}

if (failed) {
  console.error('\nroom mandate regression: FAILED');
  process.exit(1);
}
console.log('\nroom mandate regression: passed');
