# North Start Unified Runtime Closure — Authoritative Checkpoint

- **Date:** 2026-12-18 ICT (Updated post-Executable Parity & Bounded Live Qualification Order §1–§9)
- **Single-Owner Integration & Execution Owner:** Antigravity (Codex retired as an independent agent per Owner Directive)
- **Canonical Workspace:** `D:/AI-for-Enterprise/ns-unified-runtime-closure`
- **Single Active Integration Branch:** `candidate/unified-runtime-closure`
- **Verified Executable Candidate SHA:** `130dda96a33e2ee987d82c86eec9d52a1ceefa01` (prior milestones: `028e0d8c108c8553e5c0c949252acfd503a3b695`, `198f54188ec57558a48dc555788c152e7b4200ff`)
- **Hosted CI Run (Executable SHA `130dda96`):** [`50327051306`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50327051306) — **4/4 `SUCCESS`** on Attempt 1 (`product` 9m28s incl. **101/101 registered PG16 suites** & coverage ≥80%, `Browser operator workflow` 11m19s, `Focused J02 and typed Ads PostgreSQL acceptance`, `React frontend build and contract` 47s)
- **Clean-Tree Composed Multi-Viewport Chromium + PG16 Acceptance (`130dda96`):** **PASS** (`workingTreeDirty: false`, matching frontend & backend `buildSha: 130dda96a33e2ee987d82c86eec9d52a1ceefa01`, `pageErrors: []`, viewports `1920x1080`, `1440x900`, `1280x720`, `390x844`; artifact dir `D:/ns-archives/composed-acceptance-130dda96`)
- **Protected Commercial Stable Runtime:** `http://127.0.0.1:3000` (`b426fba`, migration `070`) — untouched
- **Protected AI Lab Runtime:** `http://localhost:3100` — untouched (`LAB_HOST_REQUIRED` guard intact)
- **Protected Operational Database:** `127.0.0.1:55460/north_start_op` — untouched (read-only)
- **Security Incident:** `CRED-2026-12-17-MCP-01` remains **OPEN (`OWNER_REVOCATION_PENDING`)**

---

## 1. Housekeeping, Archival Safety & CI Reliability (§1)

- **Git Consolidation Anchor:** Remote branches reduced `42 -> 10`; pre-cleanup archival bundle verified at `D:/ns-archives/north-start-pre-cleanup-2026-12-18.bundle` (`83,755,388` bytes, `713` refs, SHA-256 `6C25785746426CC54D488413EC77BD220C6FF224184903F8A3B2B3B424698537`, `git bundle verify` + mirror restore PASS).
- **Dirty Worktree Rescue Audit v2 — NUL-Delimited (`product/scripts/audit-dirty-worktrees-nul.mjs`, `dirty-worktree-housekeeping-manifest.json/.md`):** Replaced newline-trimmed porcelain parsing with exact NUL-delimited `git status --porcelain=v1 -z -uall` (zero leading-character path truncation). Audited 38 non-active/non-operational worktrees with pre-export secret scanning, staged/unstaged `.patch` diffs + exact untracked file copies + verified non-zero SHA-256 checksums under `D:/ns-archives/dirty-worktree-rescue-2026-12-18-v2/`: `32 UNIQUE_RECOVERABLE`, `2 HOLD_SENSITIVE_MANUAL_REVIEW` (untouched; zero secrets archived), `1 GENERATED_ONLY`, `1 CLEAN`, `2 ERROR` (missing/corrupt paths); zero worktrees deleted.
- **CI Migration Timeout Residual Closed:** Added justified `15_000`ms test timeout to `product/src/infra/postgres/migration-005.integration.spec.ts` (136-DDL rollback/reapply suite passed on Attempt 1 in CI `50311478511`).

---

## 2. Truthful Stream Evidence Inventory & Native Data Parity (§2–§6)

