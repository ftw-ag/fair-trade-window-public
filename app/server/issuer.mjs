import { createHmac, randomBytes } from 'node:crypto';

export async function notifyIssuer(room, options = {}) {
  const url = options.url ?? process.env.ISSUER_WEBHOOK_URL ?? '';
  if (!room.rfq || !url) return;
  const payload = {
    event: 'rfq.settled',
    roomId: room.id,
    assetId: room.rfq.assetId,
    side: room.rfq.side,
    quantity: room.rfq.quantity,
    priceUsdc: room.rfq.priceUsdc,
    settlementDate: room.rfq.settlementDate,
    issuer: room.rfq.issuer || null,
    note: room.rfq.note || null,
    sessionId: room.sessionId,
    txDigest: room.settleDigest || null,
    settledAt: new Date().toISOString(),
  };
  const body = JSON.stringify(payload);
  const secret = options.secret ?? process.env.ISSUER_WEBHOOK_SECRET ?? '';
  const headers = { 'content-type': 'application/json', 'user-agent': 'ftw-room/1' };
  if (secret) {
    const timestamp = String(Date.now());
    const nonce = randomBytes(12).toString('hex');
    headers['x-ftw-timestamp'] = timestamp;
    headers['x-ftw-nonce'] = nonce;
    headers['x-ftw-signature'] = `sha256=${createHmac('sha256', secret).update(`${timestamp}.${nonce}.${body}`).digest('hex')}`;
  }
  try {
    const doFetch = options.fetchImpl ?? fetch;
    const response = await doFetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(5000) });
    if (!response.ok) console.warn(`[issuer] webhook ${response.status} for ${room.id}`);
  } catch (e) {
    console.warn(`[issuer] webhook failed for ${room.id}: ${e.message}`);
  }
}
