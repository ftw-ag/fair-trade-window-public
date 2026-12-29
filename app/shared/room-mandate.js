import { createHash, randomBytes } from 'node:crypto';
import { canonicalize } from './intent.js';
import { typesEqual } from './canonical-type.js';
import { signatureDomain } from './signature-domain.js';

const ADDRESS = /^0x[0-9a-fA-F]{1,64}$/;
const ROOM_ID = /^[0-9A-F]{12}$/;
const NONCE = /^[0-9a-f]{16,128}$/i;
const HASH = /^[0-9a-f]{64}$/i;
// A room side can list up to five assets total: items plus the optional token leg.
const MAX_WINDOW_ITEMS = 5;
const MAX_ALLOWED_ASSETS = 20;

export const ROOM_MANDATE_DOMAIN = signatureDomain('ftw-room-mandate');
export const ROOM_MANDATE_REVOCATION_DOMAIN = signatureDomain('ftw-room-mandate-revocation');
export const ROOM_MANDATE_ACTIONS = Object.freeze([
  'offer',
  'accept',
  'confirm',
  'session',
  'ready',
  'done',
  'cancel',
  'decline',
  'reset',
  'leave',
]);
const ACTION_SET = new Set(ROOM_MANDATE_ACTIONS);
const MANDATE_KEYS = new Set([
  'version', 'principal', 'agent', 'roomId', 'seat', 'counterparty',
  'actions', 'maxItems', 'assets', 'receiveAssets', 'expiresMs', 'nonce', 'createdAt',
  'id', 'signature', 'message',
]);

const positive = (value) => /^\d+$/.test(String(value ?? '')) && String(value ?? '') !== '0';
const address = (value) => String(value ?? '').toLowerCase();

function checkedActions(actions) {
  if (!Array.isArray(actions) || actions.length === 0) {
    throw new Error('Room mandate actions must be a non-empty array.');
  }
  const out = actions.map((action) => String(action));
  if (new Set(out).size !== out.length) throw new Error('Room mandate actions must be unique.');
  for (const action of out) {
    if (!ACTION_SET.has(action)) throw new Error(`Unknown room mandate action: ${action}`);
  }
  return out;
}

function checkedAsset(asset) {
  if (!asset || typeof asset !== 'object' || Array.isArray(asset)) {
    throw new Error('Room mandate asset must be an object.');
  }
  if (!ADDRESS.test(String(asset.objectId || ''))) throw new Error('Room mandate asset objectId is invalid.');
  if (!String(asset.type || '').includes('::') || String(asset.type).length > 512) {
    throw new Error('Room mandate asset type is invalid.');
  }
  const out = {
    objectId: address(asset.objectId),
    type: String(asset.type),
  };
  if (asset.amount != null) {
    if (!positive(asset.amount)) throw new Error('Room mandate asset amount is invalid.');
    out.amount = String(asset.amount);
  }
  if (/::coin::Coin</.test(out.type) && out.amount == null) {
    throw new Error('Coin assets in a room mandate must include an amount.');
  }
  return out;
}

function checkedAssets(assets) {
  if (!Array.isArray(assets) || assets.length === 0 || assets.length > MAX_ALLOWED_ASSETS) {
    throw new Error(`Room mandate must allow between 1 and ${MAX_ALLOWED_ASSETS} assets.`);
  }
  const out = assets.map(checkedAsset);
  if (new Set(out.map((asset) => asset.objectId)).size !== out.length) {
    throw new Error('Room mandate assets must be unique by objectId.');
  }
  return out;
}

