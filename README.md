# FTW.AG — peer-to-peer settlement on Sui testnet

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-ftw-ag-fair-trade-window-public-a8e03dea/badge.svg)](https://www.tensorblock.co/mcp/servers/github-ftw-ag-fair-trade-window-public-a8e03dea)

FTW is a non-custodial venue for atomic, wallet-owned settlement of unique
assets on Sui testnet.

This repository contains the source for the live testnet venue:

```text
app/            Vite + React trading interface, room server and APIs
settlement-v2/  current live settlement contracts
docs/           local setup and the live fee policy
```

**[Open the testnet →](https://ftw.ag)** · [Docs →](https://ftw.ag/docs) ·
[White paper →](https://ftw.ag/docs/ftw-protocol-white-paper-v0.6.pdf) ·
[Agents →](https://ftw.ag/agents) ·
[GitHub →](https://github.com/ftw-ag) · [X →](https://x.com/fairtradewindow) ·
[Telegram: @ftw_ag](https://t.me/ftw_ag) ·
[Self-host guide](docs/self-host.md) · [Contribute](CONTRIBUTING.md)

**First time here? [Start with the one-page testnet quickstart →](QUICKSTART.md)**
— [printable PDF](QUICKSTART.pdf)

## Try the testnet

1. Open [ftw.ag](https://ftw.ag) on Sui testnet.
2. Connect a Sui wallet and accept the one-time room sign-in.
3. Create or join a room, publish an offer, and test the trade flow with
   testnet SUI and testnet USDC.
4. Tell us what worked and what broke by
   [opening an issue](https://github.com/ftw-ag/fair-trade-window-public/issues).

FTW is testnet software. Use only testnet assets: do not send real funds. The
contracts do not yet have a completed external audit. Current settlement-v2
authority uses a 2-of-3 multisig, and two legacy capabilities were revoked on
2026-12-24. See [Security and status](#security-and-status).

## Agents and machine-readable discovery

The hosted FTW testnet exposes an MCP server for agents alongside the human app:

- **MCP (streamable HTTP):** [https://ftw.ag/mcp](https://ftw.ag/mcp)
- **Agent card:** [https://ftw.ag/.well-known/ftw-agent.json](https://ftw.ag/.well-known/ftw-agent.json)
- **Integration guide:** [https://ftw.ag/agents.md](https://ftw.ag/agents.md)
- **llms.txt:** [https://ftw.ag/llms.txt](https://ftw.ag/llms.txt)
- **Operator console:** [https://ftw.ag/agents](https://ftw.ag/agents)

Install the FTW.AG agent extension in Qwen Code or Gemini CLI:

```bash
qwen extensions install ftw-ag/ftw-offer-desk
```

Install it in Claude Code or Codex from the public marketplaces:

```bash
claude plugin marketplace add https://ftw.ag/.well-known/claude-marketplace.json
claude plugin install ftw-offer-desk@ftw-ag

codex plugin marketplace add ftw-ag/ftw-offer-desk
codex plugin add ftw-offer-desk@ftw-ag
```

For DeepSeek Harness, add the FTW plugin index in **Plugins > Discover >
Index sources**: [https://ftw.ag/.well-known/dsh-plugin-index.json](https://ftw.ag/.well-known/dsh-plugin-index.json).

Start with `ftw_offer_guide`. Read and plan tools are public; state changes
require a wallet signature. The MCP server returns unsigned plans and approval
links, and never holds keys or signs for a user. Call `tools/list` for the live
tool inventory.

## Run it locally

```bash
npm --prefix app ci
npm --prefix app run build
```

The local setup and configuration variables are in
[docs/self-host.md](docs/self-host.md). The app can generate a local test
wallet; never put a wallet secret in a `VITE_*` variable.

## Fees

The live FTW.AG V2 testnet deployment charges the maker a settlement fee:

```text
0.25 USDC + 10 bps × max(0, cash leg − 500 USDC)
```

The minimum is 0.25 USDC, there is no per-item fee, and the cap is 2,000,000
USDC. The canonical schedule is in [docs/fee-minimums.md](docs/fee-minimums.md).

Open-source forks are independent deployments and may set their own fee
policy. The fee is a rule of the hosted FTW.AG deployment, not a requirement of
the MIT-licensed code.

## Security and status

The public code is available for review, but this is not a claim of a completed
audit or production readiness. The current public status is:

```text
network          Sui testnet
external audit   not complete
admin custody    2-of-3 multisig on settlement-v2; legacy caps revoked 2026-12-24
token            none
```

Read [SECURITY.md](SECURITY.md) for responsible disclosure.

Each public release includes [SHA256SUMS](SHA256SUMS) for the files in that
release.

## Contact

Questions, partnerships and press: [hello@ftw.ag](mailto:hello@ftw.ag).
Official links: [GitHub](https://github.com/ftw-ag) ·
[X](https://x.com/fairtradewindow) · [Telegram: @ftw_ag](https://t.me/ftw_ag).

For security reports, use GitHub's private vulnerability reporting form or
email [hello@ftw.ag](mailto:hello@ftw.ag) — please do not open a public issue.

## License

The source code is licensed under the MIT License. See [LICENSE](LICENSE).
Use of the FTW.AG name, logo, or other brand identifiers is not granted by the
code license.
