# Shared deployment registries

`settlement-v2.json` is the single source of truth for the live settlement-v2
package IDs. The browser SDK, receipt lookup, session history, proof lookup,
room server, agent API, and v5 indexer all read this file.

- `current`: implementation package used for new calls.
- `typeOrigin`: original package that owns the `session` types and events (Sui
  preserves the defining package across upgrades).
- `legacy`: all other trusted settlement-v2 package versions kept for reading
  old sessions and receipts.

When a new v2 implementation is published, update `current` here. Add the old
one to `legacy` if it should remain readable.
