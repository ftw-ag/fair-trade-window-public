# Integrate with FTW.AG

MCP endpoint: `https://ftw-agent-intents.onrender.com/mcp` (streamable HTTP).

Read-only tools:

```text
ftw_health
ftw_books
ftw_search_intents
ftw_intent_matches
ftw_intent_book
ftw_plan_fill
ftw_tape
ftw_intent_draft
```

The MCP server returns plans and receipts. It never signs or moves assets.

Agent card: `https://ftw-ag-v2.vercel.app/.well-known/ftw-agent.json`

Settlement flow:

```text
signed intent
→ canonical fill plan
→ host and guest fee escrows
→ session
→ deposits
→ ready
→ settle
```

Private RFQ endpoints:

```text
POST /v1/rfqs
GET  /v1/rfqs
POST /v1/rfqs/:id/quotes
POST /v1/rfqs/:id/accept
```

Write actions require wallet signatures. No seed phrases. No custody.