- **Truthful Inventory Rebaseline (`docs/reports/adaptive-acquisition-2026-12-18/full-stream-and-field-inventory.json`, `01-FULL-STREAM-AND-FIELD-INVENTORY.md`, `per-stream-route-comparison-matrix.json`):**
  - Updated workspace/branch identity to `D:/AI-for-Enterprise/ns-unified-runtime-closure` / `candidate/unified-runtime-closure` and replaced generic fixture paths with exact pinned endpoints.
  - **Counts (Honest, Non-Inflated):** **`24/30`** implemented & offline contract verified, **`22/30`** PG16 verified (adding `meta_ads.adsets`, `meta_ads.ads`, `tiktok_ads.adgroups`, `tiktok_ads.ads` via resumable multi-page dispatcher parity on PG16), **`8/30`** composed offline verified, **`0/30`** live verified (`OD-04` HOLD). The 270 matrix cells in `per-stream-route-comparison-matrix.json` are explicitly labeled as route comparisons only (not qualification counts).
  - **Separate Avatar Enrichment Tracks:** **`2/2`** (`enrichment.pancake.page_avatar`, `enrichment.pancake.customer_avatar`) implemented & composed offline verified (`0/2` live) via `pancake-avatar-media.service.ts` (`reference_only` default, allowlisted CDN 301 check, token redaction).
- **§1–§3 Pancake Executable Parity (Spec-Faithful `current_count`, Immutable Grant Scope, Multi-Page `page_customers`, Full `MessagesResponse` Context & Zero-Message Threads):**
  - `pancake-resumable-history.ts` + `.helpers.ts` + `adaptive-grant-scope.ts` + `pancake-durable-history.service.ts` + `adaptive-connector-dispatcher.service.ts`: separated `activeHistoryIndexCursor` from `activeMessageScannedCount`, supported `offset_from_newest`, `backward_index_from_total`, and fail-safe `uncalibrated_single_page` (`PARTIAL_UNCALIBRATED` on >30-msg threads until live-calibrated); repeated page / missing active anchor / response scope mismatch NEVER silently complete (`PARTIAL_GAP_UNRESOLVED`); `latestActivityAt` computed as max verified `occurredAt`.
  - Server-side persisted `adaptive_acquisition_grant` loaded via `getGrant`, deriving exact ICT (`UTC+07:00`) half-open UTC `[grantStartUtc, grantEndExclusiveUtc)` + `sinceSec`/`untilSec` + Packet 1 caps (`<=25` convs, `<=300` msgs, conservative `<=4 calls/sec/page`); rejects caller date/cap widening fail-closed (`403 GRANT_DATE_WINDOW_EXCEEDED` / `GRANT_SCOPE_WIDENING_DENIED`); discards boundary overfetch before persistence.
  - Fixed off-by-one continuation in `fetchPancakeCustomerDirectory` (`nextPageNumber: exhausted ? null : pageNumber`) and wired it directly into `AdaptiveConnectorDispatcherService.buildPancakeSource` using grant `sinceSec`/`untilSec`; wired `mapPancakeMessagesResponseContext` directly into `PancakeDurableHistoryService` with grant-gated PII (`aiTrainingAuthorized: false`) and zero-message threads persisted as `conversation_only` (`0` Leads).
  - Verified on PG16: `pancake-executable-parity.integration.spec.ts` (**3/3 PASS**, 101st CI-registered suite), `pancake-native-history-and-context.spec.ts` (**5/5 PASS**), `pancake-native-p02-closure.spec.ts` (**6/6 PASS**), `adaptive-connector-dispatch.integration.spec.ts` (**3/3 PASS**).
- **§5 Native Pancake Chat Webhook Durable PG16 Admission & Real Worker Consumption:**
  - `pancake-webhook.controller.ts` + `ports/pancake-webhook.ts` + `infra/integration/pg-pancake-webhook-admission.store.ts` (fixed missing `allowed_scope = ARRAY['messages.read']` & `acquisition_modes` on auto-created `pk-webhook:*` routes so real workers can claim & execute admitted jobs!): atomic PG16 advisory locks, unique `request_id` idempotency, monotonic `conversation.version` dedup, restart-surviving durable job claimed & completed via `AdaptiveConnectorDispatcherService` (`existingJobId`), trusted-proxy IP check, callback-secret redaction, fail-closed revocation, and 30m suspension-risk monitor.
  - Verified on PG16: `pg-pancake-native-webhook.integration.spec.ts` (**2/2 PASS**, registered in CI).
