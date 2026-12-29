# FTW.AG agent integrations

These packages and the companion agent extension turn the FTW.AG MCP server into
installable distribution for agent platforms. All use the public production
endpoint:

```text
https://ftw.ag/mcp
```

## Packages

- [Qwen Skill: FTW.AG offer desk](qwen/ftw-offer-desk/) — a `SKILL.md` and a
  dependency-free Node.js helper for reading offers and preparing unsigned
  wallet approvals. Ready to upload to the Qwen Skill marketplace.
- [Agent extension for Qwen Code, Gemini CLI, Claude Code, and ChatGPT/Codex](https://github.com/ftw-ag/ftw-offer-desk)
  — a separate public repository with native manifests, a remote MCP server, a
  trading skill, and context for the CLI clients.
- [DeepSeek Harness MCP bundle](deepseek-harness/ftw-mcp/) — a
  configuration-only DSH bundle that connects the agent to FTW.AG as
  `mcp__ftw__*`.

## Status

| Package | Built and tested | Submitted or published |
| --- | --- | --- |
| Qwen Skill | yes | not submitted — needs an eligible Qwen account and real-name verification |
| Agent extension | yes at `v0.2.1` — connected in Qwen Code 0.34.0, Gemini CLI 0.74.1, and Claude Code 2.1.358; Codex plugin installed and enabled | published at [ftw-ag/ftw-offer-desk](https://github.com/ftw-ag/ftw-offer-desk) with release `v0.2.1`; Gemini gallery auto-index pending; Claude paid-plan and OpenAI identity-verification gates |
| DeepSeek Harness bundle | yes, installed in the active profile | public source; [Discover index live](https://ftw.ag/.well-known/dsh-plugin-index.json); [awesome-dsh-plugin PR #27938](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/27938) open |

No marketplace acceptance or traffic is claimed. The Qwen Skill marketplace was
not submitted because the publishing account could not sign in during this
session. Qwen Code users can install the public extension instead:

```bash
qwen extensions install ftw-ag/ftw-offer-desk
```

Claude Code and Codex can install through the public marketplaces now:

```bash
claude plugin marketplace add https://ftw.ag/.well-known/claude-marketplace.json
claude plugin install ftw-offer-desk@ftw-ag

codex plugin marketplace add ftw-ag/ftw-offer-desk
codex plugin add ftw-offer-desk@ftw-ag
```

The official Anthropic and OpenAI directories are not live. Both portals were
reached after sign-in, but Anthropic blocked the Claude submission because the
account was on its Free plan, and OpenAI blocked upload until developer identity
verification is completed. No plan was purchased, no identity verification was
completed, and neither directory submission was filed. The public marketplace
install paths above work now.

DSH reads the FTW plugin index through **Plugins > Discover > Index sources**:

```text
https://ftw.ag/.well-known/dsh-plugin-index.json
```

The index is published and pinned to the public plugin commit. The bundle is
installed in the active DSH profile.

## Validate

From the repository root:

```bash
npm run test:integrations
```

From this directory, without relying on the root manifest:

```bash
npm test
```

The tests exercise the Qwen helper's MCP handshake, JSON and SSE responses,
tool allowlist, and error handling, and validate the DSH bundle manifest,
locales, icon, endpoint configuration, and hosted Claude marketplace manifest.
They use only Node.js built-ins.

Live smoke checks for the Qwen helper:

```bash
node integrations/qwen/ftw-offer-desk/scripts/ftw.mjs guide
node integrations/qwen/ftw-offer-desk/scripts/ftw.mjs call ftw_find_orders '{"assetSymbol":"SUI","side":"sell","limit":5}'
```

## Product boundaries

FTW.AG is Sui testnet software. Use test assets only. The external audit is not
complete and there is no token. The packages never hold wallet keys. Any wallet
write is approved and signed by the user in their browser.
