# Consolidated Owner Live Enablement Matrix (§17)

**Date:** 2026-12-07
**Verified Candidate:** `9bdbcfe7fd52fa90543359af8db4c0673b31bd81` (Hosted CI [`47815480419`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/47815480419) — 4/4 SUCCESS; live runtime active at `http://127.0.0.1:3000/v1/app/`)
**Scope:** Single authoritative engineering-vs-owner enablement reference across all 7 provider families and all 14 registered connectors in `product/src/application/integration/connector-registry.ts` and `connector-registry-ads.ts`.
**Supersedes / Consolidates:** Operational view over `PROVIDER-ENABLEMENT-PACKET.md` and `LIVE-ENABLEMENT-REGISTER.md`, aligned directly to the executable registry contract (`validateExecutableRegistry()`).

> **NON-NEGOTIABLE SECURITY RULE:** **Never paste, send, or share API keys, page access tokens, MCP tokens, OAuth client secrets, developer tokens, webhook secrets, or session cookies in chat, issues, or git.** Provision all system secrets strictly through the deployment secret manager / runtime environment variables, and submit workspace-scoped credentials exclusively through authenticated HTTPS Admin endpoints (`Cache-Control: no-store`).

---

## 1. Recommended Shortest Legitimate First-Live Routes

| Priority Track | Recommended First-Live Connector | Why This Is the Shortest Legitimate Route | Remaining Prerequisites |
|---|---|---|---|
| **#1 Messaging / Inbox** | **Pancake Direct Page Access Token** (`pancake-page-token-api`) | Fully implemented and composed (`POST /v1/integrations/connectors/pancake-token/connect`), backed by Migration 040 AES-256-GCM PostgreSQL custody (`PgCredentialBroker`) and executable sync (`PancakeTokenSyncHandler`). Requires **no OAuth App Review** — only a Pancake Page Admin token for one designated pilot Page. | Owner sets `PROVIDER_EXECUTION_MODE=live`, `CREDENTIAL_CUSTODY_KEY` (32-byte base64 in secret manager), and enrolls a pilot Page Access Token via the Admin Connect endpoint/UI. |
| **#1B Messaging / Inbox (Official MCP)** | **Pancake Official Remote MCP** (`pancake-remote-mcp`) | Implemented and composed (`POST /v1/integrations/pancake-mcp/connect`), governed JSON-RPC 2.0 over HTTP POST with SSRF origin allowlist (`https://mcp.pancake.vn`, `https://pages.fm`, `https://pos.pages.fm`) and strict read-only tool allowlist (`list_conversations`, `get_conversations`, `list_pages`, `get_messages`). | Same runtime secret-manager setup + Owner Pancake Remote MCP URL & read-only MCP token. **See §4 for unverified live Pancake Remote MCP endpoint notes.** |
| **#1 Ads Reporting** | **Google Ads Read-Only Reporting** (`google-ads-oauth`) | Durable PostgreSQL reporting store (`PgAdsReportingStore`), read-only GAQL connector (`@openpromo/google-ads`), recurring checkpoint worker, credential fencing, and Ads Workspace UI are already verified at L2 synthetic. Google Ads Test Account / Basic Access is faster and more deterministic than Meta App Review for initial reporting validation. | Engineering completes live OAuth 2.0 callback/custody bridge (`L2 -> L3`); Owner provisions Google Cloud OAuth Client + MCC Developer Token in secret manager and authorizes a 10-digit Customer ID. |

---

## 2. Consolidated Provider & Connector Enablement Matrix (All 7 Families / 14 Connectors)

Legend for `Lifecycle Stage` (`validateExecutableRegistry`): `research` → `implemented` → `composed` → `configured` → `authorized` → `verified`.
Legend for `Blocker Class`:
- `ENGINEERING_INCOMPLETE`: Engineering must still build and/or compose live execution path before Owner credentials can be accepted.
- `CONFIGURATION_REQUIRED`: System-level OAuth app / developer token / runtime config (plus live route composition where `connectEndpoint: null`) required.
- `PROVIDER_APPROVAL_REQUIRED`: External provider review / app approval / verified account tier required in addition to live wiring.
- `OWNER_AUTHORIZATION_REQUIRED`: Engineering slice is implemented & composed (`syncExecutable: true`); awaiting Owner live runtime authorization & credential enrollment.
- `LIVE_VERIFICATION_REQUIRED`: Authorized in live mode, awaiting live end-to-end verification trace.
- `OPERATIONALLY_READY`: Live verified and ready for recurring operations.

