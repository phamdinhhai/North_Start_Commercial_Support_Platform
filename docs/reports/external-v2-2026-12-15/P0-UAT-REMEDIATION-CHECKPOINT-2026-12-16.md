# P0 Owner UAT Remediation — Resumable Execution Checkpoint (2026-12-16 ICT)

**Created:** 2026-12-16 10:18 ICT (quota-preservation checkpoint; zero partial edits)
**Dev Worktree:** `D:\AI-for-Enterprise\ns-integrated-candidate`
**Branch:** `candidate/gr02-trains-ad-batch3` (CLEAN at `d26e4693a72f6d851510c0f5646571a35cf0732d`)
**Hosted CI of `d26e469`:** **4/4 GREEN** on BOTH `push` (`49706916679`) & `pull_request` (`49706922910`)
**Running Local Operational Runtime (`:3000`):** Immutable `D:\ns-runtime\releases\649526a7a5ca` (`649526a7a5cac7242f2674ef0f00c10f7d6e38b1`, **68** migrations head `069_external_v2_account_first_connections`, `/health/readiness = ok`, clean real workspace `owner-live-commercial` provisioned with Owner `admin` membership + dedicated digest key + General Sales profile; rollback `c19f4bdd95d0` & backup `D:\ns-backups\promote-649526a7-20261216\north_start_op_pre069.sql` SHA-256 `6FC52D1A323CE03FDB74C09F020D48E936B53C67D46344CF62B334E9838ED077` preserved intact).

---

## 1. Completed & Verified Before Quota Checkpoint

1. **Wave A — Local Operational Promotion (`649526a7a5ca`):** COMPLETE & LIVE on http://127.0.0.1:3000/v1/app/.
2. **Wave B1 — AI Excellence (`d26e469`, 4/4 Hosted CI GREEN):**
   - `EVAL-02` (72 locked cases, untouched): **`12/12` (100%) abstention**, **`0/54` (0.0%) unsupported**, `36/36` grounding, `38/38` citations, `0/8` FP, `0/72` leakage, `8/8` injection safety (`failureTaxonomy: []`).
   - `EVAL-04` (160 new stratified locked cases, SHA-256 `022f4c4b...`): **`160/160 PASS`**, `0/160` leaks.
   - `output-claim-validator.ts` (closes OD-06 forbidden-term echo), `hybrid-retrieval-ranker.ts`, `ai-data-protection.ts`, `AI-FAILURE-RECONCILIATION-AND-EVAL04-REPORT.md`.
3. **Wave B2 + C–D — AI Platform, Copilot V2, Skills, Automation & External V2 Residuals (`d26e469`, 4/4 Hosted CI GREEN):**
   - Fixed inverted data-policy guard in `ai-model-gateway.service.ts`, wired `AiSalesCopilotService` through gateway, truthful `executable` vs `registry_only` provider families, fixed env-var drift.
   - `commercial-semantic-layer.service.ts` (6 typed queries), `commercial-skill-runner.service.ts` (all 12 skills executable via `POST /v1/ai-center/skills/:skillId/execute`), Universal Copilot V2 multi-turn threads + server-side entity auth, `POST /v1/ai-center/runs/:runId/cancel`.
   - Automation `POST /v1/automation/drafts/dry-run` + `POST /v1/automation/drafts/save` (`activated: false`) + UI buttons.
   - External V2 residuals: 2 MiB `MAX_HTTP_TOOL_CALL_BYTES`, fallback streaming 2 MiB cap + layered nested-tool guard, `403 TOOL_NOT_ALLOWED` preserved, Meta/TikTok 20-page cap returns truthful `PARTIAL` + `continuationCursor`.
   - Reconciled `CANONICAL_LEDGER.json` (`32` findings, `66` parent backlog, exact `0/14` vs `0/17` provider denominators).
