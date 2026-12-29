# FTW.AG offer desk for DeepSeek Harness

This configuration-only DSH bundle connects the agent to FTW.AG's public MCP
server at `https://ftw.ag/mcp`. It is the DeepSeek Harness install path for
FTW.AG's offers, order books, fee schedule, and settlement receipts.

## Install

In DeepSeek Harness:

1. Open **Plugins > Add plugin**.
2. Choose this local directory:
   `integrations/deepseek-harness/ftw-mcp`.
3. Enable **FTW.AG offer desk**.
4. Start a new session and ask: “Use FTW to find offers selling SUI.”

The node has no build step and no package dependencies. It uses the
`@deepseek-ai/dsh-mcp-client` plugin already shipped with DSH.

## What it adds

The bundle sets `serverName: ftw`, so the server's tools are namespaced as
`mcp__ftw__ftw_*`. Its MCP tool list is the live inventory. Start with
`ftw_offer_guide`; use `ftw_find_orders` to browse offers and
`ftw_intent_prepare` to create a wallet approval link.

The bundle sets `toolLoading: on-demand` because the server advertises 33
tools. The agent sees the FTW tool catalogue and loads the tools it needs
through DSH's normal `mcp__ftw__load_tools` path.

## Data, safety, and scope

- Requests go to `https://ftw.ag/mcp`. Read tools take only their explicit
  arguments; some take a public Sui wallet address. Do not put secrets or
  private keys in tool arguments.
- The MCP server never holds a wallet key. Any state change is signed by the
  user through a browser approval URL.
- FTW.AG is Sui testnet software with test assets. External audit is
  incomplete and there is no token.
- Turning the plugin off removes the FTW tools; it stops new agent requests to
  the server.
- The upstream server's instructions are injected by DSH as literal text and
  its tool output is remote data. Review tool results before acting on them.

## Package details

```text
package.json       DSH bundle manifest and metadata
cordis.patch.yml   inserts @deepseek-ai/dsh-mcp-client with the FTW endpoint
locale/*.json      plugin-manager title and description
icon.png           FTW.AG brand mark
README.md          this guide
```

The bundle was authored for DSH `0.4.0-rc.1` and declares
`engines.dsh: ^0.4.0-rc.1`. It is not installed in a profile or submitted to a
plugin marketplace by this package.

## Verify

From the repository root:

```bash
npm run test:integrations
npm pack --dry-run --ignore-scripts ./integrations/deepseek-harness/ftw-mcp
```

From the `integrations` directory, if the root manifest is not present:

```bash
npm test
npm pack --dry-run --ignore-scripts ./deepseek-harness/ftw-mcp
```

The test checks the manifest, locale metadata, icon, endpoint configuration,
and the read-only MCP helper. Marketplace acceptance and installed appearance
are not claimed until a DSH profile and the marketplace confirm them.
