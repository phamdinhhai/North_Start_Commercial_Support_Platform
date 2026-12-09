# Strategic OAuth 2.0 (+ PKCE) Enablement Guide

> **Scope:** Deployment-level Owner enablement for the 5 strategic Native-CRM-supporting OAuth 2.0 connectors (`meta-ads-oauth`, `meta-lead-ads-oauth`, `google-ads-oauth`, `tiktok-ads-oauth`, `zalo-oa-oauth`).
> **Native CRM First (ADR-013):** `hubspot-oauth` is intentionally deferred and NOT wired on this surface. North Start Native CRM operates independently without any external CRM.

---

## 1. Deployment vs Workspace Boundary & Lifecycle

North Start separates **deployment-level OAuth app registration** from **workspace-level authorization grants**:

| Layer | Owned By | Storage & Durability | Exposure |
|---|---|---|---|
| **Deployment OAuth Client Config** (`OAUTH_<PROVIDER>_CLIENT_ID`, `OAUTH_<PROVIDER>_CLIENT_SECRET`, `PUBLIC_BASE_URL`) | Platform Owner / DevOps | Deployment env / KMS secret manager (NEVER committed to git) | Server-side only; `client_secret` is never returned or logged |
| **Workspace Authorization State & Pending Grant** (single-use cryptographic `state`, PKCE `S256` `code_verifier`, AES-256-GCM encrypted pending grant bound to `(workspaceId, userId, connectorId)`) | Workspace Admin (`role === 'admin'`, non-demo) | Bounded in-memory server store (`process_local_single_instance`, 10m state TTL / 15m grant TTL) | Single-use; raw codes & tokens NEVER appear in redirect URLs, logs, or browser storage |
| **Active Connection Credentials** (`OAuth2CredentialBundle`) | Workspace Admin | Encrypted at rest via `CREDENTIAL_BROKER` (AES-256-GCM) | Server-side lease & single-flight refresh only |