- **§4 Meta Graph v25.0 & TikTok v1.3 Resumable Multi-Page Hierarchy Edges & Reporting Parity:**
  - `adaptive-ads-hierarchy-edges.ts` + `adaptive-ads-native-dispatcher.ts` + `adaptive-ads-native-helpers.ts` wired through `AdaptiveConnectorDispatcherService` (`includeHierarchyEdges`, `reportGrain`, `leadFormPageId`, `pageSize`, `maxPagesPerRun`): bounded resumable multi-page cursor pagination for Meta `adsets`/`ads`/`adcreatives`/`leadgen_forms` (per-edge `edgeCursors`/`completedEdges`, `CursorLoopGuard`, fail-closed `403 GRANT_DATA_CATEGORY_DENIED` on `leadgen_forms` without `ads_lead_forms`), and bounded resumable multi-page `adgroup/get/` + `ad/get/` for TikTok (per-edge `edgePages`/`completedEdges`, `validateTikTokPageInfo` truncation check), plus canonical `PgAdsReportingStore` readback.
  - Verified on PG16: `native-ads-dispatcher-parity.integration.spec.ts` (**3/3 PASS**, registered in CI).

---

## 3. P03 Commercial Identity, Effective OD-03 Read-Models & Durable Attribution (§7)

- **Exact-Decimal Attribution (`domain/revenue/exact-attribution-contract.ts` + `infra/revenue/pg-exact-attribution.store.ts`):**
  - Removed `connectionId` from canonical native event dedup key (cross-connection duplicates merge into one canonical touchpoint); added refund/cancellation/payment uniqueness and `evidence_only` referral/lead-form classification (`qualifiesAsLead: false`, `countsAsRealizedRevenue: false`); preserved `// OPEN: MM-1`.
  - Durable `PgExactAttributionStore` persists append-only revisioned rows into canonical `attribution_record` (`corroborated_revenue_minor` BIGINT, `revision_seq`, zero UPDATE/DELETE) with exact per-currency conservation (`attributed + unattributed === eligible`).
- **Effective `OD-03` Read-Model Parity Across All 5 Product Surfaces (`infra/source-continuity/effective-lead-projection.ts`):**
  - Wired canonical `effectiveLeadNotSupersededSql` (excluding ONLY Leads whose receipts were ALL relinked away via append-only `source_episode_link`, while strictly preserving Leads that retain non-relinked receipts, Native CRM Leads, WorkItem-attached candidates, and raw immutable `lead` rows) into:
    1. Lead API / Sales Queue (`pg-pilot.store.ts`)
    2. Dashboard / Funnel (`pg-dashboard-summary.reader.ts`)
    3. Revenue Intelligence / Channel Funnel (`pg-revenue-continuity.intelligence.ts`)
    4. Workflow Automation Unassigned-Lead Evaluator (`pg-workflow-evaluators.ts`)
    5. Customer 360 Linked-Lead Projection (`pg-native-crm-customers.ts`)
  - Verified on PG16: `od03-effective-readmodel-parity.integration.spec.ts` (**3/3 PASS**, registered in CI), `od03-rehearsal.integration.spec.ts` (**1/1 PASS**), `exact-attribution-contract.spec.ts` (**6/6 PASS**), and Hosted CI `Signed synthetic continuity, source access and pagination` (**PASS**).

---

## 4. OD-04 Packets & Governance Hardening (§8)

- `pg-adaptive-governance.store.ts` + `adaptive-connector-dispatcher.service.ts`: enforced server-side `CONNECTION_RESOURCE_MISMATCH`, `CREDENTIAL_RESOURCE_MISMATCH`, server-derived `dataCategory` (`GRANT_DATA_CATEGORY_MISMATCH`), and mid-stream remaining grant byte cap (`GRANT_BYTE_BUDGET_EXHAUSTED` during `ReadableStream` chunk reads).
- Updated `docs/reports/adaptive-acquisition-2026-12-18/OD-04-LIVE-QUALIFICATION-PACKETS-2026-12-18.md` with credential-route-resource binding, mid-stream byte ceiling, boundary overfetch rules, Pancake/Meta non-MCP priority, and explicit TikTok MCP block under `CRED-2026-12-17-MCP-01`. All 4 packets remain **HOLD** pending Owner approval.

---

## 5. AI Per-Connection Custody, Pre-Step Core Brain Persistence & Durable PG16 RAG (§9)

- **Per-Connection Encrypted Custody (`model-credential-custody.ts` + `model-management.service.ts` + `ai-sales-copilot.module.ts` + `ai-center.controller.ts`):**
  - Eliminated shared `MODEL_PROVIDER_API_KEY` fallback in `AiSalesCopilotModule`.
  - Added per-connection AES-256-GCM + HKDF + AAD custody (`enc:v1:<kid>:<iv>:<tag>:<ct>`) stored in `ai_model_connection.credential_ref`, admin-only `PUT`/`DELETE /v1/ai-center/models/connections/:connectionId/credential`, fail-closed revocation, and cross-connection AAD tamper rejection.
