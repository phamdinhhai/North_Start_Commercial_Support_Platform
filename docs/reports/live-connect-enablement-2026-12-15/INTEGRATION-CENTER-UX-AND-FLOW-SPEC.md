# Integration Center UX & Connection Flow Specification

**Date:** 2026-12-15 ICT  
**Scope:** Eliminating the dead-end disabled experience in North Start's Integration Center (`#/integrations`) while preserving the clean 3-tab SaaS architecture, progressive disclosure, strict RBAC, and zero-secret-leakage contract.

---

## 1. Preserved SaaS Information Architecture

- **Top-level Tabs (`IntegrationsPage.tsx`):** Strictly 3 clean underline tabs:
  1. **Kết nối của tôi** (truthful active connection count from `/v1/integrations/eligibility`; never inflates synthetic rows; quick-connect list for the 4 priority platforms when empty).
  2. **Khám phá** (`ProviderCatalog.tsx`: searchable catalog, prioritized platforms first, secondary/restricted/deferred platforms visually demoted, quiet Admin link `Quản lý ứng dụng OAuth (Quản trị)`).
  3. **Lịch sử đồng bộ** (sync streams, jobs, health, and Admin-only collapsed diagnostics).
- **3-Stage Wizard (`ConnectWizard.tsx` + `ConnectWizardSteps.tsx`):**
  1. `1. Kết nối` (authenticate or paste read-only token, or prepare configuration when outbound execution is disabled)
  2. `2. Chọn dữ liệu` (discover & bind exact Ad Account / Page / Advertiser / Customer ID + select `syncWindowDays` 7/30/90)
  3. `3. Hoàn tất` (truthful acquisition/persistence/duplicate/failure summary + direct navigation to `/ads`, `/inbox`, `/leads`, or `/customers`)

---

## 2. P0 UX Fix — Eliminating the Disabled Dead-End (`ConnectPreparationPanel.tsx`)

### Before (Owner-Reported Blocker on H1 `ac46ae1`)
- When `PROVIDER_EXECUTION_MODE=disabled` and no allowlist entry existed for `ws-pilot-owner`, `ConnectWizard.tsx:336` rendered `<CalmUnavailableView />` with only a static message (`"Kết nối chưa được bật cho không gian này"`).
- `eligibleAlternatives` was `[]`, trapping the Owner on the default connector with **no way to switch methods** (e.g., from OAuth to System User Token or Service Account).
- Admin preparation (`<details data-testid="admin-prepare-config-disclosure">`) was collapsed by default and misclassified MCP connectors (`meta-ads-mcp`, `google-ads-mcp`, `tiktok-ads-mcp`) as requiring a Workspace OAuth App.

### After (Implemented in Successor Candidate)
1. **Always-Available Method Switcher (`data-testid="epx-method-switcher"`):**
   - Displays all compatible methods for the chosen platform capability even when outbound execution is disabled.
   - Tags every method clearly with **`Không cần App OAuth`** (green pill) vs **`Cần App OAuth`** (amber pill) using authoritative `requiresWorkspaceOAuthApp(connectorId)` (matching backend `ConnectorEligibilityEntry.requiresWorkspaceOAuthApp`).
2. **Transparent Blocker Context & Copyable Workspace ID (`data-testid="epx-copy-workspace-id"`):**
   - Renders the dynamic backend `primaryBlocker.code` and `primaryBlocker.titleVi` (without leaking raw env-var jargon in ordinary UI strings).
   - Displays the active `workspaceId` (`ws-pilot-owner`) with a 1-click Copy button so Admins can immediately verify the exact workspace identifier for scoped allowlist authorization.
3. **Opened-by-Default Admin Preparation Section (`open` for `isAdmin`):**
   - **For the 5 true OAuth App connectors** (`meta-ads-oauth`, `meta-lead-ads-oauth`, `google-ads-oauth`, `tiktok-ads-oauth`, `zalo-oa-oauth`): mounts `<EpxInlineAppConfig />` directly, allowing Workspace Admins to copy the fixed server-derived Callback URL, view the **per-provider localhost-vs-HTTPS compatibility notice** (`data-testid="epx-callback-localhost-notice"`), and save write-only `Client ID` + `Client Secret` **immediately even while outbound execution is disabled**.
   - **For zero-OAuth-App connectors** (Pancake Chat/POS REST & MCP, Meta Ads MCP, Meta System User Token, Google Ads Service Account, Google Ads MCP Sidecar, TikTok Ads MCP): mounts `<div data-testid="epx-direct-readiness-checklist">` showing the exact required fields for that method and confirming that **no OAuth App registration is required**.
4. **Up-to-Date Provider Guidance Callouts:**
   - **Google Ads:** Explicitly notes that Developer Tokens are no longer required since September 2026 (`Test`/`Explorer`/`Basic`/`Standard` attach to Google Cloud Projects).
   - **TikTok Ads MCP:** Explains Layered (default) vs Flat official service modes.
   - **Meta Lead Forms:** Explains support for both OAuth and direct Page Access Token (`leads_retrieval`, `pages_read_engagement`, Development Mode ready for admins).
5. **One-Click Recheck (`data-testid="epx-recheck-eligibility-btn"`):**
   - Immediately re-queries `/v1/integrations/eligibility` after the Platform Operator activates the workspace allowlist, transitioning smoothly into the live 3-stage connect flow without page reload.

---

## 3. Secret Hygiene & Security Guardrails (Contract-Tested)

- Every integration UI file is strictly **`< 500` lines** (verified by `epx-redesign.test.mjs` & `w3-native-crm-ux.test.mjs`).
- **Zero `localStorage` / `sessionStorage`** usage in any integration module.
- Write-only secret submission (`autoComplete="off"`, immediate in-memory secret clearing on submit/error/close, masked `••••XXXX` previews only, `Cache-Control: no-store` on all config/eligibility responses).
- Server-derived immutable Callback URLs (`PUBLIC_BASE_URL` or trusted local loopback) — UI never allows untrusted redirect origin editing.