| Provider | Connector ID | Auth Strategy & Mechanism | Lifecycle Stage | Blocker Class | Sync Executable | Connect Endpoint | Product Destination | Official Admin / Developer URL |
|---|---|---|---|---|---|---|---|---|
| **Pancake** | `pancake-page-token-api` | `page-access-token` · `rest-api`, `webhook` | `composed` | `OWNER_AUTHORIZATION_REQUIRED` | **Yes** | `/v1/integrations/connectors/pancake-token/connect` | `inbox` | https://pages.fm |
| **Pancake** | `pancake-remote-mcp` | `mcp-token` · `remote-mcp` | `composed` | `OWNER_AUTHORIZATION_REQUIRED` | **Yes** | `/v1/integrations/pancake-mcp/connect` | `inbox` | https://docs.pancake.biz/pancake/st-f12/st-p3?lang=vi |
| **Pancake** | `pancake-pos-api` | `api-key` · `rest-api`, `webhook` | `implemented` | `ENGINEERING_INCOMPLETE` | No | `null` | `crm-context` | https://pos.pages.fm |
| **Meta** | `meta-ads-oauth` | `oauth2-auth-code` · `graph-api`, `official-sdk` | `implemented` | `PROVIDER_APPROVAL_REQUIRED` | No | `null` | `ads` | https://developers.facebook.com/apps/ |
| **Meta** | `meta-system-user-token` | `system-user-token` · `graph-api`, `rest-api` | `research` | `ENGINEERING_INCOMPLETE` | No | `null` | `ads` | https://business.facebook.com/settings/system-users |
| **Meta** | `meta-lead-ads-oauth` | `oauth2-auth-code`, `page-access-token` · `graph-api`, `webhook` | `implemented` | `PROVIDER_APPROVAL_REQUIRED` | No | `null` | `leads` | https://developers.facebook.com/apps/ |
| **Google Ads** | `google-ads-oauth` | `oauth2-auth-code`, `developer-token-bundle` · `rest-api`, `official-sdk` | `implemented` | `CONFIGURATION_REQUIRED` | No | `null` | `ads` | https://ads.google.com/aw/apicenter |
| **Google Ads** | `google-ads-mcp` | `oauth2-auth-code`, `developer-token-bundle` · `local-mcp`, `remote-mcp` | `implemented` | `CONFIGURATION_REQUIRED` | No | `null` | `ads` | https://ads.google.com/aw/apicenter |
| **Google Ads** | `google-ads-service-account` | `service-account`, `developer-token-bundle` · `rest-api`, `official-sdk` | `research` | `ENGINEERING_INCOMPLETE` | No | `null` | `ads` | https://console.cloud.google.com/apis/credentials |
| **TikTok Ads** | `tiktok-ads-oauth` | `oauth2-auth-code` · `rest-api`, `official-sdk` | `implemented` | `PROVIDER_APPROVAL_REQUIRED` | No | `null` | `ads` | https://business-api.tiktok.com/portal/apps |
| **Zalo OA** | `zalo-oa-oauth` | `oauth2-pkce`, `oauth2-auth-code` · `rest-api`, `webhook` | `implemented` | `PROVIDER_APPROVAL_REQUIRED` | No | `null` | `inbox` | https://developers.zalo.me/apps |
| **Zalo Personal** | `zalo-personal-companion` | `unofficial-session` · `browser-companion`, `local-mcp` (local) | `implemented` | `ENGINEERING_INCOMPLETE` | No | `null` | `inbox` | https://oa.zalo.me/manage/ *(official OA alternative)* |
| **HubSpot** | `hubspot-oauth` | `oauth2-auth-code` · `rest-api`, `official-sdk` | `research` | `ENGINEERING_INCOMPLETE` | No | `null` | `crm-context` | https://developers.hubspot.com/ |
| **HubSpot** | `hubspot-private-app` | `private-app-token` · `rest-api` | `implemented` | `CONFIGURATION_REQUIRED` | No | `null` | `crm-context` | https://app.hubspot.com/ |

---

## 3. Detailed Engineering Readiness vs Owner Blockers, Config & Limitations

