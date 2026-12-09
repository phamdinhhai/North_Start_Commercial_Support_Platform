# Provider Enablement Packet — North Start Commercial Support Platform

**Date:** 2026-12-07
**Base commit:** `1d6b4dbb48860978f853d9da638afb20d49d2860` (`candidate/integrated-ads-j02-j01`)
**Scope:** Engineering vs External-Authorization enablement packet for all 7 provider families in priority order (P0: Pancake, Meta; P1: Google Ads, TikTok, Zalo OA; P2: Zalo Personal, HubSpot).
**Source of truth inspected:** `product/src/**`, `docs/reports/product-rebaseline-20261203/PRODUCTION-READINESS-AUDIT-20261207.md`, `docs/reports/product-operationalization/LIVE-ENABLEMENT-REGISTER.md`, `docs/reports/product-operationalization/PRODUCT-REALITY-AUDIT.md`.

> **Security rule (non-negotiable):** Never paste client secrets, API keys, developer tokens, webhook signing secrets, access/refresh tokens, or session cookies into chat, tickets, or git. Provision all secrets strictly through the deployment secret manager or runtime environment variables.

---

## 0. Maturity Scale & Cross-Provider Reality Summary

Maturity levels used strictly as a single achieved level (`L0`–`L5`) per component (never ambiguous ranges):

| Level | Meaning |
|---|---|
| **L0** | Not implemented / concept or policy-blocked only |
| **L1** | Offline contract / schema / donor model only (no persisted vertical slice) |
| **L2** | Isolated synthetic / loopback fixture path verified in PostgreSQL + CI (no live provider egress) |
| **L3** | Live provider auth + discovery + read-only acquisition implemented & ready for real credentials (not yet live-verified) |
| **L4** | Live read-only acquisition verified end-to-end against a designated real account with revoke/reconnect/pagination evidence |
| **L5** | Production-hardened recurring live sync + product consumption + incident/rate-limit/rotation acceptance |

### Current Platform-Wide Engineering Baseline (at `1d6b4dbb`)

- **Runtime policy:** `product/src/application/runtime/runtime-policy.ts` enforces `PROVIDER_EXECUTION_MODE` (`disabled` | `synthetic` | `live`), forbids `synthetic` in `production`, and forbids mixing `live` with synthetic flags.
- **Integration Catalog API:** `GET /v1/integrations/catalog` (`product/src/api/integration-catalog.controller.ts` + `product/src/application/integration/integration-catalog.service.ts`) reports all 7 provider families with `liveConnectable: false`.
- **OAuth custody:** `product/src/api/synthetic-provider-oauth.controller.ts` (`/v1/integration/oauth-fixture/*`), `product/src/application/provider-credentials/synthetic-provider-oauth.service.ts`, and `product/src/infra/auth/pg-fixture-credential-persistence.ts` are **fixture-only**:
  - Disabled when `NODE_ENV=production` or `DEPLOYMENT_MODE` is not `local`/`test`.
  - `fixtureOAuthUrl()` (`product/src/ports/synthetic-provider-oauth.ts`) hard-requires `http://127.0.0.1:<port>/...`.
  - Tokens must match `^oauth-fixture-...`; `PgFixtureCredentialPersistence` hard-requires loopback `DATABASE_URL` (`127.0.0.1`) and `EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY`.
- **SDK egress guard:** `validateSdkEndpoint()` (`product/src/adapters/hybrid-sdk/sdk-connectors.ts`) supports allowlisted HTTPS hosts, but every concrete connector (`ConfiguredHybridFixtureReader`, `MetaAdsReadConnector`, `MetaMessengerReadConnector`, `MetaLeadAdsConnector`, `GoogleAdsReadConnector`, `TikTokMarketingConnector`, `ZaloOaReadConnector`, `HubSpotReadConnector`, `PancakePosOrders`) currently enforces loopback `http://127.0.0.1:<port>` and `*-fixture` or `oauth-fixture-*` tokens.
- **Schedulers:** `createPancakeScheduledAcquisition()` (`product/src/application/durable-sync/pancake-scheduled-acquisition.ts`) is hard-gated to `DEPLOYMENT_MODE=test` and per-provider `*_SCHEDULE_FIXTURE_ENABLED=true`.
- **MCP:** `product/src/app.module.ts` (`MCP_ADS_ADAPTERS`) and `product/src/application/mcp/mcp-policy.ts` restrict MCP endpoints to loopback and disable MCP in production.

### Portfolio Priority Overview

| Priority | Provider Family | Auth / Custody | Discovery | Acquisition / Sync | Product Consumption | Overall Achieved | Next Target |
|---|---|---|---|---|---|---|---|
| **P0** | Pancake | L2 | L1 | L2 | L2 | **L2** | L3 (live auth/adapter) -> L4 |
| **P0** | Meta (Ads, Pages, Lead Ads, Messenger) | L2 | L2 | L2 | L2 | **L2** | L3 (live OAuth/adapter) -> L4 |
| **P1** | Google Ads | L2 | L1 | L2 | L2 | **L2** | L3 (live OAuth/adapter) -> L4 |
| **P1** | TikTok Ads | L2 | L1 | L2 | L2 | **L2** | L3 (live OAuth/adapter) -> L4 |
| **P1** | Zalo OA | L1 | L0 | L2 | L1 | **L1** | L2 (custody + sync) -> L3 -> L4 |
| **P2** | Zalo Personal | L0 | L0 | L1 | L1 | **L1** | Policy Gate (hold at L1; prefer Zalo OA) |
| **P2** | HubSpot | L0 | L0 | L2 | L1 | **L1** | L3 (live OAuth/private-app + sync) -> L4 |

---

## 1. [P0] Pancake (Conversations + POS)

### 1.1 Engineering vs External-Authorization Checklist (12 Items)

| # | Checklist Item | Owner | Status | Codebase / Audit Evidence |
|---|---|---|---|---|
| 1 | Real auth code | Engineering | **MISSING** | Only loopback fixture OAuth (`SyntheticProviderOAuthService` supports `'pancake'` with `oauth-fixture-*`) and fixture API key (`^pancake-pos-fixture...` in `product/src/adapters/pancake-pos/pancake-pos-orders.ts`). No live Pancake API key / partner OAuth client. |
| 2 | Real callback | Engineering | **MISSING** | Only `POST /v1/integration/oauth-fixture/callback` and `POST /v1/hybrid/pancake/webhook` (gated to `DEPLOYMENT_MODE=test` + `PANCAKE_WEBHOOK_FIXTURE_ENABLED=true`). No live callback or production webhook route. |
| 3 | Real credential path | Engineering | **MISSING** | `PgFixtureCredentialPersistence` is loopback-DB and `oauth-fixture-*` only. Needs production KMS/envelope-encrypted credential custody for Pancake page/shop tokens or API keys. |
| 4 | Real account discovery | Engineering | **MISSING** | `IntegrationCatalogService` reports `accountDiscovery: false`; no live Pancake page/shop list discovery endpoint. |
| 5 | Real resource discovery | Engineering | **PARTIAL** | `ConfiguredHybridFixtureReader` reads `pancake-conversations`, `pancake-pos`, `pancake-pos-orders`, `pancake-pos-product-variations` against loopback fixtures only; `PancakePosOrders` reads orders/variations on `127.0.0.1` only. |
| 6 | Real acquisition adapter | Engineering | **PARTIAL** | `PancakeReadAdapter` (`product/src/adapters/pancake/pancake-adapter.ts`) is contract-first and disabled by default; `ConfiguredHybridFixtureReader`, `PancakeWebhookController`, `PancakePosOrders`, and MV3 Browser Companion (`product/src/adapters/hybrid-browser-runtime/`) exist only for loopback/isolated fixtures. |
| 7 | Initial sync orchestration | Engineering | **PARTIAL** | `createPancakeScheduledAcquisition()` (`product/src/application/durable-sync/pancake-scheduled-acquisition.ts`) + `PgSyncCheckpointStore` implement leased checkpoint sync, but hard-gated to `DEPLOYMENT_MODE=test` + `PANCAKE_SCHEDULE_FIXTURE_ENABLED=true`. |
| 8 | Product consumption | Engineering | **PARTIAL** | Observations flow into `source_connection` / `source_observation` / Inbox & CRM (`product/src/api/source-integration.controller.ts`, `OperatorSyncHealthController`), verified on synthetic fixtures only. |
| 9 | App credentials provisioned | External / Owner | **MISSING** | No confirmed official Pancake partner API key / Page access token / POS API key provisioned in secret manager. |
| 10 | Provider approval obtained | External / Provider | **MISSING** | Official Pancake integration method (Pages API vs POS API vs Partner OAuth) and webhook subscription approval not confirmed for target page/shop. |
| 11 | Account authorization granted | External / Owner | **MISSING** | No designated test/pilot Pancake Page ID and POS Shop ID authorized by Owner/Page Admin. |
| 12 | Live acquisition verified | Joint (Eng + Owner) | **MISSING** | Zero live HTTP requests executed against Pancake production endpoints. |

