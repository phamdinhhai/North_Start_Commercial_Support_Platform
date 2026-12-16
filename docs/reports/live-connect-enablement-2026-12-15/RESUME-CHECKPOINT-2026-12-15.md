# North Start — P0 Live Product Enablement Resume Checkpoint (2026-12-15 ICT)

> **Purpose:** Preserve 100% of verified runtime reconciliation, root-cause analysis, Dec 2026 official provider research, and exact remaining implementation plan for the `LIVE PRODUCT ENABLEMENT, EXTERNAL PLATFORM CONNECTION & INTEGRATION CENTER PRODUCTIZATION` directive so execution can resume immediately with zero rework.

---

## 1. Exact Git, CI & Live Runtime State (Verified 2026-12-15 16:13 ICT)

| Anchor | Verified Identity / State |
|---|---|
| **Active Dev Worktree** | `D:\AI-for-Enterprise\ns-integrated-candidate` — branch `candidate/gr02-trains-ad-batch3` (CLEAN working tree) |
| **Latest Verified Commit (Draft PR #9)** | `3a0552d2b44e4d01a1b8cff015ec9bc0013514bd` (H2 Agentic Commercial Operations + `OD-06` Benchmark + Distribution 404 fix; `67` migrations, head `068`) |
| **Hosted CI (`3a0552d`)** | Push `49502604230` (**4/4 SUCCESS**), PR #9 `49502613464` (**4/4 SUCCESS**) |
| **Protected `main`** | `be8000cbe14d6802e3ddee111ac5b0d7d8d73b93` (HOLD — untouched) |
| **Live Local Runtime (`:3000`)** | Immutable H1 release `ac46ae136f3c3a2986ed95fef195396027044ef2` at `D:\ns-runtime\releases\ac46ae136f3c\product` (`dist/main.js` PID `77044`, `dist/scripts/sync-worker.js` PID `73164`; rollback preserved at `D:\ns-runtime\releases\307ab0e90738\`) |
| **Live Readiness** | `GET http://127.0.0.1:3000/health/readiness` = **`200 OK`** (`store: postgres durable`, `database: ok`, `migrations: ok`) |
| **Operational DB** | `ns-op-pg-55460` (`postgres://north_start@127.0.0.1:55460/north_start_op`, `66` applied migrations, head `067_ai_budget_and_automation_action_index`) |
| **Keycloak OIDC** | `ns-op-kc-keycloak-1` (`http://127.0.0.1:8081/realms/north-start`, **healthy**; H2 permissions fixed & backed up to `D:\ns-backups\keycloak-h2-20261215\keycloakdb.mv.db`) |
| **DB Backup** | `D:\ns-backups\h1-promote-20261215\north_start_op_pre067.sql` (`19,258,496 bytes`, SHA-256 `DCBDF48465435CB9E945F57F0D48BEF5724E7D057855369C2022CE7ECF831775`) |

---

## 2. Exact Root Cause of Owner's Immediate Blocker (`http://127.0.0.1:3000/v1/app/#/integrations`)

When the Owner attempted to connect Meta Ads, TikTok Ads, Google Ads, Pancake Chat, or Meta Lead Forms, the UI blocked with `"Kết nối chưa được bật cho không gian này. Quản trị viên hệ thống cần cho phép kết nối trước khi bạn tiếp tục."`

### Verified Blocking Chain (Backend Policy → Eligibility API → Frontend UI)
1. **Primary Blocker #1 — Runtime Policy Config:** `D:\ns-runtime\releases\ac46ae136f3c\product\.runtime-local\runtime.env` sets `PROVIDER_EXECUTION_MODE=disabled` and leaves `PROVIDER_READ_PILOT_ALLOWLIST_JSON` **UNSET**.
   - **Verified NOT blocking:**
     - **RBAC:** Owner user `14dbd9ec-dbfe-41b1-9f44-33ebef3272c9` has active `base_role = 'admin'` in `ws-pilot-owner` (`North Start Pilot Workspace`).
     - **Credential Store:** `CREDENTIAL_CUSTODY_KEY` is ALREADY SET (`AES-256-GCM` ready).
     - **Provider App Config API:** `WorkspaceIntegrationAppConfigController` (`GET`/`PUT`/`DELETE /v1/integrations/app-configs/:providerFamily`) ALREADY works even when `PROVIDER_EXECUTION_MODE=disabled` (DB currently has `0` rows in `workspace_integration_app_config`).
2. **Primary Blocker #2 — UI Dead-End State Projection (`ConnectWizard.tsx:336` + `ConnectWizardSteps.tsx:217-329`):**
   - `ConnectWizard.tsx:336` short-circuits into `<CalmUnavailableView />` whenever `providerExecutionDisabled && !pendingGrantId`.
   - Because `PROVIDER_EXECUTION_MODE=disabled` blocks all connectors simultaneously, `eligibleAlternatives` is `[]`, so the UI hides ALL alternative methods (Direct Token / System User Token / Service Account / OAuth / Remote MCP) — the Owner cannot compare methods or switch to zero-OAuth-App paths!
   - `<details data-testid="admin-prepare-config-disclosure">` is collapsed by default, and `EpxInlineAppConfig.tsx` (`OAUTH_FAMILY_BY_CONNECTOR`) inaccurately maps `meta-ads-mcp`, `google-ads-mcp`, and `tiktok-ads-mcp` to Workspace OAuth App forms even when they use Direct Token / Sidecar / Auto-DCR.
   - The card does not surface the active `workspaceId` (`ws-pilot-owner`), exact dynamic blocker code (`primaryBlocker.code`), required fields checklist, or per-provider localhost-vs-HTTPS callback policy.
3. **Primary Blocker #3 — Residual Google Ads Service Account Defect (`GR02-E-06`/`GR02-E-07`):**
   - `google-ads-oauth-connector.service.ts` already made `developerToken` optional, **BUT** `product/src/application/integration/google-ads-service-account-connector.service.ts` (lines 85, 168, 207, 290, 317, 347) and `google-ads-sa-auth.ts` STILL require `developerToken` fail-closed and send `developer-token` unconditionally, despite Google sunsetting Developer Tokens on **September 9, 2026**.
4. **Critical H1 vs H2 Allowlist Schema Compatibility Boundary (§4):**
   - Running **H1 (`ac46ae1`)** `provider-scoped-activation.ts` ONLY permits keys: `workspaceId`, `connectorIds`, `operations`, `expiresAt`. Passing H2 fields (`allowedPageIds`, `allowedConversationIds`, `maxMessages`, `maxConversations`) into H1 **FAILS CLOSED** (`Unexpected allowlist field`).
   - Successor **H2 (`3a0552d`+)** adds server-side resource bounds (`allowedPageIds`, `allowedConversationIds`, `maxMessages` 1..50, `maxConversations` 1..100) AND blocks `zalo-personal-companion` via `POLICY_RESTRICTED_PILOT_CONNECTOR_IDS`.

---

## 3. Revalidated Official Provider Auth Truth (Live Dec 2026)

| Platform | Priority Methods (Fastest Zero-App Path First) | Key 2026 Findings & Localhost Callback Reality |
|---|---|---|
| **Pancake Chat (`P0-A`)** | 1. `pancake-page-token-api` (Direct Page Access Token REST)<br>2. `pancake-remote-mcp` (`https://mcp.pancake.biz/mcp`, `X-Pancake-Page-Access-Token`) | **ZERO OAuth App registration needed.** Non-expiring Page Access Token until revoked. Fastest first live read-only pilot! |
| **Meta Lead Forms (`P0-B`)** | `meta-lead-ads-oauth` (Direct Page Access Token OR OAuth 2.0) | Scopes: `leads_retrieval`, `pages_read_engagement`, `pages_show_list` (excludes `pages_messaging`). Development Mode works immediately for app admins/testers on owned Pages; Live requires App Review + Business Verification. |
| **Meta Ads (`P0-C`)** | 1. `meta-ads-mcp` (`https://mcp.facebook.com/ads`, Employee System User Token — no OAuth App)<br>2. `meta-system-user-token` (non-expiring System User Token, `ads_read` — no OAuth App)<br>3. `meta-ads-oauth` (OAuth 2.0) | Employee System User Token / Business System User Token bypasses OAuth App callback requirements completely. OAuth supports localhost in Development Mode; Live requires HTTPS. |
| **Google Ads (`P0-D`)** | 1. `google-ads-oauth` (OAuth 2.0, `adwords`)<br>2. `google-ads-service-account` (RS256 JWT-bearer)<br>3. `google-ads-mcp` (Self-Hosted Sidecar ONLY) | **Sept 9, 2026:** Developer Tokens officially **sunset** (optional & ignored). Access levels (`Test`, `Explorer` 2,880 ops/day auto-approved, `Basic` 15,000 ops/day, `Standard`) attach to Google Cloud Projects. Google supports `http://127.0.0.1:3000/...` loopback callback for testing. Google does NOT host a public remote Google Ads MCP. |
| **TikTok Ads (`P0-E`)** | 1. `tiktok-ads-mcp` (`https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer` ~40 tools OR `tt-ads-mcp-flat` ~400 tools; Auto-DCR OAuth 2.1 or Direct Bearer `mcp:tt4b`)<br>2. `tiktok-ads-oauth` (Marketing API OAuth) | Both official TikTok MCP endpoints are already registered in `official-mcp-profiles.ts`. TikTok OAuth portal requires HTTPS redirect URI (`http://127.0.0.1` rejected in production portal) → use `tiktok-ads-mcp` Direct Bearer Token or HTTPS tunnel. |

---

## 4. Exact Remaining Work When Resuming (Zero Rework Needed)

1. **Backend (`product/src/application/integration/`):**
   - `google-ads-sa-auth.ts` + `google-ads-service-account-connector.service.ts` + `.spec.ts`: make `developerToken` optional (`string | null`), emit `developer-token` header only when provided; remove `'developer-token-bundle'` from `connector-registry-ads.ts` (`google-ads-service-account`).
   - `workspace-integration-app-config.ts` + `ports/workspace-oauth-config.ts`: add `callbackLocalhostPolicy` + `callbackLocalhostNoticeVi` per family (`google-ads` supported loopback, `meta` dev_mode_or_https, `tiktok`/`zalo-oa` https_required).
   - `integration-eligibility.service.ts`: set `safeCanPrepare: true` for `PROVIDER_EXECUTION_DISABLED`; expose `requiresWorkspaceOAuthApp: boolean` (`true` ONLY for the 5 true OAuth connectors).
2. **Frontend (`frontend/src/modules/integrations/`):**
   - Create `ConnectPreparationPanel.tsx` (`< 250` lines) and wire into `ConnectWizardSteps.tsx` (`CalmUnavailableView`) & `ConnectWizard.tsx`: always-visible `epx-method-switcher` (even when disabled), `open={isAdmin}` on `admin-prepare-config-disclosure`, copyable `workspaceId`, dynamic `primaryBlocker.code`, accurate `requiresWorkspaceOAuthApp` check in `EpxInlineAppConfig.tsx`, localhost-vs-HTTPS callback notice, Google Ads Sept 2026 notice, TikTok Layered/Flat note.
   - **CRITICAL:** Preserve EVERY regex in `frontend/src/modules/integrations/epx-redesign.test.mjs` (3 tabs, `< 500` lines/file, zero `localStorage`/`sessionStorage`, zero forbidden jargon `JSON-RPC|PKCE|Auto-DCR|PROVIDER_EXECUTION_MODE|AES-256-GCM`).
3. **8 Required Docs (`docs/reports/live-connect-enablement-2026-12-15/`):**
   - `LOCAL-RUNTIME-CONNECTION-BLOCKER-RCA.md`
   - `EXTERNAL-PLATFORM-METHOD-CAPABILITY-MATRIX.md` (all 17 registered connectors)
   - `CURRENT-PROVIDER-AUTHENTICATION-RESEARCH.md`
   - `INTEGRATION-CENTER-UX-AND-FLOW-SPEC.md`
   - `OWNER-CREDENTIAL-READINESS-CHECKLIST.md`
   - `SCOPED-LIVE-READ-ACTIVATION-DECISION-PACKAGE.md` (consolidated Owner approval for `P0-A..E` + H1 vs H2 allowlist templates)
   - `CONNECTOR-LIVE-ACCEPTANCE-EVIDENCE-REGISTER.md` (`G-CONNECT-01..13`, keeping `0/17` live-verified until Owner signs off)
   - `OWNER-LOCAL-CONNECTION-WALKTHROUGH.md`
   - Refresh `docs/guides/integration-connection-guide.md` (preserving all regexes in `epx-redesign.test.mjs`).
4. **Verification & CI:** Full `product` (`typecheck`, `lint`, `architecture:check:strict`, `test`, `build`) + `frontend` (`typecheck`, `test:contract`, `build`) + `git diff --check` → commit & push to `candidate/gr02-trains-ad-batch3` (Draft PR #9) → verify Hosted CI 4/4 PASS.
5. **Owner Decision Needed Next (when ready to activate live read-only):**
   - Approve **Option A** (apply 4-field H1-compatible `PROVIDER_READ_PILOT_ALLOWLIST_JSON` for `ws-pilot-owner` on current H1 `:3000` starting with `P0-A` Pancake Chat) **OR Option B (Recommended)** (promote successor H2+Enablement artifact with migration `068`, extended resource bounds `allowedPageIds`/`maxMessages`/`maxConversations`, fixed Google Ads SA, and non-dead-end Integration Center UX, then enable `P0-A` → `P0-E` rolling read-only pilot).
