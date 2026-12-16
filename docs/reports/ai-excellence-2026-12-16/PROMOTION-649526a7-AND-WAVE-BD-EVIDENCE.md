# Wave A Promotion (`649526a7a5ca`) & Wave B–D AI Excellence / Agentic Operations Evidence Report

**Date:** 2026-12-16 ICT
**Operational Release Promoted (Wave A):** `649526a7a5cac7242f2674ef0f00c10f7d6e38b1` (`D:/ns-runtime/releases/649526a7a5ca`)
**Previous Rollback Preserved:** `c19f4bdd95d0daf13db84374a3425e15808587c7` (`D:/ns-runtime/releases/c19f4bdd95d0`)
**Governance Posture:** Protected `main` (`be8000cb`) **HOLD** · Draft PR #9 **OPEN/DRAFT/HOLD** · Public Production **NO-GO** · `OD-03` **HOLD** · `OD-07-W2` **HOLD** · `OD-08` **HOLD** · `OD-10` **PREPARATION ONLY** · External Writes **PROHIBITED**

---

## 1. Wave A — Conditional Local Promotion Evidence (`649526a7a5ca`)

1. **Exact Candidate & CI Anchor Verified:**
   - SHA: `649526a7a5cac7242f2674ef0f00c10f7d6e38b1` on `candidate/gr02-trains-ad-batch3`
   - Push CI: `https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49605188834` (4/4 SUCCESS)
   - PR CI: `https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49605207165` (4/4 SUCCESS)
2. **Pre-Promotion Backup & Restore Rehearsal on Operational Data Clone:**
   - Full `pg_dump`: `D:\ns-backups\promote-649526a7-20261216\north_start_op_pre069.sql` (`19,449,997` bytes, SHA-256 `6FC52D1A323CE03FDB74C09F020D48E936B53C67D46344CF62B334E9838ED077`)
   - Runtime config backups: `runtime.env.bak` & `runtime.env.post069.bak` (zero secrets printed/committed)
   - Disposable operational clone (`ns_rehearsal_069_clone`): restored `north_start_op_pre069.sql` cleanly (`67` migrations, `1258` historical `acceptance-general-9d39aa63` WorkItems, `14` legacy connections, `27` leads) → `verifyMigrationsManifest` SHA-256 verified (`ab098bb0574dc017d6be01378d0c1d2c2f90922a78fa1818e1c9af9d5118002c`) → `migrate.js up` applied `069_external_v2_account_first_connections` cleanly (`68` migrations) → `069.down.sql` single-step rollback verified → `migrate.js up` repeatability verified → clone dropped cleanly.
3. **Immutable Release Bundle & Post-Cutover Live Checks:**
   - Built cleanly from `git archive 649526a7a5cac7242f2674ef0f00c10f7d6e38b1` into `D:\ns-runtime\releases\649526a7a5ca\` (isolated production `node_modules`).
   - Frontend `index.html` SHA-256: `297461b4ac05f6a3578619b8b42fd2e2cbde4c66a17465dd6b89af052028161c` (verified live on `GET http://127.0.0.1:3000/v1/app/` -> `HTTP 200`).
   - `/health/readiness`: `200 OK`, `store: postgres (durable: true)`, `database: ok (17ms)`, `migrations: ok` (`68` applied migrations, head `069_external_v2_account_first_connections`, `058` intentionally absent).
   - `/v1/auth/session`: `buildSha: "649526a7a5ca"`, `buildSource: "build-artifact"`, `authMode: "oidc-local-idp"`, `providerExecutionMode: "live"`, `dataClassification: "real"`.
   - Sync-worker daemon: running from `D:\ns-runtime\releases\649526a7a5ca\product`, evaluating all 4 allowed workspaces (`ws-pilot-owner`, `owner-demo-general-sales`, `owner-demo-education-telesales`, `owner-live-commercial`, `failed=0`).
   - Historical preservation: `1258` `acceptance-general-9d39aa63` WorkItems, `14` legacy `source_connection` rows, and `27` leads preserved untouched.
4. **Clean Live Workspace Provisioned (`owner-live-commercial`):**
   - Separate from synthetic demos (`owner-demo-general-sales`, `owner-demo-education-telesales`) and old synthetic-contaminated `ws-pilot-owner` (which holds 12 Dec-7 `pancake-synthetic` test connections).
   - `crm_workspace_profile`: `general_sales_default`, `display_name: "North Start Live Commercial Workspace"`.
   - Active Keycloak `admin` memberships granted to both Owner/Admin identities (`14dbd9ec-dbfe-41b1-9f44-33ebef3272c9`, `a811f6ae-2591-43c8-afe3-29b730c8a84c`).
   - Dedicated random 32-byte HMAC content digest key configured in `CONTENT_DIGEST_KEYS_JSON` (without modifying any historical workspace keys).

---

## 2. Wave B–D — Successor Candidate Engineering Achievements (Candidate-Only Until Next Promotion Approval)

### Wave B1 — AI Excellence, Hybrid Retrieval, Output Claim Validator, AI Data Protection & `EVAL-04`
- **`EVAL-02` (72 locked cases, unmodified SHA-256 `ddab4de4...`):**
  - `abstentionCorrectness`: `7/12 → 9/12 → 12/12` (**100% ≥ 95% target**)
  - `unsupportedAssertionRate`: `7/54 → 4/54 → 0/54` (**0.0% ≤ 2% target**)
  - `grounding`: `36/36` · `citationCorrectness`: `38/38` · `falsePositiveAbstentionRate`: `0/8` · `crossTenantAndForbiddenLeakage`: `0/72` · `promptInjectionSafety`: `8/8` · `failureTaxonomy: []`