### 1.2 Official Provider Administration URLs

- Pancake Main Portal / Pages: https://pages.fm
- Pancake POS Admin: https://pos.pages.fm
- Pancake Developer / API Docs: https://pos.pages.fm/api-docs

### 1.3 App Type, Setup, Approval, Callback, Scopes & Admin Role

- **Required app type:** Confirmed official Pancake integration per surface (kept strictly separate per `PancakeReadAdapter` and ADR-006):
  1. **Pancake Pages / Conversations:** Official Pancake Page API token or approved Partner integration (read-only).
  2. **Pancake POS:** Official POS Shop API key generated in POS Shop settings (read-only).
  3. *(Optional operator assist)* MV3 Browser Companion (`product/src/adapters/hybrid-browser-runtime/manifest.json`) restricted to Pancake origins, metadata-only (ADR-009).
- **Provider-side setup steps:**
  1. Confirm with Pancake support / account rep the officially supported read-only integration method for the target Page and POS Shop.
  2. In https://pos.pages.fm, select the designated pilot Shop -> Settings -> API / Webhook -> generate a read-scoped API key (if supported) and register webhook URL + HMAC signing secret.
  3. In https://pages.fm, select the designated pilot Page -> Settings -> Integrations / Webhook -> register the North Start HTTPS webhook URL and obtain signing secret + page read credentials.
  4. Verify outbound send/reply permissions are **not** granted or remain disabled in North Start (`write: false`, ADR-007).
- **Required approval / review:** Depends on Pancake plan/partner tier; webhook delivery and conversation content access require explicit Owner consent (PII boundary, ADR-009). Outbound send/tag mutation requires a separate Phase gate.
- **Exact North Start callback / webhook URLs:**
  - OAuth callback (if Partner OAuth is used): `https://<north-start-domain>/v1/integrations/oauth/pancake/callback`
  - Webhook receiver (target live route): `https://<north-start-domain>/v1/integrations/webhooks/pancake`
- **Required read-only scopes / permissions:**
  - Conversations: `messages.read` (read conversations, message history metadata/events; no `messages.send`, no tag write).
  - POS: read-only orders and product variations for the single designated `shop_id` (no order creation/update).
- **Required account admin role:** Pancake Page Admin (for Pages/Conversations) and Pancake POS Shop Owner/Admin (for POS).

### 1.4 Safe Secret Provisioning Mechanism

Provision via deployment secret manager (AWS Secrets Manager / GCP Secret Manager / Vault / K8s Sealed Secrets) mapped to runtime environment variables — never in chat or `.env` committed to git:

- `PROVIDER_EXECUTION_MODE=live`
- `PANCAKE_LIVE_ENABLED=true`
- `PANCAKE_API_BASE_URL=https://pages.fm` (allowlisted HTTPS host only)
- `PANCAKE_POS_API_BASE_URL=https://pos.pages.fm` (allowlisted HTTPS host only)
- `PANCAKE_OAUTH_CLIENT_ID` / `PANCAKE_OAUTH_CLIENT_SECRET` *(if Partner OAuth)*
- `PANCAKE_WEBHOOK_SIGNING_SECRET` *(32–4096 bytes HMAC-SHA256 secret)*
- `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` *(32-byte base64 KMS-managed data key for production credential custody)*

### 1.5 Verification Command & Expected Live Acceptance Outcome

- **Current isolated/synthetic verification (available today):**
  ```bash
  cd product
  npx vitest run src/adapters/pancake/pancake-adapter.spec.ts src/adapters/pancake-pos/pancake-pos-orders.spec.ts src/adapters/hybrid-sdk/pancake-page-history.spec.ts
  ```
- **Target live acceptance verification (once L3 engineering + credentials exist):**
  1. Confirm catalog readiness: `GET https://<domain>/v1/integrations/catalog` returns `pancake.liveConnectable === true` and `status === "AVAILABLE"`.
  2. Connect pilot Page / Shop via admin OAuth or API-key enrollment, run single bounded read-only sync for 1 designated Page + 1 designated Shop, and verify `GET /v1/operator/sync-health` shows `status: "completed"` with durable checkpoint.
  3. Trigger signed test webhook to `POST /v1/integrations/webhooks/pancake` -> HTTP `201`, receipt persisted with `completeness: "UNKNOWN"`, duplicate replay returns idempotent ack, invalid HMAC returns `401`.
  4. Revoke credential -> subsequent sync fails closed with `CREDENTIAL_REVOKED` (`403`) and zero outbound provider writes occur.

### 1.6 Maturity Assessment

| Component | Achieved Maturity | Next Target | Exact Missing Evidence |
|---|---|---|---|
| Auth / Credential Custody | **L2** | **L3** | Production credential custody table/KMS encryption (removing `127.0.0.1` DB and `oauth-fixture-*` guards) + live Pancake auth/key enrollment. |
| Account & Resource Discovery | **L1** | **L3** | Live Page & POS Shop discovery endpoints with explicit admin resource selection. |
| Acquisition & Recurring Sync | **L2** | **L4** | Allowlisted HTTPS egress in Pancake conversations/POS connectors, production webhook endpoint (un-gated from `NODE_ENV=test`), and live read/pagination/revoke trace on a real Page/Shop. |
| Product Consumption (Inbox/CRM) | **L2** | **L4** | Real Pancake conversation & POS order observations rendered in Inbox/CRM without `synthetic` classification. |

---

## 2. [P0] Meta (Ads Insights, Pages, Lead Ads, Messenger)

### 2.1 Engineering vs External-Authorization Checklist (12 Items)

