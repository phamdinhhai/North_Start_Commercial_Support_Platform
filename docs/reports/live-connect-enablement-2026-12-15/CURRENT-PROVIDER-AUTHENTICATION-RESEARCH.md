# Current Provider Authentication & MCP Research (Revalidated December 2026)

**Date:** 2026-12-15 ICT  
**Scope:** Revalidation of current official authentication, MCP endpoint, access-tier, and localhost callback policies across all priority external platforms (Google Ads, Meta Ads, Meta Lead Forms, TikTok Ads, Pancake Chat/POS) plus secondary platforms (Zalo OA, Zalo Personal, HubSpot).

---

## 1. Google Ads (CRITICAL Sept 9, 2026 Platform Change)

### Key Official Changes Revalidated Dec 2026
1. **Developer Token Sunset (September 9, 2026):**
   - Google officially **retired Google Ads Developer Tokens** on September 9, 2026. The legacy `developer-token` HTTP header is now **optional and ignored** by Google Ads API endpoints.
   - API access levels are now bound directly to **Google Cloud Projects**:
     - `Test`: test accounts only.
     - `Explorer`: up to **2,880 operations/day**, auto-approved for Google Cloud Projects with Google Ads API enabled.
     - `Basic`: up to **15,000 operations/day**.
     - `Standard`: unlimited operations.
   - **Engineering Impact in North Start:**
     - `google-ads-oauth-connector.service.ts` already omitted mandatory `developerToken` (`GR02-E-06` is officially **superseded by provider change**).
     - `google-ads-service-account-connector.service.ts` and `google-ads-sa-auth.ts` previously failed closed when `developerToken` was absent — **FIXED** in this batch so `developerToken` is now strictly optional (`string | null`) and only sent if explicitly supplied for legacy test doubles (`GR02-E-07` part 1 closed).
2. **Supported Auth Methods:**
   - **User OAuth 2.0 (`google-ads-oauth`, Recommended):** Scope `https://www.googleapis.com/auth/adwords` (Note: Google does not provide a read-only `adwords` scope; North Start enforces strict read-only execution via its server-side capability boundary and read-only GAQL `googleAds:search`).
   - **Service Account (`google-ads-service-account`, Zero OAuth App):** Real RS256 JWT assertion exchanged at `https://oauth2.googleapis.com/token` (`urn:ietf:params:oauth:grant-type:jwt-bearer`) + `x-goog-user-project`. Requires Google Workspace Domain-Wide Delegation.
   - **Self-Hosted Google Ads MCP Sidecar (`google-ads-mcp`):** Google does **NOT** operate a public hosted remote Google Ads MCP endpoint. North Start strictly blocks fabricated `*.googleapis.com` MCP URLs and requires an operator-deployed HTTPS sidecar (`NORTHSTAR_GOOGLE_ADS_MCP_SIDECAR_URL`) with a 9-tool read-only allowlist.
3. **Localhost Callback Policy:** **SUPPORTED (`supported_loopback`)** — Google Cloud OAuth 2.0 Clients accept `http://127.0.0.1:3000/v1/integrations/oauth/google-ads-oauth/callback` for local/internal testing.
4. **Official Docs:** https://developers.google.com/google-ads/api/docs/oauth/overview

---

## 2. Meta (Meta Ads & Meta Lead Forms)

### Key Official Requirements Revalidated Dec 2026
1. **Meta Ads — Fastest Zero-App Paths:**
   - **Meta Ads Official Remote MCP (`meta-ads-mcp`):** Endpoint `https://mcp.facebook.com/ads` (Streamable HTTP). Accepts an **Employee-role System User Bearer Token** (`ads_read`, **no Meta OAuth App needed in North Start**; do NOT use an Admin System User token) OR OAuth 2.1 (`ads_mcp_management,ads_read`). North Start enforces a 14-tool read-only allowlist (`ads_get_ad_accounts`, `ads_insights_*`, etc.).
   - **Meta Business System User Token (`meta-system-user-token`):** Non-expiring System User Token generated in Meta Business Suite with `ads_read` permission on assigned Ad Accounts — **no OAuth App registration or localhost callback needed**.
   - **Meta Ads OAuth 2.0 (`meta-ads-oauth`):** Graph API v22+ (`/dialog/oauth`), scopes `ads_read`, `business_management`. Supports long-lived token exchange.
2. **Meta Lead Forms (`meta-lead-ads-oauth`):**
   - Supports **BOTH** OAuth 2.0 AND direct **Page Access Token** (`GR02-E-05` bundle normalization fixed in H2).
   - Required permissions: `leads_retrieval`, `pages_read_engagement`, `pages_show_list` (and `pages_manage_ads` when linking ad-owned forms). Explicitly **excludes `pages_messaging`**.
   - **Development Mode vs Live:** In **Development Mode**, App Admins/Developers/Testers can immediately read Lead Forms on Pages they administer **without waiting for App Review**. Public/multi-tenant Live mode requires Meta App Review + Business Verification.