export function validateRoomMandate(mandate, { now = Date.now() } = {}) {
  if (!mandate || typeof mandate !== 'object' || Array.isArray(mandate)) {
    throw new Error('Room mandate must be an object.');
  }
  for (const key of Object.keys(mandate)) {
    if (!MANDATE_KEYS.has(key)) throw new Error(`Unknown room mandate field: ${key}`);
  }
  if (mandate.version !== 1) throw new Error('Unsupported room mandate version.');
  if (!ADDRESS.test(String(mandate.principal || ''))) throw new Error('Room mandate principal is invalid.');
  if (!ADDRESS.test(String(mandate.agent || ''))) throw new Error('Room mandate agent is invalid.');
  if (address(mandate.principal) === address(mandate.agent)) {
    throw new Error('Room mandate agent must be distinct from the principal.');
  }
  if (!ROOM_ID.test(String(mandate.roomId || '').toUpperCase())) throw new Error('Room mandate roomId is invalid.');
  if (!['maker', 'taker'].includes(mandate.seat)) throw new Error('Room mandate seat must be maker or taker.');
  if (!ADDRESS.test(String(mandate.counterparty || ''))) throw new Error('Room mandate counterparty is invalid.');
  if (address(mandate.counterparty) === address(mandate.principal)) {
    throw new Error('Room mandate counterparty must be distinct from the principal.');
  }
  const actions = checkedActions(mandate.actions);
  if (!Number.isInteger(mandate.maxItems) || mandate.maxItems < 1 || mandate.maxItems > MAX_WINDOW_ITEMS) {
    throw new Error(`Room mandate maxItems must be an integer from 1 to ${MAX_WINDOW_ITEMS}.`);
  }
  const assets = checkedAssets(mandate.assets);
  if (mandate.maxItems > assets.length) {
    throw new Error('Room mandate maxItems cannot exceed the allowed asset count.');
  }
  if (mandate.receiveAssets != null) {
    const receiveAssets = checkedAssets(mandate.receiveAssets);
    if (actions.includes('accept') && receiveAssets.length > mandate.maxItems) {
      throw new Error('Room mandate receiveAssets cannot exceed maxItems.');
    }
  }
  if (actions.includes('accept') && !Array.isArray(mandate.receiveAssets)) {
    throw new Error('Room mandate accepting an offer requires receiveAssets.');
  }
  if (!Number.isFinite(mandate.expiresMs) || mandate.expiresMs <= now) throw new Error('Room mandate is expired.');
  if (!NONCE.test(String(mandate.nonce || ''))) throw new Error('Room mandate nonce is invalid.');
  if (!Number.isFinite(mandate.createdAt)) throw new Error('Room mandate createdAt is invalid.');
  if (mandate.id != null && !HASH.test(String(mandate.id))) throw new Error('Room mandate id is invalid.');
  return true;
}

export function roomMandateMessage(mandate) {
  const assets = Array.isArray(mandate.assets) ? mandate.assets.map(checkedAsset) : mandate.assets;
  const receiveAssets = Array.isArray(mandate.receiveAssets)
    ? mandate.receiveAssets.map(checkedAsset)
    : undefined;
  const payload = {
    version: mandate.version,
    principal: address(mandate.principal),
    agent: address(mandate.agent),
    roomId: String(mandate.roomId || '').toUpperCase(),
    seat: mandate.seat,
    counterparty: address(mandate.counterparty),
    actions: mandate.actions,
    maxItems: mandate.maxItems,
    assets,
    ...(receiveAssets !== undefined ? { receiveAssets } : {}),
    expiresMs: mandate.expiresMs,
    nonce: mandate.nonce,
    createdAt: mandate.createdAt,
  };
  return `${ROOM_MANDATE_DOMAIN}:${canonicalize(payload)}`;
}

export function roomMandateHash(mandate) {
  return createHash('sha256').update(roomMandateMessage(mandate)).digest('hex');
}

export async function createRoomMandate(signer, input) {
  if (!signer || typeof signer.signPersonalMessage !== 'function') {
    throw new Error('A principal signer is required.');
  }
  const principal = address(signer.address || signer.toSuiAddress?.());
  if (input.principal && address(input.principal) !== principal) {
    throw new Error('Room mandate principal must match the signer.');
  }
  const assets = Array.isArray(input.assets) ? checkedAssets(input.assets) : input.assets;
  const receiveAssets = Array.isArray(input.receiveAssets) ? checkedAssets(input.receiveAssets) : input.receiveAssets;
  const mandate = {
    version: 1,
    principal,
    agent: address(input.agent),
    roomId: String(input.roomId || '').toUpperCase(),
    seat: input.seat,
    counterparty: address(input.counterparty),
    actions: checkedActions(input.actions),
    maxItems: Number.isInteger(input.maxItems) ? input.maxItems : Math.min(MAX_WINDOW_ITEMS, Array.isArray(assets) ? assets.length : 0),
    assets,
    ...(receiveAssets !== undefined ? { receiveAssets } : {}),
    expiresMs: Number(input.expiresMs),
    nonce: input.nonce || randomBytes(16).toString('hex'),
    createdAt: Number(input.createdAt ?? Date.now()),
  };
  validateRoomMandate(mandate);
  const message = roomMandateMessage(mandate);
  const { signature } = await signer.signPersonalMessage(new TextEncoder().encode(message));
  if (!signature) throw new Error('Signer returned no signature.');
  return { ...mandate, id: roomMandateHash(mandate), signature, message };
}