### OAuth-to-Product Lifecycle
1. `GET /v1/integrations/oauth/:connectorId/status` — discloses `interactive_oauth` vs `token_paste_only` fallback, protocol requirements, and `stateStoreDurability: "process_local_single_instance"`.
2. `POST /v1/integrations/oauth/:connectorId/start` — issues single-use cryptographic `state` (+ PKCE `S256` where supported/required) and provider `authorizeUrl`.
3. `GET /v1/integrations/oauth/:connectorId/callback` — automatic browser callback extracting provider-specific `code` or `auth_code`; exchanges code server-side, validates granted scopes where returned, seals token into a bounded pending grant, and redirects (`302`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`) to `/v1/app/#/integrations?oauthGrant=<id>&connectorId=<id>` (or `?oauthError=<code>`).
4. `GET /v1/integrations/oauth/grants/:grantId/resources` — queries authorized accounts/pages/advertisers/OA using the server-held grant token (page access tokens remain strictly server-side).
5. `POST /v1/integrations/oauth/grants/:grantId/activate` — verifies `resourceId` is in discovered authorized resources, validates required additional credentials (e.g., Google Ads `developerToken`), creates the `source_connection`, seals the `OAuth2CredentialBundle` in `CREDENTIAL_BROKER`, marks connection `ACTIVE`, and consumes the grant. (`DELETE /v1/integrations/oauth/grants/:grantId` cancels immediately.)
6. `POST /v1/integrations/oauth/:connectorId/connections/:connectionId/refresh` — single-flight server-side refresh with refresh-token rotation and `409 REAUTHORIZATION_REQUIRED` when refresh tokens are absent, expired, or revoked.

---

## 2. Required Deployment Environment Variables

Set `PUBLIC_BASE_URL` (HTTPS required in `pilot` / `staging` / `production`; loopback HTTP allowed only in `local` / `development` / `test`):

```bash
PUBLIC_BASE_URL=https://crm.your-domain.example
```

| Connector ID | Client ID Env Var | Client Secret Env Var | Auth Params & Permission Model |
|---|---|---|---|
| `meta-ads-oauth` | `OAUTH_META_CLIENT_ID` | `OAUTH_META_CLIENT_SECRET` | `client_id`, `code`, Meta OAuth v22+, scopes `ads_read,business_management` |
| `meta-lead-ads-oauth` | `OAUTH_META_CLIENT_ID` | `OAUTH_META_CLIENT_SECRET` | `client_id`, `code`, Meta OAuth v22+, scopes `pages_show_list,leads_retrieval,pages_read_engagement` *(excludes `pages_messaging`)* |
| `google-ads-oauth` | `OAUTH_GOOGLE_ADS_CLIENT_ID` | `OAUTH_GOOGLE_ADS_CLIENT_SECRET` | `client_id`, `code`, PKCE `S256`, `access_type=offline`, scope `https://www.googleapis.com/auth/adwords` + **`developerToken` required** |
| `tiktok-ads-oauth` | `OAUTH_TIKTOK_ADS_CLIENT_ID` | `OAUTH_TIKTOK_ADS_CLIENT_SECRET` | **`app_id`** (not `client_id`), **`auth_code`** callback param (not `code`), **portal-configured app permissions** (no OAuth scope string) |
| `zalo-oa-oauth` | `OAUTH_ZALO_OA_CLIENT_ID` | `OAUTH_ZALO_OA_CLIENT_SECRET` | **`app_id`**, **PKCE `S256` required**, **`secret_key`** header, **portal-configured app permissions** (no OAuth scope string) |

---

## 3. Exact OAuth Redirect URIs to Register

- **Meta Ads:** `${PUBLIC_BASE_URL}/v1/integrations/oauth/meta-ads-oauth/callback`
- **Meta Lead Ads:** `${PUBLIC_BASE_URL}/v1/integrations/oauth/meta-lead-ads-oauth/callback`
- **Google Ads:** `${PUBLIC_BASE_URL}/v1/integrations/oauth/google-ads-oauth/callback`
- **TikTok Ads:** `${PUBLIC_BASE_URL}/v1/integrations/oauth/tiktok-ads-oauth/callback`
- **Zalo OA:** `${PUBLIC_BASE_URL}/v1/integrations/oauth/zalo-oa-oauth/callback`

---

## 4. Provider-Specific Protocol Profiles

### 4.1 Google Ads (`google-ads-oauth`)
- **Authorize URL:** `https://accounts.google.com/o/oauth2/v2/auth` with `scope=https://www.googleapis.com/auth/adwords`, `access_type=offline`, `prompt=consent`, and PKCE `S256`.
- **Non-Read-Only Scope Boundary:** Google Ads OAuth scope `adwords` is **NOT inherently read-only** on Google's side (`providerScopeIsReadOnly: false`). Read-only execution is strictly enforced by North Start's capability boundary (`readOnlyEnforcement: 'north_start_capability_boundary'`).
- **Additional Credential:** Requires an approved Google Ads **Developer Token** (`developerToken`, optionally supplied at activation or via `OAUTH_GOOGLE_ADS_DEVELOPER_TOKEN` for discovery).
- **Resource Discovery:** `GET https://googleads.googleapis.com/v18/customers:listAccessibleCustomers`.
- **Docs:** <https://developers.google.com/google-ads/api/docs/oauth/overview>

### 4.2 Meta Ads & Meta Lead Ads (`meta-ads-oauth`, `meta-lead-ads-oauth`)
- **Authorize / Token URLs:** Facebook OAuth `v22.0` (`https://www.facebook.com/v22.0/dialog/oauth`, `https://graph.facebook.com/v22.0/oauth/access_token`).
- **Meta Ads:** Requests `ads_read`, `business_management`; discovers ad accounts via `GET /v22.0/me/adaccounts?fields=id,name,account_status,currency,timezone_name`; refreshes via `grant_type=fb_exchange_token` (or reauth once expired).
- **Meta Lead Ads:** Requests `pages_show_list`, `leads_retrieval`, `pages_read_engagement` (explicitly excludes `pages_messaging`); discovers pages via `GET /v22.0/me/accounts?fields=id,name,access_token` while keeping page `access_token` strictly server-side.
- **Docs:** <https://developers.facebook.com/docs/marketing-apis/overview/authentication> · <https://developers.facebook.com/docs/marketing-api/guides/lead-ads/>

### 4.3 TikTok Marketing API (`tiktok-ads-oauth`)
- **Authorize URL:** `https://business-api.tiktok.com/portal/auth` using **`app_id`** (not `client_id`) and returning **`auth_code`** (not `code`) on callback.
- **Permissions Model:** Permissions are configured in the **TikTok for Business Developer Portal** (`portal_configured_app_permissions`, `requestedScopes: []` — no fabricated scope query strings).
- **Token Exchange & Discovery:** JSON POST to `/open_api/v1.3/oauth2/access_token/` (`{ app_id, secret, auth_code }`); discovers advertisers via `GET /open_api/v1.3/oauth2/advertiser/get/`.
- **Docs:** <https://business-api.tiktok.com/portal/docs?id=1738373164380162>

### 4.4 Zalo Official Account API v4 (`zalo-oa-oauth`)
- **Authorize URL:** `https://oauth.zaloapp.com/v4/oa/permission` using **`app_id`** and mandatory **PKCE `S256`** (`code_challenge` / `code_verifier`).
- **Permissions Model:** Configured on Zalo Developers Portal (`portal_configured_app_permissions`, `requestedScopes: []`).
- **Token Exchange, Refresh & Discovery:** Sends `OAUTH_ZALO_OA_CLIENT_SECRET` via the required **`secret_key`** HTTP header; handles single-use rotating refresh tokens (`rotating_refresh_token`); discovers OA via `GET https://openapi.zalo.me/v2.0/oa/getoa`.
- **Docs:** <https://developers.zalo.me/docs/official-account/bat-dau/xac-thuc-va-uy-quyen-cho-ung-dung-new>
