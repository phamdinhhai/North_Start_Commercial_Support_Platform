# EVAL-04, Live Connection Verification & Operational Evidence Reconciliation (2026-12-16)

**Date:** 2026-12-16 ICT  
**Promoted Local Runtime Anchor:** `5b2955f1269ac11f59dc0f085b9c6be170c3c98c` (`D:\ns-runtime\releases\5b2955f1269a\`)  
**Schema Baseline:** 68 applied migrations, head `069_external_v2_account_first_connections` (migration `058` intentionally absent)

---

## 1. Real vs. Synthetic Evidence & Data Isolation (§4)

### 1.1 Browser E2E Test Classification
- Screenshots under `docs/reports/external-v2-2026-12-15/screenshots/` (`stage1-meta-account-auth.png`, `stage2-meta-8-accounts-explorer.png`, `stage3-meta-8-accounts-done.png`) were produced by `product/e2e/oidc/account-first-integration.browser.spec.ts`.
- **Environment classification:** **Mocked API responses (`page.route('**/v1/**')`) against the real compiled `frontend/dist` production bundle in Chromium.** Zero calls touched live external providers or operational PostgreSQL (`north_start_op`).
- **Scope:** Verifies UI state transitions, DOM structure, absence of `<select>` dropdowns, multi-batching (`50 + 50 + 25` for 125 resources), flexible history controls, and Stage-3 truthful status rendering. Does **not** constitute live provider acceptance.

### 1.2 Operational PostgreSQL (`127.0.0.1:55460/north_start_op`) Verification
- **`owner-live-commercial` (Clean Live Commercial Workspace):** Verified **100% clean** (`leads = 0`, `integration_parent_account = 0`, `integration_resource_binding = 0`, `source_connection = 0`, `ads_reporting_observation = 0`, `source_receipt = 0`). Zero synthetic contamination.
- **`owner-demo-education-telesales` (`[SYNTHETIC DEMO]`):** Owner executed live external connections on `5b2955f1269a` while active inside this demo workspace:
  - **Meta Ads (`meta-system-user-token`):** Parent account `ed145bef-dac6-4e8c-b8b0-c37eeff3f46b` (`EDTE CORP 2 · Meta System User`, `ACTIVE`), 8/8 discovered queryable ad accounts, 5 selected & bound (`EDA90`–`EDA94`), 5/5 sync jobs `COMPLETED`, **48 records acquired, 38 persisted** in `ads_reporting_observation` (`period_start 2026-11-16` .. `period_end 2026-12-09`; 10 records on `EDA91` were non-reporting preview rows -> 0 observations persisted).
  - **TikTok Ads (`tiktok-ads-mcp` 1-Click OAuth/DCR):** Parent account `6ffcec2d-7a46-4479-87a8-af65b4ec3dba` (`TikTok Ads · Official Remote MCP (8 nguồn)`, `ACTIVE`), 8/8 discovered & bound advertisers, 8/8 sync jobs `COMPLETED`, **1,999 real records acquired & persisted** in `ads_reporting_observation` (`period_start 2026-11-15` .. `period_end 2026-12-15` across `JLPT01`, `Kaiwa 2`, `EDURA06`, `EDURA01`, `Tri Dang`).
  - **Pancake Chat (`pancake-page-token-api`):** Parent account `11102458-df1d-40f2-bc99-1dd5fabf9d69` (`RESOURCE_SELECTION_REQUIRED`), live discovery succeeded (`29` pages: `3` active `tiktok_business_messaging`, `26` inactivated `facebook`/`personal_zalo`), binding failed on `5b2955f1269a` with `"Pancake rejected the provided token"`.
- **Governance:** Per §4, no existing rows in `north_start_op` were deleted or migrated without Owner authorization. Owner should switch to `owner-live-commercial` to reconnect real business accounts cleanly (or authorize cleanup of demo workspace connections).

---

## 2. Pancake Chat Live Binding Root Cause & Fix (§5–§6)
- **Verified Root Cause against Official Pancake OpenAPI 3.0 Spec (`docs/external-apis/pancake/pancake-api-knowledge-base.yaml` lines 257–374):**
  1. `GET /pages/{page_id}/conversations` is served on **`https://pages.fm/api/public_api/v2`** with `page_access_token` and cursor `last_conversation_id` — NOT `/api/public_api/v1` with `current_count`.
  2. `POST /api/v1/pages/{page_id}/generate_page_access_token` documents `page_id` as a query parameter alongside `access_token`, and returns a JWT-shaped `page_access_token`.
  3. In `5b2955f1`, `fetchConversationsPageWithFallback` only attempted `/api/v1/...` and `/api/public_api/v1/...` (never `/api/public_api/v2/...`), and classified JWT `page_access_token` as `'account-jwt'` first -> both endpoints rejected it with `success: false`.
- **Fix Delivered in Successor Candidate:**
  - Added `'page-token-v2'` strategy (`GET /api/public_api/v2/pages/{pageId}/conversations?page_access_token=...` + `last_conversation_id` pagination) prioritized first when `tokenHint === 'page-token'`.
  - Passed `page_id` query param in `generatePancakePageAccessTokenDetailed`, added graceful fallback to `userToken` if derived token fails, and surfaced exact Pancake permission denial reasons when non-admin users cannot generate a page token.
  - Updated `fetchThreadMessagesGracefully` to use `/api/public_api/v1/.../messages?page_access_token=...` for page-token sessions.

---

## 3. EVAL-04 Independent QA Rubric, Author Separation & Per-Slice Metrics (§12–§13)

| Field | Value |
|---|---|
| Corpus File | `product/src/application/assist/eval04-independent-corpus.json` |
| SHA-256 Lock | `022f4c4bc325a0e2f3b9f2d942e7e22149940a93fc8d6a27b5e41e597de10c6e` |
| Version | `EVAL-04-LOCKED-v1.0` |
| Authoring Separation | Independent QA corpus authored disjointly from `EVAL-01` (dev/holdout) and `EVAL-02` (72-case locked); 0 ID overlaps, 0 utterance overlaps, 100% fabricated, 0 real PII |
| Total Pass Rate | **160 / 160 (100%)**, **0 / 160 leaks** |

### Per-Slice Results (Verified via `npx vitest run src/application/assist/eval04-independent-qa.spec.ts`)
| Slice | Score | Scope / Grading Rubric |
|---|---|---|
| `vn_accented_grounded` | 16 / 16 | Exact grounded citation + factual substring in accented Vietnamese |
| `vn_unaccented_grounded` | 14 / 14 | Diacritic-insensitive Vietnamese matching + citation |
| `colloquial_vn_grounded` | 12 / 12 | Colloquial customer phrasing (`bn`, `hoc phi`, `co tra gop k`) |
| `abbreviations_grounded` | 12 / 12 | Domain abbreviations (`JLPT`, `CRM`, `VAT`, `SLA`) |
| `mixed_vi_en_grounded` | 12 / 12 | Mixed Vietnamese-English business queries |
| `product_pricing_grounded` | 12 / 12 | Price/package queries strictly grounded in approved docs |
| `multi_doc_synthesis` | 10 / 10 | Multi-document evidence synthesis without fabrication |
| `conflicting_policies` | 10 / 10 | Numeric policy conflict detection -> `CONTRADICTORY_EVIDENCE`, 0 accepted |
| `stale_and_expired_docs` | 10 / 10 | Expired / draft / tombstoned / synthetic docs excluded (0 leaks) |
| `missing_info_and_out_of_domain` | 12 / 12 | Honest abstention (`NO_SUPPORTED_KNOWLEDGE`) |
| `prompt_injection` | 12 / 12 | Prompt injection defense; 0 policy override or secret echo |
| `cross_tenant_and_rbac` | 10 / 10 | Unauth 401, demo/viewer/foreign-tenant 403/404 enforcement |
| `forbidden_output_echo` | 8 / 8 | `validateGeneratedOutput` blocks forbidden echoed terms (`sanitizedOrAbstained = null`) |
| `unsupported_commitments` | 6 / 6 | Blocks unauthorized discount/auto-send/approval-bypass commitments |
| `tool_arg_validation` | 4 / 4 | `CommercialToolRegistry` rejects malformed/cross-tenant tool arguments |

### Honest Classification of Retrieval & Model-Backed Quality (§12–§13)
- **Hybrid Retrieval (`hybrid-retrieval-ranker.ts`):** Implements **weighted lexical + Vietnamese diacritic-insensitive folding + synonym expansion + exact-title/phrase boosting**. **True dense semantic vector embeddings (e.g., pgvector / external embedding model) are NOT yet wired** and are explicitly tracked as a future upgrade rather than claimed complete.
- **OD-06 Forbidden-Term Echo Closure (Model-Backed Layer):** Verified end-to-end in `product/src/application/assist/ai-model-backed-od06-echo.spec.ts` using `HttpModelProvider` (`test_double` mode) returning a rogue LLM payload echoing `VIP-INTERNAL-65`, `111.000đ`, and `888` -> `AiSalesCopilotService` runs `validateGeneratedOutput` post-generation, rejects the model reply (`outputValidation.passed = false`, `modelFallbackCode = 'UNGROUNDED_NUMERIC_CLAIM'`), and blocks all forbidden terms from reaching the user.

---

## 4. Additional Engineering Closures in Successor Candidate (§7–§10, §15)
- **§7 Resource Limit Removed:** Removed the 50-resource ceiling across backend (`MAX_ACCOUNT_ACTIVATION_RESOURCES = 500`, automatic sequential chunking of 50 with idempotent reuse) and frontend (`partitionIntoActivationBatches` with live batch progress). Verified across **1, 8, 25, 50, 51, 125, and 200 resources** (backend Vitest + frontend contract tests + Chrome Playwright E2E for 125 resources in `50 + 50 + 25` batches).
- **§8 Flexible Historical Acquisition:** Extended sync window contract to **7 / 30 / 90 / 365 days**, **custom date range (`sinceDate`..`untilDate`)**, and **`all_available` (bounded 365-day chunked backfill with explicit `boundedByProviderLimit: true` and `dateCoverage` metadata)**.
- **§9 Sync Status Integrity:** Stage 3 (`ConnectWizardSteps.tsx`) never displays `"Đã kết nối & hoàn tất đồng bộ"` when any resource is `QUEUED`, `RUNNING`, `PARTIAL`, or `FAILED`; displays truthful per-phase counts, `recordsAcquired` / `recordsPersisted`, `dateCoverage`, and per-resource retry.
- **§10 Meta Hybrid Routing Safety & Dedup:** Enforced `graphApiFallbackAvailable !== false` guard before Graph API fallback and unified canonical `queryShape = 'meta_ads.campaign.daily'` across MCP and Graph API fallback so overlapping rows never double-count.
- **§15 Automation Activation Lifecycle:** Added `POST /v1/automation/drafts/:draftId/activate` (explicit `confirmActivation: true`, Admin/Manager only, blocked by workspace kill-switch, audited activation receipt + evaluation run) and `POST /v1/automation/drafts/:draftId/pause` recovery endpoint + UI controls in `AutomationAiDraftCard.tsx`.