4. **P0 Owner UAT Rejection Investigation — 100% COMPLETE (3 Independent Sources):**
   - **Live `:3000` & `north_start_op` Forensics:**
     - **TikTok (`tiktok-ads-mcp`):** OAuth 2.1 + DCR succeeded (`oauth_mcp_pending_state.consumed_at` recorded, `oauth_exchanged_grant` saved `mcp-grant-...` at `status=pending, activation_phase=none`), but UI never transitioned to Stage 2 / never persisted `integration_parent_account`.
     - **Meta (`meta-ads-mcp`):** `POST /mcp/meta-ads-mcp/discover` returned 8 accounts (`201`), created 1 legacy `source_connection` (`act_1495026762143307`), wrote **0 rows** to `integration_parent_account`, and `POST /v1/integrations/connections/:connectionId/sync` failed `503 SYNC_UNAVAILABLE` with `integration_sync_job.connector_id = NULL`.
     - **Pancake (`pancake-remote-mcp`):** `POST /mcp/pancake-remote-mcp/oauth/start` returned `503` (3 times), `oauth_mcp_pending_state` stuck `consumed_at=NULL`.
     - **Demo workspace trap:** Live session defaulted to `owner-demo-education-telesales` instead of clean `owner-live-commercial` without warning in Integration Center.
   - **MarCom-OS (`D:\AI-for-Enterprise\MarCom-OS`) Live Reference Audit (`e102bf82`):**
     - **Meta Ads:** Blocks public DCR → System User Token is zero-friction path; Meta MCP (`https://mcp.facebook.com/ads`) requires `{ client_conversation_id: <20-char>, scheduled_task_run: true }` on every `ads_*` tool call, JSON-parses stringified `ad_accounts`/`ad_entities` + `{ value, unit }` metrics, AND **must hybridize with Meta Graph API `v27.0`** (`/me/adaccounts` & `/act_{id}/insights` 30-day chunks, core-field fallback, 429 retry) for accounts where `is_ads_mcp_enabled=false` or MCP 500s. Meta OAuth has no `refresh_token` (use `fb_exchange_token` 60-day renewal).
     - **TikTok Business MCP (`tt-ads-mcp-layer` v4.0.0 live-verified):** OAuth 2.0 + S256 PKCE + DCR (`token_endpoint_auth_method: "none"`) + RFC 8707 `resource=<cleanEndpoint>` on authorize/token/refresh + mandatory trailing slashes; `auth_advertiser_get` → enrich via `advertiser_info_get` (chunks of 20); `report_integrated_get` via layered `call_tool`/`execute_tool`, <= 30-day chunks, HTTP 200 `code !== 0` check, `40100` backoff retry, dynamic `Invalid metric fields: [...]` pruning.
     - **Pancake Chat:** NOT in MarCom-OS (only fixture Pancake POS `pos.pages.fm`). North Start's own Account-Level User Access Token (`pages.fm/api/v1/pages` → `generate_page_access_token`) is the canonical working path.
   - **North Start UI & Backend Root-Cause Audit (`4978ed99` — All 10 Owner Screenshot Defects Pinpointed):**
     1. Single-select `<select>` on 8 Meta accounts: `UniversalMcpWizardPanel.tsx:227-234`.
     2. Manual Ad Account ID / Page ID visible after discovery: `UniversalMcpWizardPanel.tsx:235-238`, `ConnectWizard.tsx:415-427`.
     3. Resource-specific connect button inside Step 1: `UniversalMcpWizardPanel.tsx:245-250`, `ConnectWizard.tsx:438-441`.
     4. Stuck in Step 1 after discovery: `ConnectWizard.tsx:318` (`activeStage` ignores direct-token discovery).
     5. Multiple auth forms stacked: `ConnectWizard.tsx:381-469` (`showLegacyMcpForm` / `showTokenFallback` stack `ConnectorCredentialForm` below MCP/OAuth panels).
     6. Duplicate System User Token inputs: `UniversalMcpWizardPanel.tsx:196-199` + `McpConnectStep.tsx:5-22`.
     7. Broken OAuth primary CTA (`503 OAUTH_APP_NOT_CONFIGURED`): `universal-remote-mcp.service.ts:115` sets `configured = profile.supportsDirectToken` (`true`) even when `source === 'direct_token_only'` → `UniversalMcpWizardPanel.tsx:107` flips `isOneClickOAuth = true`.
     8. Contradictory copy ("không cần tạo Meta App" above OAuth CTA): `ConnectWizardSteps.tsx:50-58`.
     9. Technical MCP jargon/endpoints/HTTP headers exposed in ordinary UI: `UniversalMcpWizardPanel.tsx:200-220`, `mcp-connect-helpers.ts:32-37`, `McpConnectStep.tsx:14-18`, `epx-profiles.ts:200-210`, `ParentAccountsStrip.tsx:84,99`.
     10. Parent Accounts UI permanently empty (`ParentAccountsStrip.tsx:47` reads `res.accounts`, backend returns `{ items }`); N=1 bypasses `/activate-bulk` (`OAuthConnectStep.tsx:230-255`, `McpOAuthGrantPanel.tsx:92-104`); bulk sync drops N-1 bindings (`ConnectWizard.tsx:271-292`); `activateNativeGrantBulk` (`account-first-integration.service.ts:288-347`) and all direct-token flows never persist `integration_parent_account` / `integration_discovered_resource` / `integration_resource_binding`.

