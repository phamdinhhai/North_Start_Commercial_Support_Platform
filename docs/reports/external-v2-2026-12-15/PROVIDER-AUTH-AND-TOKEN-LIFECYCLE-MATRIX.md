# Provider Authentication & Token Lifecycle Matrix

**Date:** 2026-12-15 ICT
**Unified Refresh Coordinator:** `product/src/application/integration/provider-token-refresh.service.ts`

## 1. Platform Authentication & Lifecycle Truth Table

| Platform | Connector ID | Primary Auth Method | App / Env Prerequisite | Token Type & Expiry | Auto-Refresh Support | Re-Auth Signal | Callback Origin Consistency |
|---|---|---|---|---|---|---|---|
| **TikTok Ads** | `tiktok-ads-mcp` | 1-click OAuth 2.1 + PKCE + DCR (Flat primary; Layered governed fallback) | **None** (DCR auto-registers; isolated from Marketing App config §7) | Access + Refresh Token (short-lived access, rotated refresh) | **YES** (`ProviderTokenRefreshService` + in-flight lock + atomic `broker.rotate`) | `invalid_grant` -> `REAUTHORIZATION_REQUIRED` | Canonical `PUBLIC_BASE_URL` |
| **TikTok Ads** | `tiktok-ads-oauth` | Marketing API OAuth 2.0 | Workspace or Deployment TikTok Business App | Long-lived / Refreshable Access Token | **YES** (OAuth refresh flow) | `REAUTHORIZATION_REQUIRED` | Canonical `PUBLIC_BASE_URL` |
| **Meta Ads** | `meta-ads-mcp` | System User Token (no OAuth App needed) OR OAuth 2.1 + PKCE | System User Token: **None**; OAuth: Meta App (`OAUTH_META_MCP_*` or workspace Meta App) | System User: Non-expiring; OAuth: Upgraded to 60-day long-lived token | OAuth exchange upgrade + refresh metadata persisted | `422 TOKEN_VALIDATION_FAILED` / `REAUTHORIZATION_REQUIRED` | Canonical `PUBLIC_BASE_URL` |
| **Meta Ads** | `meta-ads-oauth` / `meta-system-user-token` | Graph API OAuth 2.0 / System User Token | OAuth: Workspace Meta App; System User: **None** | Long-lived (60d) / Non-expiring System User | Long-lived token exchange upgrade | `REAUTHORIZATION_REQUIRED` | Canonical `PUBLIC_BASE_URL` |
| **Meta Lead Forms** | `meta-lead-ads-oauth` | Meta OAuth 2.0 (`leads_retrieval`, `pages_read_engagement`) | Workspace Meta App | Page Access Tokens derived from User Token | Derived Page tokens stored per bound Page | `REAUTHORIZATION_REQUIRED` | Canonical `PUBLIC_BASE_URL` |
| **Pancake Chat** | `pancake-remote-mcp` | 1-click OAuth 2.1 + PKCE + DCR (`mcp.pancake.biz/mcp`, Bearer) OR Page/User Token | **None** (DCR verified live via `/.well-known/oauth-authorization-server`) | OAuth Bearer + Refresh Token OR Page/Account Token | **YES** (OAuth Bearer refresh persisted in encrypted bundle) | `422 TOKEN_VALIDATION_FAILED` / `REAUTHORIZATION_REQUIRED` | Canonical `PUBLIC_BASE_URL` |
| **Pancake Chat** | `pancake-page-token-api` | Account-First User Access Token (auto-derives per-Page Access Token via `generate_page_access_token`) OR direct Page Token | **None** | Account Token -> Per-Page Access Token (narrow scope) | Rotate via `POST /rotate-token` | `422 TOKEN_VALIDATION_FAILED` (never logs out North Start!) | N/A (direct HTTPS API) |
| **Google Ads** | `google-ads-oauth` | Google OAuth 2.0 + PKCE (`adwords` read-only) | Workspace Google Cloud OAuth App (no Developer Token required post-09/2026) | 1h Access Token + Refresh Token (`access_type=offline`) | **YES** (`ProviderTokenRefreshService` & OAuth refresh endpoint) | `invalid_grant` -> `REAUTHORIZATION_REQUIRED` | Canonical `PUBLIC_BASE_URL` |
| **Google Ads** | `google-ads-service-account` / `google-ads-mcp` | GCP Service Account JWT / Self-hosted MCP Bearer | Service Account JSON / Self-hosted HTTPS MCP URL | Short-lived JWT (auto-minted) / Operator Bearer | Automatic JWT minting | `422 TOKEN_VALIDATION_FAILED` | N/A |
| **Pancake POS** | `pancake-pos-api` / `pancake-pos-mcp` | Shop API Key (`X-Api-Key`) | **None** | Shop API Key | Manual key rotation | `422 TOKEN_VALIDATION_FAILED` | N/A |
| **Zalo OA** | `zalo-oa-oauth` | Zalo OA OAuth 2.0 + PKCE | Workspace Zalo OA App | Access + Refresh Token | **YES** (OAuth refresh flow) | `REAUTHORIZATION_REQUIRED` | Canonical `PUBLIC_BASE_URL` |
| **Zalo Personal** | `zalo-personal-companion` | Local Companion (Policy-Restricted) | Separate Policy Approval | Local workstation only | N/A | `POLICY_RESTRICTED` | N/A |
| **HubSpot** | `hubspot-*` | Deferred Optional Interop | Deferred | Deferred | Deferred | `DEFERRED` | N/A |

## 2. Non-Negotiable Token Custody & Refresh Invariants

1. **Zero Secret Persistence in Browser:** No tokens, client secrets, or refresh tokens in `localStorage`, `sessionStorage`, URLs, logs, or API responses.
2. **Broker Envelope Expiry Rule (§9):** When a `refreshToken` is stored inside the AES-256-GCM bundle, the outer credential envelope keeps `expiresAt: null` while the inner bundle carries `tokenExpiresAt`. This guarantees `ProviderTokenRefreshService` can decrypt and rotate an expired access token even after hours of worker downtime.
3. **Concurrency Lock:** Concurrent refresh calls for the same `(workspaceId, connectionId)` coalesce onto a single in-flight promise (`inFlight` map), preventing double-rotation race conditions.
4. **Provider Error Isolation (§12):** Upstream provider `401`/`403` ALWAYS maps to HTTP `422 TOKEN_VALIDATION_FAILED` on the API and NEVER terminates the North Start session.