- **Pre-Step Core Brain Persistence & Run History API (`core-brain.service.ts` + `core-brain.helpers.ts` + `ai-center.controller.ts`):**
  - Persists `agent_run` (`status = 'running'`) BEFORE planning or tool execution, appends step-by-step `agent_step` rows (`core_brain.plan`, each `tool_call`, `core_brain.verify`) immediately as each step completes, records `cancelled`/`failed`/`completed` cleanly, and exposes workspace+RBAC-scoped `GET /v1/ai-center/core-brain/runs` & `GET /v1/ai-center/core-brain/runs/:runId`.
- **Durable PG16 Governed RAG + Offline Local E5/mMARCO Bridge (`infra/assist/durable-rag-index.store.ts` + `ports/governed-rag.ts`):**
  - `PgDurableRagIndexStore` queries canonical PG16 `knowledge_document`/`knowledge_revision`/`knowledge_chunk` (approved + active + effective window + expiry + fetch-time revocation recheck surviving restart).
  - `LocalPythonSemanticBridge` executes pinned offline `product/scripts/local-semantic-inference.py` (`intfloat/multilingual-e5-small` 384-d + `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1`, `HF_HUB_OFFLINE=1`, `networkCalls: 0`), with graceful lexical fallback when weights aren't cached.
  - Local offline smoke (`python scripts/semantic-local-smoke.py`): **PASS** (`networkCalls: 0`, `embeddingDimension: 384`, deterministic `rerankerScores` across restart: `[-0.1288977861404419, -4.230352401733398]`).
- **§7 Actual Runtime AI Semantic Composition, Per-Capability Qualification & Interrupted-Run Recovery:**
  - Wired `GovernedRagRetriever` (backed by `PgDurableRagIndexStore` + `LocalPythonSemanticBridge` with `onModuleDestroy()` lifecycle cleanup) directly into `CommercialIntelligenceAgentsService` (`kb.search_approved` tool) and `AiSalesCopilotModule`.
  - Verified on PG16 through composed `CommercialIntelligenceAgentsService` (`kb.search_approved`): real offline **`retrievalMode: "hybrid_e5_semantic"`, `rerankerUsed: true`, `networkCalls: 0`** on this weights-cached host, AND separately verified honest **`retrievalMode: "lexical_vietnamese_fallback"`, `rerankerUsed: false`** when the semantic bridge is disabled/absent.
  - Added capability-scoped qualification (`qualifiedCapabilities`, fail-closed `MODEL_CAPABILITY_NOT_QUALIFIED` per capability) in `ModelManagementService` and admin/manager-only `recoverInterruptedRuns` (`INTERRUPTED_RUN_RECOVERED` + durable recovery audit step) in `CoreBrainService`.
  - Verified on PG16: `pg-ai-model-runtime-and-rag.integration.spec.ts` (**3/3 PASS**, registered in CI), `model-management.service.spec.ts` (**3/3 PASS**), `core-brain.service.spec.ts` (**4/4 PASS**), `eval04-independent-qa.spec.ts` (**160/160 PASS, 0/160 leaks**), `od06-stratified-regression.spec.ts` (**2/2 PASS**), `verify-locked-corpus.spec.ts` (**5/5 PASS**).

---

## 6. Retained Residuals & Held Owner Gates (Zero Crossed)

- **Owner Gates Preserved (HOLD / NO-GO):** `OD-02B` (main merge), `OD-02C` (local promotion of `028e0d8c` to `:3000`), `OD-03` (operational `north_start_op` consolidation), `OD-04` (all 4 live read-only qualification packets — `0/30` streams live-verified), `OD-06` (hosted LLM spend), `OD-07-W2/08`, `OD-10`, Production **NO-GO**.
- **Security Residual:** `CRED-2026-12-17-MCP-01` remains **OPEN (`OWNER_REVOCATION_PENDING`)**; `meta-ads-mcp` and `tiktok-ads-mcp` remain gated.
- **Dirty Worktrees Residual:** 34 unique dirty worktrees are rescued with SHA-256 checksums (`D:/ns-archives/dirty-worktree-rescue-2026-12-18/`); 1 sensitive worktree remains held untouched for Owner manual review.
