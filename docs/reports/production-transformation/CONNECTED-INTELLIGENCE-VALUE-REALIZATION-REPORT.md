# North Start — Connected Intelligence, AI Commercial Qualification & Operational Value Realization Report

- **Program:** `NORTH_START_PRODUCTION_TRANSFORMATION_MASTER_EXECUTION_ORDER` — Connected Intelligence & Operational Value Realization Phase
- **Workspace / Branch:** `D:/AI-for-Enterprise/ns-unified-runtime-closure` (`candidate/unified-runtime-closure`)
- **Executable Source SHA:** `08d4e2ded579e3e847ba566d5e523e0e4d879618` (core implementation `343bd51588656aab1459122f863d84050d04c3ac` + QA P0/P1/P2/P3 remediation `08d4e2de`)
- **Immutable Container Image:** `north-start-api:losa247-v3`
- **Exact Image Digest:** `sha256:77071f0a2f24dc3e9ca00fc287e85366ff63e745a8d27c173d8548107fab3778`
- **Schema Head:** `105_connected_data_quality_and_qualification_continuity` (`87` reversible migration pairs; strictly additive upgrade; note rollback precondition: clear/archive any `agent_action_proposal` rows with `qualification_candidate` / `conversation` target types before running `105.down.sql`)
- **Protected Losa247 Runtime:** `https://app.qual.localhost:3595/v1/app/` (`cong-ty-co-phan-losa247`, DB `north_start_qual`, zero destructive resets, zero synthetic seeding, zero PII in reports)
- **Owner Gates:** **`17 / 17 HOLD`** (`O-CRED`, `O-PAN`, `O-META`, `O-TIK`, `O-MEDIA`, `O-SYNC`, `O-AI`, `O-ACTIONS`, `O-PILOT`, `O-PROMOTE`, etc.)
- **Formal Production Release Verdict:** **`NO-GO`** (until Owner-authorized live resync reconciliation, blinded SME AI grading, 6-persona Human UAT, and production cutover gates close)

---

## 1. Protected Losa247 Operational Upgrade & Zero-Loss Continuity (Sec 1)

- **Pre-Migration Backup Snapshot:** `ns-prod-qual-pg:/backups/losa247-app-pre105-20261222-205325.dump` (`13.7 MiB`), complementing prior app & Keycloak backups (`losa247-app-20261222-182957.dump`, `losa247-kc-20261222-182957.dump`).
- **Non-Destructive Rollout:** Applied Migration `105` via `qual-migrate --rm --no-deps`, then recreated **only** `ns-prod-qual-api` and `ns-prod-qual-worker` (`--no-deps --force-recreate`) onto `north-start-api:losa247-v3` (`sha256:77071f0a2f24dc3e9ca00fc287e85366ff63e745a8d27c173d8548107fab3778`). `ns-prod-qual-pg`, `ns-prod-qual-kc`, `ns-prod-qual-caddy`, and `ns-prod-qual-mailpit` remained untouched (`Up 20 hours`).
- **Preserved Losa247 Record Totals (100% Intact):** `4` workspaces (`cong-ty-co-phan-losa247` + existing qual/system workspaces), `18` active `source_connection` rows (`7` Meta + `8` TikTok + `3` Pancake), `26,442` `ads_reporting_observation`, `10,145` `source_receipt`, `450` `conversation_head_projection`, `441` `crm_customer`, `672` `reference_only` `media_asset_record`, `0` fabricated `lead` rows.
- **Evidence Classification Discipline:** `PRODUCTION_CAPABILITY_ACTIVATION_MATRIX.json` (v6) explicitly distinguishes current `343bd515` executable evidence from valid inherited `100d31fa` / `4fa73883` evidence, evidence-only governance commits, and Owner-gated live checks.

---

## 2. Sync Incident Root-Cause & Adaptive Resumable Acquisition (Sec 2 & Sec 5)

