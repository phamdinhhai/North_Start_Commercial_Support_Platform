# Managed no-seed continuity and bounded contextual tools

Candidate branch `candidate/external-managed-continuity-20261202`. `e90878887adaa9ab90dffada9d14563c90bc8f27` introduced the implementation. Its child `cfb4dc6c094988778e22b8b60abe53a4e807b809` is the recorded verification checkpoint. `a69a153933437971819af6c6f8a381ce8b8edb4d` and `d5bcaf1a5a922a462a52f2949da2680f1ebb9a05` are subsequent documentation commits. Both the `product` and `frontend` trees are identical at all four revisions. `d5bcaf1` is the cumulative integration target for the verified runtime. Core was observed at `9479f0f7b6244e8e8d2b82778d72333266b20a24` with merge base `dedff2a51df968e346d3ccb065cc6a94d2937a4b`. The committed path comparison had zero overlap. See the [Core verification lane](external-shared-pg16-verification-lane.md).

## Delivered

### Managed Pancake technical continuity

`configurePancakeTechnicalScheduledFixture` uses the existing managed credential reader, scheduler, lease, page ledger, checkpoint and `PgIntegrationStore.appendInTx`. A Pancake technical stream is bound by an immutable `sync.pancake-technical.bound` audit record containing the enrollment, connection, Page and conversation. Meta retains its separate `sync.meta-lead.bound` purpose. A legacy native stream cannot claim either technical purpose.

Provider history is normalized through `pancakeHistoryFacts`. The technical receipt omits text, raw payload and cursor. The restricted checkpoint and ledger retain scoped simulator continuation for restart. The receipt stores native message metadata, observed and occurred times, lifecycle and continuation classification. The existing reconciliation groups the same native message across overlapping webhook and history receipts. Completeness remains `UNKNOWN`.

The focused PG16.16 scenario verifies managed refresh, two-page continuation, same-scope webhook/history matching, replay, one-client transactions, lease expiry, stale credential rejection, injected rollback, revoked credential, reconnect to a newer credential version, explicit recovery, administrative revoke, exact stream-purpose isolation, zero Lead/Customer/native-intake/Commercial Envelope/Attention/Handoff/WorkItem creation, and standalone worker continuation. The latest successful run is recorded in `D:/AI-for-Enterprise/ns-ep-pg16-1202/continuity-pancake-process.log` with one isolated database dropped by the runner.

### Integration Operations recovery

The existing `sync-health` route now exposes configured cadence, next scheduled time when the backend has a durable cadence, access classification and a `recover` control. Technical observation timestamps use committed technical page rows with positive accepted observations. Credential-related recovery requires an active newer credential with the exact provider permission and bound stream. An administrative revoke remains terminal. Existing OAuth start/complete custody is reused. Old authority is never restored automatically.

The frontend Integrations Workspace presents the new backend fields and recovery/revoke controls. This is a shared UI hotspot and Core should reconcile it before convergence.

### Governed Zalo OA reply simulation

`zalo.oa.message.reply` is a test-catalog-only capability. The adapter binds OA, recipient, inbound message reference, conversation revision, grant version and draft text into an HMAC reference. It constructs the existing donor-derived customer-service request, requires current context, preserves `UNKNOWN` and `SEND_UNRESOLVED`, and accepts an effect only from an independent matching simulator observation. No live Zalo dispatch is enabled.

### Scoped MCP-compatible transport

`scripts/pancake-pos-mcp-stdio.mjs` implements a bounded JSON-RPC stdio subset. It requires test-only loopback configuration and a server-issued Pancake POS enrollment. It supports `initialize`, `notifications/initialized`, `tools/list`, `ping` and one allowlisted `lookup_pancake_pos_order` tool. Shop, order, workspace, connection and credential are process-bound. Tool input contains only capture ID and sequence. The adapter delegates to `POST /v1/hybrid/pancake-pos/order-context`, returns minimized receipt/status data, rejects arbitrary tools, preserves duplicate replay and surfaces revocation. It is MCP-compatible transport behavior without claiming adoption of an official SDK, which is not installed in this checkout.

The real stdio integration test is `src/infra/integration/pancake-pos-mcp.integration.spec.ts`. It verifies initialization, discovery, wrong-tool and wrong-target denial, one provider GET, replay, revocation, one receipt and zero Lead creation.

## Verification