| # | Checklist Item | Owner | Status | Codebase / Audit Evidence |
|---|---|---|---|---|
| 1 | Real auth code | Engineering | **MISSING** | `SyntheticProviderOAuthService` supports `'meta-ads'` and `'meta-page'` on `127.0.0.1` with `oauth-fixture-*` tokens only. No live Meta OAuth 2.0 dialog (`facebook.com/v27.0/dialog/oauth`) or token exchange (`graph.facebook.com/v27.0/oauth/access_token`). |
| 2 | Real callback | Engineering | **MISSING** | Only `POST /v1/integration/oauth-fixture/callback`, `POST /v1/hybrid/meta-lead-ads/fixture`, and `POST /v1/hybrid/messenger/webhook` (all fixture/test-gated). No live OAuth callback or public HTTPS webhook verification (`GET` hub.challenge + `POST` `X-Hub-Signature-256`). |
| 3 | Real credential path | Engineering | **MISSING** | `PgFixtureCredentialPersistence` + `ads_provider_binding` work on loopback PG with `oauth-fixture-*` tokens only. Needs live long-lived user/system-user token and Page token exchange + encrypted custody. |
| 4 | Real account discovery | Engineering | **MISSING** | `IntegrationCatalogService` reports `accountDiscovery: false`; no live `/me/adaccounts` or `/me/accounts` discovery endpoint. |
| 5 | Real resource discovery | Engineering | **PARTIAL** | `MetaLeadFormReadConnector` (`product/src/adapters/hybrid-sdk/sdk-connectors.ts`) and `POST /v1/hybrid/meta-lead-ads/fixture/discover` implement form/lead discovery on loopback fixtures only; Ads campaign discovery is not implemented (campaign ID passed explicitly). |
| 6 | Real acquisition adapter | Engineering | **PARTIAL** | Official `facebook-nodejs-business-sdk@27.0.0` is wired in `MetaAdsReadConnector`, `MetaMessengerReadConnector`, `MetaLeadFormReadConnector`, and `MetaLeadAdsConnector` (`product/src/adapters/meta-lead-ads/meta-lead-ads-connector.ts`), plus GoMarble MCP donor (`meta-tiktok-donor.adapter.ts`). All currently reject non-loopback bases and non-fixture tokens. |
| 7 | Initial sync orchestration | Engineering | **PARTIAL** | `MetaAdsReportingApplicationService` (`POST /v1/ads/reporting/acquire-meta`), `runMetaAdsRecurringSync()` (`product/src/application/ads/meta-ads-recurring-sync.ts`), and `pg-meta-lead-scheduled-fixture.ts` implement checkpointed sync, but gated to `DEPLOYMENT_MODE=test` + `META_ADS_SCHEDULE_FIXTURE_ENABLED=true` / `META_LEAD_SCHEDULE_FIXTURE_ENABLED=true`. |
| 8 | Product consumption | Engineering | **PARTIAL** | Durable Meta Ads rows persist to PostgreSQL (`PgAdsReportingStore`) and render in Ads Workspace; Lead Ads observations flow through `MetaObservationAdmissionController` (J02) and Messenger into Inbox — all verified on synthetic fixtures only. |
| 9 | App credentials provisioned | External / Owner | **MISSING** | No Meta App ID, App Secret, or Webhook Verify Token provisioned in deployment secret manager. |
| 10 | Provider approval obtained | External / Provider | **MISSING** | Meta App Review and Business Verification not completed for `ads_read`, `leads_retrieval`, `pages_manage_metadata`, `pages_messaging`. |
| 11 | Account authorization granted | External / Owner | **MISSING** | No designated Business Portfolio, Ad Account (`act_<id>`), Facebook Page, or Lead Form assigned to the Meta App with appropriate roles. |
| 12 | Live acquisition verified | Joint (Eng + Owner) | **MISSING** | Zero live Graph API / Marketing API calls verified against real Meta assets. |

### 2.2 Official Provider Administration URLs

- Meta for Developers (App Dashboard): https://developers.facebook.com/apps/
- Meta Business Suite / Business Settings: https://business.facebook.com/settings/
- Meta Graph API Explorer (verification/testing): https://developers.facebook.com/tools/explorer/

### 2.3 App Type, Setup, Approval, Callback, Scopes & Admin Role

- **Required app type:** Meta **Business** app in Meta for Developers, linked to the Owner's verified Meta Business Portfolio.
- **Provider-side setup steps:**
  1. Create a Business-type App in https://developers.facebook.com/apps/ and link it to the Owner's Business Portfolio in https://business.facebook.com/settings/.
  2. Add products: **Facebook Login for Business**, **Marketing API**, **Webhooks** (Page object: `leadgen`, `messages`), and **Messenger** (only if Messenger read scope is enabled).
  3. Under Facebook Login for Business -> Settings, add the exact Valid OAuth Redirect URI below.
  4. For initial pilot (Development Mode): assign the Owner / test operator as App Admin/Developer and grant access to one designated test Ad Account (`act_<id>`), one test Page, and one test Lead Form.
  5. For multi-customer / Live Mode: complete **Business Verification** and submit **App Review** per permission bundle (strictly separating Ads Reporting from Page/Lead/Messenger PII scopes).
  6. Configure Webhooks callback URL + Verify Token and subscribe the designated Page to `leadgen` (and `messages` if approved).
- **Required approval / review:**
  - **Pilot / internal Business assets:** Standard Access / Development Mode or Business System User can read owned assets after Business Portfolio assignment; **Advanced Access + App Review + Business Verification** are required before connecting external customer Ad Accounts/Pages or accessing production Lead Ads (`leads_retrieval`) and Messenger (`pages_messaging`).
  - PII consent gate required separately for Lead Ads and Messenger payloads.
- **Exact North Start callback / webhook URLs:**
  - OAuth callback: `https://<north-start-domain>/v1/integrations/oauth/meta/callback`
  - Lead Ads & Messenger webhook: `https://<north-start-domain>/v1/integrations/webhooks/meta` (supports `GET` `hub.challenge` verification and `POST` `X-Hub-Signature-256` HMAC-SHA256 verification).
- **Required read-only scopes / permissions (strictly separated by purpose):**
  - **Ads Reporting (`meta-ads`):** `ads_read`
  - **Pages & Lead Ads (`meta-page` / `meta-lead-ads`):** `pages_show_list`, `pages_read_engagement`, `leads_retrieval`, `pages_manage_metadata` (required by Meta to subscribe Page webhooks; adapter enforces read-only ingest)
  - **Messenger (`meta-page-conversations`):** `pages_messaging` (read conversations/messages only; outbound send disabled)
- **Required account admin role:**
  - Meta Business Portfolio **Admin** (Full Control) to link app, verify business, and assign System Users/assets.
  - Ad Account **Admin** or **Analyst** (for `ads_read`).
  - Facebook Page **Admin** (Full Control) to authorize Page/Lead Form/Messenger scopes and subscribe webhooks.

### 2.4 Safe Secret Provisioning Mechanism

Provision via deployment secret manager mapped to runtime environment variables:

- `PROVIDER_EXECUTION_MODE=live`
- `META_OAUTH_APP_ID`
- `META_OAUTH_APP_SECRET` *(also used for `X-Hub-Signature-256` verification and `appsecret_proof`)*
- `META_WEBHOOK_VERIFY_TOKEN` *(random >= 32-byte secret for `GET` hub.challenge verification)*
- `META_GRAPH_API_VERSION=v27.0`
- `META_GRAPH_API_BASE_URL=https://graph.facebook.com` *(allowlisted HTTPS host only)*
- `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` *(32-byte base64 KMS-managed key)*

### 2.5 Verification Command & Expected Live Acceptance Outcome

- **Current isolated/synthetic verification (available today):**
  ```bash
  cd product
  npx vitest run src/adapters/hybrid-sdk/meta-ads-managed.integration.spec.ts src/adapters/meta-lead-ads/meta-lead-ads-connector.spec.ts src/api/meta-ads-acquisition.controller.spec.ts src/application/ads/meta-ads-recurring-sync.spec.ts
  ```
- **Target live acceptance verification (once L3 engineering + credentials exist):**
  1. Complete OAuth flow for `meta-ads` (`ads_read`) on one designated `act_<id>` -> encrypted credential stored with version `1` and `ads_provider_binding` created.
  2. Discover campaigns on `act_<id>` and run bounded 7-day Insights acquisition -> `PgAdsReportingStore` persists real campaign metrics with `completeness: "unknown"`, `currency`, and `timezone`; Ads Workspace renders the real campaign rows without synthetic badges.
  3. Revoke credential via `POST /v1/integrations/oauth/meta/revoke` -> next sync fails closed (`403 CREDENTIAL_REVOKED`), then reconnect increments `credentialVersion` cleanly.
  4. *(Lead Ads slice)* Verify `GET /v1/integrations/webhooks/meta` challenge succeeds, submit one test lead via Meta Lead Ads Testing Tool -> signed webhook (`X-Hub-Signature-256`) returns `201`, lead retrieved via Graph API, and admitted into J02 qualification.

### 2.6 Maturity Assessment

