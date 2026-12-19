# North Start — Authoritative Program Checkpoint (`2026-12-19 ICT`)

> **Verdict:** **SUBSTANTIVE ACCEPTANCE AUDIT & P0 REMEDIATION CHECKPOINT — 61/95 GENUINELY ACCEPTED · 3/95 OWNER-GATED (`BLOCKED_EXTERNAL`) · 8/95 OWN-TESTS-PASS (`BLOCKED_DEPENDENCY`) · 23/95 HONESTLY REOPENED (`FAILED_REWORK`) — FINAL EXIT `HOLD` — ALL 17 OWNER GATES `HOLD`**

---

## 1. Exact Verified Identities (Never Substitute Branch HEAD for Executable SHA)

| Field | Exact Verified Value |
|---|---|
| **Active Workspace & Branch** | `D:/AI-for-Enterprise/ns-unified-runtime-closure` · `candidate/unified-runtime-closure` |
| **Pinned Executable Candidate SHA** | **`c3eaa539cec836d237d882b9476bda26e82f0bc9`** (clean working tree) |
| **Prior Accepted Historical Anchor** | `7a6a755195df0b4694ed7abcb3c8bffdfffaf505` (superseded by substantive audit + remediations; prior blanket `94/95` claim in `d9106c8f` retracted) |
| **Hosted CI Run (on `c3eaa539`)** | [`50436450931`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50436450931) — **4/4 `SUCCESS`** (`React frontend build and contract`, `Focused J02 and typed Ads PostgreSQL acceptance`, `Browser operator workflow`, `product` with **107/107** PG16 suites & >=80% coverage) |
| **Clean-Tree Runtime Harnesses (`c3eaa539`)** | `W10-02` `070 -> 090` upgrade + backup/restore (`RPO=0`, `workingTreeDirty=false`) · `W10-03` workload benchmark (120 Ads + HTTP `200` webhook + 4 `EXPLAIN ANALYZE`, `workingTreeDirty=false`) · `W10-04` 4-viewport Chromium + `sales` OIDC RBAC (`workingTreeDirty=false`) · Strict offline E5/mMARCO semantic RAG (`REQUIRE_LOCAL_SEMANTIC_RAG=1`, `HF_HUB_OFFLINE=1`, `hybrid_e5_semantic`, `rerankerUsed=true`, `GROUNDED`) |
| **Independent Read-Only QA Reviewers** | `independent-qa-w00-w04` (`15921991`), `independent-qa-w05-w07` (`1735805c`), `independent-qa-w08-w10` (`f20f2155`), `independent-qa-reaudit-bade207f` (`4f876fb6`), `independent-qa-delta-c3eaa539` (`5d288873`) |
| **Protected Operational Baseline** | Commercial Stable `b426fba4e8f5989462d49d9f51e4985c0748d284` (schema `070`, `:3000`) & `north_start_op` (`:55460`) — **UNTOUCHED** |
| **Live Providers / Hosted AI / Production** | `0/30` live streams · `OD-06` hosted AI disabled · `main` untouched · Production **NO-GO** |

---

## 2. Substantive Defects Caught & Remediated in `c3eaa539cec836d237d882b9476bda26e82f0bc9`

1. **RAG Cross-Encoder Logit Clamping (`durable-rag-index.store.ts`):** Applied logistic sigmoid normalization to raw unbounded `mMARCO` logits (previously clamped positive logits to `1.0`, causing random tie-breaking). Verified on PG16 with `REQUIRE_LOCAL_SEMANTIC_RAG=1` + `HF_HUB_OFFLINE=1`.
2. **Exact Attribution Channel Regex Bug (`pg-exact-attribution.store.ts` & `pg-revenue-continuity.store.ts`):** Fixed POSIX `/[[:cntrl:]]/g` stripping `c/n/t/r/l` from channels (corrupting `'meta_ads'` -> `'mea_ads'`), and wired `EXACT_ATTRIBUTION_MODEL_VERSION` read precedence into `pg-revenue-continuity.store.ts` and `pg-revenue-continuity.intelligence.ts`.
3. **W01–W04 Independent QA Blockers (`B-01..B-05`):**
   - `B-01`: Derived `allowContactPii` strictly from `persistedGrant.allowedDataCategories.includes('customer_pii')`; validated `sinceSec`/`untilSec` & `partitionStart`/`partitionEnd` against grant date window; enforced `pageId` + `ads_lead_forms` on TikTok `lead_task`; passed exact per-kind `operation`/`dataCategory` + `reserveRequests: 0` to `claimLease`; scrubbed secrets & blocked secret echoes (`PROVIDER_SECRET_ECHO_BLOCKED`).
   - `B-02`: Mapped `FAILED`/`EXPIRED` async reports to `nextStatus: 'failed'` with `failureReason`, releasing lease and recording `last_error` / `last_failure_reason`.
   - `B-03`: Switched Meta/TikTok async `nativeKey` to deterministic grain `async:${cid}:${day}` and deduplicated `reconcileNativeAdsCsv` across sync + async routes by `(date, entityId, currency)` keeping highest `authorityPrecedence` / latest `latestEffectiveAt`.
   - `B-04`: Isolated `offline_fixture` Pancake calibration under `PANCAKE_CALIBRATION_OFFLINE_NATIVE_KEY` and enforced `executionMode === 'live_authorized'` + valid `grantId` in `loadVerifiedPancakeCalibrationMode`.
   - `B-05`: Added `parseProviderTimestamp` supporting Unix seconds/ms, numeric strings, and ISO strings for TikTok `create_time`.