| Scope | Result | Artifact |
| --- | --- | --- |
| Product typecheck, strict architecture, lint and 35 focused tests | PASS at `cfb4dc6` | `D:/AI-for-Enterprise/ns-ep-pg16-1202/continuity-cfb4dc6-checks.log` |
| Product and frontend builds, frontend typecheck and 14 contracts | PASS on the same source tree | Local checkout verification |
| Managed Pancake technical continuity and standalone worker | PASS, one PG16.16 isolated suite | `D:/AI-for-Enterprise/ns-ep-pg16-1202/final-continuity-pg.log` |
| Existing managed Pancake and Meta scheduler regression | PASS on `cfb4dc6` alongside Messenger/Zalo regression | `D:/AI-for-Enterprise/ns-ep-pg16-1202/final-continuity-pg.log` |
| Operator health and checkpoint regression | PASS on `cfb4dc6`, final catalog check reports zero generated databases | `D:/AI-for-Enterprise/ns-ep-pg16-1202/final-continuity-regression.log` |
| Scoped MCP stdio integration | PASS when run with an isolated database | `D:/AI-for-Enterprise/ns-ep-pg16-1202/final-continuity-pg.log` |
| POS Chromium workflow | Previously PASS at `173125c`. No new browser run was required for this backend-only transport wave. | `wave5-temp/north-pos-context-kb4SqA/verification.json` |

Six isolated PostgreSQL 16.16 suites passed 24 tests with zero skips. The full Core gate, live-provider verification, official MCP SDK integration, managed POS custody, canonical context attachment and production readiness remain open. Core already registers the existing managed scheduler, health and checkpoint suites. Core still needs to register `pancake-technical-schedule.integration.spec.ts` and `pancake-pos-mcp.integration.spec.ts`. The standalone Pancake worker rehearsal uses built product output and `NS_EXTERNAL_PANCAKE_PROCESS_VERIFICATION=true`.

The new frontend fields need Core review before merge. Reconnect uses the existing synthetic OAuth API. The new Workspace control handles explicit post-reconnect recovery. Cadence is set by the provisioned worker and rendered separately from retry deadline. Guided reconnect, interactive cadence editing and browser acceptance of these controls remain open. The Zalo simulation runs through the existing governed service in a focused test composition. Managed OA entitlement, normal Core composition and independent live-provider readback remain open.

The existing `sync_stream` table and capability tag remain in use with exact purpose fences. The next schema change should give native message intake, Pancake technical history and Meta form acquisition explicit typed purposes with an active resource binding. Core must agree on ownership and migration numbering before a schema change. No additional authorization is required for the committed synthetic scope. Actual live operation requires a separately authorized provider, account, permissions, retention policy and effect contract.

## Resource disposition

The existing `ns-ep-1202` checkout and retained PG16.16 distribution were reused. No worktree, donor clone, dependency installation or live provider was added. The one heavy lane was serial. Generated databases were provisioned and dropped by `external-focused-pg.mjs`. Preserve the dirty OAuth checkout, retained Companion evidence, protected refs and the untracked Core audit text.

## Interoperability and additional provider work

The official SDK experiment is isolated under `product/scripts/mcp-interop`. It pins `@modelcontextprotocol/sdk@1.32.2` in a separate package and lockfile, retains the upstream MIT notice, passes `npm audit --omit=dev --audit-level=high`, and uses `pos-client.test.mjs` to drive the existing POS stdio server through the official SDK client. The product root package and lockfile remain unchanged. This is a dependency-isolated interoperability result, not adoption of a general tool runtime.

TikTok report reads now validate advertiser currency/timezone context, local-day period, native count and decimal-currency units, and provenance fields while preserving `UNKNOWN` completeness. The focused connector and reader tests pass. Durable recurring TikTok persistence is blocked by the current `sync_stream` provider check and source/credential schema. A migration is required before a third durable stream.

Messenger now exposes a bounded message-context route under the existing signed history enrollment. It filters committed history/webhook deliveries to one native message ID, retains reply-reference context, preserves UNKNOWN delivery state, and refuses foreign or revoked enrollments. The normal governed reply composition remains Core-owned.

Core has local uncommitted changes in `frontend/src/modules/integrations/IntegrationsPage.tsx`. External did not edit that worktree or the shared UI again. The current path comparison has zero committed overlap and one local UI hotspot for controlled convergence.
