import test from 'node:test';
import assert from 'node:assert/strict';
import { roomHttpOrigin } from '../src/lib/roomHttp.ts';

test('chat HTTP origin uses https when the room WebSocket uses wss', () => {
  assert.equal(
    roomHttpOrigin({ VITE_ROOM_WS_URL: 'wss://ftw-ag-room.onrender.com' }),
    'https://ftw-ag-room.onrender.com',
  );
});

test('chat HTTP origin uses http when the room WebSocket uses ws', () => {
  assert.equal(
    roomHttpOrigin({ VITE_ROOM_WS_URL: 'ws://127.0.0.1:8787' }),
    'http://127.0.0.1:8787',
  );
});

test('explicit HTTP URL takes precedence', () => {
  assert.equal(
    roomHttpOrigin({ VITE_ROOM_HTTP_URL: 'https://room.example/', VITE_ROOM_WS_URL: 'wss://other.example' }),
    'https://room.example',
  );
});