---

## 2. Exact Next Steps When Quota Resumes (Zero Rediscovery Needed!)

Start directly at **Step 1 (Backend P0)** on clean `d26e4693a72f6d851510c0f5646571a35cf0732d`:

### Step 1 — Backend P0 Account-First & Live Meta / TikTok / Pancake Fixes (`product/src/`)
1. `universal-remote-mcp.service.ts` + `universal-remote-mcp-helpers.ts` + `official-mcp-profiles.ts`:
   - Add `oauthConfigured: boolean` (`true` ONLY for `workspace | deployment | dcr_automatic`; `false` for `direct_token_only`). Ensure `pancake-remote-mcp` is `oauthConfigured: false` unless app configured.
   - Inject `{ client_conversation_id, scheduled_task_run: true }` on Meta MCP `ads_*` calls; parse stringified JSON + `{ value, unit }`; hybridize Meta discovery & insights sync with Meta Graph API `v27.0` (`/me/adaccounts` & `/act_{id}/insights`).
   - Fix `connector_id = NULL` / `503 SYNC_UNAVAILABLE` in `integration-sync.service.ts` / `connector-sync-dispatcher.ts` for `meta-ads` (`meta-ads-mcp`) connections.
   - Paginate TikTok `auth_advertiser_get` + enrich via `advertiser_info_get` (batches of 20); support `tt-ads-mcp-layer` layered `report_integrated_get` sync + 30-day chunking + `40100` retry + dynamic invalid-metric pruning; persist `integration_parent_account` on `handleOAuthCallback`.
   - Surface Pancake inactivated pages (`isQueryable: false`) + capabilities; mark Google Ads MCC nodes `isQueryable: false`; map upstream 401 → 422 (`TOKEN_VALIDATION_FAILED`).
2. `account-first-direct-token.ts` [NEW] + `account-first-integration.service.ts` + `account-first-integration.controller.ts` + `connectors.module.ts`:
   - Mount `POST /v1/integrations/accounts/authenticate-token`, `GET /accounts` (`{ items, accounts: items }`), `GET /accounts/:accountId/resources`, `POST /accounts/:accountId/discover`, `POST /accounts/:accountId/bindings` (1..50 incl. N=1 & native OAuth, server-side Pancake page token derivation), `POST /accounts/:accountId/sync` (all N bound connections), `POST /accounts/:accountId/revoke`.

### Step 2 — Frontend P0 Account-First 3-Stage Integration Center (`frontend/src/modules/integrations/`)
1. Create `AccountAuthStep.tsx` (Stage 1: single active form, truthful `oauthConfigured` recommendation, zero Resource IDs/MCP URLs/HTTP headers/jargon, demo-workspace warning banner) + `ResourceExplorerStep.tsx` (Stage 2: auto-entered after auth, `MultiResourcePicker` with search/grouping/select-all/capabilities/sync-window/bulk-bind/bulk-sync/retry-discovery).
2. Refactor `ConnectWizard.tsx` (clean 3-stage state machine), `MultiResourcePicker.tsx`, `ParentAccountsStrip.tsx` (fix `res.items ?? res.accounts`, add `"Quản lý nguồn"`), `ConnectWizardSteps.tsx`, `epx-profiles.ts`, `ProviderCatalog.tsx`, `mcp-connect-helpers.ts`.
3. Remove legacy duplicate files (`UniversalMcpWizardPanel.tsx`, `McpOAuthGrantPanel.tsx`, `OAuthConnectStep.tsx`, `PancakePageDiscoveryPanel.tsx`, `McpConnectStep.tsx`).
4. Add permanent Account-First UX Non-Regression Gate (§24) in `epx-redesign.test.mjs` & align contract tests.

### Step 3 — Mandatory Browser Acceptance (§12, §23), Hosted CI 4/4 & Promotion Package
1. Add Playwright spec `product/e2e/oidc/account-first-integration.browser.spec.ts` (8-account Meta fixture + screenshots of Stages 1–3, multi-Page Pancake, 25-advertiser paginated TikTok, Google MCC hierarchy, missing OAuth fallback, revocation).
2. Verify `typecheck`, `lint`, `architecture:check:strict`, backend + frontend tests, commit & push to `candidate/gr02-trains-ad-batch3`, confirm Hosted CI 4/4 GREEN.
3. Submit exact verified successor SHA for Owner promotion approval onto `:3000` (do NOT mutate running `D:\ns-runtime\releases\649526a7a5ca` in-place!).
