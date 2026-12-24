import { SuiGrpcClient } from '@mysten/sui/grpc';

const policyId = process.env.FEE_POLICY_ID || '0xfef9a0ec19df5817908f0e5ecd53832db7eeced876d50c5eb149dd98511b6712';
const expected = {
  coinType: process.env.USDC_TYPE || 'a1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC',
  cashBps: BigInt(process.env.EXPECTED_CASH_BPS || '10'),
  perItem: 0n,
  minFee: 250000n,
  maxFee: 2000000000000n,
};
// fees::coin_type must equal type_name::with_defining_ids, which renders
// the package address without a 0x prefix.
const coinTypeName = (value) => String(value).trim().replace(/^0x/i, '');
const client = new SuiGrpcClient({ network: 'testnet', baseUrl: 'https://fullnode.testnet.sui.io:443' });
const res = await client.getObject({ objectId: policyId, include: { json: true } });
const p = res.object.json;
const d = p.default;
const checks = [
  ['coin_type', String(p.coin_type), coinTypeName(expected.coinType)],
  ['cash_bps', BigInt(d.cash_bps), expected.cashBps],
  ['per_item', BigInt(d.per_item), expected.perItem],
  ['min_fee', BigInt(d.min_fee), expected.minFee],
  ['max_fee', BigInt(d.max_fee), expected.maxFee],
  ['enabled', Boolean(d.enabled), true],
];
let ok = true;
for (const [name, actual, want] of checks) {
  const pass = String(actual) === String(want);
  ok &&= pass;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}: ${actual}${pass ? '' : ` (expected ${want})`}`);
}
console.log(`overrides: ${p.overrides?.size ?? 'unknown'} (V2 currently expects 0)`);
if (!ok) process.exit(1);
