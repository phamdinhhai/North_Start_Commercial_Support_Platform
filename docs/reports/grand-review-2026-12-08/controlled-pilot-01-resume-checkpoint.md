# CONTROLLED-PILOT-01 & UT1* — Durable Resume Checkpoint

**Saved:** 2026-12-09 (Paused cleanly at credit boundary; 0 half-written files; 5 active subagents stopped cleanly before writing).
**Active Worktree:** `D:\AI-for-Enterprise\ns-integrated-candidate`
**Active Branch:** `candidate/controlled-pilot-01` (pushed to `origin/candidate/controlled-pilot-01`)

---

## 1. Completed & Verified Milestones (DO NOT REDO)

1. **M1 Engineering Baseline (`main`):** PR #6 merged (`76e2da46a4b72e25da8b86e9f5074b5a02ba1a10`), CI `#48236722890` 4/4 PASS.
2. **PR #7 M2/M3 Controlled Pilot Baseline (`§2` MERGED into `main`):**
   - Frozen candidate `8e0823c4b9477ac0eaf3a6d352ffa34756210e38` (CI `#48252002928` & `#48251992388` 4/4 PASS; 80 PG16 suites; 6/6 persona live UX walkthrough; real Keycloak invite acceptance 9/9 PASS; Dual-Model Native CRM pilot General Sales + Education PASS).
   - **Merged `main` SHA:** **`be8000cbe14d6802e3ddee111ac5b0d7d8d73b93`** (post-merge CI: `https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48257731104`).
3. **Committed & Verified on `candidate/controlled-pilot-01`:**
   - **`c0d0e08`** — Authentic self-contained inline SVG brand logos ([PlatformLogo.tsx](../../../frontend/src/components/PlatformLogo.tsx), [platform-brand.ts](../../../frontend/src/components/platform-brand.ts), 0 external CDN, mounted across `ProviderCatalog`, `ConnectWizard`, `ConnectWizardSteps`, `OAuthConnectStep`, `IntegrationsPage`, `ConnectionJobsPanel`, `DurableAdsReporting`, `AdsPage`; `5/5` unit + `60/60` contract tests + `vite build` 66 assets PASS).
   - **`3870433`** — 5 verified read-only, SSRF-safe protocol fixes from `D:\AI-for-Enterprise\MarCom-OS` ([ads-protocol-helpers.ts](../../../product/src/application/integration/ads-protocol-helpers.ts), [oauth-discovery-enrichment.ts](../../../product/src/application/integration/oauth-discovery-enrichment.ts), [ads-protocol-fixes.spec.ts](../../../product/src/application/integration/ads-protocol-fixes.spec.ts); `32/32` test files, `179/179` tests, `typecheck` & `lint` PASS):
     - Google Ads `v21` env-configurable + finite `BETWEEN` GAQL + `metrics.conversions_value` + `include_granted_scopes=false` + MCC `customer_client` discovery enrichment + `google-ads-mcp` v0.0.6 read-only tool allowlist.
     - TikTok Ads `40100`/`40133` -> `RATE_LIMITED` (429) vs auth codes, `campaign_name`/`currency`/`total_complete_payment_value` parsed from `row.metrics`, ≤30-day chunking, `advertiser/info/` discovery enrichment.
     - Meta Ads unified `v22.0`, automatic 2-step `fb_exchange_token` 60-day upgrade, `actions,action_values`, rate-limit vs auth separation.
     - Pancake POS `/orders` `updateStatus=updated_at` + Unix-second `startDateTime`/`endDateTime` (≤7d), naive `+07:00` parsing, `error_code: 105` -> `TOKEN_VALIDATION_FAILED`.
     - Zalo OA `-217,-221..-226` auth vs `-209,-230,-231,-320` rate-limit separation.
