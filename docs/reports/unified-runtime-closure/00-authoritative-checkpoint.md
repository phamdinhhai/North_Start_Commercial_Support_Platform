# North Start Unified Runtime Closure — Authoritative Checkpoint

- **Date:** 2026-12-18 ICT
- **Single-Owner Integration & Execution Owner:** Antigravity (Codex retired as an independent agent per Owner Directive)
- **Canonical Workspace:** `D:/AI-for-Enterprise/ns-unified-runtime-closure`
- **Single Active Integration Branch:** `candidate/unified-runtime-closure`
- **Protected Commercial Stable Runtime:** `http://127.0.0.1:3000` (`b426fba`, migration `070`) — untouched
- **Protected AI Lab Runtime:** `http://localhost:3100` — untouched
- **Protected Operational Database:** `127.0.0.1:55460/north_start_op` — untouched (read-only)
- **Security Incident:** `CRED-2026-12-17-MCP-01` remains **OPEN** (`OWNER_REVOCATION_PENDING`)

---

## 1. Phase 0 Consolidation & CI Closure

- **Unified Sources:** Consolidated AG `8e478e61f697297cba27d7d02417f6640c855525` + Codex `6213d19b6995842c3b3549b7f936d805c50c0326` onto `candidate/unified-runtime-closure` preserving Migrations `072` and `090` (no `091`).
- **CI Remediations Verified:**
  - `pg-runtime-restart-sync.integration.spec.ts`: asserts `0` accidental Leads on non-commercial restart-sync fixture + explicit commercial fixture proving 1 Lead creation & reuse across 2 messages.
  - `product/scripts/sync-recovery-rehearsal.mjs`: updated stale lead assertion (`0` fabricated Leads, `3` `conversation_only` receipts, `3` durable pages across exit-73 crash recovery).
  - `product/e2e/oidc/native-inbox.browser.spec.ts` + `journey.browser.spec.ts`: explicit optional `retainWithoutLead?: boolean` on synthetic intake preserves legacy UI intake tests while adding leadless admin-ok / unassigned-sales-denied RBAC coverage and `finally` connection revocation.
- **Archival Bundle & Manifest (`branch-consolidation-manifest.json/.md`):**
  - Pre-cleanup archival git bundle verified at `D:/ns-archives/north-start-pre-cleanup-2026-12-18.bundle` (`83,755,388` bytes, `713` refs, SHA-256 `6C25785746426CC54D488413EC77BD220C6FF224184903F8A3B2B3B424698537`, `git bundle verify` PASS + mirror restore verified).
  - Classified all `188` worktrees (`1 KEEP_ACTIVE`, `3 KEEP_OPERATIONAL_OR_GATED`, `37 BLOCKED_UNMERGED_OR_DIRTY`, `147 ARCHIVE_AND_REMOVE`) and `42` remote refs (`1 KEEP_ACTIVE`, `9 KEEP_OPERATIONAL_OR_GATED`, `32 ARCHIVE_AND_REMOVE`).

---

## 2. Phase 1 & 2 — P02 Connected Data Completeness & P03 Commercial Integrity Closure

- **Pinned Official Pancake Specifications (`docs/research/p02-pancake-official-specs-2026-12-18/`):**
  - `openapi.yaml` (upstream SHA-256 `DD94FEE2...`, normalized SHA-256 `EFF5E519...`)
  - `webhook.yaml` (upstream SHA-256 `1C691402...`, normalized SHA-256 `EA7F68CB...`)
