import type { IncomingMessage, ServerResponse } from 'node:http';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { isValidPersonalMessageSignature } from '@mysten/sui/verify';
// Keep an explicit .js path: Vercel transpiles this function but does not
// compile shared TypeScript modules into the Node runtime.
import {
  buildSignInMessage,
  SIGN_IN_MAX_SESSION_DAYS,
  SIGN_IN_TERMS_VERSION,
} from '../shared/signInMessage.js';

const MAX_BODY_BYTES = 8192;
const ADDRESS = /^0x[0-9a-f]{1,64}$/;
const NONCE = /^[0-9a-f]{16,64}$/;
const RATE_WINDOW_MS = 5 * 60 * 1000;
const RATE_REQUESTS = 60;
const configuredNetwork = String(
  process.env.FTW_SIGN_IN_NETWORK
  || process.env.VITE_SUI_NETWORK
  || process.env.SUI_NETWORK
  || 'testnet',
).toLowerCase();
const network = configuredNetwork.includes('mainnet') ? 'mainnet' : 'testnet';
const expectedChain = `sui:${network}`;
const rpcUrl = process.env.SUI_RPC_URL || (network === 'mainnet'
  ? 'https://fullnode.mainnet.sui.io:443'
  : 'https://fullnode.testnet.sui.io:443');
const recentRequests = new Map<string, number[]>();
let suiClient: SuiGrpcClient | null = null;

function client() {
  if (!suiClient) {
    suiClient = new SuiGrpcClient({ network: network as any, baseUrl: rpcUrl });
  }
  return suiClient;
}

function reply(response: ServerResponse, status: number, body: Record<string, unknown>) {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-content-type-options', 'nosniff');
  response.end(JSON.stringify(body));
}

function clientIp(request: IncomingMessage): string {
  const forwarded = String(request.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || String(request.socket?.remoteAddress || 'unknown');
}

function rateAllowed(key: string): boolean {
  const now = Date.now();
  const fresh = (recentRequests.get(key) || []).filter((at) => now - at < RATE_WINDOW_MS);
  if (fresh.length >= RATE_REQUESTS) return false;
  fresh.push(now);
  recentRequests.set(key, fresh);
  if (recentRequests.size > 5000) {
    for (const [entry, times] of recentRequests) {
      if (times.every((at) => now - at >= RATE_WINDOW_MS)) recentRequests.delete(entry);
    }
  }
  return true;
}

async function requestJson(request: IncomingMessage): Promise<any> {
  const body = (request as any).body;
  if (Buffer.isBuffer(body)) return JSON.parse(body.toString('utf8'));
  if (body && typeof body === 'object') return body;
  if (typeof body === 'string') return JSON.parse(body);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_BODY_BYTES) throw new Error('Request body is too large.');
    chunks.push(buffer);
  }
  if (!total) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * Verify a wallet sign-in message. This endpoint issues no bearer token and
 * stores nothing; it returns a verified acceptance proof that the browser
 * caches for that wallet + terms version. Every asset-moving action still
 * requires its own wallet signature.
 */
export default async function handler(request: IncomingMessage, response: ServerResponse) {
  if (request.method !== 'POST') {
    response.setHeader('allow', 'POST');
    return reply(response, 405, { error: 'Use POST to verify a sign-in message.' });
  }
  if (!rateAllowed(`signin:${clientIp(request)}`)) {
    return reply(response, 429, { error: 'Too many sign-in attempts. Try again shortly.' });
  }

  let body: any;
  try {
    body = await requestJson(request);
  } catch {
    return reply(response, 400, { error: 'Invalid sign-in request.' });
  }

  const address = String(body?.address || '').toLowerCase();
  const signature = String(body?.signature || '');
  const domain = String(body?.domain || '');
  const origin = String(body?.origin || '');
  const chain = String(body?.chain || '');
  const nonce = String(body?.nonce || '');
  const issuedAt = String(body?.issuedAt || '');
  const expiresAt = String(body?.expiresAt || '');
  const termsVersion = String(body?.termsVersion || '');
  const host = String(request.headers['x-forwarded-host'] || request.headers.host || '').split(',')[0].trim().toLowerCase();

  try {
    if (!host || !domain || !origin || !ADDRESS.test(address) || !signature || !NONCE.test(nonce)) {
      return reply(response, 400, { error: 'Invalid sign-in request.' });
    }
    if (domain.toLowerCase() !== host) {
      return reply(response, 403, { error: 'Sign-in domain does not match this site.' });
    }
    let originUrl: URL;
    try {
      originUrl = new URL(origin);
    } catch {
      return reply(response, 400, { error: 'Invalid sign-in origin.' });
    }
    if (originUrl.host.toLowerCase() !== host) {
      return reply(response, 403, { error: 'Sign-in origin does not match this site.' });
    }
    if (chain !== expectedChain) {
      return reply(response, 400, { error: 'Sign-in network does not match this deployment.' });
    }
    if (termsVersion !== SIGN_IN_TERMS_VERSION) {
      return reply(response, 400, { error: 'These terms have changed. Reload and sign in again.' });
    }
    const issued = Date.parse(issuedAt);
    const expires = Date.parse(expiresAt);
    const now = Date.now();
    if (!Number.isFinite(issued) || !Number.isFinite(expires) || expires <= issued || issued > now + 5 * 60 * 1000 || expires <= now) {
      return reply(response, 400, { error: 'Sign-in request is expired or invalid. Try again.' });
    }
    if (expires - issued > SIGN_IN_MAX_SESSION_DAYS * 24 * 60 * 60 * 1000) {
      return reply(response, 400, { error: 'Sign-in request is too long-lived. Try again.' });
    }

    const message = buildSignInMessage({
      address,
      domain,
      origin,
      chain,
      nonce,
      issuedAt,
      expiresAt,
      termsVersion,
    });
    let valid = false;
    try {
      valid = await isValidPersonalMessageSignature(
        new TextEncoder().encode(message),
        signature,
        { address, client: client() },
      );
    } catch {
      return reply(response, 503, { error: 'Could not verify the signature right now. Try again.' });
    }
    if (!valid) return reply(response, 401, { error: 'Signature does not match that wallet.' });

    return reply(response, 200, {
      ok: true,
      address,
      termsVersion,
      verifiedAt: new Date().toISOString(),
      expiresAt,
    });
  } catch {
    return reply(response, 400, { error: 'Invalid sign-in request.' });
  }
}