export async function verifyRoomMandate(mandate, { now = Date.now(), client, verifySignature } = {}) {
  validateRoomMandate(mandate, { now });
  if (!mandate.id) throw new Error('Room mandate id is required.');
  if (!mandate.signature) throw new Error('Room mandate signature is required.');
  if (String(mandate.id).toLowerCase() !== roomMandateHash(mandate)) {
    throw new Error('Room mandate id is invalid.');
  }
  if (mandate.message && mandate.message !== roomMandateMessage(mandate)) {
    throw new Error('Room mandate message is invalid.');
  }
  if (typeof verifySignature !== 'function') throw new Error('A signature verifier is required.');
  const valid = await verifySignature(
    new TextEncoder().encode(roomMandateMessage(mandate)),
    mandate.signature,
    { address: mandate.principal, client },
  );
  if (!valid) throw new Error('Room mandate signature is invalid.');
  return true;
}

/**
 * Pure scope check. It proves the mandate covers the action, room, seat and
 * exact basket; callers must also verify the principal signature and enforce
 * it on every room message. It never proves ownership of the assets.
 */
export function assertRoomMandateCovers(mandate, request, { now = Date.now() } = {}) {
  validateRoomMandate(mandate, { now });
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw new Error('Room mandate request must be an object.');
  }
  const { action, room, items } = request;
  if (!room || typeof room !== 'object') throw new Error('Room mandate request needs a room.');
  if (String(room.id || '').toUpperCase() !== mandate.roomId) throw new Error('Room mandate is for a different room.');
  const otherSeat = mandate.seat === 'maker' ? 'taker' : 'maker';
  if (address(room[mandate.seat]) !== mandate.principal) {
    throw new Error(`Room mandate principal does not hold the ${mandate.seat} seat.`);
  }
  if (address(room[otherSeat]) !== mandate.counterparty) {
    throw new Error('Room mandate counterparty does not match the room.');
  }
  if (!mandate.actions.includes(action)) throw new Error(`Room mandate does not authorize ${action}.`);
  const checkBasket = (list, allowedAssets, exact = false) => {
    if (!Array.isArray(list)) throw new Error('Room mandate request needs the complete basket.');
    if (list.length > mandate.maxItems) throw new Error('Room mandate item limit exceeded.');
    if (exact && list.length !== allowedAssets.length) throw new Error('Room mandate receive basket does not match.');
    const allowed = new Map(allowedAssets.map((asset) => [asset.objectId, asset]));
    const seen = new Set();
    for (const item of list) {
      if (!item || typeof item !== 'object') throw new Error('Room mandate item is invalid.');
      const objectId = address(item.objectId);
      if (seen.has(objectId)) throw new Error('Room mandate items must be unique by objectId.');
      seen.add(objectId);
      const asset = allowed.get(objectId);
      if (!asset) throw new Error('Room mandate does not allow that asset.');
      if (!String(item.type || '').includes('::') || !typesEqual(asset.type, item.type)) {
        throw new Error('Room mandate asset type does not match.');
      }
      const requestedAmount = item.coin?.amount != null ? String(item.coin.amount) : item.amount != null ? String(item.amount) : null;
      if (asset.amount == null && requestedAmount != null) {
        throw new Error('Room mandate did not authorize an amount for that asset.');
      }
      if (asset.amount != null && requestedAmount !== asset.amount) {
        throw new Error('Room mandate asset amount does not match.');
      }
    }
  };
  checkBasket(items, mandate.assets);
  if (action === 'accept') {
    if (!Array.isArray(mandate.receiveAssets)) throw new Error('Room mandate has no authorized receive basket.');
    checkBasket(request.receiveItems, mandate.receiveAssets, true);
  }
  return true;
}

