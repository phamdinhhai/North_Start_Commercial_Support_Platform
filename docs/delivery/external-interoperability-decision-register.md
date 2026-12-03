# External interoperability and expansion decisions

Status recorded on the External branch `candidate/external-interoperability-20261203`.

| Work package | Status | Evidence or blocker | Next owner |
| --- | --- | --- | --- |
| Shared PG16 lane | READY_FOR_CORE_HANDOFF | `docs/delivery/external-shared-pg16-verification-lane.md`. Cluster stopped, loopback-only startup, isolated runner and teardown contract. | Core lane owner |
| Managed POS custody | BLOCKED_BY_SCHEMA_AUTHORITY | Migration 018 source connections and migration 029 custody restrict provider identities to Pancake Conversations and Meta Page. POS uses a provider API key and needs an additive provider/route and credential class with rotate/CAS/reconnect semantics. | Core + Owner |
| Official MCP SDK | VERIFIED_TEST_CLIENT | `@modelcontextprotocol/sdk@1.32.2`, MIT, upstream Git `3b73021a0a2272c0c04c3917bcdb03398b3ec63f`. The isolated official client passed real stdio testing with a loopback stub. The product server still uses its bounded transport. | External interop, Core CI review |
| MCP-compatible POS tool | COMPLETED_SYNTHETIC | Existing bounded stdio transport and independent client test remain the regression baseline. No arbitrary tool catalog or provider client was added. | External |
| Third durable acquisition stream | BLOCKED_BY_TYPED_STREAM_SCHEMA | Current `sync_stream` provider check and source FK admit only Pancake and Meta. TikTok and Google connectors have scoped period/report contracts, but disguising them under a legacy producer tag would invalidate authority and completeness. | Core migration owner + External adapter owner |
| Messenger interaction depth | VERIFIED_SYNTHETIC_CONTEXT | Exact message context lookup over committed history and webhook receipts passed Nest/PG16.16. Provider-object retrieval, durable backfill and governed reply need their own contract. | External + Core governed composition |
| Zalo OA managed entitlement | ELIGIBLE_AFTER_CUSTODY | Synthetic governed reply ports exist. Managed OA credential and entitlement are not represented by the current custody provider set. | External + Core migration owner |
| Embedded commerce | RESEARCH_BOUNDARY | Existing POS read and MCP-compatible tool provide context. One official embedded App needs provider contract and authorization evidence before implementation. | External |

## Mandatory Owner decisions

1. Approve or reject additive `pancake-pos` source and credential types. The design must distinguish API-key custody from OAuth refresh and must preserve version fencing.
2. Approve or reject a typed stream-purpose migration covering native intake, Pancake technical history, Meta form acquisition and the next provider stream.
3. Review whether to include the isolated SDK client in hosted CI. A shared product dependency would require separate review.
4. Name the Core owner and execution window for the shared PG16 lane.
5. Approve the candidate provider and fields for a future read-only pilot.

These decisions affect schema authority, custody, migrations, CI and release gates. No live provider access or consequential operation is enabled by this register.

## Current technical expansion record

TikTok now has executable advertiser-context, local-day, currency, unit and provenance normalization in `TikTokMarketingConnector` and `ConfiguredHybridFixtureReader`. Durable recurring persistence remains blocked until Core owns a typed provider stream migration. The official MCP interoperability slice is isolated under `product/scripts/mcp-interop`, uses `@modelcontextprotocol/sdk@1.32.2`, npm integrity `sha512-SWsVtH/0vULSQStoZ6xxH2K09Li8fXYTMC64ZeogCdpZ3XSi1eCPOByV1OpuJxuI3OcmHhosDWYyii07tpPsLw==`, retains the MIT notice and has an independent client test. The product root lockfile and application runtime remain unchanged.
