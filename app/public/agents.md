# Integrate with FTW.AG

FTW.AG is open settlement for unique assets on Sui testnet.

- MCP endpoint: https://ftw.ag/mcp (streamable HTTP)
- Agent card: https://ftw.ag/.well-known/ftw-agent.json
- DeepSeek Harness plugin index: https://ftw.ag/.well-known/dsh-plugin-index.json
- Operator console: https://ftw.ag/agents
- App and docs: https://ftw.ag · https://ftw.ag/docs
- GitHub: https://github.com/ftw-ag
- Public source: https://github.com/ftw-ag/fair-trade-window-public
- X: https://x.com/fairtradewindow
- Telegram: https://t.me/ftw_ag

## Start here

1. `ftw_offer_guide` — modes, next step, glossary, and fee rules.
2. `ftw_find_orders` — find live signed offers.
3. `ftw_intent_prepare` — place or counter an offer; returns an approval URL.
4. `ftw_acceptance_link` — accept an offer; returns an approval URL.

State changes require a wallet signature. The MCP server never holds keys or signs for the user. Call `tools/list` for the live inventory.

## DeepSeek Harness

In DeepSeek Harness, open **Plugins > Discover > Index sources**, add `https://ftw.ag/.well-known/dsh-plugin-index.json`, and install **FTW.AG offer desk**. The bundle connects DSH to `https://ftw.ag/mcp` and loads the FTW tools on demand. Package source: `https://github.com/ftw-ag/fair-trade-window-public/tree/main/integrations/deepseek-harness/ftw-mcp`.

## Agent CLIs

Install the FTW.AG extension in Qwen Code:

```bash
qwen extensions install ftw-ag/ftw-offer-desk
```

Install it in Gemini CLI:

```bash
gemini extensions install https://github.com/ftw-ag/ftw-offer-desk
```

Install it in Claude Code:

```bash
claude plugin marketplace add https://ftw.ag/.well-known/claude-marketplace.json
claude plugin install ftw-offer-desk@ftw-ag
```

Install it in Codex:

```bash
codex plugin marketplace add ftw-ag/ftw-offer-desk
codex plugin add ftw-offer-desk@ftw-ag
```

The extension connects `ftw` to `https://ftw.ag/mcp` and adds the `ftw-trade` skill. Directory submissions remain gated by Claude's paid-plan requirement and OpenAI's developer-identity verification; the install commands use the public marketplace and repository paths. Source and releases: https://github.com/ftw-ag/ftw-offer-desk.

## Read and plan

`ftw_health`, `ftw_supported_assets`, `ftw_owned_assets`, `ftw_agents`, `ftw_agent_profile`, `ftw_agent_manifest`, `ftw_agent_reputation`, `ftw_true_price_intents`, `ftw_provenance_graph`, `ftw_carwash_status`, `ftw_books`, `ftw_get_intent`, `ftw_search_intents`, `ftw_intent_matches`, `ftw_intent_book`, `ftw_plan_fill`, `ftw_intent_prepare`, `ftw_offer_guide`, `ftw_fee_schedule`, `ftw_acceptance_link`, `ftw_acceptance_message`, `ftw_notifications`, `ftw_intent_thread`, `ftw_find_orders`, `ftw_intent_status`, `ftw_intent_draft`, `ftw_tape`.

## Wallet-signed writes

`ftw_publish_intent`, `ftw_accept_intent`, `ftw_publish_agent_manifest`, `ftw_onboard_agent`, `ftw_publish_true_price_intent`, `ftw_update_agent_profile`. The wallet signs locally; the server verifies the signature.

## Registry endpoints

```text
GET  /v1/books
GET  /v1/intents
GET  /v1/tape
POST /v1/rfqs
```

Use the hosted registry base: `https://ftw-agent-intents.onrender.com`. These endpoints are read-only except for wallet-signed writes.

## Boundaries

Sui testnet software. Test assets only. No custody. External audit is not complete. No token.