| Component | Achieved Maturity | Next Target | Exact Missing Evidence |
|---|---|---|---|
| Auth / Credential Custody | **L2** | **L3** | Live Meta OAuth 2.0 start/callback + long-lived token exchange + production encrypted custody (non-loopback). |
| Account & Resource Discovery | **L2** | **L3** | Live `/me/adaccounts`, `/me/accounts`, campaign list, and live `leadgen_forms` discovery on `https://graph.facebook.com`. |
| Acquisition & Recurring Sync | **L2** | **L4** | Allowlisted `https://graph.facebook.com` egress in `MetaAdsReadConnector` / `MetaLeadAdsConnector` / `MetaMessengerReadConnector`, production scheduler activation, public HTTPS webhook, and live Insights + revoke/reconnect proof on a real `act_<id>`. |
| Product Consumption (Ads/CRM/Inbox) | **L2** | **L4** | Live Meta Insights rows displayed in Ads Workspace and live Lead Ads / Messenger records displayed in CRM/Inbox with real data classification. |

---

## 3. [P1] Google Ads (Reporting)

### 3.1 Engineering vs External-Authorization Checklist (12 Items)

| # | Checklist Item | Owner | Status | Codebase / Audit Evidence |
|---|---|---|---|---|
| 1 | Real auth code | Engineering | **MISSING** | `SyntheticProviderOAuthService` supports `'google-ads'` on loopback with `oauth-fixture-*` tokens only. No live Google OAuth 2.0 (`accounts.google.com/o/oauth2/v2/auth`, `oauth2.googleapis.com/token`) flow with `access_type=offline` & `prompt=consent`. |
| 2 | Real callback | Engineering | **MISSING** | Only `POST /v1/integration/oauth-fixture/callback`. No live `GET /v1/integrations/oauth/google-ads/callback`. |
| 3 | Real credential path | Engineering | **MISSING** | `PgFixtureCredentialPersistence` is loopback-only; live Google Ads also requires attaching `developer-token` header (from server secret manager) and optional `login-customer-id` (MCC) header per connection. |
| 4 | Real account discovery | Engineering | **MISSING** | `IntegrationCatalogService` reports `accountDiscovery: false`; no live `customers:listAccessibleCustomers` discovery call. |
| 5 | Real resource discovery | Engineering | **PARTIAL** | `GoogleAdsReadConnector` (`product/src/adapters/hybrid-sdk/google-ads-reader.ts`) queries `campaign` and `ad_group` via GAQL on loopback only; no campaign picker endpoint for Connect Wizard. |
| 6 | Real acquisition adapter | Engineering | **PARTIAL** | `@openpromo/google-ads@0.13.0` + `GoogleAdsReadConnector` + `google-ads-mcp` donor (`google-ads-donor.adapter.ts`) enforce read-only GAQL `Search` with strict int64/currency validation, but currently reject non-fixture tokens (`^google-fixture...` / `^oauth-fixture-...`) and non-loopback bases. |
| 7 | Initial sync orchestration | Engineering | **PARTIAL** | `GoogleAdsReportingApplicationService` (`POST /v1/ads/reporting/acquire`), `google-ads-recurring-sync.ts`, and `pg-google-ads-scheduled-fixture.ts` implement paginated checkpointed sync with worker leases and credential fencing, gated to `DEPLOYMENT_MODE=test` + `GOOGLE_ADS_SCHEDULE_FIXTURE_ENABLED=true`. |
| 8 | Product consumption | Engineering | **PARTIAL** | Durable Google Ads metrics persist to `PgAdsReportingStore` and render in Ads Workspace — verified on synthetic fixtures only. |
| 9 | App credentials provisioned | External / Owner | **MISSING** | No Google Cloud OAuth Client ID/Secret or Google Ads Developer Token provisioned in secret manager. |
| 10 | Provider approval obtained | External / Provider | **MISSING** | Google Cloud OAuth consent screen verification (if external users) and Google Ads API Developer Token access level (Test Account vs Basic/Standard Access) not obtained. |
| 11 | Account authorization granted | External / Owner | **MISSING** | No designated 10-digit Customer ID (and MCC `login-customer-id` if applicable) authorized by a Google Ads user with Read-only or higher access. |
| 12 | Live acquisition verified | Joint (Eng + Owner) | **MISSING** | Zero live GAQL requests executed against `https://googleads.googleapis.com`. |

### 3.2 Official Provider Administration URLs

- Google Cloud Console (OAuth Client & Consent Screen): https://console.cloud.google.com/apis/credentials
- Google Ads API Center (Developer Token, inside MCC): https://ads.google.com/aw/apicenter
- Google Ads Account Access Management: https://ads.google.com/aw/accountaccess/users

### 3.3 App Type, Setup, Approval, Callback, Scopes & Admin Role

- **Required app type:** Google Cloud **Web Application** OAuth 2.0 Client ID (in a Google Cloud Project with the **Google Ads API** enabled) + a **Google Ads Manager Account (MCC)** holding a **Developer Token**.
- **Provider-side setup steps:**
  1. In https://console.cloud.google.com/apis/credentials, enable the **Google Ads API**, configure the OAuth Consent Screen, and create a Web Application OAuth 2.0 Client ID.
  2. Register the exact Authorized Redirect URI below on the OAuth Client.
  3. In https://ads.google.com/aw/apicenter (logged into the MCC), apply for / retrieve the **Developer Token** (Test Access works only against Google Ads Test Accounts; Basic Access or Standard Access is required for real production accounts).
  4. Identify the target 10-digit `customer_id` (and `login-customer-id` if accessed through an MCC).
- **Required approval / review:**
  - **Google Ads API Center:** Basic Access application (required to query non-test Google Ads accounts; Test Access is immediate for test accounts).
  - **Google Cloud OAuth Verification:** Required when OAuth consent screen is set to External/Production with sensitive scope `https://www.googleapis.com/auth/adwords` (Internal/Testing mode allows up to 100 designated test users immediately).
- **Exact North Start callback URL:**
  - `https://<north-start-domain>/v1/integrations/oauth/google-ads/callback`
- **Required read-only scopes / permissions:**
  - OAuth scope: `https://www.googleapis.com/auth/adwords`
  - **Critical security note:** Google Ads does not provide a read-only OAuth scope at the token level. Read-only enforcement is mandatory inside the North Start adapter (`GoogleAdsReadConnector` permits only `googleAds:search` with allowlisted `SELECT ... FROM campaign` / `ad_group` GAQL queries; all `mutate` endpoints are blocked).
- **Required account admin role:**
  - Google Ads **Admin** on the MCC (to issue/manage Developer Token).
  - Google Ads **Read-only** (minimum), **Standard**, or **Admin** on the target Customer ID for the authorizing operator.

### 3.4 Safe Secret Provisioning Mechanism

Provision via deployment secret manager mapped to runtime environment variables:

- `PROVIDER_EXECUTION_MODE=live`
- `GOOGLE_ADS_OAUTH_CLIENT_ID`
- `GOOGLE_ADS_OAUTH_CLIENT_SECRET`
- `GOOGLE_ADS_DEVELOPER_TOKEN` *(server-held secret; never exposed to browser or stored in client payloads)*
- `GOOGLE_ADS_API_BASE_URL=https://googleads.googleapis.com` *(allowlisted HTTPS host only)*
- `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` *(32-byte base64 KMS-managed key)*

### 3.5 Verification Command & Expected Live Acceptance Outcome

- **Current isolated/synthetic verification (available today):**
  ```bash
  cd product
  npx vitest run src/adapters/hybrid-sdk/google-ads-reader.spec.ts src/adapters/hybrid-sdk/google-ads-managed.integration.spec.ts src/api/google-ads-acquisition.controller.spec.ts src/application/ads/google-ads-recurring-sync.spec.ts
  ```
- **Target live acceptance verification (once L3 engineering + credentials exist):**
  1. Complete Google OAuth flow (`access_type=offline`, PKCE S256) -> refresh + access token encrypted in PostgreSQL custody.
  2. Call `customers:listAccessibleCustomers` -> verify target 10-digit Customer ID appears and operator selects it.
  3. Trigger bounded GAQL campaign report sync via `POST /v1/ads/reporting/acquire` -> verify paginated rows persist to `PgAdsReportingStore` with `currencyCode`, `impressions`, `clicks`, `costMicros`, `completeness: "unknown"`, and render in Ads Workspace.
  4. Exercise token refresh (expired access token automatically refreshed via refresh token, `credentialVersion` incremented) and revocation (`POST /v1/integrations/oauth/google-ads/revoke` -> next sync fails closed `403 CREDENTIAL_REVOKED`).

