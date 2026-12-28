import WebSocket from 'ws';

const BASE = process.env.SECURITY_BASE_URL || 'https://ftw.ag';
const PRIVATE_BETA = process.env.SECURITY_PRIVATE === '1';
const ROOM = process.env.SECURITY_ROOM_URL || 'https://ftw-ag-room.onrender.com';
const ROOM_WS = process.env.SECURITY_ROOM_WS || 'wss://ftw-ag-room.onrender.com';
const USER = process.env.SITE_USER || 'ftw';
const PASS = process.env.SITE_PASSWORD || '';
const auth = PASS ? `Basic ${Buffer.from(`${USER}:${PASS}`).toString('base64')}` : '';
const failures = [];
const warnings = [];

const check = (condition, label, detail = '') => {
  if (condition) console.log(`PASS  ${label}`);
  else { failures.push(`${label}${detail ? ` — ${detail}` : ''}`); console.log(`FAIL  ${label}`); }
};
const warn = (condition, label, detail = '') => {
  if (!condition) { warnings.push(`${label}${detail ? ` — ${detail}` : ''}`); console.log(`WARN  ${label}`); }
  else console.log(`PASS  ${label}`);
};

async function main() {
  const unauth = await fetch(`${BASE}/`, { redirect: 'manual' });
  if (PRIVATE_BETA) {
    check(unauth.status === 401, 'unauthenticated root is blocked', `status ${unauth.status}`);
    check(unauth.headers.get('www-authenticate')?.toLowerCase().includes('basic'), 'basic auth challenge present');
    check(unauth.headers.get('x-robots-tag')?.includes('noindex'), 'private beta challenge is noindex');
  } else {
    check(unauth.status === 200, 'public testnet root is available', `status ${unauth.status}`);
    check(!unauth.headers.get('www-authenticate'), 'public testnet has no Basic challenge');
    check(!unauth.headers.get('x-robots-tag')?.includes('noindex'), 'public testnet root is indexable');
    const robots = await fetch(`${BASE}/robots.txt`);
    const robotsTxt = await robots.text();
    check(robots.status === 200 && !/^Disallow:\s*\/\s*$/m.test(robotsTxt), 'public robots.txt allows crawling');
  }
  check(unauth.headers.get('referrer-policy') === 'no-referrer', 'referrer policy is no-referrer', unauth.headers.get('referrer-policy') ?? 'missing');
  check(unauth.headers.get('x-frame-options') === 'DENY', 'frame denial header present');
  check(Boolean(unauth.headers.get('strict-transport-security')), 'HSTS present');
  check(Boolean(unauth.headers.get('content-security-policy')), 'CSP present');
  const csp = unauth.headers.get('content-security-policy') || '';
  check(!/script-src[^;]*'unsafe-inline'/.test(csp), 'CSP script-src has no unsafe-inline');
  const retiredBridge = await fetch(`${BASE}/api/room`);
  check(retiredBridge.status === 410, 'same-origin room bridge is retired', `status ${retiredBridge.status}`);

  const securityTxt = await fetch(`${BASE}/.well-known/security.txt`);
  check(securityTxt.status === 200, 'security.txt remains public');

  if (!PASS) {
    console.log('SKIP  authenticated checks (SITE_PASSWORD not set)');
  } else {
    const headers = { authorization: auth };
    const home = await fetch(`${BASE}/`, { headers });
    check(home.status === 200, 'authenticated root is available', `status ${home.status}`);
    for (const path of ['/trust', '/.well-known/security.txt']) {
      const res = await fetch(`${BASE}${path}`, { headers });
      check(res.status === 200, `authenticated ${path} available`, `status ${res.status}`);
    }
    for (const path of ['/.env', '/package.json', '/src/main.tsx', '/.git/config']) {
      const res = await fetch(`${BASE}${path}`, { headers });
      check(res.status === 404 || res.status === 401, `sensitive path is not served: ${path}`, `status ${res.status}`);
    }
    const html = await home.text();
    const asset = html.match(/src="([^"]+\.js)"/)?.[1];
    if (asset) {
      const map = await fetch(`${BASE}${asset}.map`, { headers });
      check(map.status === 404 || map.status === 401, 'production source map is not served', `status ${map.status}`);
    }
  }

  const health = await fetch(`${ROOM}/health`);
  check(health.status === 200, 'room server health responds');
  const healthJson = await health.json().catch(() => ({}));
  warn(!('rooms' in healthJson) || typeof healthJson.rooms !== 'number', 'room health does not expose live room count', JSON.stringify(healthJson));

  const badReceipt = await fetch(`${ROOM}/api/receipts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  check(badReceipt.status === 400, 'malformed receipt is rejected', `status ${badReceipt.status}`);
  const badOffer = await fetch(`${ROOM}/api/offers/not-a-code`);
  check(badOffer.status === 404 || badOffer.status === 400, 'unknown offer is rejected', `status ${badOffer.status}`);
  const badReceiptPage = await fetch(`${ROOM}/t/not-a-code`);
  check(badReceiptPage.status === 404 || badReceiptPage.status === 400, 'unknown receipt page is rejected', `status ${badReceiptPage.status}`);
  const options = await fetch(`${ROOM}/api/receipts`, { method: 'OPTIONS' });
  warn(options.headers.get('access-control-allow-origin') !== '*', 'receipt CORS is not wildcard', options.headers.get('access-control-allow-origin') ?? 'missing');

  await new Promise((resolve) => {
    const ws = new WebSocket(ROOM_WS);
    let settled = false;
    const done = () => { if (!settled) { settled = true; try { ws.close(); } catch {} resolve(); } };
    const timer = setTimeout(() => { warn(false, 'websocket auth probe timed out'); done(); }, 15000);
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.type === 'auth' && msg.nonce) {
        ws.send(JSON.stringify({ type: 'items', items: [] }));
        setTimeout(() => ws.send(JSON.stringify({ type: 'auth', address: `0x${'1'.repeat(64)}`, signature: 'bad', nonce: msg.nonce })), 100);
      }
      if (msg.type === 'error') {
        check(true, 'unauthenticated websocket action is rejected');
        clearTimeout(timer);
        done();
      }
    });
    ws.on('error', () => { warn(false, 'websocket auth probe could not connect'); clearTimeout(timer); done(); });
  });

  if (warnings.length) {
    console.log('\nWarnings:');
    for (const warning of warnings) console.log(`  - ${warning}`);
  }
  if (failures.length) {
    console.error(`\n${failures.length} security check(s) failed:`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  console.log('\nsecurity smoke: passed');
}

main().catch((error) => { console.error(error); process.exit(1); });
