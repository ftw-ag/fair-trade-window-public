#!/usr/bin/env node
/**
 * Minimal Streamable HTTP MCP helper for the FTW.AG offer desk Skill.
 *
 * Requires Node.js 20+ and has no npm dependencies. It only exposes read-only
 * and unsigned approval tools, and never receives or handles wallet secrets.
 */

const ENDPOINT = String(process.env.FTW_MCP_URL || 'https://ftw.ag/mcp').replace(/\/$/, '');
const TIMEOUT_MS = Number(process.env.FTW_MCP_TIMEOUT_MS) || 30_000;
const CLIENT_VERSION = '0.1.0';
const PROTOCOL_VERSION = '2025-06-18';

// These tools read public data or return an unsigned approval URL. Signing and
// publication tools are intentionally absent: the user signs in their wallet.
const SAFE_TOOLS = new Set([
  'ftw_acceptance_link',
  'ftw_acceptance_message',
  'ftw_agent_manifest',
  'ftw_agent_profile',
  'ftw_agent_reputation',
  'ftw_agents',
  'ftw_books',
  'ftw_carwash_status',
  'ftw_fee_schedule',
  'ftw_find_orders',
  'ftw_get_intent',
  'ftw_health',
  'ftw_intent_book',
  'ftw_intent_draft',
  'ftw_intent_matches',
  'ftw_intent_prepare',
  'ftw_intent_status',
  'ftw_intent_thread',
  'ftw_notifications',
  'ftw_offer_guide',
  'ftw_owned_assets',
  'ftw_plan_fill',
  'ftw_provenance_graph',
  'ftw_search_intents',
  'ftw_supported_assets',
  'ftw_tape',
  'ftw_true_price_intents',
]);

let nextId = 0;
let sessionId = '';
let negotiatedProtocol = '';

function usage() {
  return [
    'FTW.AG offer desk helper',
    '',
    'Usage:',
    '  node scripts/ftw.mjs guide',
    '  node scripts/ftw.mjs fee',
    '  node scripts/ftw.mjs tools',
    '  node scripts/ftw.mjs call <tool> [JSON]',
    '  node scripts/ftw.mjs call <tool> --stdin',
    '',
    'Environment:',
    '  FTW_MCP_URL           Override the default https://ftw.ag/mcp endpoint',
    '  FTW_MCP_TIMEOUT_MS    Per-request timeout in milliseconds (default 30000)',
  ].join('\n');
}

function fail(message) {
  const error = new Error(message);
  error.userFacing = true;
  throw error;
}

function validateEndpoint() {
  const isHttps = ENDPOINT.startsWith('https://');
  const isLocal = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/.test(ENDPOINT);
  if (!isHttps && !isLocal) {
    fail('FTW_MCP_URL must use HTTPS (or localhost HTTP for tests).');
  }
}

function decodeMessages(text, contentType) {
  if (String(contentType || '').includes('text/event-stream')) {
    const messages = [];
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      if (!data || data === '[DONE]') continue;
      try {
        messages.push(JSON.parse(data));
      } catch {
        // Ignore keepalive or non-JSON event data.
      }
    }
    const response = messages.find((message) => message && ('result' in message || 'error' in message));
    if (response) return response;
    fail('FTW MCP returned an event stream without a JSON-RPC response.');
  }

  try {
    return JSON.parse(text);
  } catch {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const message = JSON.parse(line);
        if (message && ('result' in message || 'error' in message)) return message;
      } catch {
        // Try the next line.
      }
    }
  }
  fail('FTW MCP returned an invalid JSON-RPC response.');
}

