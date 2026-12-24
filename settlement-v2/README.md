# Settlement v2

Status: **deployed to testnet; package v2**

Package:
`0x076a3f2efa4009f45e74825f68fce98f656161d4418695c24b97e1f5c21485e4`

Previous v2 packages:
- `0xa9ed31f82b26b5450c46fbea4e94651856ed8c1e14aa6c12ffa8a08f764abd8c`
- original `0x52938e9e5b1f2fd6b78ca939709e5be1f760b08a2967b48a5f11674d2c0fe836`

Config:
`0xa48328e08d0941fc8eaabe215014d39e67d49076641db1258d62fbffd3058b3c`

FeePolicy:
`0xdd2b63443cb1ea94e7137207645574c03bfdacd2e1b592d43520fa5382db8a51`

UpgradeCap:
`0x672a38ff933be8637b4f5643eca6e2cfbde25c8676e29935ce8a34e3e7bf3d15`

## API

```
create_session<FeeCoin>      contract-derived fee + expected baskets
deposit<T>                   exact expected object
deposit_coin<T>              exact expected coin slot and amount
set_ready
begin_swap                   hot-potato ticket
take_and_deliver<T>
settle
cancel                       OPEN only
approve_cancel               both approvals cancel a LOCKED session
expire                       permissionless after deadline
withdraw<T>                  after cancellation
```

## Tests

```
7 / 7 PASS
```

- object ↔ coin settle with one fee
- token ↔ token block trade
- cooperative cancel on a locked session
- expiry/refund
- wrong coin amount aborts
- fake fee coin and zero-amount coin rejection

## Preview

`?v2=1` creates a v2 room. Default rooms remain on the prior path until the v2
browser E2E is certified.

## Live verification

- production room: create → deposit → settle → complete
- v2 expiry/refund through Recovery
- v2 locked cooperative cancel through Recovery
- v2 post-cancel withdraw
- v2 Prover: fee cap and TTL ceiling
