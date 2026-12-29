# FTW.AG agent integrations

These packages turn the FTW.AG MCP server into installable distribution for agent
platforms. Both use the public production endpoint:

```text
https://ftw.ag/mcp
```

## Packages

- [Qwen Skill: FTW.AG offer desk](qwen/ftw-offer-desk/) — a `SKILL.md` and a
  dependency-free Node.js helper for reading offers and preparing unsigned
  wallet approvals. Ready to upload to the Qwen Skill marketplace.
- [DeepSeek Harness MCP bundle](deepseek-harness/ftw-mcp/) — a
  configuration-only DSH bundle that connects the agent to FTW.AG as
  `mcp__ftw__*`. Ready to install locally with **Plugins > Add plugin**.

## Status

| Package | Built and tested | Submitted or published |
| --- | --- | --- |
| Qwen Skill | yes | no — needs the Qwen account and real-name verification |
| DeepSeek Harness bundle | yes, including a throwaway-profile install | no — not installed in the active profile or listed in an index |

Neither package has been published. No marketplace acceptance or traffic is
claimed.

DSH can read user-configured plugin indexes through **Plugins > Discover**, but
no index source is configured by default. An FTW-owned index hosted on
`ftw.ag` is the next DeepSeek distribution step after the public package source
is available. It is not built or published yet.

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
locales, icon, and endpoint configuration. They use only Node.js built-ins.

Live smoke checks for the Qwen helper:

```bash
node integrations/qwen/ftw-offer-desk/scripts/ftw.mjs guide
node integrations/qwen/ftw-offer-desk/scripts/ftw.mjs call ftw_find_orders '{"assetSymbol":"SUI","side":"sell","limit":5}'
```

## Product boundaries

FTW.AG is Sui testnet software. Use test assets only. The external audit is not
complete and there is no token. The packages never hold wallet keys. Any wallet
write is approved and signed by the user in their browser.
