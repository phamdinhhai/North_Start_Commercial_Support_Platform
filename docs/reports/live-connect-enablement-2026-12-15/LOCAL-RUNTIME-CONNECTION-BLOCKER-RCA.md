# Local Runtime Connection Blocker — Root Cause Analysis (RCA)

**Date:** 2026-12-15 ICT  
**Directive:** `NORTH START — OWNER DIRECTIVE: LIVE PRODUCT ENABLEMENT, EXTERNAL PLATFORM CONNECTION & INTEGRATION CENTER PRODUCTIZATION` (§3, §4, §16)  
**Target Local Product URL:** `http://127.0.0.1:3000/v1/app/#/integrations`

---

## 1. Authoritative Reconciled Local Runtime Manifest

| Dimension | Verified State on Host (2026-12-15 ICT) | Evidence Source |
|---|---|---|
| **API & Frontend Build SHA** | `ac46ae136f3c3a2986ed95fef195396027044ef2` (H1 immutable release) | `D:\ns-runtime\releases\ac46ae136f3c\product\dist\build-identity.json` |
| **API & Sync-Worker Runtime** | `node dist/main.js` on `127.0.0.1:3000` + `node dist/scripts/sync-worker.js` | `D:\ns-runtime\releases\ac46ae136f3c\product\.runtime-local\state.json` |
| **Rollback Release Preserved** | `307ab0e907388d07e7fe0299a3abf5cf75cdde49` | `D:\ns-runtime\releases\307ab0e90738\` |
| **Readiness Endpoint** | `GET http://127.0.0.1:3000/health/readiness` → **`200 OK`** (`store: postgres durable`, `database: ok`, `migrations: ok`) | Live HTTP probe |
| **Deployment Classification** | `DEPLOYMENT_MODE=local`, `NODE_ENV=development`, `PILOT_STORE_MODE=postgres` | `runtime.env` (keys inspected, secrets redacted) |
| **Identity & Auth Mode** | `AUTH_MODE=oidc`, `OIDC_BROWSER_ENABLED=true`, `OIDC_BROWSER_ORIGIN=http://127.0.0.1:3000`, Keycloak `ns-op-kc-keycloak-1` (`:8081/realms/north-start`, **healthy**) | Docker inspect + `runtime.env` |
| **Operational Database** | `ns-op-pg-55460` (`postgres://north_start@127.0.0.1:55460/north_start_op`), **`66` applied migrations**, head `067_ai_budget_and_automation_action_index` | `psql` read-only inspection |
| **Active Owner Workspace** | `ws-pilot-owner` (`North Start Pilot Workspace`, `profile_key: null` default); other DB workspaces: `acceptance-general-9d39aa63` (`general_sales_default`), `acceptance-education-9d39aa63` (`education_telesales_sashi`), plus 2 historical test workspaces | `workspace` + `crm_workspace_profile` |
| **Owner Account & RBAC** | `user_id=14dbd9ec-dbfe-41b1-9f44-33ebef3272c9`, `identity_id=2fdce909-9b54-400a-a577-105904b989c4`, `workspace_id=ws-pilot-owner`, `base_role=admin`, `status=active` | `platform_user` + `memberships` |
| **Provider Execution Mode** | **`PROVIDER_EXECUTION_MODE=disabled`** | `runtime.env` (**PRIMARY BLOCKER #1**) |
| **Scoped Activation Allowlist** | **`PROVIDER_READ_PILOT_ALLOWLIST_JSON` UNSET** | `runtime.env` (**PRIMARY BLOCKER #2**) |
| **Credential Custody Store** | **`CREDENTIAL_CUSTODY_KEY` SET** (`AES-256-GCM` ready); `connector_credential` has `0` active rows (`1` revoked test row in `cred-int-2f7d216c-...`) | `runtime.env` + `connector_credential` |
| **Provider App Configurations** | **`0` rows** in `workspace_integration_app_config` across all workspaces | `workspace_integration_app_config` |
| **Existing Connections (`ws-pilot-owner`)** | `12` `pancake` (`pancake-synthetic`, active) + `1` `google-ads` (`google-ads-reporting`, active) — prior synthetic/fixture rows; **`0/17` live connections** | `source_connection` |
| **Feature Flags** | `KNOWLEDGE_ENABLED=true`, `ATTENTION_ENABLED=true`, `DISTRIBUTION_ENABLED=true`, `MODEL_PROVIDER_MODE=disabled` | `runtime.env` |

---

## 2. End-to-End Blocking Path Trace (Backend Policy → API → Frontend UI)

1. **Runtime Policy Evaluation (`product/src/application/integration/provider-scoped-activation.ts`):**
   - `resolveRuntimeClassification(process.env)` reads `PROVIDER_EXECUTION_MODE=disabled`.
   - `parseScopedReadPilotAllowlist(process.env)` sees `PROVIDER_READ_PILOT_ALLOWLIST_JSON` unset and fails closed to `entries: []`.
   - `listActiveScopedPilotConnectorsForWorkspace('ws-pilot-owner', ...)` returns an empty `Set<string>()`.
2. **Eligibility Projection (`GET /v1/integrations/eligibility` → `IntegrationEligibilityService.project()`):**
   - For all 16 non-restricted connectors (`pancake-*`, `meta-*`, `google-ads-*`, `tiktok-*`, `zalo-oa-oauth`, `hubspot-*`), `resolveEligibility()` returns `eligibility: 'disabled_by_operator'`.
   - For `zalo-personal-companion`, `resolveEligibility()` returns `eligibility: 'restricted_policy'` (`POLICY_RESTRICTED`).
   - `buildPrimaryBlocker()` emits `primaryBlocker: { code: 'PROVIDER_EXECUTION_DISABLED', owner: 'platform_operator', ... }`.
   - `workspaceActiveConnectionCount` truthfully reports `0` (excluding the `13` synthetic rows in `ws-pilot-owner`).
3. **Frontend Wizard Blocking State (`frontend/src/modules/integrations/ConnectWizard.tsx:336` + `ConnectWizardSteps.tsx:217-329`):**
   - `isConnectorExecutionBlocked()` evaluates `entry.eligibility === 'disabled_by_operator'` → `providerExecutionDisabled = true`.
   - Line 336 of `ConnectWizard.tsx` short-circuits directly to `<CalmUnavailableView />`:
     - Displays `"Kết nối chưa được bật cho không gian này. Quản trị viên hệ thống cần cho phép kết nối <Platform> trước khi bạn tiếp tục."`
     - Because ALL connectors are `disabled_by_operator`, `eligibleAlternatives` is `[]` — **the Owner had NO UI control to switch methods** (e.g., from `meta-ads-mcp` → `meta-system-user-token` → `meta-ads-oauth`, or `google-ads-oauth` → `google-ads-service-account`, or `pancake-page-token-api` → `pancake-remote-mcp`).
     - `<details data-testid="admin-prepare-config-disclosure">` was **collapsed by default** and hid the write-only Provider App configuration form (`PUT /v1/integrations/app-configs/:family`, which actually ALREADY works while `PROVIDER_EXECUTION_MODE=disabled`).
     - `OAUTH_FAMILY_BY_CONNECTOR` inaccurately mapped `meta-ads-mcp`, `google-ads-mcp`, and `tiktok-ads-mcp` to OAuth App forms even though they support Direct Token / Sidecar / Auto-DCR without pre-registering a Workspace OAuth App.
     - Neither the active `workspaceId` (`ws-pilot-owner`), the exact backend `primaryBlocker.code`, nor per-provider localhost-vs-HTTPS callback rules were surfaced.

---

## 3. Ten-Category Root Cause Classification Matrix (§3)

| # | Blocker Category | Status on `:3000` | Exact Finding & Disposition |
|---|---|---|---|
| 1 | **Runtime configuration** | **PRIMARY BLOCKER** | `PROVIDER_EXECUTION_MODE=disabled` and `PROVIDER_READ_PILOT_ALLOWLIST_JSON` unset in `runtime.env`. Fix: activate fail-closed scoped read-only allowlist via Owner-approved `SCOPED-LIVE-READ-ACTIVATION-DECISION-PACKAGE.md` (NEVER global unrestricted live mode). |
| 2 | **Workspace authorization** | **PRIMARY BLOCKER** | Workspace `ws-pilot-owner` is not allowlisted for any connector in `PROVIDER_READ_PILOT_ALLOWLIST_JSON`. |
| 3 | **Missing provider application** | **SECONDARY (OAuth-only)** | `workspace_integration_app_config` has `0` rows. Blocks ONLY true OAuth App methods (`google-ads-oauth`, `meta-ads-oauth`, `meta-lead-ads-oauth` OAuth flow, `tiktok-ads-oauth`, `zalo-oa-oauth`). Does **NOT** block zero-App methods (`pancake-page-token-api`, `pancake-remote-mcp`, `meta-system-user-token`, `meta-ads-mcp` Employee System User, `google-ads-service-account`, `tiktok-ads-mcp` Direct Bearer). |
| 4 | **Credential store configuration** | **NOT BLOCKING (READY)** | `CREDENTIAL_CUSTODY_KEY` is configured and PostgreSQL custody (`connector_credential`, `workspace_integration_app_config`) is healthy. |
| 5 | **Incomplete connector implementation** | **PARTIAL (FIXED IN SUCCESSOR)** | `google-ads-service-account-connector.service.ts` still required `developerToken` despite Google sunsetting Developer Tokens on Sept 9, 2026 (**FIXED** in successor commit). `google-ads-mcp` still requires an external operator-hosted HTTPS sidecar (`NORTHSTAR_GOOGLE_ADS_MCP_SIDECAR_URL`). |
| 6 | **Missing authentication strategy** | **NOT BLOCKING** | Direct Token, System User Token, Page Access Token, Service Account RS256 JWT, OAuth 2.0/2.1, and Official Remote MCP are all implemented and composed across the 17 registered methods. |
| 7 | **Unsupported callback or redirect URI** | **PROVIDER-SPECIFIC** | Local runtime derives `http://127.0.0.1:3000/v1/integrations/oauth/<connector>/callback`. Google Cloud OAuth accepts `127.0.0.1` loopback; Meta accepts `localhost` in Development Mode (Live requires HTTPS); TikTok OAuth & Zalo OA require public HTTPS redirect URIs (use `tiktok-ads-mcp` Bearer Token or HTTPS tunnel locally). |
| 8 | **Insufficient RBAC** | **NOT BLOCKING** | Owner `14dbd9ec-dbfe-41b1-9f44-33ebef3272c9` has active `base_role = admin` on `ws-pilot-owner`. |
| 9 | **Provider-side approval** | **PROVIDER-SPECIFIC** | Pancake Chat/POS: none. Meta Lead Forms & Meta Ads: Development Mode works immediately for app admins/testers on owned assets; Live/Public requires App Review + Business Verification. Google Ads: Cloud Project `Test`/`Explorer` (2,880 ops/day auto-approved) works without Developer Token. TikTok Ads: Business account / MCP OAuth or Marketing API app approval. |
| 10 | **Incorrect UI state projection** | **PRIMARY UX BLOCKER (FIXED IN SUCCESSOR)** | `CalmUnavailableView` trapped Admin in a dead-end card with hidden methods, collapsed preparation drawer, inaccurate OAuth-App gating for MCP connectors, and no `workspaceId`/localhost-callback guidance (**FIXED** via `ConnectPreparationPanel.tsx`, `EpxInlineAppConfig.tsx`, and `IntegrationEligibilityService`). |

---

## 4. Critical H1 vs H2 Allowlist Schema Compatibility Boundary (§4)

| Runtime Build | Accepted Keys in `PROVIDER_READ_PILOT_ALLOWLIST_JSON` | Behavior if Extended Fields Supplied |
|---|---|---|
| **Currently Running H1 (`ac46ae1`)** | `workspaceId`, `connectorIds`, `operations`, `expiresAt` | **FAILS CLOSED** (`Unexpected allowlist field`) if `allowedPageIds`, `allowedConversationIds`, `maxMessages`, or `maxConversations` are included. |
| **Successor H2 + Enablement (`candidate/gr02-trains-ad-batch3`, migration `068`)** | Above 4 keys **PLUS** `allowedPageIds`, `allowedConversationIds`, `maxMessages` (`1..50`), `maxConversations` (`1..100`) + `POLICY_RESTRICTED_PILOT_CONNECTOR_IDS` (`zalo-personal-companion` hard-blocked) | Enforces server-side page/conversation bounds + ships the fixed Google Ads SA & Integration Center Preparation UX. |

> **Governance Enforcement:** Do NOT apply H2 allowlist keys to the H1 (`ac46ae1`) runtime, and do NOT promote the H2 + Enablement artifact or modify live `runtime.env` without explicit Owner approval of `SCOPED-LIVE-READ-ACTIVATION-DECISION-PACKAGE.md`.
