import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchVaultCurveFills,
  parseVaultCurveFills,
  pricePerThousandFromRaw,
  summarizeCurveFills,
} from '../src/lib/vaultcurveFills.ts';

const PACKAGE = '0x' + 'ab'.repeat(32);
const VAULT = '0x' + '11'.repeat(32);
const OTHER_VAULT = '0x' + '22'.repeat(32);

function traded(overrides = {}) {
  return {
    vault_id: VAULT,
    trader: '0x' + '33'.repeat(32),
    is_buy: true,
    base_amount: '100000000000',
    quote_gross: '2500000',
    fee_amount: '25000',
    at_ms: '1798778758296',
    phase: 0,
    ...overrides,
  };
}

function node(json) {
  return { contents: { json } };
}

test('a Trade event becomes a fill at the SUI price per 1,000 shares', () => {
  const fill = parseVaultCurveFills([node(traded())], VAULT)[0];
  assert.equal(fill.side, 'buy');
  assert.equal(fill.shares, 100);
  assert.equal(fill.suiGross, 0.0025);
  assert.equal(fill.pricePerThousand, 0.025);
  assert.equal(pricePerThousandFromRaw(1_582_433_390_942n, 100_000_000n), 0.063193);
});

test('fills are filtered to one vault and ordered by on-chain time', () => {
  const fills = parseVaultCurveFills([
    node(traded({ at_ms: '3000', is_buy: false, vault_id: VAULT })),
    node(traded({ at_ms: '1000', vault_id: OTHER_VAULT.toUpperCase() })),
    node(traded({ at_ms: '2000', vault_id: VAULT.replace('0x', '') })),
    node(traded({ at_ms: '4000', vault_id: VAULT })),
  ], VAULT);
  assert.deepEqual(fills.map((fill) => fill.atMs), [2000, 3000, 4000]);
  assert.deepEqual(fills.map((fill) => fill.side), ['buy', 'sell', 'buy']);
});

test('events without a positive base amount or quote are ignored', () => {
  const fills = parseVaultCurveFills([
    node(traded({ base_amount: '0', quote_gross: '5' })),
    node(traded({ quote_gross: '0' })),
    node(traded({ at_ms: '0' })),
    node(traded({ quote_gross: 'not-a-number' })),
    node(traded({ at_ms: '12345' })),
  ], VAULT);
  assert.equal(fills.length, 1);
  assert.equal(fills[0].atMs, 12345);
});

test('the summary reports last price, change and volume', () => {
  const fills = parseVaultCurveFills([
    node(traded({ at_ms: '1000', base_amount: '100000000000', quote_gross: '2500000' })),
    node(traded({ at_ms: '2000', base_amount: '100000000000', quote_gross: '3000000', is_buy: false })),
  ], VAULT);
  const summary = summarizeCurveFills(fills);
  assert.equal(summary.count, 2);
  assert.equal(summary.buyCount, 1);
  assert.equal(summary.sellCount, 1);
  assert.equal(summary.firstPrice, 0.025);
  assert.equal(summary.lastPrice, 0.03);
  assert.ok(Math.abs(summary.changePct - 20) < 1e-9);
  assert.equal(summary.totalSui, 0.0055);
  assert.equal(summary.totalShares, 200);
  assert.equal(summarizeCurveFills([]).count, 0);
});

test('the fetcher walks backward pages and removes cursors per page', async () => {
  const calls = [];
  const fetcher = async (_url, init) => {
    const variables = JSON.parse(String(init.body)).variables;
    calls.push(variables);
    const payload = variables.before === 'older-cursor'
      ? {
          events: {
            pageInfo: { hasPreviousPage: false, startCursor: 'first-cursor' },
            nodes: [node(traded({ at_ms: '1000' })), node(traded({ at_ms: '2000' }))],
          },
        }
      : {
          events: {
            pageInfo: { hasPreviousPage: true, startCursor: 'older-cursor' },
            nodes: [node(traded({ at_ms: '4000' })), node(traded({ at_ms: '5000', vault_id: OTHER_VAULT }))],
          },
        };
    return { ok: true, status: 200, json: async () => ({ data: payload }) };
  };
  const result = await fetchVaultCurveFills('https://example.invalid/graphql', PACKAGE, VAULT, {
    pageSize: 2,
    maxEvents: 10,
    fetcher,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].type, `${PACKAGE}::vault_curve::Traded`);
  assert.equal(calls[0].before, null);
  assert.equal(calls[1].before, 'older-cursor');
  assert.deepEqual(result.fills.map((fill) => fill.atMs), [1000, 2000, 4000]);
  assert.equal(result.truncated, false);
  assert.equal(result.scanned, 4);
});

test('the fetcher stops at its scan cap and flags earlier history', async () => {
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          events: {
            pageInfo: { hasPreviousPage: true, startCursor: 'next-cursor' },
            nodes: [node(traded({ at_ms: String(1000 * calls) })), node(traded({ at_ms: String(1000 * calls + 500) }))],
          },
        },
      }),
    };
  };
  const result = await fetchVaultCurveFills('https://example.invalid/graphql', PACKAGE, VAULT, {
    pageSize: 2,
    maxEvents: 2,
    fetcher,
  });
  assert.equal(calls, 1);
  assert.equal(result.truncated, true);
  assert.equal(result.fills.length, 2);
});

test('the fetcher surfaces GraphQL errors', async () => {
  const fetcher = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ errors: [{ message: 'endpoint is busy' }] }),
  });
  await assert.rejects(
    fetchVaultCurveFills('https://example.invalid/graphql', PACKAGE, VAULT, { fetcher }),
    /endpoint is busy/,
  );
});