4. **Live Local Runtime:** `http://127.0.0.1:3000/v1/app/` (PG `:55460/north_start_op` 53 migrations preserved, Keycloak `:8081`, backup in `product/.runtime-local/backup-20261209-62fc4f5/`; `Provider exec mode: disabled`, `MODEL_PROVIDER_MODE: disabled`, `DISTRIBUTION_ENABLED=false`, `ATTENTION_ENABLED=false`).
   - *Note on resume:* Rebuild `product/` + `frontend/` from `candidate/controlled-pilot-01` and restart runtime `:3000` so the new `<PlatformLogo />` UI and Ads protocol fixes are live on `:3000`.

---

## 2. Completed `UT1*` Architecture Research (Ready to Implement — Zero Re-Research Needed)

Audited `D:\AI-for-Enterprise\MarCom-OS` MCP flows (read-only, 0 secrets touched). Implement in this exact order:

### A. Official MCP Matrix (Strict Read-Only Triple-Gate Allowlist)
1. **Meta Ads Official Remote MCP:** `https://mcp.facebook.com/ads` (Streamable HTTP). Auth: OAuth 2.1 + PKCE S256 + RFC 8707 `resource` (`scope=ads_mcp_management,ads_read`, uses Workspace App Config) OR System User Bearer Token. Read-only tools: `ads_get_ad_accounts`, `ads_get_ad_entities`, `ads_insights_*`, `ads_get_creatives`, `ads_get_user_pages`, `ads_get_datasets*`, `ads_catalog_get_businesses`, `ads_account_get_activity_logs` (deny all writes). Note: `ads_get_ad_accounts` requires `client_conversation_id` (20-char alnum) + `scheduled_task_run: true`.
2. **TikTok Ads Official Remote MCP:** Strict enum `['https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer', 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat']` (Streamable HTTP). Auth: OAuth 2.1 + PKCE S256 + RFC 8707 `resource` + **RFC 7591 Automatic DCR** (`POST .../oauth/register/` with `token_endpoint_auth_method: 'none'`, zero prior App setup!) OR Bearer token (`scope=mcp:tt4b`). Read-only tools: `auth_advertiser_get`, `advertiser_info_get`, `advertiser_balance_get`, `bc_get`, `report_integrated_get`, `creative_report_get`, `ad_get`, `adgroup_get`, `smart_plus_*_get`, `pixel_list_get`, `user_info_get`.
3. **Google Ads Official MCP (`googleads/google-ads-mcp` v0.0.6):** Self-hosted Python/FastMCP Streamable HTTP sidecar (Google has NO public multi-tenant hosted MCP). Admin configures self-hosted HTTPS/loopback URL + Bearer token in UI; upstream structured tool schema `{ customer_id, resource, fields, conditions, limit, login_customer_id? }`; read-only tools: `customers_list_accessible_customers`, `list_accessible_customers`, `search_search`, `search`, `metadata_get_resource_metadata`, `get_resource_metadata`.
4. **Pancake Official Remote MCP:** Allowlist `https://mcp.pancake.vn`, `https://mcp-pancake.biz`, `https://mcp-pos.pancake.biz`, `https://pages.fm`, `https://pos.pages.fm`; support `Authorization: Bearer` (Chat MCP) and `X-Api-Key` (POS MCP); 2-step Discover Pages/Shops → Select → Activate.
5. **Zalo OA / Personal:** NO official remote MCP (keep REST OAuth v4 PKCE + governed Companion). **HubSpot:** Optional future `https://mcp.hubspot.com` (deferred per Native CRM First).

### B. Zero-`.env` Storage & Security Hardening (NEVER copy MarCom-OS's `.marcom-vault` flat file!)
- **Migration `054_workspace_integration_app_config.up.sql`** (+ add both tables to `RESTORE_TABLES` in `product/scripts/restore-rehearsal.mjs` & `restore-rehearsal.test.mjs`):
  - `workspace_integration_app_config`: PK `(workspace_id, provider_family)`, AES-256-GCM `ciphertext` via existing `sealCredentialBundle`/`openCredentialBundle` + `CREDENTIAL_CUSTODY_KEYRING`, secret-free metadata (`client_id_preview`, `has_client_secret`, `has_developer_token`, `dcr_registered`, `mcp_endpoint_url`, `redirect_base_url`).
  - `oauth_mcp_pending_state`: PK `state_hash`, atomic single-use `UPDATE ... WHERE consumed_at IS NULL AND expires_at > now()`, encrypted `{ codeVerifier, clientId, clientSecret }`.
