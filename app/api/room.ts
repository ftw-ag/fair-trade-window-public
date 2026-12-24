import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * The same-origin WebSocket bridge was retired after the 2026-12-22 security
 * review. Production clients already connect to the room WebSocket directly.
 *
 * This endpoint deliberately does not attach an `upgrade` listener or create a
 * WebSocketServer: a caller must not be able to spoof the room-server Origin or
 * buffer arbitrary pre-connect frames through the Vercel deployment.
 */
export default function handler(_request: IncomingMessage, response: ServerResponse) {
  response.statusCode = 410;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-content-type-options', 'nosniff');
  response.end(JSON.stringify({ error: 'The same-origin room bridge has been retired. Use the direct room WebSocket.' }));
}