### 3.1 Pancake Family (`pancake`)
1. **`pancake-page-token-api` (Direct Page Access Token — Recommended #1 Messaging Route)**
   - **Engineering Readiness:** **READY (Composed L3, `syncExecutable: true`).** Admin endpoints: `POST /v1/integrations/connectors/pancake-token/connect`, `/:connectionId/rotate`, `/:connectionId/sync`; AES-256-GCM custody (`PgCredentialBroker` / Migration 040); SSRF-safe allowlist (`https://pages.fm`, `https://pos.pages.fm`, `https://api.pancake.vn`); zero secret echo.
   - **Owner Blockers:** Enable `PROVIDER_EXECUTION_MODE=live`, set `CREDENTIAL_CUSTODY_KEY` (32-byte base64) in deployment secret manager, and enroll a designated pilot Page ID + Page Access Token via Admin UI/API.
   - **Data Capabilities & Sync:** Read-only conversations & messages (`initialSync`, `incrementalSync`, `historicalBackfill`, `webhooks` contract), `write: false`, `completeness: 'UNKNOWN'`, `verification: 'UNVERIFIED'`, `claimResponsibility: false`.
   - **Operational Limitations:** Page-scoped token has no automatic OAuth refresh (`credentialRefresh: false`); Admin must rotate token via `/:connectionId/rotate` on expiry/revocation. Outbound reply/tag mutation remains strictly disabled (I-03).

2. **`pancake-remote-mcp` (Pancake Official Remote MCP — Read-Only)**
   - **Engineering Readiness:** **READY (Composed L3, `syncExecutable: true`).** Admin endpoints: `POST /v1/integrations/pancake-mcp/connect`, `/:connectionId/rotate`, `/:connectionId/revoke`, `GET /:connectionId/tools`, `POST /:connectionId/sync`. Enforces SSRF origin allowlist (`https://mcp.pancake.vn`, `https://pages.fm`, `https://pos.pages.fm` in live; loopback `127.0.0.1`/`localhost` in synthetic), MCP JSON-RPC 2.0 over HTTP POST, and strict read-only tool allowlist (`list_conversations`, `get_conversations`, `list_pages`, `get_messages`; all write/send/delete/tag-mutate tools fail closed with `403 TOOL_NOT_ALLOWED`). Seals credentials via `CredentialBrokerPort` (`ApiKeyBundle`, Migration 040 compatible).
   - **Owner Blockers:** Enable `PROVIDER_EXECUTION_MODE=live`, configure `CREDENTIAL_CUSTODY_KEY`, obtain official Pancake Remote MCP URL and read-only MCP token from Pancake account admin, and run L4 live verification.
   - **Data Capabilities & Sync:** Tool discovery (`tools/list` filtered to read-only allowlist) and read-only conversation sync (`tools/call` -> `SourceIntegrationService` with `completeness: 'UNKNOWN'`).
   - **Operational Limitations & Explicit Unverified Live Details:** See §4 below.

3. **`pancake-pos-api` (Pancake POS Shop API Key)**
   - **Engineering Readiness:** **SYNTHETIC ONLY (`implemented`, `syncExecutable: false`).** `PancakePosOrders` adapter verified against loopback fixtures (`127.0.0.1`) only; live connect endpoint + live HTTPS egress + POS sync dispatcher handler not yet composed.
   - **Owner Blockers:** Designated pilot POS `shop_id`, read-only POS API Key, and webhook signing secret (provisioned in secret manager once engineering composes live POS endpoint).
   - **Data Capabilities:** Read-only orders & product variations for CRM commercial context (`crm-context`). No order creation/mutation.

### 3.2 Meta Family (`meta`)
1. **`meta-ads-oauth` (Meta Ads OAuth 2.0 · Marketing API)**
   - **Engineering Readiness:** **SYNTHETIC ONLY (`implemented`, `syncExecutable: false`).** `facebook-nodejs-business-sdk@27.0.0` reader, `PgAdsReportingStore`, and recurring worker verified on loopback fixtures. Live HTTPS OAuth controller (`/v1/integrations/oauth/meta/{start,callback,revoke}`), `/me/adaccounts` discovery, and allowlisted `https://graph.facebook.com` egress still needed.
   - **Exact Config Requirements (Secret Manager):** `META_OAUTH_APP_ID`, `META_OAUTH_APP_SECRET`, `META_GRAPH_API_VERSION=v27.0`, `META_GRAPH_API_BASE_URL=https://graph.facebook.com`, callback `https://<domain>/v1/integrations/oauth/meta/callback`.
   - **Owner / Provider Blockers:** Meta Business App creation, Business Portfolio verification, App Review for `ads_read`, and Ad Account (`act_<id>`) Admin/Analyst assignment.
   - **Operational Limitations:** Strictly separated from Page/Messenger PII permissions; read-only Insights (`write: false`).

2. **`meta-system-user-token` (Meta Business System User Token)**
   - **Engineering Readiness:** **RESEARCH ONLY (`implemented: false`, `blockerClass: ENGINEERING_INCOMPLETE`).** Manifest defined; server-side System User token validation, custody binding, and sync handler not yet built.
   - **Owner Blockers (Post-Engineering):** Business Portfolio Admin creates read-only System User in https://business.facebook.com/settings/system-users and assigns target `act_<id>`.

3. **`meta-lead-ads-oauth` (Meta Lead Ads & Page · OAuth 2.0 + Webhook)**
   - **Engineering Readiness:** **SYNTHETIC ONLY (`implemented`, `syncExecutable: false`).** `MetaLeadAdsConnector`, `MetaLeadFormReadConnector`, and J02 admission verified on loopback fixtures. Needs live OAuth callback, public HTTPS webhook (`GET` `hub.challenge` + `POST` `X-Hub-Signature-256`), and non-loopback Graph egress.
   - **Exact Config Requirements (Secret Manager):** `META_OAUTH_APP_ID`, `META_OAUTH_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` (>= 32 bytes), webhook `https://<domain>/v1/integrations/webhooks/meta`.
   - **Owner / Provider Blockers:** Business Verification + Meta App Review for `pages_show_list`, `pages_read_engagement`, `leads_retrieval`, `pages_manage_metadata` (and separate PII consent gate before enabling Messenger `pages_messaging`).

### 3.3 Google Ads Family (`google-ads`)
1. **`google-ads-oauth` (Google Ads OAuth 2.0 + Developer Token — Recommended #1 Ads Route)**
   - **Engineering Readiness:** **SYNTHETIC ONLY (`implemented`, `syncExecutable: false`).** `@openpromo/google-ads@0.13.0` GAQL reader, `PgAdsReportingStore`, recurring worker, and Ads Workspace UI verified on loopback fixtures. Needs live OAuth controller (`/v1/integrations/oauth/google-ads/{start,callback,refresh,revoke}`), `customers:listAccessibleCustomers` discovery, and allowlisted `https://googleads.googleapis.com` egress.
   - **Exact Config Requirements (Secret Manager):** `GOOGLE_ADS_OAUTH_CLIENT_ID`, `GOOGLE_ADS_OAUTH_CLIENT_SECRET`, `GOOGLE_ADS_DEVELOPER_TOKEN` (server-held only), `GOOGLE_ADS_API_BASE_URL=https://googleads.googleapis.com`, callback `https://<domain>/v1/integrations/oauth/google-ads/callback`.
   - **Owner / Provider Blockers:** Google Cloud Web OAuth Client (Google Ads API enabled), MCC Developer Token (Test Access for test accounts; Basic/Standard Access for real accounts), and authorizing operator with >= Read-only access on target 10-digit Customer ID (plus MCC `login-customer-id` if applicable).
   - **Operational Limitations:** Google's `https://www.googleapis.com/auth/adwords` scope is not read-only at the OAuth layer — North Start enforces read-only GAQL `Search` strictly in adapter code (all `mutate` endpoints refused).

2. **`google-ads-mcp` (Google Ads Read-Only MCP)**
   - **Engineering Readiness:** **SYNTHETIC ONLY (`implemented`, `syncExecutable: false`).** `AdsMcpController` + `google-ads-donor.adapter.ts` + `McpRuntimeService` verified strictly on loopback synthetic runtime (`ADR-007`). Needs live transport enablement and OAuth/Developer Token custody bridge.
   - **Owner Blockers:** Same Google Cloud OAuth Client + Developer Token + Customer ID prerequisites as `google-ads-oauth`.

3. **`google-ads-service-account` (Google Ads Service Account · Domain Delegation)**
   - **Engineering Readiness:** **RESEARCH ONLY (`implemented: false`, `blockerClass: ENGINEERING_INCOMPLETE`).** Server-side JWT signing / Workspace Domain-Wide Delegation flow not implemented.

### 3.4 TikTok Ads Family (`tiktok`)
1. **`tiktok-ads-oauth` (TikTok Marketing API OAuth 2.0)**
   - **Engineering Readiness:** **SYNTHETIC ONLY (`implemented`, `syncExecutable: false`).** `TikTokMarketingConnector` (v1.3), `PgAdsReportingStore`, recurring worker (Migration 038), and Ads Workspace UI verified on loopback fixtures. Needs live OAuth controller (`/v1/integrations/oauth/tiktok-ads/{start,callback,revoke}`), advertiser discovery, and `https://business-api.tiktok.com` egress.
   - **Exact Config Requirements (Secret Manager):** `TIKTOK_ADS_APP_ID`, `TIKTOK_ADS_APP_SECRET`, `TIKTOK_ADS_API_BASE_URL=https://business-api.tiktok.com`, callback `https://<domain>/v1/integrations/oauth/tiktok-ads/callback`.
   - **Owner / Provider Blockers:** TikTok for Business Developer App creation, mandatory TikTok Marketing API App Review (`ad_account.info.read`, `reporting.read`, `campaign.read`), and Business Center Admin authorization of target Advertiser ID.

### 3.5 Zalo OA Family (`zalo-oa`)
1. **`zalo-oa-oauth` (Zalo Official Account OAuth 2.0 PKCE + Webhook)**
   - **Engineering Readiness:** **SYNTHETIC ONLY (`implemented`, `syncExecutable: false`).** `ZaloOaReadConnector` and SHA-256 MAC webhook verification (`X-ZEvent-Signature`) verified on loopback fixtures. Needs live OAuth v4 PKCE + atomic single-use refresh-token rotation custody, public HTTPS webhook receiver, and durable Inbox sync worker.
   - **Exact Config Requirements (Secret Manager):** `ZALO_OA_APP_ID`, `ZALO_OA_APP_SECRET_KEY`, `ZALO_OA_WEBHOOK_SECRET_KEY`, `ZALO_OA_API_BASE_URL=https://openapi.zalo.me`, `ZALO_OAUTH_BASE_URL=https://oauth.zaloapp.com`, callback `https://<domain>/v1/integrations/oauth/zalo-oa/callback`, webhook `https://<domain>/v1/integrations/webhooks/zalo-oa`.
   - **Owner / Provider Blockers:** Zalo Developer App review, verified OA (tick vàng), OA service package/quota sign-off, and OA Admin consent.
   - **Operational Limitations:** Zalo OA refresh tokens are single-use and expire — requires strict atomic rotation locking. Outbound CS reply remains disabled (I-03 / ADR-007).

### 3.6 Zalo Personal Family (`zalo-personal`) — POLICY RESTRICTED
1. **`zalo-personal-companion` (Local Companion · Unofficial Session)**
   - **Engineering Readiness:** **OFFLINE SYNTHETIC MODEL ONLY (`status: RESTRICTED`, `blockerClass: ENGINEERING_INCOMPLETE`, `syncExecutable: false`).** Only offline `zca-js` message schema + clean-room synthetic intake (`034_zalo_personal_source_authority`) exist; zero network egress and explicit refusal of cookies/IMEI/QR sessions.
   - **Owner / Legal Blockers:** Zalo offers **no official personal-account OAuth or API**. Unofficial session capture violates Zalo personal Terms of Service and carries account-ban and personal-privacy risk. **Recommendation:** Hold permanently at policy gate and use **Zalo OA (`zalo-oa-oauth`)** for all business messaging.

### 3.7 HubSpot Family (`hubspot`)
1. **`hubspot-oauth` (HubSpot CRM OAuth 2.0 Public App)**
   - **Engineering Readiness:** **RESEARCH ONLY (`implemented: false`, `blockerClass: ENGINEERING_INCOMPLETE`).** OAuth start/callback/refresh flow and CRM sync worker not yet implemented.
   - **Exact Config Requirements (Post-Engineering):** `HUBSPOT_OAUTH_CLIENT_ID`, `HUBSPOT_OAUTH_CLIENT_SECRET`, `HUBSPOT_API_BASE_URL=https://api.hubapi.com`, callback `https://<domain>/v1/integrations/oauth/hubspot/callback`, read-only scopes `crm.objects.contacts.read`, `crm.objects.companies.read`, `crm.objects.deals.read`.

2. **`hubspot-private-app` (HubSpot CRM Private App Token)**
   - **Engineering Readiness:** **SYNTHETIC ONLY (`implemented`, `syncExecutable: false`).** Official `@hubspot/api-client@14.1.3` read-only contacts/companies/deals adapter verified on loopback fixtures. Needs live Private App connect controller, `CredentialBrokerPort` binding (`PrivateAppTokenBundle`), and `https://api.hubapi.com` egress.
   - **Owner Blockers:** Portal Super Admin creates a read-only Private App in a designated Sandbox/Pilot portal (no Marketplace review needed).
   - **Operational Limitations:** Strictly governed by frozen invariant **I-10** (CRM adapters never own canonical commercial truth) and open decision **ID-2** (CRM external-ID mapping). Read-only only (`write: false`).

---

## 4. Explicit Unverified Live Endpoint Notes — Pancake Official Remote MCP

- **Official Documentation Reference:** `https://docs.pancake.biz/pancake/st-f12/st-p3?lang=vi`
- **What IS Implemented & Synthetic-Verified Today (`pancake-remote-mcp`):**
  - Admin-only connect, rotate, revoke, read-only tool discovery (`GET /v1/integrations/pancake-mcp/:connectionId/tools`), and bounded read-only conversation sync (`POST /v1/integrations/pancake-mcp/:connectionId/sync`).
  - SSRF origin allowlist (`https://mcp.pancake.vn`, `https://pages.fm`, `https://pos.pages.fm` in live mode; `http://127.0.0.1` / `http://localhost` in synthetic mode), `redirect: 'error'`, 10s request timeout, zero secret echo, and AES-256-GCM credential custody via `CredentialBrokerPort` (`ApiKeyBundle`).
  - Strict read-only MCP tool allowlist (`list_conversations`, `get_conversations`, `list_pages`, `get_messages`) with fail-closed `403 TOOL_NOT_ALLOWED` for any write/send/delete/tag-mutate tool.
- **What Is EXPLICITLY Unverified Against Live Pancake Infrastructure (Must Be Verified at L4 Before `liveVerified: true`):**
  1. **Exact live Pancake Remote MCP hostname & path:** Whether Pancake production MCP is hosted at `https://mcp.pancake.vn/mcp`, `https://mcp.pancake.vn/sse`, or a path under `https://pages.fm` / `https://pos.pages.fm` (offline build environment could not live-fetch `docs.pancake.biz`).
  2. **Exact live MCP transport framing:** Whether Pancake's live Remote MCP endpoint speaks Streamable HTTP JSON-RPC POST (`application/json`), SSE (`text/event-stream`) framing, or requires an `Mcp-Session-Id` handshake header.
  3. **Exact live Pancake MCP tool names & argument schemas:** Exact tool identifiers (e.g. `list_conversations` vs `get_conversations` vs Pancake-specific names), pagination cursors, and conversation/message JSON field names returned by Pancake's production MCP server.
  4. **Exact authentication header format:** Whether Pancake Remote MCP expects `Authorization: Bearer <mcpToken>` or a custom Pancake header / token query parameter.

> Until an Owner-authorized live probe confirms items (1)–(4) against a real Pancake account, `pancake-remote-mcp` MUST remain `liveVerified: false` in the executable connector registry.

---

## 5. Cross-Cutting Platform Invariants Enforced Across All Connectors

1. **No Autonomous Mutation (I-03 / ADR-007):** Every connector in the catalog has `capabilities.write === false`. Outbound replies, tag mutations, ad edits, and CRM writes are strictly blocked until a separate human governance gate is approved.
2. **Honest Completeness & Evidence (I-08 / I-12):** All ingested records carry `completeness: 'UNKNOWN'`, `verification: 'UNVERIFIED'`, and `claimResponsibility: false`.
3. **Executable Registry Honesty (§11):** `validateExecutableRegistry()` prevents any unimplemented (`implemented: false`) or uncomposed connector from advertising `syncExecutable: true`, a live `connectEndpoint`, or `OWNER_AUTHORIZATION_REQUIRED`.
4. **Zero-Secret-Leak Custody (ADR-006 / ADR-009):** Secrets are sealed with AES-256-GCM + metadata AAD (`PgCredentialBroker` / Migration 040), never echoed in API responses or errors, and served with `Cache-Control: no-store`.