- **Resolution order:** Workspace DB Config → Automatic DCR (TikTok MCP) → optional `.env` fallback.
- **API:** `GET/PUT/DELETE /v1/integrations/app-configs/:providerFamily` + `GET /v1/integrations/mcp/profiles` + `POST /v1/integrations/mcp/:connectorId/{discover,connect,oauth/start}` + `GET /v1/integrations/mcp/:connectorId/oauth/callback`.
- **Shared Client:** `product/src/adapters/mcp-sdk/remote-mcp-http-client.ts` (Streamable HTTP `initialize` → `notifications/initialized` → `mcp-session-id` → `tools/list` triple-gate read-only guard → `tools/call`, SSE + JSON, `redirect: 'error'`, 10s timeout, 262KB cap, SSRF allowlist).

---

## 3. Exact Resume Queue (Launch in Parallel on Next Session)

1. **`UT1-BACKEND`:** Migration `054` + `WorkspaceIntegrationAppConfigService` + `RemoteMcpHttpClient` + `UniversalRemoteMcpService` (`meta-ads-mcp`, `tiktok-ads-mcp`, upgraded `pancake-remote-mcp` & `google-ads-mcp`) + PG16 suites (`pg-workspace-integration-app-config.integration.spec.ts` + §10 `pg-runtime-restart-sync.integration.spec.ts`).
2. **`UT1-FRONTEND`:** `IntegrationAppConfigDrawer.tsx` (Admin-only, `<PlatformLogo />`, copyable Callback URLs, write-only masked secrets — zero `.env`!) + `McpConnectStep.tsx` mounted in `ProviderCatalog.tsx` / `ConnectWizard.tsx` / `OAuthConnectStep.tsx`.
3. **`CP-1` (§§3, 4):** Fix `66% = 594s` -> `600s` in `owner-policy-ratification-package.md`; add `DISTRIBUTION_ALLOWED_WORKSPACES` & `ATTENTION_ALLOWED_WORKSPACES` fail-closed per-workspace guards + `controlled-workspace-activation.spec.ts`; activate ratified `DIST-POL-01..04` & `ATT-POL-01..05` ONLY in `acceptance-general-9d39aa63` on `:3000`.
4. **`CP-2-3` (§§7, 8):** `LeadSalesDecisionHeader.tsx` (5 Sales questions above the fold), `LeadReadableAuditTimeline.tsx`, 1-click Copy Invite Link in `WorkspaceMembersPanel.tsx`, and `ManagerOperationalCockpit.tsx` + server-authoritative SQL counts in `product/src/infra/dashboard/`.
5. **`CP-5-6` (§§11, 13, 14):** `ai-copilot-eval-dataset.ts` + `ai-copilot-quality-eval.spec.ts` (10 dimensions), `first-model-activation-proposal.md`, `first-live-provider-enablement-pancake.md`, and `pilot-success-measurement-baseline.md`.
6. **Leader Finalization:** Register new PG16 suites in `product/scripts/ci-integration.mjs`, run all local gates, rebuild & restart `:3000`, run live browser/Automation acceptance + screenshots, open Draft PR #8 (`candidate/controlled-pilot-01` → `main`), verify Hosted CI 4/4 PASS, and deliver the 15-point `CONTROLLED-PILOT-01 §18` report.

---

## 4. Continuing Governance (DO NOT VIOLATE)
- **Production:** `NO-GO` · **Live providers:** `0/14` · **External LLM:** `disabled` · **HubSpot:** `DEFERRED`.
- Never touch dirty `main` worktree, `ns-ep-1202`, `docs/canonical/**`, `.agents/skills/**`, or local PG data (`north_start_op`). Keep every file `< 500` lines.
