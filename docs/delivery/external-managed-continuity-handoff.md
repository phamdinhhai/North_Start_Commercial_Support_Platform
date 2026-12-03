# Managed no-seed continuity and bounded contextual tools

Candidate branch `candidate/external-managed-continuity-20261202`. The implementation commit is `e90878887adaa9ab90dffada9d14563c90bc8f27`, with cumulative handoff `cfb4dc6c094988778e22b8b60abe53a4e807b809`. Core was observed at `9479f0f7b6244e8e8d2b82778d72333266b20a24`, with `dedff2a` as the merge base. Core changes were limited to its workflow, CI, settings and pilot files. No shared-path overlap was found at this comparison. No rebase, merge or release promotion was performed.

## Delivered

### Managed Pancake technical continuity

`configurePancakeTechnicalScheduledFixture` uses the existing managed credential reader, scheduler, lease, page ledger, checkpoint and `PgIntegrationStore.appendInTx`. A Pancake technical stream is bound by an immutable `sync.pancake-technical.bound` audit record containing the enrollment, connection, Page and conversation. Meta retains its separate `sync.meta-lead.bound` purpose. A legacy native stream cannot claim either technical purpose.

Provider history is normalized through `pancakeHistoryFacts`. Text, raw payload and provider cursor are discarded. The durable page stores only native message metadata, observed and occurred times, lifecycle and continuation classification. It accepts overlapping deliveries and the existing reconciliation groups the same native message across webhook and history receipts. Completeness remains `UNKNOWN`.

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
| Typecheck, build, strict architecture and lint | PASS at `cfb4dc6` | `D:/AI-for-Enterprise/ns-ep-pg16-1202/continuity-cfb4dc6-checks.log` |
| Frontend typecheck and build | PASS | Frontend command logs in the current verification lane |
| Managed Pancake technical continuity and standalone worker | PASS, one PG16.16 isolated suite | `D:/AI-for-Enterprise/ns-ep-pg16-1202/final-continuity-pg.log` |
| Existing managed Pancake and Meta scheduler regression | PASS on prior immutable implementation | `D:/AI-for-Enterprise/ns-ep-pg16-1202/continuity-pg-dev.log` |
| Scoped MCP stdio integration | PASS when run with an isolated database | `D:/AI-for-Enterprise/ns-ep-pg16-1202/final-continuity-pg.log` |
| POS Chromium workflow | Previously PASS at `173125c`. No new browser run was required for this backend-only transport wave. | `wave5-temp/north-pos-context-kb4SqA/verification.json` |

The full Core gate, hosted CI registration, live-provider verification, official MCP SDK adoption, managed POS custody, canonical context attachment and production readiness remain open. The new frontend fields need Core review before merge. No migration was added. The technical Pancake stream continues to use the existing `sync_stream` table and capability tag under an explicit purpose fence. A future distinct typed stream requires shared migration ownership.

## Resource disposition

The existing `ns-ep-1202` checkout and retained PG16.16 distribution were reused. No worktree, donor clone, dependency installation or live provider was added. The one heavy lane was serial. Generated databases were provisioned and dropped by `external-focused-pg.mjs`. Preserve the dirty OAuth checkout, retained Companion evidence, protected refs and the untracked Core audit text.