async function postRpc(method, params, options = {}) {
  const { notification = false } = options;
  const message = { jsonrpc: '2.0', method };
  if (!notification) message.id = ++nextId;
  if (params !== undefined) message.params = params;

  const headers = {
    accept: 'application/json, text/event-stream',
    'content-type': 'application/json',
    'user-agent': `ftw-qwen-skill/${CLIENT_VERSION}`,
  };
  if (negotiatedProtocol) headers['mcp-protocol-version'] = negotiatedProtocol;
  if (sessionId) headers['mcp-session-id'] = sessionId;

  let response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    fail(`Could not reach FTW.AG MCP: ${error?.message || error}`);
  }

  const returnedSession = response.headers.get('mcp-session-id');
  if (returnedSession) sessionId = returnedSession;

  const text = await response.text();
  if (!response.ok) {
    const detail = text.trim().slice(0, 400);
    fail(`FTW.AG MCP returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  }

  if (notification) return undefined;
  if (!text.trim()) fail('FTW.AG MCP returned an empty response.');
  return decodeMessages(text, response.headers.get('content-type'));
}

function unwrap(response) {
  if (!response) fail('FTW.AG MCP returned no response.');
  if (response.error) {
    const message = response.error.message || JSON.stringify(response.error);
    fail(`FTW.AG MCP error: ${message}`);
  }
  return response.result;
}

async function connect() {
  validateEndpoint();
  const initialized = unwrap(
    await postRpc('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'ftw-qwen-skill', version: CLIENT_VERSION },
    }),
  );
  negotiatedProtocol = initialized?.protocolVersion || PROTOCOL_VERSION;
  await postRpc('notifications/initialized', {}, { notification: true });
}

function toolText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function emitResult(result) {
  const text = toolText(result);
  if (text) {
    process.stdout.write(`${text.endsWith('\n') ? text : `${text}\n`}`);
    return;
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

async function callTool(name, args) {
  await connect();
  const result = unwrap(await postRpc('tools/call', { name, arguments: args }));
  if (result?.isError) {
    fail(toolText(result) || `FTW tool ${name} failed.`);
  }
  emitResult(result);
}

async function listTools() {
  await connect();
  const result = unwrap(await postRpc('tools/list', {}));
  const tools = Array.isArray(result?.tools) ? result.tools : [];
  const safe = tools
    .filter((tool) => SAFE_TOOLS.has(tool.name))
    .map((tool) => ({
      name: tool.name,
      title: tool.title || '',
      description: tool.description || '',
      readOnlyHint: Boolean(tool.annotations?.readOnlyHint),
    }));
  process.stdout.write(`${JSON.stringify({ count: safe.length, tools: safe }, null, 2)}\n`);
}

async function readStdinJson() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  if (!text.trim()) fail('No JSON arguments were provided on stdin.');
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`Invalid JSON on stdin: ${error.message}`);
  }
}

function parseJsonObject(text, label) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    fail(`Invalid JSON in ${label}: ${error.message}`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${label} must be a JSON object.`);
  }
  return value;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (command === 'guide') {
    await callTool('ftw_offer_guide', {});
    return;
  }
  if (command === 'fee') {
    await callTool('ftw_fee_schedule', {});
    return;
  }
  if (command === 'tools') {
    await listTools();
    return;
  }
  if (command !== 'call') fail(`Unknown command: ${command}\n\n${usage()}`);

  const name = rest[0];
  if (!name) fail(`A tool name is required.\n\n${usage()}`);
  if (!SAFE_TOOLS.has(name)) {
    fail(
      `${name} is not available through this helper. It only exposes read-only and unsigned approval tools; wallet signing happens in the user's browser.`,
    );
  }

  let args = {};
  if (rest[1] === '--stdin') {
    if (rest.length > 2) fail('No arguments may follow --stdin.');
    args = await readStdinJson();
  } else if (rest[1] !== undefined) {
    if (rest.length > 2) fail('Pass the tool arguments as one JSON object, or use --stdin.');
    args = parseJsonObject(rest[1], 'tool arguments');
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    fail('Tool arguments must be a JSON object.');
  }
  await callTool(name, args);
}

process.stdout.on('error', (error) => {
  if (error.code === 'EPIPE') process.exit(0);
  throw error;
});

main().catch((error) => {
  const message = error?.userFacing ? error.message : `FTW helper failed: ${error?.message || error}`;
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
