import { createHash, randomBytes } from 'node:crypto';
import { signatureDomain } from './signature-domain.js';

const ADDRESS = /^0x[0-9a-fA-F]{1,64}$/;
const OBJECT_ID = /^0x[0-9a-fA-F]{1,64}$/;
const MAX_GIVE_ITEMS = 20;
export const INTENT_DOMAIN = signatureDomain('ftw-agent-intent');

export function canonicalize(value) {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Canonical JSON does not allow non-finite numbers.');
    return JSON.stringify(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => {
      if (value[key] === undefined) throw new Error(`Undefined field: ${key}`);
      return `${JSON.stringify(key)}:${canonicalize(value[key])}`;
    }).join(',')}}`;
  }
  throw new Error(`Unsupported canonical value: ${typeof value}`);
}

export function intentHash(intent) {
  return createHash('sha256').update(canonicalize(intent)).digest('hex');
}

export function intentMessage(intent) {
  return `${INTENT_DOMAIN}:${canonicalize(intent)}`;
}

export function validateIntent(intent) {
  if (!intent || typeof intent !== 'object' || Array.isArray(intent)) throw new Error('Intent must be an object.');
  if (intent.version !== 1) throw new Error('Unsupported intent version.');
  if (!['barter', 'ask', 'bid'].includes(intent.kind)) throw new Error('kind must be barter, ask, or bid.');
  if (!Array.isArray(intent.give) || intent.give.length === 0) throw new Error('give must be a non-empty array.');
  if (intent.give.length > MAX_GIVE_ITEMS) throw new Error(`give may contain at most ${MAX_GIVE_ITEMS} items.`);
  const giveIds = new Set();
  for (const item of intent.give) {
    if (!item || typeof item !== 'object') throw new Error('give entries must be objects.');
    if (!OBJECT_ID.test(String(item.objectId || ''))) throw new Error('give.objectId is invalid.');
    const objectId = String(item.objectId).toLowerCase();
    if (giveIds.has(objectId)) throw new Error('give.objectId must be unique.');
    giveIds.add(objectId);
    if (!String(item.type || '').includes('::')) throw new Error('give.type is invalid.');
    if (item.amount != null && (!/^\d+$/.test(String(item.amount)) || String(item.amount) === '0')) throw new Error('give.amount is invalid.');
  }
  const want = intent.want;
  if (!want || typeof want !== 'object' || Array.isArray(want)) throw new Error('want must be an object.');
  if (want.objectId != null) {
    if (!OBJECT_ID.test(String(want.objectId))) throw new Error('want.objectId is invalid.');
  } else if (want.type != null) {
    if (!String(want.type).includes('::')) throw new Error('want.type is invalid.');
    if (want.minAmount != null && !/^\d+$/.test(String(want.minAmount))) throw new Error('want.minAmount is invalid.');
  } else if (want.price != null) {
    if (!/^\d+$/.test(String(want.price))) throw new Error('want.price must be an integer string.');
    if (!String(want.coinType || '').includes('::')) throw new Error('want.coinType is invalid.');
  } else {
    throw new Error('want needs objectId, type, or price.');
  }
  if (!Number.isFinite(intent.expiresMs) || !Number.isInteger(intent.expiresMs) || intent.expiresMs <= Date.now()) throw new Error('expiresMs must be in the future.');
  if (!ADDRESS.test(String(intent.signer || ''))) throw new Error('signer is invalid.');
  if (!/^[0-9a-f]{16,128}$/i.test(String(intent.nonce || ''))) throw new Error('nonce is invalid.');
  for (const field of ['parentId', 'counterOf']) {
    if (intent[field] != null && !/^[0-9a-f]{64}$/i.test(String(intent[field]))) throw new Error(`${field} is invalid.`);
  }
  if (intent.state != null && !['open', 'cancelled', 'matched', 'expired'].includes(String(intent.state))) throw new Error('state is invalid.');
  if (intent.counterOf != null && intent.parentId == null) throw new Error('counterOf requires parentId.');
  return true;
}

export async function createSignedIntent(signer, input) {
  if (!signer || typeof signer.signPersonalMessage !== 'function') throw new Error('A wallet signer is required.');
  const address = String(signer.address || signer.toSuiAddress?.() || '').toLowerCase();
  if (!ADDRESS.test(address)) throw new Error('Signer address is invalid.');
  const intent = {
    version: 1,
    kind: input.kind || 'barter',
    give: input.give,
    want: input.want,
    expiresMs: Number(input.expiresMs),
    nonce: input.nonce || randomBytes(16).toString('hex'),
    signer: address,
    createdAt: Number(input.createdAt || Date.now()),
    origin: String(input.origin || process.env.FTW_APP_URL || 'https://ftw.ag').replace(/\/$/, ''),
    ...(input.parentId ? { parentId: String(input.parentId).toLowerCase(), counterOf: String(input.counterOf || input.parentId).toLowerCase() } : {}),
    ...(input.state ? { state: input.state } : {}),
  };
  validateIntent(intent);
  const message = intentMessage(intent);
  const { signature } = await signer.signPersonalMessage(new TextEncoder().encode(message));
  if (!signature) throw new Error('Signer returned no signature.');
  return { id: intentHash(intent), intent, signature, message };
}


export function intentObject(intent, signature = '') {
  const id = intentHash(intent);
  return {
    schema: 'ftw.intent-object/v1',
    id,
    owner: String(intent.signer || '').toLowerCase(),
    signer: String(intent.signer || '').toLowerCase(),
    state: intent.state || 'open',
    parentId: intent.parentId || null,
    counterOf: intent.counterOf || null,
    createdAt: Number(intent.createdAt || 0),
    expiresAt: Number(intent.expiresMs || 0),
    give: intent.give,
    want: intent.want,
    signature,
  };
}