- **Blocking Source Findings Closed (Offline Contract & PG16 Verified, Zero Live Calls):**
  - `D01` & `D05`: `adaptive-connector-dispatcher.service.ts` enforces server-side allowlisted origins (`https://pages.fm`, `https://graph.facebook.com`, `https://business-api.tiktok.com`), `CREDENTIAL_BROKER` server-side auth injection with secret redaction, official Pancake v2/v1 (`last_conversation_id`, `current_count`, `page_customers`) / Meta v25.0 / TikTok v1.3 endpoints, HTTP 200 `{ success: false }` & `{ code !== 0 }` quirks, `AbortSignal.timeout(15_000)`, incremental streaming byte cap (`5 MiB`), and atomic grant metering.
  - `D02`: `pancake-durable-history.service.ts` supports explicit `offline_fixture` vs `live_authorized` isolation, deterministic SHA-256 `sourceVersion` (not `batchesExecuted`), and `commercialTriggerVerified: false` on live ingress.
  - `D03`: `pancake-webhook.controller.ts` adds native Pancake Chat admission matching pinned `webhook.yaml` (all 5 events, timing-safe per-connection callback secret, optional IP allowlist `203.171.22.6`, `page_id` tenant binding, `request_id` idempotency, monotonic `conversation` `version` dedup, `< 5s` ACK; zero live webhook registration).
  - `D04`: `pancake-mcp-connector.service.ts` expands read-only tool allowlist across all 9 Pancake Chat read domains with unconditional `X-Pancake-Read-Only: true` and fail-closed write/mutation refusal.
  - `PAN01`–`PAN04`: `pancake-token-http.ts` & `pancake-token-normalize.ts` decouple full thread fetch from previews, parse offset-less UTC+0 ISO timestamps, parse `pages[]` + `categorized.*`, eliminate timestamp fallback & sender inference, emit revision-aware `is_removed` tombstones (`excludeFromAiRetrieval: true`), and track `fieldLossAccounting` alongside protected evidence copies.
  - `META01` + MarCom-OS `4f9e58b5` Reuse + TikTok `v1.3`/`v2.0`: `ads-read-contract.ts`, `meta-system-user-connector.service.ts`, and `tiktok-native-reporting.ts` enforce IANA timezone/ISO currency, calendar-day round-trip, exact decimal/int64 parsing, Meta resumable cursor pagination (`CursorLoopGuard`), operation-gated async report tasks (refused under GET-only grants), non-additive `reach`/`frequency` guards, TikTok `v1.3`/`v2.0` capability pinning + `STANDARD`/`SMART_PLUS`/`SPARK`/`GMV_MAX` separation + revision ledger.
  - `ID01` & `ID02`: Central `evaluateCommercialIntakePolicy` enforced on ALL live ingress (`pg-source-integration.store.ts`, real open vs Won/Lost checks, zero trust of caller-supplied triggers) and least-privileged leadless conversation/media RBAC (`pg-media-asset.store.ts`).
  - **P03 Exact-Decimal Attribution (`exact-attribution-contract.ts`):** Workspace + account-namespace scoped `BigInt` micro-unit (`10^-6`) attribution with explicit `unattributedRevenue` conservation, currency mismatch refusal, conflicting-event rejection, and `// OPEN: MM-1` seam preserved.
  - **Updated `OD-04` Packets (`OD-04-LIVE-QUALIFICATION-PACKETS-2026-12-18.md`):** All 4 packets updated to exact pinned official Pancake v2/v1, Meta Graph v25.0, and TikTok v1.3 GET-only endpoints (zero synthetic paths).

---

## 3. Phase 3 — AI Core Brain, Multi-Provider Adapters & Governed RAG

- **Core Brain Durable Receipts (`core-brain.service.ts` + `ai-sales-copilot.module.ts`):** Wired to `DURABLE_AGENT_RUNTIME_STORE` (`agent_run` + `agent_step`), returning `persistedReceipt: true` and `runId` across composed runtime, with bounded 3-step tool loop (adding authorized read-only Ads & Inbox tools), inter-step cancellation, deterministic numeric claim verification, `autoSendForbidden: true`, and `commercialStateMutated: false`.
- **Multi-Provider Native Model Adapters (`multi-provider-model-adapters.ts`):** Real contract-tested HTTP protocol adapters for all 6 families (`openai`, `anthropic`, `google`, `openrouter`, `openai_compatible`, `local_ollama`) with strict egress allowlists (rejecting arbitrary loopback in live mode), `redirect: 'error'`, timeouts, secret redaction, and schema validation.
- **Model-Specific Qualification (`model-management.service.ts` + `ai-center.controller.ts`):** Removed blanket qualification in `testConnection()`; added `qualifyModel()` and admin-only `POST /v1/ai-center/models/connections/:connectionId/models/:modelId/qualify` promoting ONLY the challenged model after structured-output verification.
- **Governed RAG Retriever (`governed-rag-retriever.ts`):** 384-d E5 cosine similarity + Vietnamese accent-insensitive BM25 fallback + mMARCO MiniLMv2 reranker hook + pre-rank workspace/RBAC/approved/tombstone filtering + fetch-time revocation recheck + verifiable citations & truthful abstention.

---

## 4. Verification & Evidence Classification

- **Local Verification:** `git diff --check` PASS, `typecheck` PASS, `eslint` PASS (0 errors), `architecture:check:strict` PASS (0 findings), `security:audit` PASS (0 waivers), `npm run build` PASS, `sync-recovery-rehearsal.mjs` PASS (`3` `conversation_only` receipts, `0` fabricated Leads), `14/14` integrated P02/P03/AI & PG16 suites PASS (`54/54` tests), plus `EVAL-04` (`160/160`, `0` leaks), `OD-06` stratified regression, and locked corpus verification PASS.
- **Evidence Level:** `NATIVE_CONTRACT_VERIFIED` + `PG_VERIFIED` + `OFFLINE_CONTRACT_VERIFIED` on this unified commit; Hosted CI 4/4 verification triggered upon push, followed by Phase 0.4 verified safe cleanup and clean-tree composed multi-viewport browser acceptance on the final green SHA.
- **Owner Gates Preserved (Zero Crossed):** `OD-02B`, `OD-02C`, `OD-03`, `OD-04`, `OD-06`, `OD-07-W2/08`, `OD-10`, Production `NO-GO`, `:3000` / `:3100` / `:55460` untouched.