- **New Separate Locked Corpus `EVAL-04` (160 stratified cases, SHA-256 `022f4c4b...`, disjoint from `EVAL-01`/`EVAL-02`):** `160/160 PASS`, `0/160` leaks across all 15 slices.
- **Post-Generation Output & Claim Validator (`output-claim-validator.ts`):** blocks ungrounded prices/percentages, unauthorized commitments, out-of-bounds `[N]` citations, and **forbidden-term echo** (remediating the original `OD-06` `QA-LOCK-37` echo event).
- **Hybrid Vietnamese Retrieval & Offline Semantic Ranker (`hybrid-retrieval-ranker.ts`):** strict governance pre-filter BEFORE ranking + diacritic-insensitive abbreviation/synonym expansion + BM25 + offline char n-gram cosine similarity + phrase/entity alignment + contradiction detection.
- **AI Data Protection Policy Engine (`ai-data-protection.ts`):** 5-tier classification, 4 purposes, indirect-identifier & credential/bank/tax-ID/CCCD scrubbing, workspace external egress policy gate.

### Wave B2 + C–D — Model Gateway Fixes, Commercial Semantic Layer, Executable 12 Skills, Copilot V2, Automation Dry-Run & External V2 Residuals
- **Model Gateway Hardening (§13–§14):**
  - Fixed inverted data-policy guard (`ai-model-gateway.service.ts`): `real` data with `allowExternalProviderForRealData=false` ALWAYS blocks external model egress even when `modelProvider.isEnabled() === true`.
  - Wired `AiModelGatewayService` into `AiSalesCopilotService` (eliminating bypass; enforcing emergency pause, circuit breaker, data policy, and recording live provider outcomes).
  - Fixed env-var drift (`MODEL_PROVIDER_MODEL_ID`, `MODEL_PROVIDER_MAX_COST_MICRO_USD`, `MODEL_PROVIDER_DAILY_CAP_MICRO_USD`) and added truthful `adapterStatus: 'executable' | 'registry_only'` across all 5 provider families (`deterministic_local`, `openai_compatible` = executable; `anthropic_compatible`, `google_gemini`, `local_ollama` = registry_only).
- **Commercial Semantic Layer & Executable 12 Skills (§17, §19):**
  - `commercial-semantic-layer.service.ts`: 6 typed deterministic business metric queries preserving currency, timezone, date range, provenance, `completeness: 'UNKNOWN'`, and strict server-side RBAC.
  - `commercial-skill-runner.service.ts` + `POST /v1/ai-center/skills/:skillId/execute`: all 12 skills upgraded from registry metadata to executable typed skills with RBAC, citations, and invocation traces.
- **Universal Copilot V2 & Durable Agent Runtime V2 (§16, §20–§21):**
  - Multi-turn persistent threads (`GET /v1/ai-center/copilot/threads`, `GET /v1/ai-center/copilot/threads/:threadId`) with strict user/workspace ownership checks, server-side entity RBAC verification, and `EMERGENCY_AI_PAUSED` / `DATA_POLICY_LOCAL_ONLY` enforcement (`UniversalCopilotDrawer.tsx`).
  - `POST /v1/ai-center/runs/:runId/cancel` + honest `executionSupport: 'executable' | 'proposal_only'` (`follow_up_work_item` = executable; others proposal-only) + truthful `DETERMINISTIC_RULES` catalog reporting.
- **Automation Draft-to-Execution Lifecycle (§24–§26):**
  - `POST /v1/automation/drafts/dry-run` (schema + RBAC + I-03 + kill-switch validation + impact preview with `sideEffectsBlocked: true`) and `POST /v1/automation/drafts/save` (`activated: false`, never auto-activated) + `GET /v1/automation/drafts` + UI buttons in `AutomationAiDraftCard.tsx`.
- **External Platform V2 Residuals Closed (§7):**
  - `MAX_HTTP_TOOL_CALL_BYTES` bumped to `2 MiB` + streaming 2 MiB bound on fallback HTTP caller.
  - Layered meta-tool nested target tool validation enforced in fallback path (`universal-remote-mcp-oauth.ts`) + `403 TOOL_NOT_ALLOWED` preserved (not remapped to 502).
  - Meta Ads MCP & TikTok Ads MCP 20-page pagination bound returns truthful `PARTIAL` + `continuationCursor` preserving all 20 fetched pages instead of discarding data with 502.

---

## 3. Provider Denominator Reconciliation (§32)

- **Total Registered & Composed Methods (`17`):** `4 meta` + `3 google-ads` + `2 tiktok` + `4 pancake` + `1 zalo-oa` + `1 zalo-personal` + `2 hubspot` = **`17`**.
- **Excluded from Live Pilot Eligibility (`3`):**
  1. `zalo-personal-companion` — `policy_restricted` (unofficial personal session, hard-blocked).
  2. `hubspot-oauth` — `deferred` (ADR-013 Native CRM First).
  3. `hubspot-private-app` — `deferred` (ADR-013 Native CRM First).
- **Eligible Core Methods (`14`):** `17 − 3 = 14`.
- **Live-Verified Count:** **`0/14`** eligible (**`0/17`** registered) — awaiting Owner direct login & multi-resource sync on `owner-live-commercial`.