const MANDATE_REVOCATION_KEYS = new Set([
  'version', 'principal', 'roomId', 'mandateId', 'nonce', 'createdAt',
  'id', 'signature', 'message',
]);

export function validateRoomMandateRevocation(revocation) {
  if (!revocation || typeof revocation !== 'object' || Array.isArray(revocation)) {
    throw new Error('Room mandate revocation must be an object.');
  }
  for (const key of Object.keys(revocation)) {
    if (!MANDATE_REVOCATION_KEYS.has(key)) throw new Error(`Unknown room mandate revocation field: ${key}`);
  }
  if (revocation.version !== 1) throw new Error('Unsupported room mandate revocation version.');
  if (!ADDRESS.test(String(revocation.principal || ''))) throw new Error('Room mandate revocation principal is invalid.');
  if (!ROOM_ID.test(String(revocation.roomId || '').toUpperCase())) throw new Error('Room mandate revocation roomId is invalid.');
  if (!HASH.test(String(revocation.mandateId || ''))) throw new Error('Room mandate revocation mandateId is invalid.');
  if (!NONCE.test(String(revocation.nonce || ''))) throw new Error('Room mandate revocation nonce is invalid.');
  if (!Number.isFinite(revocation.createdAt)) throw new Error('Room mandate revocation createdAt is invalid.');
  if (revocation.id != null && !HASH.test(String(revocation.id))) throw new Error('Room mandate revocation id is invalid.');
  return true;
}

export function roomMandateRevocationMessage(revocation) {
  const payload = {
    version: revocation.version,
    principal: address(revocation.principal),
    roomId: String(revocation.roomId || '').toUpperCase(),
    mandateId: String(revocation.mandateId || '').toLowerCase(),
    nonce: revocation.nonce,
    createdAt: revocation.createdAt,
  };
  return `${ROOM_MANDATE_REVOCATION_DOMAIN}:${canonicalize(payload)}`;
}

export function roomMandateRevocationHash(revocation) {
  return createHash('sha256').update(roomMandateRevocationMessage(revocation)).digest('hex');
}

export async function createRoomMandateRevocation(signer, input) {
  if (!signer || typeof signer.signPersonalMessage !== 'function') {
    throw new Error('A principal signer is required.');
  }
  const principal = address(signer.address || signer.toSuiAddress?.());
  if (input.principal && address(input.principal) !== principal) {
    throw new Error('Room mandate revocation principal must match the signer.');
  }
  const revocation = {
    version: 1,
    principal,
    roomId: String(input.roomId || '').toUpperCase(),
    mandateId: String(input.mandateId || '').toLowerCase(),
    nonce: input.nonce || randomBytes(16).toString('hex'),
    createdAt: Number(input.createdAt ?? Date.now()),
  };
  validateRoomMandateRevocation(revocation);
  const message = roomMandateRevocationMessage(revocation);
  const { signature } = await signer.signPersonalMessage(new TextEncoder().encode(message));
  if (!signature) throw new Error('Signer returned no signature.');
  return { ...revocation, id: roomMandateRevocationHash(revocation), signature, message };
}

export async function verifyRoomMandateRevocation(revocation, { client, verifySignature } = {}) {
  validateRoomMandateRevocation(revocation);
  if (!revocation.id) throw new Error('Room mandate revocation id is required.');
  if (!revocation.signature) throw new Error('Room mandate revocation signature is required.');
  if (String(revocation.id).toLowerCase() !== roomMandateRevocationHash(revocation)) {
    throw new Error('Room mandate revocation id is invalid.');
  }
  if (revocation.message && revocation.message !== roomMandateRevocationMessage(revocation)) {
    throw new Error('Room mandate revocation message is invalid.');
  }
  if (typeof verifySignature !== 'function') throw new Error('A signature verifier is required.');
  const valid = await verifySignature(
    new TextEncoder().encode(roomMandateRevocationMessage(revocation)),
    revocation.signature,
    { address: revocation.principal, client },
  );
  if (!valid) throw new Error('Room mandate revocation signature is invalid.');
  return true;
}