4. **OD-03 + Attention `RR-04` Manager Exceptions Parity (`pg-manager-exceptions.ts`):** Excluded superseded leads via `effectiveLeadNotSupersededSql` while preserving superseded leads that still carry an unresolved `RECONCILIATION_REQUIRED` Attention obligation when `includeAttention === true`.
5. **AI & Workforce Hardening (`ai-sales-copilot.module.ts`, `core-brain.service.ts`, `durable-agent-runtime.service.ts`, `marketing-intelligence-agent.service.ts`, `ai-center.controller.ts`):** Wired PG16 `revalidateActorScope` and forwarded `AbortSignal` into `CoreBrainService`; gated `AG-05_MARKETING_INTELLIGENCE` with `MANAGER_ROLES` and eliminated generic `runAgent` fallthrough to `AG-09`; preserved `null` (`UNKNOWN`, I-08) on null-only Ads metric buckets; validated model qualification `capability` against a strict allowlist.
6. **Hardened Program Governance Tooling (`docs/program/tools/todo.py`, `test_todo.py`, `OWNER_DECISION_QUEUE.json`):** Enforced criterion-level `criterion_evidence`, on-disk SHA-256 verification, anti-blanket `MAX_SCOPED_TASKS = 12` cap, on-disk `packet_ref` verification (17/17 exist), and non-self independent review.

---

## 3. Honest Register Summary (95 Tasks / 285 Criteria)

| Classification | Count | Exact Task IDs |
|---|---:|---|
| **`ENGINEERING_COMPLETE` / `READY_FOR_OWNER`** | **61** | `W00-01..03` (3), `W01-01..09` (9), `W02-01..21` (21), `W03-01..09` (9), `W04-01..10` (10), `W05-01..05` (5), `W06-01` (1), `W07-01` (1), `W09-01` (1), `W10-02` (1) |
| **`BLOCKED_EXTERNAL` (`independent_work_complete: true`)** | **3** | `W00-04` (`O-CLEANUP`), `W09-02` (`O-FIN` / `OD-07-W2`), `W09-03` (`O-FUL` / `OD-08`) |
| **`BLOCKED_DEPENDENCY` (own tests/harnesses PASS on `c3eaa539`)** | **8** | `W05-07` (`W05-06`), `W05-08` (`W05-07`), `W07-03` (`W07-02`), `W07-04` (`W07-03`), `W07-07` (`W07-06`), `W10-03` (`W06-02`), `W10-04` (`W09-04`), `W10-05` (`W07-07`) |
| **`FAILED_REWORK` (honestly reopened — concrete gaps remain)** | **23** | `W05-06`, `W06-02..08` (7), `W07-02`, `W07-05`, `W07-06`, `W08-01..06` (6), `W09-04..07` (4), `W10-01`, `W10-06` |

---

## 4. Next Concrete Rework Queue (Zero Blanket Claims)

1. **`W05-06`:** Wire `PgExactAttributionStore` into `product/src/scripts/revenue-continuity.module.ts` DI & live order/revenue write path (unlocks `W05-07`, `W05-08`).
2. **`W10-01`:** Add the remaining 15 tenant-scoped tables from migrations `068–090` into `product/src/infra/security/multi-tenant-isolation.integration.spec.ts`.
3. **`W07-02`:** Build full Model Management UI tab in `frontend/src/modules/assist/` (unlocks `W07-03`, `W07-04`).
4. **`W06-02..W06-08`:** Build remaining PDX operational UI depth (Inbox, Customer 360, Marketing Explorer, Creative Intelligence, Integration Center self-service, Manager Cockpit, embedded AI cards).
5. **`W07-05`, `W07-06`, `W08-01..W08-06`, `W09-04..W09-07`, `W10-06`:** 4-tier durable memory + Universal Copilot, full holdout/red-team/human AI eval, Workforce UI + PG NL automation + Approval Inbox, full UI Golden Journeys A/B/C & CS, and final exit verification.