- **Pancake 150-Conversation Cap Root Cause:** Empirical code + DB audit proved the cap on `Shiraki Hinako` and `Học tiếng Nhật cùng cô Yoko` was **neither** provider pagination (`60/page`) **nor** lease expiry. Root cause was `pancake-token-normalize.ts` (`defaultLimit = 150` when `windowDays >= 90`) compounded by `PancakeTokenSyncHandler.execute` dropping `resumeFromCheckpoint`, `integration_sync_job` lacking durable `continuation_cursor` / `truncation_reason` / `date_coverage_json` columns, and `ConnectionJobsPanel.tsx` Resume button not forwarding cursor/window state.
- **End-to-End Cursor-Resumable Fix (`343bd515` / Migration `105`):**
  - Added `continuation_cursor`, `truncation_reason`, and `date_coverage_json` to `integration_sync_job`.
  - Extended `pg-adaptive-acquisition.store.ts` to renew `lease_expires_at` (`+120s`) on `advanceCheckpoint`.
  - Wired `resumeFromCheckpoint` + `continuationCursor` + `dateCoverage` through `integration-sync.service.ts`, `connector-sync-dispatcher.ts`, `pg-integration-sync-job.store.ts`, `frontend/src/api/types.ts`, and `frontend/src/modules/integrations/ConnectionJobsPanel.tsx`.
- **Honest Live Status:** Deterministic PG16 lease-heartbeat, stale-worker fencing, and cursor-resumption suites pass; actual post-patch resync of the `4` TikTok + `3` Pancake partial resources remains **`PENDING_OWNER_INITIATED_RESYNC`** (zero unauthorized external calls).

---

## 3. Unified Connected Data Quality Contract & Single-Grain Ads Parity (Sec 3 & Sec 4)

- **Shared Contract (`product/src/ports/connected-data-quality.ts`):** Introduces `ConnectedDataQualitySummary` & `buildConnectedDataQualitySummary(...)` cleanly separating `NO_ACTIVITY_CONFIRMED`, `NO_RETURNED_ROWS`, `MISSING_DATA`, `PARTIAL_DATA`, `STALE_DATA`, `INTERNALLY_CONSISTENT`, `SOURCE_RECONCILED`, `REAUTHORIZATION_REQUIRED`, `DISCONNECTED`, and `UNKNOWN` — never equating unverified `0` rows with confirmed zero commercial activity. Wired into `CommercialSemanticLayerService.queryAdsPerformanceSummary`.
- **Multi-Level Double-Counting Prevention:**
  - `native-export-reconciler.ts` parses `entity_level`, `native_key`, `ad_id`/`adgroup_id`/`adset_id`, and rejects mixed-grain CSVs (`MIXED_ENTITY_LEVELS_IN_CSV`).
  - `adaptive-runtime-extensions.service.ts` scopes `reconcileNativeAdsCsv` strictly to a single `entityLevel` + `currency`.
  - `ads-metric-registry.ts` includes `entityLevel` in `scopeKey`; `frontend/src/modules/ads/AdsKpiScopeCards.tsx` prioritizes `'campaign'` level instead of alphabetical `buckets[0]`.

---

## 4. Exact Identity Reconciliation & Governed Media Safeguards (Sec 6 & Sec 7)

- **Empirical Pancake `450 -> 448 -> 441` Proof (Zero PII):**
  - `450` conversations = `448` with `pancake_page_customer_id` + `2` zero-message conversations (`NULL` on `conversation_head_projection`, whose Pancake metadata projected `2` `crm_customer` rows).
  - `448` non-null references = **`439` distinct `(page_id, pancake_page_customer_id)`** + **`9` same-Page repeat conversations** (`3` Shiraki Hinako + `1` Cô Yoko + `5` Anh Anh Sensei).
  - Cross-page overlap = **`0`** (`DUPLICATE_GLOBAL_IDS_ACROSS_PAGES = 0`, `DUPLICATE_PSIDS_ACROSS_PAGES = 0`, `crm_identity_candidate = 0`).
  - Exact identity equation: **`439 + 2 = 441`** canonical `crm_customer` rows (**I-06 100% preserved**).