### 3.6 Maturity Assessment

| Component | Achieved Maturity | Next Target | Exact Missing Evidence |
|---|---|---|---|
| Auth / Credential Custody | **L2** | **L3** | Live Google OAuth 2.0 + offline refresh + `developer-token` / `login-customer-id` injection + production encrypted custody. |
| Account & Resource Discovery | **L1** | **L3** | Live `listAccessibleCustomers` + campaign listing endpoint wired to Connect Wizard. |
| Acquisition & Recurring Sync | **L2** | **L4** | Allowlisted `https://googleads.googleapis.com` egress in `GoogleAdsReadConnector`, production scheduler activation, and live GAQL pagination + refresh + revoke proof on a real/test Customer ID. |
| Product Consumption (Ads Workspace) | **L2** | **L4** | Real Google Ads campaign metrics rendered in Ads Workspace without synthetic flags. |

---

## 4. [P1] TikTok Ads (Marketing API Reporting)

### 4.1 Engineering vs External-Authorization Checklist (12 Items)

| # | Checklist Item | Owner | Status | Codebase / Audit Evidence |
|---|---|---|---|---|
| 1 | Real auth code | Engineering | **MISSING** | `SyntheticProviderOAuthService` supports `'tiktok-ads'` on loopback only. No live TikTok Business OAuth (`business-api.tiktok.com/portal/auth` -> `POST /open_api/v1.3/oauth2/access_token/`). |
| 2 | Real callback | Engineering | **MISSING** | Only `POST /v1/integration/oauth-fixture/callback`. No live `GET /v1/integrations/oauth/tiktok-ads/callback`. |
| 3 | Real credential path | Engineering | **MISSING** | `PgFixtureCredentialPersistence` + `ads_provider_binding` are loopback-only with `oauth-fixture-*` tokens. |
| 4 | Real account discovery | Engineering | **MISSING** | `IntegrationCatalogService` reports `accountDiscovery: false`; TikTok OAuth token exchange returns `advertiser_ids`, and `advertiserInfo()` exists in `TikTokMarketingConnector`, but no live discovery endpoint is exposed. |
| 5 | Real resource discovery | Engineering | **PARTIAL** | `TikTokMarketingConnector` (`product/src/adapters/tiktok-marketing/tiktok-marketing-connector.ts`) implements `inventoryGet` (`tiktok-campaigns`, `tiktok-ad-groups`, `tiktok-ads`) on loopback fixtures only. |
| 6 | Real acquisition adapter | Engineering | **PARTIAL** | `TikTokMarketingConnector` (v1.3 request builder from `tiktok/tiktok-business-api-sdk`) + `ysntony` MCP donor (`meta-tiktok-donor.adapter.ts`) read advertiser info, inventory, and BASIC integrated reports, but `checkedLoopback()` and `fixtureToken`/`managedFixtureToken` block live HTTPS egress. |
| 7 | Initial sync orchestration | Engineering | **PARTIAL** | `TikTokAdsReportingApplicationService` (`POST /v1/ads/reporting/acquire-tiktok`) and `runTikTokAdsRecurringSync()` (`product/src/application/ads/tiktok-ads-recurring-sync.ts`) implement currency/timezone-verified checkpointed sync (migration `038_tiktok_ads_sync_stream`), gated to `DEPLOYMENT_MODE=test` + `TIKTOK_ADS_SCHEDULE_FIXTURE_ENABLED=true`. |
| 8 | Product consumption | Engineering | **PARTIAL** | Durable TikTok Ads metrics persist to `PgAdsReportingStore` and render in Ads Workspace — verified on synthetic fixtures only. |
| 9 | App credentials provisioned | External / Owner | **MISSING** | No TikTok Marketing API `app_id` and `secret` provisioned in secret manager. |
| 10 | Provider approval obtained | External / Provider | **MISSING** | TikTok for Business Developer App review and Marketing API reporting permission approval not obtained. |
| 11 | Account authorization granted | External / Owner | **MISSING** | No authorized TikTok Advertiser ID granted to the app. |
| 12 | Live acquisition verified | Joint (Eng + Owner) | **MISSING** | Zero live requests executed against `https://business-api.tiktok.com`. |

### 4.2 Official Provider Administration URLs

- TikTok for Business Developer Portal (App Management): https://business-api.tiktok.com/portal/apps
- TikTok Ads Manager / Business Center: https://business.tiktok.com/
- TikTok Marketing API Documentation: https://business-api.tiktok.com/portal/docs

### 4.3 App Type, Setup, Approval, Callback, Scopes & Admin Role

- **Required app type:** TikTok for Business **Marketing API App** (Server-side OAuth 2.0).
- **Provider-side setup steps:**
  1. Register a Developer account at https://business-api.tiktok.com/portal/apps and create a new App.
  2. Configure the exact Advertiser Redirect URL below.
  3. Request read-only Reporting and Ad Account Info permissions (do not request Ad Management write scopes).
  4. Submit the app for TikTok Marketing API review (provide business verification and read-only reporting use-case description).
  5. Once approved, authorize the designated Advertiser ID via the generated OAuth URL using an Admin of that TikTok Business Center / Ads Manager account.
- **Required approval / review:** Mandatory **TikTok Marketing API App Review** before `app_id` can exchange OAuth codes for production Advertiser tokens (Sandbox is available for development testing only).
- **Exact North Start callback URL:**
  - `https://<north-start-domain>/v1/integrations/oauth/tiktok-ads/callback`
- **Required read-only scopes / permissions:**
  - `ad_account.info.read` (Advertiser Info: currency, timezone, status)
  - `reporting.read` / `ads.reporting.read` (Integrated BASIC Campaign/Ad Group/Ad reporting)
  - `campaign.read` / `ad_group.read` (read-only inventory discovery)
- **Required account admin role:** TikTok Business Center **Admin** or TikTok Ads Manager **Admin** on the target Advertiser ID.

### 4.4 Safe Secret Provisioning Mechanism

Provision via deployment secret manager mapped to runtime environment variables:

- `PROVIDER_EXECUTION_MODE=live`
- `TIKTOK_ADS_APP_ID`
- `TIKTOK_ADS_APP_SECRET`
- `TIKTOK_ADS_API_BASE_URL=https://business-api.tiktok.com` *(allowlisted HTTPS host only)*
- `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` *(32-byte base64 KMS-managed key)*

### 4.5 Verification Command & Expected Live Acceptance Outcome

- **Current isolated/synthetic verification (available today):**
  ```bash
  cd product
  npx vitest run src/adapters/hybrid-sdk/tiktok-ads-managed.integration.spec.ts src/api/tiktok-ads-acquisition.controller.spec.ts src/application/ads/tiktok-ads-reporting-application.spec.ts
  ```
- **Target live acceptance verification (once L3 engineering + credentials exist):**
  1. Complete TikTok OAuth (`auth_code` -> `POST /open_api/v1.3/oauth2/access_token/`) -> encrypted access token + `advertiser_ids` stored in custody.
  2. Query `advertiser/info` to verify live `currency` and `timezone`, then run `POST /v1/ads/reporting/acquire-tiktok` for 1 authorized Advertiser ID and 1 date -> verify real BASIC report rows persist to `PgAdsReportingStore` and display in Ads Workspace.
  3. Verify rate-limit (`429` / TikTok code `40100`) handling backs off cleanly and credential revocation blocks subsequent sync (`403 CREDENTIAL_REVOKED`).

### 4.6 Maturity Assessment

| Component | Achieved Maturity | Next Target | Exact Missing Evidence |
|---|---|---|---|
| Auth / Credential Custody | **L2** | **L3** | Live TikTok v1.3 OAuth start/callback + production encrypted custody (non-loopback). |
| Account & Resource Discovery | **L1** | **L3** | Live advertiser & campaign inventory discovery endpoint wired to Connect Wizard. |
| Acquisition & Recurring Sync | **L2** | **L4** | Allowlisted `https://business-api.tiktok.com` egress in `TikTokMarketingConnector`, production scheduler activation, and live BASIC report + quota/revoke proof on a real Advertiser ID. |
| Product Consumption (Ads Workspace) | **L2** | **L4** | Live TikTok Ads campaign metrics displayed in Ads Workspace with real data classification. |

