# Wave 7 Live Provider Operational Readiness & Connector Parity Report (W7-F)

**Date:** 2026-12-08  
**Branch:** `candidate/integrated-ads-j02-j01`  
**Owner Doctrine Basis:** §15 (*"Continue live provider delivery and operational readiness in parallel"*)  
**Automated Verifier:** [verify-connector-live-readiness.mjs](file:///D:/AI-for-Enterprise/ns-integrated-candidate/product/scripts/verify-connector-live-readiness.mjs)  
**Regression Test Suite:** [verify-connector-live-readiness.test.mjs](file:///D:/AI-for-Enterprise/ns-integrated-candidate/product/scripts/verify-connector-live-readiness.test.mjs)

> **ZERO-SECRET-LEAK RULE:** Never paste, commit, or echo real API keys, tokens, PEM private keys, OIDC secrets, or `DATABASE_URL` passwords in chat, logs, or reports. All workspace credentials are submitted once over HTTPS Admin endpoints (`Cache-Control: no-store`) and sealed via AES-256-GCM PostgreSQL custody (`PgCredentialBroker`).

---

## 1. Automated Verification Verdict

| Gate | Command | Current Result | Scope Verified |
|---|---|---|---|
| **UI ↔ Backend Connector Parity** | `node scripts/verify-connector-live-readiness.mjs` | **PASS (14/14)** | All 14 manifests in `connector-registry*.ts`, `DEFAULT_COMPOSED_CONNECTOR_IDS`, `ConnectorsModule`, all 14 `*-connector.controller.ts` `CONNECT_ALLOWED_KEYS` + `parseConnectBody()` `Connect*Input` DTOs, `ConnectWizard.tsx`, `connect-wizard-helpers.ts`, and `ProviderCatalog.tsx`. |
| **Automated Regression Suite** | `node --test scripts/verify-connector-live-readiness.test.mjs` | **PASS (6/6)** | Real-repo 14/14 parity, synthetic field-drift negative test, fail-closed `checkLiveRuntimeEnv()`, canonical env alias support, weak/mixed-flag rejection, and zero-secret-leak assertion. |
| **Live Runtime Env Pre-Flight** | `node scripts/verify-connector-live-readiness.mjs --check-env` | **Operator-Run at Cutover** | Validates production/pilot env keys before switching `PROVIDER_EXECUTION_MODE=live` without echoing any secret values. |

---

## 2. Complete 14-Connector Live Readiness & Parity Matrix

All 14 composed connectors across 7 provider families enforce **read-only execution (`write: false`, `I-03` / `ADR-007`)**, **honest completeness (`completeness: 'UNKNOWN'`, `I-08`)**, **immutable raw receipts (`I-12`)**, and **SSRF-allowlisted live HTTPS origins**.

| # | Provider | Connector ID | UI Connect Endpoint (`POST`) | Required Fields (`*`) & Optional Fields (UI = Backend DTO) | Live Sync / Action Scope & Destination | Onboarding Mode & Known Caveats |
|---|---|---|---|---|---|---|
| 1 | **Pancake** | `pancake-page-token-api` | `/v1/integrations/connectors/pancake-token/connect` | `pageId*`, `pageAccessToken*`, `baseUrl` | Read-only conversations/messages + Page discovery (`discover-pages`), rotate, sync → **`inbox`** | **Direct credential paste** via `ConnectWizard` (native flow). No auto-refresh; rotate via `/:id/rotate`. Shortest #1 Messaging live route. |
| 2 | **Pancake** | `pancake-remote-mcp` | `/v1/integrations/pancake-mcp/connect` | `mcpServerUrl*`, `mcpToken*`, `pageId*` | Read-only MCP tool discovery (`tools/list` allowlist) + conversation sync → **`inbox`** | **Direct credential paste** (MCP bearer token). Live Pancake MCP path/SSE framing/header format must be confirmed in L4 probe before `liveVerified: true`. |
| 3 | **Pancake** | `pancake-pos-api` | `/v1/integrations/connectors/pancake-pos/connect` | `shopId*`, `posApiKey*`, `baseUrl` | Read-only POS shop orders/products context sync → **`crm-context`** | **Direct credential paste** (Shop API Key) via `ConnectWizard`. Strictly read-only (`https://pos.pages.fm`); zero order mutation. |
| 4 | **Zalo OA** | `zalo-oa-oauth` | `/v1/integrations/connectors/zalo-oa/connect` | `oaId*`, `accessToken*`, `baseUrl` | Read-only OA conversations sync (`https://openapi.zalo.me`) + webhook contract → **`inbox`** | **Direct token paste today (OAuth redirect roadmap):** paste OA Access Token in `ConnectWizard`; interactive OAuth 2.0 PKCE popup + single-use refresh rotation remain on roadmap. |
| 5 | **Zalo Personal** | `zalo-personal-companion` | `/v1/integrations/connectors/zalo-personal-companion/connect` | `accountAlias*`, `companionMode*`, `pairingSecret*`, `ownerApprovalRef*` | Workstation companion push intake (`POST /:id/companion-intake` with `x-companion-secret`) → **`inbox`** | **Workstation Local Companion (Policy-Restricted):** unofficial session; never stores personal password on server; requires signed risk approval + local `browser-companion` or `local-mcp`. Prefer Zalo OA. |
| 6 | **HubSpot** | `hubspot-oauth` | `/v1/integrations/connectors/hubspot-oauth/connect` | `portalId*`, `accessToken*`, `baseUrl` | Read-only CRM contacts/companies/deals context (`https://api.hubapi.com`) → **`crm-context`** | **Direct token paste today (OAuth redirect roadmap):** paste OAuth token in `ConnectWizard`; browser OAuth popup/auto-refresh on roadmap. Anti-corruption boundary (`I-10`, `ID-2`). |
| 7 | **HubSpot** | `hubspot-private-app` | `/v1/integrations/connectors/hubspot-private-app/connect` | `portalId*`, `privateAppToken*`, `baseUrl` | Read-only CRM contacts/companies/deals context (`https://api.hubapi.com`) → **`crm-context`** | **Direct credential paste** via `ConnectWizard` (Private App token; no Marketplace review needed). Shortest #1 CRM read-only route; obeys `I-10`. |
| 8 | **Meta** | `meta-ads-oauth` | `/v1/integrations/connectors/meta-ads/connect` | `adAccountId*`, `accessToken*`, `businessId`, `baseUrl` | Read-only Marketing API campaigns/insights (`https://graph.facebook.com`) + `PgLiveAdsAuthority` binding → **`ads`** | **Direct token paste today (OAuth redirect roadmap):** paste `ads_read` OAuth token in `ConnectWizard`; browser OAuth popup on roadmap. Requires Meta App Review for live non-test accounts. |
| 9 | **Meta** | `meta-system-user-token` | `/v1/integrations/connectors/meta-system-user/connect` | `adAccountId*`, `systemUserToken*`, `baseUrl` *(BE also accepts optional `businessId`)* | Read-only Business Insights (`https://graph.facebook.com`) + `PgLiveAdsAuthority` binding → **`ads`** | **Direct credential paste** via `ConnectWizard` (Business Suite System User token; no user OAuth popup needed). Shortest #1 Meta Ads live route. |
| 10 | **Meta** | `meta-lead-ads-oauth` | `/v1/integrations/connectors/meta-lead-ads/connect` | `pageId*`, `pageAccessToken*`, `baseUrl` | Read-only Page Lead Ads / conversation intake (`https://graph.facebook.com`) → **`leads`** | **Direct token paste today (OAuth redirect roadmap):** paste Page Access Token (`leads_retrieval`, `pages_read_engagement`) in `ConnectWizard`; OAuth redirect popup on roadmap. |
| 11 | **Google Ads** | `google-ads-oauth` | `/v1/integrations/connectors/google-ads-oauth/connect` | `customerId*`, `loginCustomerId`, `developerToken*`, `accessToken*`, `baseUrl` | Read-only GAQL campaign reporting (`https://googleads.googleapis.com`) + `PgLiveAdsAuthority` binding → **`ads`** | **Direct token paste today (OAuth redirect roadmap):** paste Developer Token + OAuth Access Token in `ConnectWizard`; browser OAuth popup/refresh on roadmap. Adapter refuses all `mutate` calls. |
| 12 | **Google Ads** | `google-ads-mcp` | `/v1/integrations/connectors/google-ads-mcp/connect` | `customerId*`, `mcpServerUrl*`, `mcpToken*` | Read-only MCP tool discovery + GAQL campaign sync → **`ads`** | **Direct credential paste** (MCP server URL + read-only bearer token) via `ConnectWizard`. Enforces read-only tool allowlist and live origin allowlist. |
| 13 | **Google Ads** | `google-ads-service-account` | `/v1/integrations/connectors/google-ads-sa/connect` | `customerId*`, `clientEmail*`, `projectId*`, `privateKeyPem*`, `baseUrl` | Read-only campaign sync via Workspace Domain-Wide Delegation (`https://googleads.googleapis.com`) → **`ads`** | **Direct credential paste** (GCP Service Account email + project + PEM private key) via `ConnectWizard`; PEM sealed in AES-256-GCM custody. |
| 14 | **TikTok Ads** | `tiktok-ads-oauth` | `/v1/integrations/connectors/tiktok-ads/connect` | `advertiserId*`, `accessToken*`, `baseUrl` | Read-only Marketing API v1.3 campaigns/reporting (`https://business-api.tiktok.com`) + `PgLiveAdsAuthority` binding → **`ads`** | **Direct token paste today (OAuth redirect roadmap):** paste TikTok Marketing Access Token in `ConnectWizard`; interactive OAuth redirect popup on roadmap. Requires TikTok App Review. |

### Honest Capability Summary & Out-of-Scope Platforms
- **Direct credential paste (7/14):** `pancake-page-token-api`, `pancake-remote-mcp`, `pancake-pos-api`, `hubspot-private-app`, `meta-system-user-token`, `google-ads-mcp`, `google-ads-service-account`.
- **Direct token paste today + OAuth browser redirect roadmap (6/14):** `zalo-oa-oauth`, `hubspot-oauth`, `meta-ads-oauth`, `meta-lead-ads-oauth`, `google-ads-oauth`, `tiktok-ads-oauth`.
- **Workstation Local Companion (1/14):** `zalo-personal-companion` (policy-restricted unofficial session; requires workstation companion + signed `ownerApprovalRef`).
- **Not yet in registry (0 manifests / 0 controllers):** External platforms outside the 7 families above (e.g., Salesforce, Pipedrive, Bitrix24, Zoho CRM, Shopee, Haravan) are **not implemented** in this branch and must not be advertised as live-connectable until future waves add manifests, anti-corruption adapters (`I-10`/`I-11`), and parity coverage.

---

## 3. One-Command Pre-Flight Check Before Production / Pilot Cutover

Run from `product/` with your target deployment environment loaded (never commit `.env` files):

```bash
cd product
node scripts/verify-connector-live-readiness.mjs --check-env
```

For machine-readable CI/CD gate integration (exits `0` on full pass, `1` on any parity drift or missing/weak env key; **zero secret values in JSON**):

```bash
cd product
node scripts/verify-connector-live-readiness.mjs --check-env --json
node --test scripts/verify-connector-live-readiness.test.mjs
```

### Required Live Runtime Environment Variables Checked by `--check-env`

| Required Key | Canonical Codebase Alias(es) | Fail-Closed Validation Rule |
|---|---|---|
| `DATABASE_URL` | — | Valid `postgres://` or `postgresql://` URI with host + DB name; refuses shared CI ports (`55432`, `55445`) and `north_start_ci`. |
| `AUTH_MODE` | — | Must strictly equal `oidc` (legacy unsigned auth forbidden in pilot/production). |
| `OIDC_ISSUER_URL` | `OIDC_ISSUER` | Valid `https://` URL without embedded credentials/fragments (`http://127.0.0.1` permitted only in `DEPLOYMENT_MODE=local`/`development`). |
| `OIDC_CLIENT_ID` | — | Non-empty safe client identifier (`[A-Za-z0-9._:-]`). |
| `OIDC_CLIENT_SECRET` | `OIDC_CLIENT_AUTH_METHOD=pkce-public` | High-entropy secret (`>= 16` chars, non-placeholder) for confidential clients, or explicit `pkce-public` declaration for public PKCE browser clients. |
| `CREDENTIAL_ENCRYPTION_KEY_BASE64` | `CREDENTIAL_CUSTODY_KEY`, `PANCAKE_TOKEN_CUSTODY_KEY` | Strict canonical base64 decoding to exactly 32 non-zero bytes (AES-256-GCM key for `PgCredentialBroker`). |
| `SESSION_SECRET` | `BROWSER_SESSION_ENCRYPTION_KEY` | Strict 32-byte base64 key (required for `BROWSER_SESSION_ENCRYPTION_KEY`) or high-entropy secret (`>= 32` chars). |
| `PROVIDER_EXECUTION_MODE` | — | Must strictly equal `live`; fails closed if combined with `OIDC_FIXTURE_IDP=true`, `SOURCE_INTEGRATION_SYNTHETIC_ENABLED=true`, `EXTERNAL_OAUTH_FIXTURE_ENABLED=true`, `DEMO_WORKSPACES=true`, `AUTH_DEV_UNSIGNED_TOKENS=true`, or `COOKIE_SECURE=false` in `production`. |
