// Read-only agent API: the universal tape, verified against chain.
// No custody, no signing, no writes.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';

const PORT = Number(process.env.PORT || 8791);
const AGENT_PACKAGE = '0x446a44d07f7f3b7e5536a2af15daff687a07783034ab36c2483a8374be7672db';
const AGENT_REGISTRY = '0x0dcaa415a5b45dcc0f7342aa91b183629bd1d6392eb6ab344348de3ee2068596';
const SUI_NETWORK = process.env.SUI_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
const SUI_NETWORK_DEFAULTS = JSON.parse(readFileSync(new URL('../shared/sui-networks.json', import.meta.url), 'utf8'))[SUI_NETWORK];
const GQL = process.env.SUI_GRAPHQL_URL || SUI_NETWORK_DEFAULTS.graphql;
const TAPE_API = (process.env.TAPE_API_URL || '').replace(/\/$/, '');
const CLEARED_PACKAGE = '0xb223b8b0f00bcb502d08fddfb546ab4ccca46879717223a03a41d9c45dc628f4';
const SETTLEMENT_V2 = JSON.parse(readFileSync(new URL('../shared/settlement-v2.json', import.meta.url), 'utf8'));
const V2_EVENT_PACKAGE = SETTLEMENT_V2.typeOrigin;
const ORIGINAL_PACKAGE = '0x2cf02734bbe889e5f400d872ffca87935ba86cfeebff40001415215ee0d9154d';
const TEST_NFT_TYPE = `${ORIGINAL_PACKAGE}::test_nft::TestNFT`;
const CATEGORY_TYPES = new Map([[TEST_NFT_TYPE.toLowerCase(), 'test']]);
function cacheSet(cache, key, value, max) {
  if (!cache.has(key) && cache.size >= max) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

const sui = new SuiGrpcClient({ network: SUI_NETWORK, baseUrl: process.env.SUI_RPC_URL || SUI_NETWORK_DEFAULTS.rpc });
const typeCache = new Map();

async function gql(query, variables) {
  const res = await fetch(GQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(body.errors?.[0]?.message ?? 'graphql error');
  return body.data;
}

async function itemType(id) {
  if (typeCache.has(id)) return typeCache.get(id);
  try {
    const obj = await sui.getObject({ objectId: id, include: { json: true } });
    const type = String(obj.object?.type ?? '');
    cacheSet(typeCache, id, type, 5000);
    return type;
  } catch {
    cacheSet(typeCache, id, '', 5000);
    return '';
  }
}

function categoryOf(type) {
  return CATEGORY_TYPES.get(String(type).toLowerCase()) ?? 'other';
}

async function marketTape(limit) {
  const data = await gql(
    `query($t:String!,$n:Int!){events(filter:{type:$t},last:$n){nodes{contents{json} transaction{digest} timestamp}}}`,
    { t: `${CLEARED_PACKAGE}::market::Cleared`, n: limit },
  );
  const rows = [];
  for (const node of data.events?.nodes ?? []) {
    const json = node.contents?.json;
    if (!json) continue;
    const type = await itemType(String(json.item));
    rows.push({
      venue: 'market',
      category: categoryOf(type),
      itemId: String(json.item),
      itemType: type || null,
      price: String(json.price),
      coinType: String(json.coin_type).startsWith('0x') ? String(json.coin_type) : `0x${json.coin_type}`,
      kind: Number(json.kind) === 1 ? 'bid' : 'ask',
      at: Number(json.at),
      txDigest: node.transaction?.digest ?? null,
      checkpoint: null,
    });
  }
  return rows;
}

async function indexerTape(limit) {
  if (!TAPE_API) return [];
  try {
    const response = await fetch(`${TAPE_API}/v1/tape?limit=${encodeURIComponent(limit)}`);
    if (!response.ok) return [];
    const body = await response.json();
    return (body.rows ?? []).map((row) => ({
      venue: 'terminus',
      category: null,
      itemId: String(row.itemId ?? ''),
      itemType: row.itemType ? String(row.itemType) : null,
      price: row.price != null ? String(row.price) : null,
      coinType: '0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC',
      kind: row.kind === 'bid' ? 'bid' : 'ask',
      at: Number(row.at || 0),
      txDigest: row.txDigest ? String(row.txDigest) : null,
      checkpoint: null,
      session: null,
      maker: row.maker ? String(row.maker) : null,
      buyer: row.buyer ? String(row.buyer) : null,
    }));
  } catch {
    return [];
  }
}

async function settlementTape(limit) {
  const size = Math.min(50, Math.max(1, Number(limit) || 50));
  const data = await gql(
    `query($t:String!,$n:Int!){events(filter:{type:$t},last:$n){nodes{contents{json} transaction{digest}}}}`,
    { t: `${ORIGINAL_PACKAGE}::events::SwapExecuted`, n: size },
  );
  return (data.events?.nodes ?? [])
    .map((node) => {
      const json = node.contents?.json;
      if (!json) return null;
      return {
        venue: 'terminus',
        category: null,
        itemId: null,
        itemType: null,
        price: null,
        coinType: null,
        kind: 'settlement',
        at: Number(json.executed_ms),
        txDigest: node.transaction?.digest ?? null,
        checkpoint: null,
        session: String(json.session_id),
        initiator: String(json.initiator),
        counterparty: String(json.counterparty),
        itemCount: Number(json.item_count),
        fee: String(json.fee_amount),
      };
    })
    .filter(Boolean);
}

async function settlementV2Tape(limit) {
  const size = Math.min(50, Math.max(1, Number(limit) || 50));
  const data = await gql(
    `query($t:String!,$n:Int!){events(filter:{type:$t},first:$n){nodes{contents{json} transaction{digest}}}}`,
    { t: `${V2_EVENT_PACKAGE}::session::SettlementCompleted`, n: size },
  );
  return (data.events?.nodes ?? [])
    .map((node) => {
      const json = node.contents?.json;
      if (!json) return null;
      return {
        venue: 'terminus-v2',
        category: null,
        itemId: null,
        itemType: null,
        price: null,
        coinType: '0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC',
        kind: 'settlement',
        at: Number(json.executed_ms),
        txDigest: node.transaction?.digest ?? null,
        checkpoint: null,
        session: String(json.session_id),
        itemCount: null,
        fee: String(json.fee),
      };
    })
    .filter(Boolean);
}

const takenCache = { at: 0, rows: [] };
async function takenRows() {
  if (Date.now() - takenCache.at < 60_000) return takenCache.rows;
  const data = await gql(
    `query($t:String!,$n:Int!){events(filter:{type:$t},last:$n){nodes{contents{json} transaction{digest} timestamp}}}`,
    { t: '0xd03dca439618f0d9c8116430df9d193cfc84f4efa3454fa22796c7e287316c68::market::Taken', n: 50 },
  );
  const rows = (data.events?.nodes ?? [])
    .filter((node) => node?.contents?.json)
    .map((node) => ({
      json: node.contents.json,
      at: Date.parse(node.timestamp ?? '') || 0,
      txDigest: node.transaction?.digest ?? null,
    }));
  takenCache.at = Date.now();
  takenCache.rows = rows;
  return rows;
}

const funderInfoCache = new Map();
const IGNORED_FUNDERS = new Set([
  '0x059e21c19f9a8233f4fcbc11fba713c022dcf9d3632961b7ac7836a9ffa8d94f', // Sui testnet faucet
  '0xa85d943f7940369f8bc6d8bf956e24a8eae88d682efd283c04ad2be7070f65d7', // protocol treasury
  '0x0000000000000000000000000000000000000000000000000000000000000000',
  '0x0000000000000000000000000000000000000000000000000000000000000002',
]);

async function rawFunder(address) {
  try {
    const data = await gql(
      `query($a: SuiAddress!) {
        transactions(filter: { affectedAddress: $a }, first: 50) {
          nodes {
            sender { address }
            effects {
              timestamp
              balanceChanges { nodes { owner { address } } }
            }
          }
        }
      }`,
      { a: address },
    );
    const nodes = data.transactions?.nodes ?? [];
    const funder = nodes.map((n) => n.sender?.address).find((v) => v && v !== address) ?? null;
    const firstAt = Date.parse(nodes[0]?.effects?.timestamp ?? '') || null;
    const counterparties = new Set();
    for (const node of nodes) {
      for (const change of node.effects?.balanceChanges?.nodes ?? []) {
        const owner = change.owner?.address;
        if (owner && owner !== address && !IGNORED_FUNDERS.has(owner)) counterparties.add(owner);
      }
    }
    return { funder, firstAt, txCount: nodes.length, counterparties: counterparties.size };
  } catch {
    return { funder: null, firstAt: null, txCount: 0, counterparties: 0 };
  }
}

async function funderInfo(address) {
  if (funderInfoCache.has(address)) return funderInfoCache.get(address);
  const first = await rawFunder(address);
  const path = [];
  let next = first.funder;
  for (let hop = 0; hop < 2 && next; hop += 1) {
    if (IGNORED_FUNDERS.has(next)) break;
    path.push(next);
    next = (await rawFunder(next)).funder;
  }
  const info = {
    path,
    firstAt: first.firstAt,
    txCount: first.txCount,
    counterparties: first.counterparties,
  };
  cacheSet(funderInfoCache, address, info, 5000);
  return info;
}

function scoreFor(wash, priceOutlier) {
  let score = 0;
  const signals = [];
  if (wash.trades <= 1) { score += 15; signals.push('thin'); }
  if (wash.newWallets.length) { score += 5; signals.push('new wallet'); }
  if (wash.lowActivity.length) { score += 10; signals.push('low activity'); }
  if (wash.lowDiversity.length) { score += 15; signals.push('low diversity'); }
  if (wash.repeats > 0) { score += 15; signals.push('repeat pair'); }
  if (wash.directFunder) { score += 30; signals.push('direct funder'); }
  else if (wash.sameFunderDepth === 1) { score += 20; signals.push('same funder'); }
  else if (wash.sameFunderDepth === 2) { score += 10; signals.push('linked funder'); }
  if (wash.roundTrip) { score += 25; signals.push('round-trip'); }
  if (priceOutlier) { score += 10; signals.push('price outlier'); }
  score = Math.min(100, score);
  const label = score >= 60 ? 'high' : score >= 40 ? 'caution' : score >= 20 ? 'watch' : 'clean';
  return { score, label, signals };
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sorted[Math.floor(sorted.length / 2)];
};

async function priceOutlierFor(itemId) {
  const item = await sui.getObject({ objectId: itemId, include: { json: true } });
  const type = String(item.object?.type ?? '');
  if (!type) return false;
  const rows = await marketTape(50);
  const comps = rows
    .filter((row) => row.itemType === type && row.itemId !== itemId)
    .map((row) => BigInt(row.price));
  const cleared = await takenRows();
  const own = cleared
    .filter((row) => String(row.json.item) === itemId)
    .map((row) => BigInt(row.json.price));
  if (comps.length < 2 || !own.length) return false;
  const compMedian = median(comps);
  const ownMedian = median(own);
  return compMedian !== null && ownMedian !== null
    ? ownMedian > compMedian * 2n || ownMedian * 2n < compMedian
    : false;
}

const washCache = new Map();

async function washFor(itemId, taken) {
  const trades = taken
    .filter((row) => String(row.json.item) === itemId)
    .map((row) => ({
      maker: String(row.json.maker),
      buyer: String(row.json.buyer),
      price: String(row.json.price),
      at: row.at,
      txDigest: row.txDigest,
    }))
    .sort((a, b) => a.at - b.at);
  const wallets = new Set();
  const pairs = new Map();
  const seen = new Map();
  let roundTrip = false;
  const WINDOW = 90 * 86_400_000;
  for (const trade of trades) {
    wallets.add(trade.maker);
    wallets.add(trade.buyer);
    const key = [trade.maker, trade.buyer].sort().join(':');
    pairs.set(key, (pairs.get(key) ?? 0) + 1);
    const reverse = `${trade.buyer}:${trade.maker}`;
    const at = seen.get(reverse);
    if (at !== undefined && trade.at - at <= WINDOW) roundTrip = true;
    seen.set(`${trade.maker}:${trade.buyer}`, trade.at);
  }
  let repeats = 0;
  for (const count of pairs.values()) if (count > 1) repeats += 1;
  const funders = {};
  const funderPaths = {};
  const newWallets = [];
  const activity = {};
  const lowActivity = [];
  const lowDiversity = [];
  const infoByWallet = new Map();
  const now = Date.now();
  for (const wallet of wallets) {
    const info = await funderInfo(wallet);
    infoByWallet.set(wallet, info);
    funders[wallet] = info.path[0] ?? null;
    funderPaths[wallet] = info.path;
    if (info.firstAt && now - info.firstAt < 7 * 86_400_000) newWallets.push(wallet);
    activity[wallet] = {
      ageDays: info.firstAt ? Math.floor((now - info.firstAt) / 86_400_000) : null,
      txCount: info.txCount,
      counterparties: info.counterparties,
    };
    if (info.txCount <= 2) lowActivity.push(wallet);
    if (info.counterparties <= 1 && info.txCount >= 2) lowDiversity.push(wallet);
  }
  let sameFunder = null;
  let sameFunderDepth = 0;
  for (const depth of [0, 1]) {
    const groups = new Map();
    for (const [wallet, info] of infoByWallet) {
      const funder = info.path[depth];
      if (!funder) continue;
      groups.set(funder, [...(groups.get(funder) ?? []), wallet]);
    }
    for (const [funder, group] of groups) {
      if (group.length > 1) {
        sameFunder = funder;
        sameFunderDepth = depth + 1;
        break;
      }
    }
    if (sameFunder) break;
  }
  const directFunder = trades.some(
    (trade) =>
      (infoByWallet.get(trade.maker)?.path ?? []).includes(trade.buyer) ||
      (infoByWallet.get(trade.buyer)?.path ?? []).includes(trade.maker),
  );

  return {
    itemId,
    trades: trades.length,
    wallets: wallets.size,
    pairs: pairs.size,
    repeats,
    roundTrip,
    thin: trades.length <= 1,
    rows: [...trades].reverse(),
    funders,
    funderPaths,
    sameFunder,
    sameFunderDepth,
    directFunder,
    newWallets,
    activity,
    lowActivity,
    lowDiversity,
  };
}

const SCHEMA = {
  $id: 'https://ftw.ag/schemas/tape.json',
  type: 'object',
  required: ['venue', 'kind', 'at', 'txDigest'],
  properties: {
    venue: { enum: ['market', 'terminus'] },
    category: { type: ['string', 'null'] },
    itemId: { type: ['string', 'null'] },
    itemType: { type: ['string', 'null'] },
    price: { type: ['string', 'null'], description: 'base units of coinType' },
    coinType: { type: ['string', 'null'] },
    kind: { enum: ['ask', 'bid', 'settlement'] },
    at: { type: 'integer', description: 'epoch ms' },
    txDigest: { type: ['string', 'null'] },
    checkpoint: { type: ['integer', 'null'] },
  },
};

function send(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function agentRows() {
  const reg = await sui.getObject({ objectId: AGENT_REGISTRY, include: { json: true } });
  const tableId = reg.object?.json?.agents?.id;
  if (!tableId) return [];
  const fields = await sui.listDynamicFields({ parentId: String(tableId), limit: 100 });
  const out = [];
  for (const field of fields.dynamicFields ?? []) {
    try {
      const entry = await sui.getObject({ objectId: field.fieldId, include: { json: true } });
      const value = entry.object?.json?.value;
      if (!value) continue;
      out.push({
        operator: String(value.operator ?? ''),
        org: String(value.org ?? ''),
        name: String(value.name ?? ''),
        manifestHash: String(value.manifest_hash ?? ''),
        maxTrade: String(value.max_trade ?? '0'),
        dailyLimit: String(value.daily_limit ?? '0'),
        spentToday: String(value.spent_today ?? '0'),
        expiresMs: Number(value.expires_ms ?? 0),
        active: Boolean(value.active),
        createdAt: Number(value.created_ms ?? 0),
      });
    } catch {
      /* skip field */
    }
  }
  return out;
}

async function agentReputation(operator, limit) {
  const rows = await agentRows();
  const agent = rows.find((row) => row.operator.toLowerCase() === operator.toLowerCase());
  if (!agent) return null;
  if (TAPE_API) {
    try {
      const response = await fetch(`${TAPE_API}/v1/reputation/${encodeURIComponent(operator)}`);
      if (response.ok) {
        const rep = await response.json();
        if (rep && rep.total) {
          return {
            operator: agent.operator,
            agent,
            settlements: rep.completed,
            distinctCounterparties: rep.uniqueCounterparties,
            itemsSettled: null,
            firstSettlementAt: null,
            lastSettlementAt: null,
            reputation: rep,
            caveat: 'Outcome-based indexer signal. Not a credit score or merchant badge.',
            source: 'indexer',
          };
        }
      }
    } catch { /* fall back to chain */ }
  }
  const settlements = await settlementTape(limit);
  const mine = settlements.filter(
    (row) =>
      String(row.initiator).toLowerCase() === operator.toLowerCase() ||
      String(row.counterparty).toLowerCase() === operator.toLowerCase(),
  );
  const counterparties = new Set();
  let items = 0;
  for (const row of mine) {
    const other =
      String(row.initiator).toLowerCase() === operator.toLowerCase()
        ? String(row.counterparty)
        : String(row.initiator);
    counterparties.add(other.toLowerCase());
    items += Number(row.itemCount || 0);
  }
  const times = mine.map((row) => row.at).filter(Boolean).sort((a, b) => a - b);
  return {
    operator: agent.operator,
    agent,
    settlements: mine.length,
    distinctCounterparties: counterparties.size,
    itemsSettled: items,
    firstSettlementAt: times[0] ?? null,
    lastSettlementAt: times[times.length - 1] ?? null,
    caveat: 'Settlement history only. Disputes and revocations are not scored yet.',
    source: 'chain',
  };
}

const SLAB_ORIGIN = '0xe1ba094282404c80ab607bdc06e2275b2bb1822b6eecc188721d0beb727ee031';

function xml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function slabSvg(slab) {
  const json = slab?.json ?? {};
  const item = json.item ?? {};
  const score = Number(json.grade ?? 0);
  const tier = score >= 95 ? 'iridium' : score >= 75 ? 'gold' : score >= 60 ? 'silver' : 'copper';
  const labels = { copper: 'COPPER', silver: 'SILVER', gold: 'GOLD', iridium: 'IRIDIUM' };
  const colors = {
    copper: ['#c87533', '#f4b183'],
    silver: ['#cfd6dd', '#ffffff'],
    gold: ['#d9a441', '#ffe9a8'],
    iridium: ['#9fe8ff', '#ffb3f0'],
  };
  const [metal, light] = colors[tier];
  const name = xml(item.name ?? 'Graded slab');
  const serial = Number(json.slab_serial ?? 0);
  const image = item.image_url ? `<image href="${xml(item.image_url)}" x="40" y="120" width="520" height="420" preserveAspectRatio="xMidYMid slice"/>` : '';
  const border = tier === 'iridium'
    ? `<defs><linearGradient id="holo" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#ff6ec4"/><stop offset=".25" stop-color="#7873f5"/><stop offset=".5" stop-color="#4adede"/><stop offset=".75" stop-color="#f9d423"/><stop offset="1" stop-color="#ff6ec4"/></linearGradient></defs>`
    : `<defs><linearGradient id="metal" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${metal}"/><stop offset=".5" stop-color="${light}"/><stop offset="1" stop-color="${metal}"/></linearGradient></defs>`;
  const stroke = tier === 'iridium' ? 'url(#holo)' : 'url(#metal)';
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800">
  ${border}
  <rect width="600" height="800" fill="#0a0705"/>
  <rect x="18" y="18" width="564" height="764" rx="18" fill="#120d08" stroke="${stroke}" stroke-width="5"/>
  <text x="42" y="64" fill="${metal}" font-family="monospace" font-size="18" letter-spacing="6">FTW</text>
  <text x="558" y="64" text-anchor="end" fill="${metal}" font-family="monospace" font-size="18" letter-spacing="3">${labels[tier]}</text>
  <rect x="40" y="120" width="520" height="420" rx="10" fill="#070504" stroke="${stroke}" stroke-width="2"/>
  ${image}
  <circle cx="510" cy="150" r="30" fill="${tier === 'iridium' ? 'url(#holo)' : metal}"/>
  <text x="510" y="158" text-anchor="middle" fill="#0b0805" font-family="sans-serif" font-size="18" font-weight="800">${tier === 'iridium' ? 'Ir' : tier === 'gold' ? 'Au' : tier === 'silver' ? 'Ag' : 'Cu'}</text>
  <text x="42" y="600" fill="#f5eee4" font-family="sans-serif" font-size="28" font-weight="700">${name}</text>
  <text x="42" y="640" fill="${metal}" font-family="monospace" font-size="16" letter-spacing="2">#${serial} · ${labels[tier]}</text>
  <text x="42" y="700" fill="#9b948a" font-family="monospace" font-size="12">FTW.AG · graded slab</text>
  <text x="42" y="724" fill="#9b948a" font-family="monospace" font-size="12">${xml(slab.objectId)}</text>
</svg>`;
}

const agentRateBuckets = new Map();
function agentRateLimit(key, limit, windowMs) {
  const current = Date.now();
  const bucket = agentRateBuckets.get(key);
  if (!bucket || bucket.reset <= current) {
    agentRateBuckets.set(key, { count: 1, reset: current + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}
setInterval(() => {
  const current = Date.now();
  for (const [key, bucket] of agentRateBuckets) if (bucket.reset <= current) agentRateBuckets.delete(key);
}, 60_000).unref();
function agentClientIp(req) {
  const cf = String(req.headers['cf-connecting-ip'] || '').trim();
  if (/^[0-9a-fA-F:.]+$/.test(cf)) return cf;
  return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
}

async function handleRequest(req, res) {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    return send(res, 400, { error: 'invalid request target' });
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,OPTIONS',
      'access-control-allow-headers': 'content-type',
    });
    return res.end();
  }
  if (!agentRateLimit(`ip:${agentClientIp(req)}`, 120, 60_000)) {
    return send(res, 429, { error: 'rate limit exceeded' });
  }
  if (url.pathname.startsWith('/v1/slab/') && url.pathname.endsWith('.svg')) {
    const id = url.pathname.slice('/v1/slab/'.length, -'.svg'.length);
    if (!/^0x[0-9a-fA-F]+$/.test(id)) return send(res, 400, { error: 'bad slab id' });
    try {
      const obj = await sui.getObject({ objectId: id, include: { json: true } });
      if (!String(obj.object?.type ?? '').includes('::slab::Slab<')) return send(res, 404, { error: 'not a slab' });
      const svg = slabSvg({ objectId: id, json: obj.object?.json });
      res.writeHead(200, {
        'content-type': 'image/svg+xml; charset=utf-8',
        'cache-control': 'public, max-age=60',
        'access-control-allow-origin': '*',
      });
      return res.end(svg);
    } catch (error) {
      console.error('[agent-api] slab lookup failed', error);
      return send(res, 500, { error: 'slab image unavailable' });
    }
  }
  if (url.pathname === '/health') return send(res, 200, { ok: true });
  if (url.pathname === '/v1/agents') {
    try {
      const rows = await agentRows();
      return send(res, 200, {
        count: rows.length,
        package: AGENT_PACKAGE,
        registry: AGENT_REGISTRY,
        agents: rows,
        source: 'chain',
      });
    } catch (error) {
      console.error('[agent-api] agents lookup failed', error);
      return send(res, 500, { error: 'agent data unavailable' });
    }
  }
  const reputationMatch = url.pathname.match(/^\/v1\/agents\/(0x[0-9a-fA-F]+)\/reputation$/);
  if (reputationMatch) {
    try {
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 50)));
      const data = await agentReputation(reputationMatch[1], limit);
      if (!data) return send(res, 404, { error: 'agent not found' });
      return send(res, 200, data);
    } catch (error) {
      console.error('[agent-api] reputation lookup failed', error);
      return send(res, 500, { error: 'agent reputation unavailable' });
    }
  }
  if (url.pathname.startsWith('/v1/agents/')) {
    const operator = url.pathname.slice('/v1/agents/'.length).toLowerCase();
    if (!/^0x[0-9a-f]+$/.test(operator)) return send(res, 400, { error: 'bad address' });
    try {
      const rows = await agentRows();
      const agent = rows.find((row) => row.operator.toLowerCase() === operator);
      if (!agent) return send(res, 404, { error: 'agent not found' });
      return send(res, 200, { agent, source: 'chain' });
    } catch (error) {
      console.error('[agent-api] agent lookup failed', error);
      return send(res, 500, { error: 'agent data unavailable' });
    }
  }
  if (url.pathname === '/v1/tape/schema') return send(res, 200, SCHEMA);
  if (url.pathname === '/v1/intents') {
    return send(res, 200, { intents: [], note: 'signed intents land in the next slice' });
  }
  if (url.pathname.startsWith('/v1/items/') && url.pathname.endsWith('/wash')) {
    const itemId = url.pathname.slice('/v1/items/'.length, -'/wash'.length);
    if (!/^0x[0-9a-fA-F]+$/.test(itemId)) return send(res, 400, { error: 'bad item id' });
    if (!agentRateLimit(`wash:${agentClientIp(req)}`, 30, 60_000)) return send(res, 429, { error: 'rate limit exceeded' });
    try {
      const cached = washCache.get(itemId);
      if (cached && Date.now() - cached.at < 60_000) {
        return send(res, 200, cached.data);
      }
      const taken = await takenRows();
      const wash = await washFor(itemId, taken);
      const outlier = await priceOutlierFor(itemId);
      const data = { source: 'chain', ...wash, priceOutlier: outlier, ...scoreFor(wash, outlier) };
      cacheSet(washCache, itemId, { at: Date.now(), data }, 2000);
      return send(res, 200, data);
    } catch (error) {
      console.error('[agent-api] wash lookup failed', error);
      return send(res, 500, { error: 'wash data unavailable' });
    }
  }
  if (url.pathname === '/v1/tape') {
    try {
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 50)));
      const category = url.searchParams.get('category');
      const since = Number(url.searchParams.get('since') || 0);
      const [market, settlements, v2, indexed] = await Promise.all([marketTape(limit), settlementTape(limit), settlementV2Tape(limit), indexerTape(limit)]);
      let rows = [...market, ...settlements, ...v2, ...indexed]
        .filter((row) => row.at >= since)
        .filter((row, index, all) => index === all.findIndex((other) =>
          other.txDigest === row.txDigest && other.itemId === row.itemId && other.at === row.at,
        ))
        .sort((a, b) => b.at - a.at);
      if (category) rows = rows.filter((row) => row.category === category);
      rows = rows.slice(0, limit);
      return send(res, 200, {
        count: rows.length,
        generatedAt: Date.now(),
        rows,
        source: indexed.length ? 'chain+indexer' : 'chain',
      });
    } catch (error) {
      console.error('[agent-api] tape lookup failed', error);
      return send(res, 500, { error: 'tape data unavailable' });
    }
  }
  return send(res, 404, { error: 'not found' });
}

const server = http.createServer((req, res) => {
  void handleRequest(req, res).catch((error) => {
    console.error('[agent-api] request failed', error);
    try {
      if (!res.headersSent) send(res, 500, { error: 'server error' });
      else if (!res.writableEnded) res.end();
    } catch {
      try { res.destroy(); } catch {}
    }
  });
});
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;

server.listen(PORT, () => {
  console.log(`ftw agent api on http://127.0.0.1:${PORT}`);
});
