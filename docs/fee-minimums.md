# Fee policy

**Status: live on Sui testnet V2.**

This is the source of truth for settlement fees. Older fee documents are legacy
design notes and are marked as such.

## Live V2 policy

```text
policy id     0xdd2b63443cb1ea94e7137207645574c03bfdacd2e1b592d43520fa5382db8a51
fee coin      USDC
formula       0.25 USDC + 10 bps × max(0, cash leg − 500 USDC)
minimum       0.25 USDC
maximum       2,000,000 USDC
per item      0
payer         maker
```

The threshold and rate are enforced by the upgraded `settlement-v2` package.
The live FeePolicy default is (policy version 11):

```text
cash_bps   10
per_item   0
min_fee    250,000 base units   (0.25 USDC)
max_fee    2,000,000,000,000    (2,000,000 USDC)
enabled    true
```

## Examples

| Cash leg | Fee |
|---:|---:|
| $100 | $0.25 |
| $500 | $0.25 |
| $1,000 | $0.75 |
| $5,000 | $4.75 |
| $12,500 | $12.25 |
| $25,000 | $24.75 |
| $100,000 | $99.75 |
| $1,000,000 | $999.75 |

## Barter, slabs, and SuiNS

The live V2 policy has **no overrides**:

```text
overrides size = 0
```

That means:

```text
pure item-for-item barter     falls back to default → 0.25 USDC
slab baskets                  falls back to default
SuiNS baskets                 falls back to default
```

This is the current pricing behavior. Adding a distinct barter, slab, or SuiNS
rate is a policy decision and requires a FeePolicy override.

## Payer model

The current V2 session charges **one fee to the maker**. It is not split
per side. The old “per-side minimum” language in legacy documents does not
describe V2.

## App and agent behavior

The app and MCP fee guide use the live V2 values:

```text
$5,000  → $4.75
$25,000 → $24.75
```

Do not quote the legacy `fees` package policy `0x29fb…4b65` for V2 settlement.

## Change control

```text
fee policy changes require a multisig transaction
package logic changes require an upgrade
no fee change without a fresh quote test
```

The `init()` function for a fresh `settlement-v2` deployment is pinned by
`settlement_v2::fee_admin_tests::init_pins_live_default_fee` to 10 bps /
0.25 min / 0 item / 2M cap.