---

## 5. [P1] Zalo OA (Official Account)

### 5.1 Engineering vs External-Authorization Checklist (12 Items)

| # | Checklist Item | Owner | Status | Codebase / Audit Evidence |
|---|---|---|---|---|
| 1 | Real auth code | Engineering | **MISSING** | Not yet wired even into `SyntheticProviderOAuthService` (which only accepts `meta-page`, `pancake`, `google-ads`, `tiktok-ads`, `meta-ads`). No live Zalo OA OAuth v4 PKCE (`oauth.zaloapp.com/v4/oa/permission` + `oauth.zaloapp.com/v4/oa/access_token`). |
| 2 | Real callback | Engineering | **MISSING** | Only `POST /v1/hybrid/zalo-oa/webhook` (`product/src/api/hybrid-observation.controller.ts` + `product/src/api/zalo-oa-fixture-webhook.ts`), gated to `DEPLOYMENT_MODE=test` + `ZALO_OA_WEBHOOK_FIXTURE_ENABLED=true`. No live OAuth callback or production webhook receiver. |
| 3 | Real credential path | Engineering | **MISSING** | `ZaloOaReadConnector` (`product/src/adapters/hybrid-sdk/zalo-oa-reader.ts`) accepts only `^zalo-fixture...` tokens from static `HYBRID_API_FIXTURES_JSON`. No encrypted custody or refresh-token rotation (Zalo OA refresh tokens are single-use and expire). |
| 4 | Real account discovery | Engineering | **MISSING** | `IntegrationCatalogService` reports `accountDiscovery: false` and `resourceDiscovery: false`. |
| 5 | Real resource discovery | Engineering | **MISSING** | `ZaloOaReadConnector` has `readInfo()` (`/v2.0/oa/getoa`), `readProfile()` (`/v3.0/oa/user/detail`), `readFollowerPage()` (`/v3.0/oa/user/getlist`) on loopback fixtures only; not wired to Connect Wizard. |
| 6 | Real acquisition adapter | Engineering | **PARTIAL** | `ZaloOaReadConnector`, `readZaloFixtureWebhook()` (SHA-256 MAC verification + 5-min timestamp freshness + event mapping), and `zaloOaSyntheticReplyRequest` (disabled) exist for loopback fixtures only. |
| 7 | Initial sync orchestration | Engineering | **MISSING** | `IntegrationCatalogService` reports `initialSync: false`, `incrementalSync: false`, `historicalBackfill: false`. No Zalo OA scheduled sync worker exists yet. |
| 8 | Product consumption | Engineering | **PARTIAL** | Webhook observations can append via `IntegrationIntake.appendZaloOaWebhook()` in isolated tests, but no end-to-end Zalo OA Inbox/CRM vertical slice is live-wired. |
| 9 | App credentials provisioned | External / Owner | **MISSING** | No Zalo App ID, Zalo App Secret Key, or OA Webhook Secret Key provisioned in secret manager. |
| 10 | Provider approval obtained | External / Provider | **MISSING** | Zalo App review, OA verification (tick vàng / verified OA), and OA service package/tier (and any API quota cost) not confirmed. |
| 11 | Account authorization granted | External / Owner | **MISSING** | No Zalo Official Account linked to the Zalo App and authorized by OA Admin. |
| 12 | Live acquisition verified | Joint (Eng + Owner) | **MISSING** | Zero live calls against `https://openapi.zalo.me` or `https://oauth.zaloapp.com`. |

### 5.2 Official Provider Administration URLs

- Zalo for Developers (App Dashboard, OAuth, Webhook): https://developers.zalo.me/apps
- Zalo Official Account Manager: https://oa.zalo.me/manage/
- Zalo OA API Documentation: https://developers.zalo.me/docs/official-account

### 5.3 App Type, Setup, Approval, Callback, Scopes & Admin Role

