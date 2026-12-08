# Strategic OAuth 2.0 (+ PKCE) Enablement Guide

> **Scope:** Deployment-level Owner enablement for the 5 strategic Native-CRM-supporting OAuth 2.0 connectors (`meta-ads-oauth`, `meta-lead-ads-oauth`, `google-ads-oauth`, `tiktok-ads-oauth`, `zalo-oa-oauth`).
> **Native CRM First (ADR-013):** `hubspot-oauth` is intentionally deferred and NOT wired on this surface. North Start Native CRM operates independently without any external CRM.

---

## 1. Deployment vs Workspace Boundary

North Start strictly separates **deployment-level OAuth app registration** from **workspace-level authorization state**:

| Layer | Owned By | Storage | Exposure |
|---|---|---|---|
| **Deployment OAuth Client Config** (`OAUTH_<PROVIDER>_CLIENT_ID`, `OAUTH_<PROVIDER>_CLIENT_SECRET`, `PUBLIC_BASE_URL`) | Platform Owner / DevOps | Secret manager / deployment environment variables (NEVER committed to git) | Server-side only; `client_secret` is never returned by API or logged |
| **Workspace Authorization State** (single-use cryptographic `state`, PKCE `S256` `code_verifier`, workspace/actor binding) | Workspace Admin (`role === 'admin'`, non-demo) | Ephemeral server memory bound to `(workspaceId, userId, connectorId, expiresAt)` | Single-use; consumed on callback with replay protection |

### Fail-Closed Truthfulness (`token_paste_only` Fallback)

When deployment-level OAuth credentials are **not** configured:
- `GET /v1/integrations/oauth/:connectorId/status` returns `configured: false`, `mode: "token_paste_only"`, lists only missing variable **names**, and preserves the existing token-paste endpoint (`fallbackConnectEndpoint`).
- `POST /v1/integrations/oauth/:connectorId/start` and `POST /v1/integrations/oauth/:connectorId/callback` fail closed with **HTTP 503** (`OAUTH_APP_NOT_CONFIGURED`).

---

## 2. Required Deployment Environment Variables

Set `PUBLIC_BASE_URL` (must be HTTPS in `pilot` / `staging` / `production`; loopback HTTP allowed only in `local` / `development` / `test`):

```bash
PUBLIC_BASE_URL=https://crm.your-domain.example
```

Configure only the providers you intend to enable (never commit real values to `.env` in git; inject via KMS / secret manager):

| Connector ID | Client ID Env Var | Client Secret Env Var | Official Scopes (Read-Only) |
|---|---|---|---|
| `meta-ads-oauth` | `OAUTH_META_CLIENT_ID` | `OAUTH_META_CLIENT_SECRET` | `ads_read` |
| `meta-lead-ads-oauth` | `OAUTH_META_CLIENT_ID` | `OAUTH_META_CLIENT_SECRET` | `leads_retrieval`, `pages_read_engagement`, `pages_show_list` *(excludes `pages_messaging`)* |
| `google-ads-oauth` | `OAUTH_GOOGLE_ADS_CLIENT_ID` | `OAUTH_GOOGLE_ADS_CLIENT_SECRET` | `https://www.googleapis.com/auth/adwords` |
| `tiktok-ads-oauth` | `OAUTH_TIKTOK_ADS_CLIENT_ID` | `OAUTH_TIKTOK_ADS_CLIENT_SECRET` | `ad.read`, `report.read` |
| `zalo-oa-oauth` | `OAUTH_ZALO_OA_CLIENT_ID` | `OAUTH_ZALO_OA_CLIENT_SECRET` | `oa.read` |

---

## 3. Exact OAuth Redirect URIs to Register

Register the exact HTTPS redirect URI for each enabled connector in the provider developer console:

- **Meta Ads:** `${PUBLIC_BASE_URL}/v1/integrations/oauth/meta-ads-oauth/callback`
- **Meta Lead Ads:** `${PUBLIC_BASE_URL}/v1/integrations/oauth/meta-lead-ads-oauth/callback`
- **Google Ads:** `${PUBLIC_BASE_URL}/v1/integrations/oauth/google-ads-oauth/callback`
- **TikTok Ads:** `${PUBLIC_BASE_URL}/v1/integrations/oauth/tiktok-ads-oauth/callback`
- **Zalo OA:** `${PUBLIC_BASE_URL}/v1/integrations/oauth/zalo-oa-oauth/callback`

---

## 4. Provider Registration & Official Documentation

### 4.1 Meta Marketing API & Meta Lead Ads (`meta-ads-oauth`, `meta-lead-ads-oauth`)
1. Create a Meta Business App in the Meta Developer Portal and add **Facebook Login for Business** + **Marketing API**.
2. Add both Meta callback URIs to **Valid OAuth Redirect URIs** (HTTPS required).
3. Request App Review for **read-only** scopes only: `ads_read` (Meta Ads) and `leads_retrieval`, `pages_read_engagement`, `pages_show_list` (Meta Lead Ads — do NOT request `pages_messaging`).
4. Official docs:
   - Meta Marketing API Auth: <https://developers.facebook.com/docs/marketing-apis/overview/authentication>
   - Meta Lead Ads Guide: <https://developers.facebook.com/docs/marketing-api/guides/lead-ads/>

### 4.2 Google Ads API (`google-ads-oauth`)
1. In Google Cloud Console, create an **OAuth 2.0 Client ID (Web application)** and register the Google Ads callback URI.
2. Enable the **Google Ads API** and obtain an approved **Developer Token** from Google Ads API Center (Basic or Standard access for live accounts).
3. North Start requests `access_type=offline`, `prompt=consent`, and PKCE `S256` with scope `https://www.googleapis.com/auth/adwords`.
4. Official docs:
   - Google Ads OAuth Overview: <https://developers.google.com/google-ads/api/docs/oauth/overview>

### 4.3 TikTok Marketing API (`tiktok-ads-oauth`)
1. Register a TikTok for Business developer app in the TikTok Marketing API Portal.
2. Register the TikTok callback URI and request read-only reporting permissions (`ad.read`, `report.read`).
3. Inject `App ID` into `OAUTH_TIKTOK_ADS_CLIENT_ID` and `App Secret` into `OAUTH_TIKTOK_ADS_CLIENT_SECRET`.
4. Official docs:
   - TikTok Marketing API Authorization: <https://business-api.tiktok.com/portal/docs?id=1738373164380162>

### 4.4 Zalo Official Account API v4 (`zalo-oa-oauth`)
1. Register a verified Zalo App linked to your Business Official Account in Zalo Developers.
2. Configure the verified HTTPS domain and register the Zalo OA callback URI.
3. North Start enforces PKCE `S256` (`code_challenge` / `code_verifier`) and sends `OAUTH_ZALO_OA_CLIENT_SECRET` via the required `secret_key` HTTP header during code exchange and token refresh.
4. Official docs:
   - Zalo OA API v4 OAuth & PKCE: <https://developers.zalo.me/docs/official-account/bat-dau/xac-thuc-va-uy-quyen-cho-ung-dung-new>

---

## 5. Runtime Verification Checklist (Owner)

1. Confirm `GET /v1/integrations/oauth/:connectorId/status` returns `"configured": true` and `"mode": "interactive_oauth"`.
2. As Workspace Admin, call `POST /v1/integrations/oauth/:connectorId/start` → verify `authorizeUrl` uses `code_challenge_method=S256` (or Zalo v4 `code_challenge`) and exact redirect URI.
3. Complete provider consent → submit `{ code, state }` to `POST /v1/integrations/oauth/:connectorId/callback` → verify HTTP 200 with `"status": "authorized"` and confirm **no raw tokens** appear in HTTP response or logs.
4. Confirm replaying the same `state` fails closed with HTTP 400 (`OAUTH_STATE_REPLAYED`).
