import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { notifyIssuer } from './issuer.mjs';

test('posts a signed rfq.settled webhook', async () => {
  let captured = null;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      captured = { headers: req.headers, body };
      res.writeHead(204).end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const room = {
    id: 'A1B2C3D4',
    rfq: { assetId: '0x' + 'a'.repeat(64), side: 'sell', quantity: '1000', priceUsdc: '1.25', settlementDate: Date.now() + 1000, note: 'Block A' },
    sessionId: '0x' + 'c'.repeat(64),
    settleDigest: 'digest123',
  };
  const secret = 'test-secret';
  await notifyIssuer(room, { url: `http://127.0.0.1:${port}/hook`, secret, fetchImpl: fetch });
  server.close();
  assert.ok(captured);
  assert.match(captured.headers['x-ftw-signature'], /^sha256=[0-9a-f]{64}$/);
  const expected = createHmac('sha256', secret).update(`${captured.headers['x-ftw-timestamp']}.${captured.headers['x-ftw-nonce']}.${captured.body}`).digest('hex');
  assert.equal(captured.headers['x-ftw-signature'], `sha256=${expected}`);
  assert.match(String(captured.headers['x-ftw-timestamp']), /^\d+$/);
  assert.match(String(captured.headers['x-ftw-nonce']), /^[0-9a-f]{24}$/);
  const payload = JSON.parse(captured.body);
  assert.equal(payload.event, 'rfq.settled');
  assert.equal(payload.quantity, '1000');
  assert.equal(payload.txDigest, 'digest123');
});