3. **Localhost Callback Policy:** **DEV MODE OR HTTPS (`dev_mode_or_https`)** — Meta accepts `http://localhost` / `http://127.0.0.1` redirects while the Meta App is in Development Mode; switching to Live mode requires HTTPS (`PUBLIC_BASE_URL`).
4. **Official Docs:**
   - https://developers.facebook.com/docs/marketing-apis/overview/authentication
   - https://developers.facebook.com/docs/marketing-api/guides/lead-ads/

---

## 3. TikTok Ads

### Key Official Requirements Revalidated Dec 2026
1. **Official Hosted Remote MCP (`tiktok-ads-mcp`, Recommended):**
   - TikTok officially hosts **two** Streamable HTTP Remote MCP endpoints (both registered in `product/src/application/integration/official-mcp-profiles.ts`):
     - **Layered (Default, Recommended):** `https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer` (~40 progressive tools).
     - **Flat (Full):** `https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat` (~400 tools).
   - Authentication: Native OAuth 2.1 with Dynamic Client Registration (Auto-DCR RFC 7591, 30-day session, scope `mcp:tt4b` — no manual TikTok App creation) **OR** Direct Bearer Token (`Authorization: Bearer <token>`).
   - North Start enforces a 16-tool read-only allowlist (`auth_advertiser_get`, `advertiser_info_get`, `report_integrated_get`, etc.) and strict pagination (`GR02-E-01` fixed).
2. **TikTok Marketing API OAuth (`tiktok-ads-oauth`):**
   - Portal auth at `https://business-api.tiktok.com/portal/auth` (`app_id`, callback param `auth_code`), token exchange at `/open_api/v1.3/oauth2/access_token/`. Permissions are configured at the TikTok Portal level (`portal_configured_app_permissions`).
3. **Localhost Callback Policy:** **HTTPS REQUIRED (`https_required`)** — TikTok for Business Portal rejects `http://127.0.0.1` redirect URIs in production portal settings. For local testing without an HTTPS tunnel (`PUBLIC_BASE_URL`), use **`tiktok-ads-mcp` with Direct Bearer Token**.
4. **Official Docs:** https://business-api.tiktok.com/portal/docs?id=1738373164380162

---

## 4. Pancake (Chat & POS)

### Key Official Requirements Revalidated Dec 2026
1. **ZERO OAuth App Registration Required** across all 4 Pancake connectors:
   - **Pancake Chat REST (`pancake-page-token-api`, Fastest `P0-A`):** Uses `page_access_token` query parameter (non-expiring until revoked in Pancake Page settings) or User Access Token (90-day expiry).
   - **Pancake Chat Remote MCP (`pancake-remote-mcp`):** Official endpoint `https://mcp.pancake.biz/mcp` authenticated via `X-Pancake-Page-Access-Token` or `X-Pancake-User-Access-Token` + `x-pancake-read-only: true` header. Read-only tool allowlist: `list_conversations`, `get_conversations`, `list_pages`, `get_messages`.
   - **Pancake POS REST (`pancake-pos-api`):** Direct Shop ID + Shop API Key against `https://pos.pages.fm`.
   - **Pancake POS Remote MCP (`pancake-pos-mcp`):** Official endpoint `https://mcp-pos.pancake.biz/mcp` via `X-Api-Key` (default) or `Authorization: Bearer`. Read-only tool allowlist: `pos_shop`, `list_shops`, `pos_order`, `list_orders`, `pos_product`, `list_products`, `pos_customer`, `list_customers`.
2. **Localhost Callback Policy:** **Not Applicable** (no browser redirect URI needed).
3. **Official Docs:** https://docs.pancake.biz/pancake/st-f12/st-p3?lang=vi

---

## 5. Callback URL Compatibility Summary (Local Runtime `http://127.0.0.1:3000`)

| Connector ID | Local Callback URL Derived by Server | Localhost Compatibility | Recommended Local Path |
|---|---|---|---|
| `google-ads-oauth` | `http://127.0.0.1:3000/v1/integrations/oauth/google-ads-oauth/callback` | **Supported (`supported_loopback`)** | Use OAuth directly OR `google-ads-service-account` |
| `meta-ads-oauth` | `http://127.0.0.1:3000/v1/integrations/oauth/meta-ads-oauth/callback` | **Dev Mode OK (`dev_mode_or_https`)** | Fastest: `meta-ads-mcp` or `meta-system-user-token` (zero callback) |
| `meta-lead-ads-oauth` | `http://127.0.0.1:3000/v1/integrations/oauth/meta-lead-ads-oauth/callback` | **Dev Mode OK (`dev_mode_or_https`)** | Direct Page Access Token OR Meta App in Dev Mode |
| `tiktok-ads-oauth` | `http://127.0.0.1:3000/v1/integrations/oauth/tiktok-ads-oauth/callback` | **HTTPS Required (`https_required`)** | Use `tiktok-ads-mcp` Direct Bearer Token OR configure HTTPS `PUBLIC_BASE_URL` |
| `zalo-oa-oauth` | `http://127.0.0.1:3000/v1/integrations/oauth/zalo-oa-oauth/callback` | **HTTPS Required (`https_required`)** | Configure verified HTTPS `PUBLIC_BASE_URL` |
| `pancake-*` (all 4) | *(None required)* | **Zero Callback Needed** | Direct Page Token / POS API Key / Remote MCP immediately |
