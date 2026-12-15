# Owner Credential Readiness Checklist (Priority Platforms P0-A → P0-E)

**Date:** 2026-12-15 ICT  
**Security Rule:** **NEVER** paste real tokens, Client Secrets, or PEM keys into chat, Git, or `.env` files committed to the repo. Enter secrets **only** inside North Start's encrypted UI forms (`http://127.0.0.1:3000/v1/app/#/integrations`).

---

## Quick Summary — What You Do NOT Need

- **NO Google Ads Developer Token:** Google sunset Developer Tokens on **September 9, 2026**. Your Google Cloud Project access level (`Explorer` = 2,880 ops/day auto-approved) is sufficient.
- **NO OAuth App registration** for **Pancake Chat**, **Pancake POS**, **Meta Ads MCP (Employee System User)**, **Meta System User Token**, **Google Ads Service Account**, or **TikTok Ads MCP (Direct Bearer)**.
- **NO Production deployment or Public Production GO** required for local read-only pilot verification.

---

## Wave `P0-A` — Pancake Chat (Fastest First Live Read-Only Pilot)

- **Recommended Method:** `pancake-page-token-api` *(or `pancake-remote-mcp` at `https://mcp.pancake.biz/mcp`)*
- **Workspace OAuth App Needed?** **No**
- **Localhost Callback Needed?** **No**
- **Owner Checklist:**
  - [ ] Select **1 pilot Facebook/Zalo Page** managed in Pancake (`https://pages.fm`).
  - [ ] Copy the **Page ID** (`allowedPageIds` target for scoped allowlist).
  - [ ] Generate a read-only **Page Access Token** in Pancake Page Integration Settings *(non-expiring until revoked)*.
  - [ ] Confirm `P0-A` approval in `SCOPED-LIVE-READ-ACTIVATION-DECISION-PACKAGE.md`.

---

## Wave `P0-B` — Meta Lead Forms

- **Recommended Method:** `meta-lead-ads-oauth` *(Direct Page Access Token OR Meta App in Development Mode)*
- **Workspace OAuth App Needed?** **Optional** (Only for browser OAuth; direct Page Token bypasses OAuth App)
- **Localhost Callback:** `http://127.0.0.1:3000/v1/integrations/oauth/meta-lead-ads-oauth/callback` *(works in Meta Development Mode for app admins/testers)*
- **Owner Checklist:**
  - [ ] Select **1 owned Facebook Page** containing active or test Leadgen Forms.
  - [ ] Obtain **Page ID** and **Page Access Token** with `leads_retrieval`, `pages_read_engagement`, `pages_show_list` *(do NOT grant `pages_messaging`)*.
  - [ ] *(If using OAuth browser login)* Create a Meta App in **Development Mode** at `https://developers.facebook.com/apps/`, add the Callback URL above, and save `App ID` + `App Secret` inside North Start's write-only OAuth App panel.

---

## Wave `P0-C` — Meta Ads

- **Fastest Zero-App Method:** `meta-ads-mcp` *(Employee System User Token)* or `meta-system-user-token` *(Graph API)*
- **Workspace OAuth App Needed?** **No** for System User / MCP; **Yes** only for `meta-ads-oauth`
- **Owner Checklist (Fastest Path):**
  - [ ] Open **Meta Business Settings → Users → System Users** (`https://business.facebook.com/settings/system-users`).
  - [ ] Create or select an **Employee-role System User** *(do NOT use Admin System User for `meta-ads-mcp`)*.
  - [ ] Assign **1 pilot Ad Account** (`act_...`) with **View Performance (`ads_read`)** permission only.
  - [ ] Generate a read-only **System User Token** (`ads_read`) and note the **Ad Account ID** (`act_...`).

---

## Wave `P0-D` — Google Ads

- **Recommended Method:** `google-ads-oauth` *(or `google-ads-service-account` if using GCP Workspace Domain Delegation)*
- **Workspace OAuth App Needed?** **Yes** for `google-ads-oauth`; **No** for `google-ads-service-account`
- **Localhost Callback:** `http://127.0.0.1:3000/v1/integrations/oauth/google-ads-oauth/callback` (**Supported natively by Google Cloud OAuth**)
- **Owner Checklist (OAuth Path):**
  - [ ] Enable **Google Ads API** in a Google Cloud Project (`https://console.cloud.google.com/` — `Explorer` tier 2,880 ops/day auto-approved; **no Developer Token needed**).
  - [ ] Create an **OAuth 2.0 Client ID** (Web application) and add `http://127.0.0.1:3000/v1/integrations/oauth/google-ads-oauth/callback` to *Authorized redirect URIs*.
  - [ ] Add your Google account as a Test User on the OAuth Consent Screen (if Testing mode).
  - [ ] Save `Client ID` + `Client Secret` inside North Start's write-only OAuth App panel, and note your 10-digit **Customer ID** (and optional **MCC `loginCustomerId`**).

---

## Wave `P0-E` — TikTok Ads

- **Recommended Method (Localhost without HTTPS tunnel):** `tiktok-ads-mcp` with **Direct Bearer Token** (`mcp:tt4b`, default endpoint `https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer` or `tt-ads-mcp-flat`)
- **Alternative (requires HTTPS `PUBLIC_BASE_URL`):** `tiktok-ads-mcp` Auto-DCR OAuth 2.1 OR `tiktok-ads-oauth`
- **Localhost Callback Warning:** TikTok for Business Portal **rejects `http://127.0.0.1`** redirect URIs.
- **Owner Checklist:**
  - [ ] Identify **1 pilot TikTok Advertiser ID** (`700...`) with read access in TikTok for Business.
  - [ ] Choose either:
    - **Local-ready:** Supply a read-only **TikTok Ads MCP Bearer Token** (`mcp:tt4b`), **OR**
    - **HTTPS tunnel:** Provide a trusted HTTPS `PUBLIC_BASE_URL` so TikTok MCP Auto-DCR OAuth 2.1 or `tiktok-ads-oauth` can complete browser redirect.
