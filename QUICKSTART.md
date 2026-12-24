# FTW.AG Testnet Quickstart

**Sui testnet · pre-audit software · test assets only**

FTW.AG is a non-custodial venue for atomic, wallet-owned settlement of unique
assets. This quickstart gets you from an empty wallet to a completed testnet
trade.

## 1. Get testnet funds

Switch your Sui wallet to **Sui Testnet**, copy its address, then:

- **SUI:** open <https://faucet.sui.io/?network=testnet>, paste your address and
  request test SUI.
- **USDC:** open <https://faucet.circle.com/>, select **Sui Testnet → USDC**,
  paste the same address and request test USDC.

If your wallet does not show USDC, import this coin type:

```text
0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC
```

Faucets are third-party services and may rate-limit requests. Use a fresh
testnet wallet — never a mainnet wallet or a wallet holding real assets.

## 2. Try the testnet

1. Open <https://ftw.ag> with your wallet on Sui Testnet.
2. Connect your wallet and sign the room login once. The session lasts seven days.
3. Choose **Create trade** or join a room link. Use two wallets for a self-test.
4. Publish an offer and follow the room prompts to deposit. When both sides are
   ready, sign settlement.
5. Open the receipt and verify the transaction in a Sui testnet explorer.

Live app: <https://ftw.ag> · Docs: <https://ftw.ag/docs>

## 3. Testnet addresses

```text
Sui network                    testnet
Settlement v2 call package     0x39446d71ea909bc947914e2154b9a229468232f0c87181f5890a60583aee6f32
Settlement type/event origin   0x8bc89a9e2ed08abeda4b7c0dac2b43390f34f583ee84a30f0b3193fa16eace09
ProtocolConfig object          0x1ea5aa7287955ccf8a6fbcb37a1cd2cb955ee14af1c1dd7db233206be822f495
FeePolicy object               0xfef9a0ec19df5817908f0e5ecd53832db7eeced876d50c5eb149dd98511b6712
USDC coin type                 0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC
```

The current settlement-v2 package is the call target for new trades. The
type/event origin is the package that originally defined the session types.
See the [settlement registry](app/shared/settlement-v2.json) and
[fee policy](docs/fee-minimums.md).

**Fees:** the maker pays 0.25 USDC minimum plus 10 bps of the cash leg above
500 USDC; no per-item fee; maximum 2,000,000 USDC. Pure barter pays the 0.25
USDC minimum.

## 4. Run it yourself

```bash
git clone https://github.com/ftw-ag/fair-trade-window-public.git
cd fair-trade-window-public
npm --prefix app ci
npm --prefix app run build
```

See [docs/self-host.md](docs/self-host.md) for the local setup.

## 5. Known limitations

- Sui testnet only. Testnet assets have no value and the network can reset.
- Independent security audit is not complete. Current settlement-v2 authority
  uses a 2-of-3 multisig, and two legacy capabilities were revoked on
  2026-12-24. The external audit remains a launch gate.
- Testnet software can change or break without notice. Do not use real funds,
  real-world asset records or production credentials.
- No token, no buyback, no staking, no yield and no price promise. No custody
  and no legal title. This is not an ATS, broker-dealer or legal registry.
- Circle’s USDC faucet is third-party and separately rate-limited.

## 6. Stay safe

**The FTW.AG team will never DM you first.** We will never ask for your seed
phrase, private key, wallet signature approval or wallet access. Treat
unexpected DMs claiming to be FTW.AG support, a moderator or an airdrop as a
scam. Verify links through <https://ftw.ag> and
<https://github.com/ftw-ag/fair-trade-window-public>.

Report bugs in [GitHub issues](https://github.com/ftw-ag/fair-trade-window-public/issues).
Report security vulnerabilities privately via [SECURITY.md](SECURITY.md) or
<mailto:hello@ftw.ag>. Contact: [hello@ftw.ag](mailto:hello@ftw.ag).