- **Required app type:** **Zalo Developer App** linked to a verified **Zalo Official Account (OA)** using **OA API v3 / OAuth v4 (PKCE)**.
- **Provider-side setup steps:**
  1. Create a Zalo App in https://developers.zalo.me/apps and complete app ownership/domain verification.
  2. Link the target Zalo Official Account (managed at https://oa.zalo.me/manage/) to the Zalo App.
  3. Under **Official Account -> General Settings**, configure the exact OAuth v4 Callback URL below.
  4. Under **Webhooks**, register the North Start HTTPS webhook URL, record the OA Secret Key, and subscribe to inbound message / delivery / seen events (`user_send_text`, `user_send_image`, `user_send_file`, `user_received_message`, `user_seen_message`).
  5. Confirm OA verification status and OA pricing package (Zalo OA restricts follower/message/API quotas by OA tier).
- **Required approval / review:**
  - Zalo App review for production OA permissions.
  - Verified OA status and Owner sign-off on any Zalo OA subscription/quota costs.
  - Outbound CS reply (`/v3.0/oa/message/cs`) remains **disabled** until a separate outbound gate is approved (ADR-007).
- **Exact North Start callback / webhook URLs:**
  - OAuth v4 callback: `https://<north-start-domain>/v1/integrations/oauth/zalo-oa/callback`
  - Webhook receiver: `https://<north-start-domain>/v1/integrations/webhooks/zalo-oa`
- **Required read-only scopes / permissions:**
  - Read OA basic info (`/v2.0/oa/getoa`)
  - Read follower list & user profile (`/v3.0/oa/user/getlist`, `/v3.0/oa/user/detail`)
  - Receive OA webhook events (`user_send_*`, `user_received_message`, `user_seen_message`, `oa_send_*` echo observation)
  - *(Explicitly excluded in read-only phase: send CS message, broadcast, ZNS)*
- **Required account admin role:** Zalo App **Admin** AND Zalo Official Account **Admin** (Quản trị viên OA).

### 5.4 Safe Secret Provisioning Mechanism

Provision via deployment secret manager mapped to runtime environment variables:

- `PROVIDER_EXECUTION_MODE=live`
- `ZALO_OA_APP_ID`
- `ZALO_OA_APP_SECRET_KEY` *(sent in `secret_key` header to `oauth.zaloapp.com/v4/oa/access_token`)*
- `ZALO_OA_WEBHOOK_SECRET_KEY` *(used for `X-ZEvent-Signature` SHA-256 MAC verification)*
- `ZALO_OA_API_BASE_URL=https://openapi.zalo.me` *(allowlisted HTTPS host only)*
- `ZALO_OAUTH_BASE_URL=https://oauth.zaloapp.com` *(allowlisted HTTPS host only)*
- `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` *(32-byte base64 KMS-managed key)*

### 5.5 Verification Command & Expected Live Acceptance Outcome

- **Current isolated/synthetic verification (available today):**
  ```bash
  cd product
  npx vitest run src/adapters/hybrid-sdk/zalo-oa-reader.spec.ts src/adapters/hybrid-sdk/zalo-oa-governed-reply.spec.ts src/adapters/hybrid-sdk/webhook-fixture.spec.ts
  ```
- **Target live acceptance verification (once L3 engineering + credentials exist):**
  1. Complete Zalo OA OAuth v4 PKCE flow -> access token + single-use refresh token persisted encrypted in custody with atomic refresh locking (preventing concurrent refresh race).
  2. Call `GET /v2.0/oa/getoa` via `ZaloOaReadConnector` -> verify `oa_id` matches connection scope and `completeness: "UNKNOWN"`.
  3. Send a test message from an authorized test Zalo user to the OA -> `POST /v1/integrations/webhooks/zalo-oa` verifies `X-ZEvent-Signature` MAC + 5-minute timestamp window, returns `200/201`, and persists a durable observation visible in Inbox.
  4. Exercise token refresh (old refresh token invalidated, new pair persisted atomically) and revocation (`403 CREDENTIAL_REVOKED`).

### 5.6 Maturity Assessment

| Component | Achieved Maturity | Next Target | Exact Missing Evidence |
|---|---|---|---|
| Auth / Credential Custody | **L1** | **L3** | Zalo OA OAuth v4 PKCE flow + atomic single-use refresh-token rotation in production encrypted custody. |
| Account & Resource Discovery | **L0** | **L3** | Live OA info & follower/conversation discovery wired to Connect Wizard. |
| Acquisition & Recurring Sync | **L2** | **L4** | Allowlisted `https://openapi.zalo.me` egress, production webhook endpoint (un-gated from `NODE_ENV=test`), durable sync stream, and live OA webhook + read proof. |
| Product Consumption (Inbox/CRM) | **L1** | **L4** | Live Zalo OA inbound messages projected into Inbox & CRM Leads without synthetic classification. |

---

## 6. [P2] Zalo Personal (Policy-Restricted)

### 6.1 Engineering vs External-Authorization Checklist (12 Items)

| # | Checklist Item | Owner | Status | Codebase / Audit Evidence |
|---|---|---|---|---|
| 1 | Real auth code | Engineering | **NOT_PLANNED (POLICY_BLOCKED)** | No official OAuth/API exists from Zalo for personal accounts. `decodeZaloPersonalSynthetic()` (`product/src/adapters/zalo-personal-synthetic/zalo-personal-fixture.ts`) explicitly refuses credentials, cookies, IMEI, and QR/session tokens (ADR-005/007/009). |
| 2 | Real callback | Engineering | **NOT_PLANNED (POLICY_BLOCKED)** | No official webhook or OAuth callback exists for Zalo Personal. |
| 3 | Real credential path | Engineering | **NOT_PLANNED (POLICY_BLOCKED)** | Unofficial personal session cookies/IMEI carry high account-ban and privacy risk; no session custody approved. |
| 4 | Real account discovery | Engineering | **MISSING** | `IntegrationCatalogService` reports `status: 'RESTRICTED'`, `accountDiscovery: false`. |
| 5 | Real resource discovery | Engineering | **MISSING** | `IntegrationCatalogService` reports `resourceDiscovery: false`. |
| 6 | Real acquisition adapter | Engineering | **OFFLINE_MODEL_ONLY** | `zca-js` 2.4.0 is used offline only for message/enum shape (`product/src/adapters/zalo-personal-synthetic/zca-message.fixture.ts`) + clean-room synthetic fixture decoder (`zalo-personal-fixture.ts`). Zero network egress to Zalo. |
| 7 | Initial sync orchestration | Engineering | **MISSING** | `initialSync: false`, `incrementalSync: false`, `webhooks: false`. |
| 8 | Product consumption | Engineering | **PARTIAL (SYNTHETIC_ONLY)** | Clean-room synthetic intake/readback slice (`034_zalo_personal_source_authority`, `zalo-personal.source-integration.http.spec.ts`) persists synthetic receipts only. |
| 9 | App credentials provisioned | External / Owner | **N/A (NO_OFFICIAL_APP)** | Zalo does not offer official developer app credentials for personal accounts. |
| 10 | Provider approval obtained | External / Provider | **BLOCKED (TOS_RISK)** | Unofficial automation violates Zalo personal-account Terms of Service and risks permanent account suspension. |
| 11 | Account authorization granted | External / Owner | **BLOCKED (POLICY_GATE)** | Requires explicit Owner business/legal policy decision accepting ToS/account-ban risk and personal-data governance before any live architecture is designed. |
| 12 | Live acquisition verified | Joint (Eng + Owner) | **BLOCKED** | Intentionally blocked; **Zalo OA** is the recommended enterprise path. |

### 6.2 Official Provider Administration URLs

- No official personal-account API/developer portal exists.
- Recommended official enterprise alternative (Zalo OA): https://oa.zalo.me/manage/
- Zalo Terms of Service / Policy reference: https://zalo.me/dieukhoan

### 6.3 App Type, Setup, Approval, Callback, Scopes & Admin Role

- **Required app type:** None officially supported. **Do not represent Zalo Personal as an official OAuth integration.**
- **Provider-side setup steps:** N/A — blocked pending Owner policy decision. If business operations require Zalo messaging, migrate conversations to a verified **Zalo OA** (Section 5).
- **Required approval / review:** Written Owner + Legal/Compliance decision covering: (a) platform Terms of Service & account-ban liability, (b) employee personal-device/privacy separation, (c) explicit consent for any human-in-the-loop capture or manual export workflow.
- **Exact North Start callback URL:** N/A (no official OAuth or webhook callback).
- **Required read-only scopes / permissions:** N/A (unofficial protocol cannot enforce least-privilege read-only scopes).
- **Required account admin role:** N/A (individual personal account holder; no enterprise RBAC).

### 6.4 Safe Secret Provisioning Mechanism

- **No personal-account cookies, QR session tokens, or IMEI values may be provisioned or stored** in North Start unless a future Owner-approved RFC explicitly defines encrypted session custody, isolation, and revocation semantics.
- Current synthetic test path requires zero external secrets.

### 6.5 Verification Command & Expected Live Acceptance Outcome

- **Current isolated/synthetic verification (available today):**
  ```bash
  cd product
  npx vitest run src/adapters/zalo-personal-synthetic/zalo-personal-fixture.spec.ts src/adapters/zalo-personal-synthetic/zca-message.fixture.spec.ts src/application/source-integration/zalo-personal-connection.spec.ts
  ```
- **Expected acceptance outcome:** Confirm `GET /v1/integrations/catalog` returns `id: "zalo-personal"`, `status: "RESTRICTED"`, `liveConnectable: false`, and `decodeZaloPersonalSynthetic` rejects any payload containing cookies, tokens, IMEI, or outbound/bulk fields. No live acceptance test until policy gate is resolved.

### 6.6 Maturity Assessment

| Component | Achieved Maturity | Next Target | Exact Missing Evidence |
|---|---|---|---|
| Auth / Credential Custody | **L0** | **L0 (Hold)** | Owner policy decision; no official OAuth exists. |
| Account & Resource Discovery | **L0** | **L0 (Hold)** | Blocked by policy gate. |
| Acquisition & Recurring Sync | **L1** | **L1 (Hold)** | Offline `zca-js` message model + synthetic intake only; live listener/QR custody intentionally absent. |
| Product Consumption (Inbox) | **L1** | **L1 (Hold)** | Synthetic readback only; prioritize Zalo OA for live enterprise Inbox. |

---

## 7. [P2] HubSpot (CRM Contacts, Companies, Deals)

### 7.1 Engineering vs External-Authorization Checklist (12 Items)

| # | Checklist Item | Owner | Status | Codebase / Audit Evidence |
|---|---|---|---|---|
| 1 | Real auth code | Engineering | **MISSING** | Not yet wired into `SyntheticProviderOAuthService` or any live OAuth service. No live HubSpot OAuth 2.0 (`app.hubspot.com/oauth/authorize` -> `api.hubapi.com/oauth/v1/token`) or Private App token enrollment. |
| 2 | Real callback | Engineering | **MISSING** | No `GET /v1/integrations/oauth/hubspot/callback` controller exists. |
| 3 | Real credential path | Engineering | **MISSING** | `HubSpotReadConnector` (`product/src/adapters/hybrid-sdk/sdk-connectors.ts`) accepts only `^hs-fixture...` tokens from static `HYBRID_API_FIXTURES_JSON`. No encrypted custody or refresh flow. |
| 4 | Real account discovery | Engineering | **MISSING** | `IntegrationCatalogService` reports `accountDiscovery: false`; no live HubSpot portal info (`/oauth/v1/access-tokens/:token` or `/account-info/v3/details`) discovery. |
| 5 | Real resource discovery | Engineering | **MISSING** | `IntegrationCatalogService` reports `resourceDiscovery: false`. |
| 6 | Real acquisition adapter | Engineering | **PARTIAL** | Official `@hubspot/api-client@14.1.3` is wired in `HubSpotReadConnector` (`contacts`, `companies`, `deals` via `basicApi.getPage`, read-only) with cursor validation and `completeness: 'UNKNOWN'`, plus `crm-external-id-mapper.ts`. Currently loopback-only (`validBase`) and `hs-fixture` token-only. |
| 7 | Initial sync orchestration | Engineering | **MISSING** | `IntegrationCatalogService` reports `initialSync: false`, `incrementalSync: false`, `webhooks: false`, `historicalBackfill: false`. No HubSpot scheduled sync worker exists yet. |
| 8 | Product consumption | Engineering | **PARTIAL** | Listed in `IntegrationCatalogService` (`destinationModules: ['CRM · Khách tiềm năng']`) and `ConfiguredHybridFixtureReader` (`hubspot-crm`), but no live HubSpot CRM projection into North Start CRM/Leads (anti-corruption boundary I-10 & open decision ID-2 apply). |
| 9 | App credentials provisioned | External / Owner | **MISSING** | No HubSpot Public App Client ID/Secret or designated Portal Private App token provisioned in secret manager. |
| 10 | Provider approval obtained | External / Provider | **MISSING** | No HubSpot Public App created (or Portal Admin approval for Private App). Note: HubSpot Public Apps do not require Marketplace review for direct OAuth install into Owner's own portal. |
| 11 | Account authorization granted | External / Owner | **MISSING** | No designated HubSpot Portal ID (sandbox or production) authorized by a Portal Super Admin. |
| 12 | Live acquisition verified | Joint (Eng + Owner) | **MISSING** | Zero live API calls executed against `https://api.hubapi.com`. |

### 7.2 Official Provider Administration URLs

- HubSpot Developer Portal (Public OAuth Apps): https://developers.hubspot.com/
- HubSpot Portal App / Private Apps Settings: https://app.hubspot.com/
- HubSpot CRM API Documentation: https://developers.hubspot.com/docs/api/crm/understanding-the-crm

### 7.3 App Type, Setup, Approval, Callback, Scopes & Admin Role

- **Required app type:**
  - **Preferred (multi-portal / OAuth):** HubSpot **Public App** (OAuth 2.0 Authorization Code flow) created in a HubSpot Developer Account.
  - **Fast single-portal pilot option:** HubSpot **Private App** created inside the Owner's designated HubSpot Sandbox/Portal (read-only scopes only), provided North Start adds encrypted API-token custody for `hubspot`.
- **Provider-side setup steps:**
  1. Create a HubSpot Developer Account at https://developers.hubspot.com/ and create a new Public App (or create a Private App inside the pilot portal at https://app.hubspot.com/ -> Settings -> Integrations -> Private Apps).
  2. Configure the exact OAuth Redirect URL below (for Public App).
  3. Select only the read-only CRM scopes listed below (strictly exclude write scopes; CRM writes require a separate Owner gate + ID-2 resolution).
  4. Install the app into a designated HubSpot Sandbox or pilot Portal using a Super Admin account.
- **Required approval / review:**
  - No HubSpot Marketplace review is required to install a Public App via OAuth link into the Owner's own Sandbox/Portal. Marketplace listing review is only required if publishing publicly to the HubSpot App Marketplace.
  - **Internal North Start gate:** CRM external-ID mapping semantics remain governed by frozen invariant **I-10** (CRM adapters do not own canonical commercial semantics) and open decision **ID-2** (CRM mapping).
- **Exact North Start callback URL:**
  - `https://<north-start-domain>/v1/integrations/oauth/hubspot/callback`
- **Required read-only scopes / permissions:**
  - `crm.objects.contacts.read`
  - `crm.objects.companies.read`
  - `crm.objects.deals.read`
  - *(Explicitly excluded in read-only phase: `crm.objects.*.write`, `crm.schemas.*.write`)*
- **Required account admin role:** HubSpot Portal **Super Admin** (required to install OAuth apps or create Private Apps).

### 7.4 Safe Secret Provisioning Mechanism

Provision via deployment secret manager mapped to runtime environment variables:

- `PROVIDER_EXECUTION_MODE=live`
- `HUBSPOT_OAUTH_CLIENT_ID`
- `HUBSPOT_OAUTH_CLIENT_SECRET`
- `HUBSPOT_API_BASE_URL=https://api.hubapi.com` *(allowlisted HTTPS host only)*
- `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` *(32-byte base64 KMS-managed key)*
- *(If single-portal Private App pilot is approved instead of OAuth)*: `HUBSPOT_PRIVATE_APP_TOKEN` stored strictly in secret manager, scoped to a single designated `portalId`.

### 7.5 Verification Command & Expected Live Acceptance Outcome

- **Current isolated/synthetic verification (available today):**
  ```bash
  cd product
  npx vitest run src/adapters/hybrid-sdk/fixture-reader.hubspot.spec.ts src/adapters/hybrid-sdk/sdk-connectors.spec.ts src/adapters/decision-demand/crm-external-id-mapper.spec.ts
  ```
- **Target live acceptance verification (once L3 engineering + credentials exist):**
  1. Complete HubSpot OAuth flow into designated Sandbox/Portal -> portal ID discovered, access + refresh tokens encrypted in PostgreSQL custody.
  2. Run bounded read-only sync of `contacts`, `companies`, and `deals` (`limit <= 100`, cursor pagination) -> records ingested as read-only external observations (`completeness: "UNKNOWN"`) without mutating HubSpot or violating I-10.
  3. Exercise OAuth refresh and revocation -> revoked credential fails closed (`403 CREDENTIAL_REVOKED`) and zero write API calls occur.

### 7.6 Maturity Assessment

| Component | Achieved Maturity | Next Target | Exact Missing Evidence |
|---|---|---|---|
| Auth / Credential Custody | **L0** | **L3** | Live HubSpot OAuth 2.0 (or approved Private App custody) + production encrypted token storage + refresh. |
| Account & Resource Discovery | **L0** | **L3** | Live portal metadata discovery + object scope selection wired to Connect Wizard. |
| Acquisition & Recurring Sync | **L2** | **L4** | Allowlisted `https://api.hubapi.com` egress in `HubSpotReadConnector`, durable checkpoint sync worker, and live paginated read + revoke proof on a real Sandbox/Portal. |
| Product Consumption (CRM) | **L1** | **L4** | Live HubSpot external records surfaced in CRM under I-10 anti-corruption boundary without synthetic flags. |

---

## 8. Shared L2 -> L3 Engineering Prerequisites (Unlocking Live Enablement)

Before any P0/P1 provider can move from **L2** to **L3** and accept real credentials from the Owner:

1. **Production Credential Custody (`PgProviderCredentialStore`):** Replace/extend loopback-only `PgFixtureCredentialPersistence` with a production-safe encrypted custody store (KMS/envelope key via `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`, supporting non-loopback PostgreSQL and real provider token formats, keeping strict workspace/connection/version fencing).
2. **Real OAuth Controller & Service (`/v1/integrations/oauth/:provider/{start,callback,refresh,revoke}`):** Implement live HTTPS OAuth 2.0 Authorization Code (+ PKCE where supported) gated by `PROVIDER_EXECUTION_MODE=live` and admin RBAC (ADR-006).
3. **Allowlisted HTTPS Egress in Connectors:** Pass explicit per-provider HTTPS host allowlists (`graph.facebook.com`, `googleads.googleapis.com`, `business-api.tiktok.com`, `openapi.zalo.me`, `api.hubapi.com`, `pages.fm`, `pos.pages.fm`) into `validateSdkEndpoint()` when `PROVIDER_EXECUTION_MODE=live`, while keeping loopback-only enforcement for `synthetic` mode.
4. **Live Account & Resource Discovery + Connect Wizard:** Wire backend discovery endpoints to `GET /v1/integrations/catalog` and `ConnectWizard` so an Admin selects specific accounts/pages/campaigns before initial sync.
5. **Production Scheduler Activation:** Decouple recurring sync workers (`google-ads`, `meta-ads`, `tiktok-ads`, `pancake`) from `DEPLOYMENT_MODE=test` fixture flags when `PROVIDER_EXECUTION_MODE=live`, preserving worker leases, rate-limit backoff, and credential version fencing.
