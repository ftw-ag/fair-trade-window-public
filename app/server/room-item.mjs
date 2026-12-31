const OBJECT_ID = /^0x[0-9a-fA-F]{1,64}$/;
const U64_MAX = 18446744073709551615n;
const DATA_IMAGE = /^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[a-z0-9+/=\s]+$/i;
const OPTIONAL_NUMBERS = ['serial', 'mintedMs', 'slabScore', 'bundle'];

/** Match app/src/lib/safeUrl.ts so room items cannot smuggle HTML-capable URLs. */
export function safeRoomItemImage(value) {
  if (typeof value !== 'string') return '';
  const raw = value.trim();
  if (!raw || raw.length > 150_000) return '';
  if (DATA_IMAGE.test(raw)) return raw.replace(/\s+/g, '');
  try {
    const url = new URL(raw, 'https://ftw.ag');
    if (url.protocol === 'http:') {
      if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return url.toString();
      url.protocol = 'https:';
    }
    return url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

/**
 * Build the only room-item shape the server will store or broadcast.
 * Unknown fields are dropped; malformed coin data is rejected rather than
 * being allowed to reach every viewer's BigInt() conversions.
 */
export function normalizeRoomItem(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.objectId !== 'string' || !OBJECT_ID.test(value.objectId)) return null;
  if (typeof value.type !== 'string' || !value.type || value.type.length > 512) return null;
  if (typeof value.name !== 'string') return null;
  const name = value.name.trim();
  if (!name || name.length > 200) return null;

  const item = { objectId: value.objectId, type: value.type, name };

  if (value.image != null) {
    if (typeof value.image !== 'string') return null;
    const image = safeRoomItemImage(value.image);
    if (image) item.image = image;
  }
  if (value.brand != null) {
    if (typeof value.brand !== 'string' || value.brand.length > 200) return null;
    item.brand = value.brand;
  }
  for (const field of OPTIONAL_NUMBERS) {
    if (value[field] == null) continue;
    if (typeof value[field] !== 'number' || !Number.isFinite(value[field])) return null;
    item[field] = value[field];
  }
  if (value.unverified != null) {
    if (typeof value.unverified !== 'boolean') return null;
    item.unverified = value.unverified;
  }
  if (value.coin != null) {
    const coin = value.coin;
    if (!coin || typeof coin !== 'object' || Array.isArray(coin)) return null;
    if (typeof coin.amount !== 'string' || !/^\d{1,20}$/.test(coin.amount)) return null;
    if (BigInt(coin.amount) > U64_MAX) return null;
    if (!Number.isInteger(coin.decimals) || coin.decimals < 0 || coin.decimals > 255) return null;
    if (coin.fromBalance != null && typeof coin.fromBalance !== 'boolean') return null;
    item.coin = {
      amount: coin.amount,
      decimals: coin.decimals,
      ...(coin.fromBalance ? { fromBalance: true } : {}),
    };
    if (coin.fund != null) {
      const fund = coin.fund;
      if (!fund || typeof fund !== 'object' || Array.isArray(fund)) return null;
      if (fund.venue !== 'cetus') return null;
      if (typeof fund.market !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(fund.market)) return null;
      if (typeof fund.poolId !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(fund.poolId)) return null;
      if (fund.inputType !== '0x2::sui::SUI') return null;
      if (typeof fund.maxIn !== 'string' || !/^[1-9]\d{0,19}$/.test(fund.maxIn)) return null;
      if (BigInt(fund.maxIn) > U64_MAX) return null;
      if (!Number.isInteger(fund.slippageBps) || fund.slippageBps < 1 || fund.slippageBps > 5_000) return null;
      item.coin.fund = {
        venue: 'cetus',
        market: fund.market.toLowerCase(),
        poolId: fund.poolId.toLowerCase(),
        inputType: fund.inputType,
        maxIn: fund.maxIn,
        slippageBps: fund.slippageBps,
      };
    }
  }
  return item;
}

export function normalizeRoomItems(items, maxItems) {
  if (!Array.isArray(items) || items.length > maxItems) return null;
  const out = [];
  const seen = new Set();
  for (const value of items) {
    const item = normalizeRoomItem(value);
    if (!item) return null;
    const id = item.objectId.toLowerCase();
    if (seen.has(id)) return null;
    seen.add(id);
    out.push(item);
  }
  return out;
}