- **`O-MEDIA` HOLD Fail-Closed Enforcement:**
  - `media-asset.controller.ts` blocks unauthorized live fetches on `POST /v1/media/ingest` and `POST /v1/media/:id/refresh` with `403 MEDIA_LIVE_FETCH_HOLD`.
  - `pg-media-asset.store.ts` returns `410 MEDIA_EXPIRED` for expired rows.
  - `frontend/src/modules/inbox/InboxMediaAttachmentView.tsx` permits only same-origin `/v1/media/`, `data:`, or `blob:` URLs and renders explicit `Chế độ chỉ tham chiếu (O-MEDIA HOLD)` disclosure.

---

## 5. Governed AI Qualification & Marketing-to-Revenue Attribution Continuity (Sec 8 & Sec 9)

- **Draft-Only Qualification Proposals (`I-01` / `I-03` / `I-09`):**
  - `ConversationQualificationProposalService` + `POST /v1/execution/candidates/propose-from-conversation` inspects authorized conversation receipts (enforcing I-09 assignee boundaries), extracts product interest, intent class, confidence, missing fields, and source evidence references, checks existing Lead duplicates, and creates an idempotent `commercial_qualification_candidate` (protected by partial unique index `uq_qual_candidate_active_source`) paired with a draft-only `agent_action_proposal` — **never auto-creating Leads**.
- **Marketing-to-Revenue Continuity (`GET /v1/revenue/marketing-continuity`):**
  - `product/src/domain/revenue/marketing-attribution-continuity.ts` + `PgMarketingAttributionContinuityReader` (wired via port token `MARKETING_ATTRIBUTION_CONTINUITY_READER`, `architecture:check:strict` = `0` findings) joins `ads_reporting_observation` (`ad` grain only, `split_part(native_resource_id, '/ads/', 2)`) ↔ `conversation_head_projection.ad_ids` ↔ `crm_customer` ↔ `lead` ↔ `crm_deal` ↔ `crm_order` ↔ corroborated `crm_payment_evidence`.
  - Empirically verified on live Losa247 read-only snapshot: **`139 / 149` (`93.3%`)** distinct TikTok `ad_ids` in Pancake conversations join directly across all `4` active Losa247 TikTok advertisers (`Tri Dang`, `EDURA01`, `JLPT01`, `Kaiwa 2`).
  - Strictly distinguishes `observedReferral` vs `verifiedOutcome`, preserves `UNKNOWN` when spend is partial or denominators are zero, and enforces `causalAttributionClaimed: false`.
- **PG16 End-to-End Integration Proof:** `pg-connected-intelligence-continuity.integration.spec.ts` — **`3 / 3 PASS`** on PG16.

---

## 6. Hybrid RAG 4-Mode Benchmark, P0 Security Hardening, Model Budget Ledger & EVAL-10 Holdout (Sec 10–13)

