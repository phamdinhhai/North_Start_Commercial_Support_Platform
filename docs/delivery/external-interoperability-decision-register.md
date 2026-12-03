# External interoperability and expansion decisions

Status recorded on the External branch `candidate/external-interoperability-20261203`.

| Work package | Status | Evidence or blocker | Next owner |
| --- | --- | --- | --- |
| Shared PG16 lane | READY_FOR_CORE_HANDOFF | `docs/delivery/external-shared-pg16-verification-lane.md`. Cluster stopped, loopback-only startup, isolated runner and teardown contract. | Core lane owner |
| Managed POS custody | BLOCKED_BY_SCHEMA_AUTHORITY | Migration 018 source connections and migration 029 custody restrict provider identities to Pancake Conversations and Meta Page. POS uses a provider API key and needs an additive provider/route and credential class with rotate/CAS/reconnect semantics. | Core + Owner |
| Official MCP SDK | DEFERRED_BY_DEPENDENCY_REVIEW | No SDK or lock entry exists. Research pin `919bb8ea88b6e10e72c2f8b6218fad4cfdc40b2c` is reference-only with unverified license. Current npm metadata for `@modelcontextprotocol/sdk@1.32.2` reports MIT, gitHead `3b73021a0a2272c0c04c3917bcdb03398b3ec63f`, integrity `sha512-SWsVtH/0vULSQStoZ6xxH2K09Li8fXYTMC64ZeogCdpZ3XSi1eCPOByV1OpuJxuI3OcmHhosDWYyii07tpPsLw==`, and a material dependency closure. | Owner + Core dependency review |
| MCP-compatible POS tool | COMPLETED_SYNTHETIC | Existing bounded stdio transport and independent client test remain the regression baseline. No arbitrary tool catalog or provider client was added. | External |
| Third durable acquisition stream | BLOCKED_BY_TYPED_STREAM_SCHEMA | Current `sync_stream` provider check and source FK admit only Pancake and Meta. TikTok and Google connectors have scoped period/report contracts, but disguising them under a legacy producer tag would invalidate authority and completeness. | Core migration owner + External adapter owner |
| Messenger interaction depth | ELIGIBLE_NEXT | Existing Meta SDK and Chatwoot-derived inbound/history foundations are present. Individual message lookup and governed reply simulation need a provider-specific action/readback contract. | External + Core governed composition |
| Zalo OA managed entitlement | ELIGIBLE_AFTER_CUSTODY | Synthetic governed reply ports exist. Managed OA credential and entitlement are not represented by the current custody provider set. | External + Core migration owner |
| Embedded commerce | RESEARCH_BOUNDARY | Existing POS read and MCP-compatible tool provide context. One official embedded App needs provider contract and authorization evidence before implementation. | External |

## Mandatory Owner decisions

1. Approve or reject additive `pancake-pos` source and credential types. The design must distinguish API-key custody from OAuth refresh and must preserve version fencing.
2. Approve or reject a typed stream-purpose migration covering native intake, Pancake technical history, Meta form acquisition and the next provider stream.
3. Approve or defer the official MCP SDK dependency. Adoption requires exact npm tarball, MIT notice, lockfile change, dependency audit and retention of the current stdio regression.
4. Name the Core owner and execution window for the shared PG16 lane.
5. Approve the candidate provider and fields for a future read-only pilot.

These decisions affect schema authority, custody, migrations, CI and release gates. No live provider access or consequential operation is enabled by this register.

## Current technical expansion record

TikTok now has executable advertiser-context, local-day, currency, unit and provenance normalization in `TikTokMarketingConnector` and `ConfiguredHybridFixtureReader`. Durable recurring persistence remains blocked until Core owns a typed provider stream migration. The official MCP interoperability slice is isolated under `product/scripts/mcp-interop`, uses `@modelcontextprotocol/sdk@1.32.2`, npm integrity `sha512-SWsVtH/0vULSQStoZ6xxH2K09Li8fXYTMC64ZeogCdpZ3XSi1eCPOByV1OpuJxuI3OcmHhosDWYyii07tpPsLw==`, retains the MIT notice and has an independent client test. The product root lockfile and application runtime remain unchanged.
