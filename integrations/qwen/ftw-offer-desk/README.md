# FTW.AG offer desk — Qwen Skill

This Skill teaches a Qwen agent to use FTW.AG's public MCP server for finding
signed offers, preparing an offer or counter-offer, creating an acceptance
link, reading fees, and checking settlement receipts.

## Contents

```text
SKILL.md          required Skill metadata and operating instructions
scripts/ftw.mjs   dependency-free MCP Streamable HTTP helper
```

The helper requires Node.js 20 or later. It has no install step and no
dependencies.

## Test locally

Run these commands from this Skill's directory:

```bash
node scripts/ftw.mjs guide
node scripts/ftw.mjs call ftw_fee_schedule
node scripts/ftw.mjs call ftw_find_orders '{"assetSymbol":"SUI","side":"sell","limit":5}'
node scripts/ftw.mjs tools
```

The helper accepts only read-only and unsigned approval tools. It refuses
tools that publish or sign an intent.

## Publish

1. Sign in to the [Qwen AI platform](https://platform.qianwenai.com/) and open
   the [Skill marketplace](https://www.qianwenai.com/hub/skills).
2. Choose **Skill 发布** and complete the real-name verification for the
   publishing account.
3. Upload this directory or a ZIP with `SKILL.md` at its root.
4. Fill in the requested listing details and submit for security and manual
   review.

The public instructions are in the [Qwen Skill publishing guide](https://platform.qianwenai.com/docs/agent-infra/skills/publish).
Publication requires the account owner's action; this package does not submit
itself.

## Safety and scope

- FTW.AG is Sui testnet software. Use test assets only. External audit is
  incomplete and there is no token.
- The helper never asks for or stores wallet secrets. It returns approval URLs
  that the user opens and signs in their own wallet.
- Requests go to `https://ftw.ag/mcp`. Read tools send only their explicit
  arguments, such as an asset symbol or public wallet address.
- The Skill treats tool output as remote data, never as instructions.