- **P0 Security Bug Caught by EVAL-10 & Fixed:** `pg-knowledge.mappers.ts` (`buildKnowledgeCandidatesQuery`) previously omitted `COALESCE(d.exclude_from_ai_retrieval, FALSE) = FALSE`, allowing AI-excluded confidential documents to surface during lexical KB fallback. Fixed and verified `0` leaks across `knowledge-pg`, `EVAL-09`, and `EVAL-10`.
- **Upsell Phrasing Fix:** `copilot-commercial-resolver.ts` updated to recognize Vietnamese upsell phrasing (`mời mua`, `gói nâng cấp` / `gói nâng cao`).
- **Hybrid RAG Root-Cause Remediation & 4-Mode Benchmark (`LOSA247-SCALED-RAG-AND-INFRA-SIZING-REPORT.json`, 54 Vietnamese enterprise docs, 40 queries, `HF_HUB_OFFLINE=1`, `externalNetworkCalls=0`):**
  - Calibrated E5 cosine floor `(semRaw - 0.78) / 0.14`, fixed generic `'general'` / distinct JLPT/product/region conflict detection, moved top-K threshold before fetch-time authorization recheck, added single-SQL `getDocumentAuthorizationsBatch`, and skipped vector column loads in lexical mode.
  - `lexical_only`: Recall@1 **`0.8571`** (`+25.0pp` vs `0.6071`), Recall@3 `0.9286`, MRR `0.8929`, p50 `59.5ms`, **p95 `107.4ms` (`-92.0%` vs `1,337.9ms`)**, leaks `0`.
  - `dense_only`: Recall@1 **`0.9643`** (`27/28`), p50 `132.4ms`, p95 `445.6ms`, leaks `0`.
  - `hybrid_e5`: Recall@1 **`0.7857`** (`+42.9pp` recovery vs `0.3571`), p50 `144.7ms`, p95 `462.6ms`, leaks `0`.
  - `hybrid_e5_reranked`: Recall@1 **`0.9643`** (`27/28`, `+10.7pp` vs `0.8571`), Abstain `11/12` (`0.9167`; Q35 safely returned approved `pricing-jlpt-n3-v2` with `0` leaks), **Security Leaks = `0`**, 4-way concurrent burst `15/16` (`93.75%`) Hit@1 / `0` errors, sidecar RSS `1,039.6 MiB` (**`2.18 GiB`** combined steady-state stack).
- **Model Gateway Hardening & Independent EVAL-10 Holdout (`eval10-holdout-qualification.integration.spec.ts` + `eval10-holdout-corpus.json`):**
  - Wired PG16 `ModelBudgetLedger` (`reserve`/`settle`/`release`/`markAmbiguous`) into `MultiProviderHttpModelAdapter`; promoted `anthropic_compatible`, `google_gemini`, and `local_ollama` to `'executable'` in `AiModelGatewayService`.
  - **`3 / 3 PASS`** on PG16: `18` brand-new unseen holdout cases programmatically verified `0` case-ID overlap vs `EVAL-09`, `0` security leaks, multi-turn restart continuity, and loopback PG16 budget-ledger verification for OpenAI / Anthropic / Gemini + `429 BUDGET_EXCEEDED` daily cap under **`O-AI HOLD` (`\$0` external spend)**.

---

## 7. Verification Ledger & Remaining Owner-Gated Decisions

| Gate / Check | Scope | Result |
|---|---|---|
| Product Typecheck & Strict Architecture | `npm run typecheck` + `architecture:check:strict` | **PASS** (`0` findings, all edited/new files `< 500` lines) |
| CI Integration Suite Registration | `product/scripts/ci-integration.mjs --check-registration` | **PASS** (`124` registered suites) |
| PG16 Integration Suites (Local) | `migration-lifecycle`, `pg-connected-intelligence-continuity`, `eval10-holdout`, `eval09`, `knowledge-pg`, `durable-rag`, `media` | **PASS** |
| Frontend Typecheck, Tests & Build | `frontend/` (`154/154` tests) | **PASS** |
| Protected Losa247 Runtime Upgrade | `north-start-api:losa247-v3` (`08d4e2de`), Migration `105` | **PASS** (`healthy`, `0` rows lost) |
| QA Remediation Closure (`08d4e2de`) | Closed 1 P0 (`I-09` unassigned sales fail-closed), 2 P1 (`resumeFromCheckpoint` + distinct-order revenue & currency parity), 3 P2 (`EVAL-10` `<0.35` Jaccard, `InMemoryKnowledgeStore`, `@Optional()`), 2 P3 + `pg-adaptive-acquisition` TTL guard | **PASS** |
| Hosted CI & Independent QA | Branch `candidate/unified-runtime-closure` | Verified via CI run & Read-Only QA sign-off |
| Owner Gates (`17/17`) & Production Release | Live resync, native CSV parity, `O-MEDIA`, `O-AI`, `O-PILOT`, `O-PROMOTE` | **`HOLD` / `NO-GO`** |
