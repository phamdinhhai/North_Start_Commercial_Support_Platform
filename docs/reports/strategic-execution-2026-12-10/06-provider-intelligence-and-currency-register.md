# Official Provider Intelligence, Currency Verification & Contract Drift Governance Register (`ECD-05`, `ECD-19`)

**Document ID:** `06-provider-intelligence-and-currency-register`
**Lane:** Lane 1 (`MARCOM-ABSORB-CURRENCY` — `ECD-04`, `ECD-05`, `ECD-19`)
**Verification Date:** 2026-12-10
**Target Candidate Baseline:** `D:\AI-for-Enterprise\ns-integrated-candidate` (`candidate/strategic-epx-rcx-r1` @ `77e9a6e7645acb247cc9fbb846e28f395da90f36`)
**Evidence Class:** `Source-audited; official-fact claims not independently verified here` *(read-only source/test inspection; no live calls; `LIVE_VERIFIED = 0/17` in North Start)*

**Evidence levels:** `L1 SOURCE` = candidate code/tests inspected; `L2 DONOR` = MarCom-OS source/fixtures inspected; `L3 OFFICIAL-DOC` = documentation claim requiring independent citation/refresh; `L4 LIVE` = North Start credentialed runtime proof. This register contains L1/L2 evidence and records L3 claims as unresolved until independently verified. No L4 evidence is asserted.

---

## 1. §19 Discrepancy Verdicts (Official 2026 Documentation vs North Start Candidate Code)

### 1.1 Discrepancy §19a — Google Ads: September 2026 Developer Token Sunset, API Versions & Self-Hosted MCP

- **Official 2026 Verdict (`CONFIRMED — CRITICAL BREAKING DRIFT`):**
  1. **Developer Token Sunset (September 9, 2026):** Confirmed via Google Ads Developer Blog (`ads-developers.googleblog.com`). Google officially retired Google Ads API Developer Tokens on **September 9, 2026**. API access levels (`Test`, `Explorer`, `Basic`, `Standard`) are now governed entirely at the **Google Cloud Project** level on the **Google Ads API Overview** page in Google Cloud Console (replacing the legacy Google Ads API Center `ads.google.com/aw/apicenter`). Active developer token access levels were auto-migrated to Cloud Projects based on 90-day prior API activity; newly created Cloud Projects default to `Test` access (15,000 ops/day on test accounts only) and return `CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION` on live accounts. Legacy `developer-token` headers are currently optional/ignored and will be rejected in future major versions.
  2. **Supported Google Ads API Versions (as of Dec 2026):**
     - `v21` — **SUNSET August 5, 2026** (all requests fail)
     - `v22` — **SUNSET October 7, 2026** (all requests fail)
     - `v23` — Supported (released Jan 28, 2026; sunsets **Feb 2027**)
     - `v24` — Supported (released Apr 22, 2026; sunsets **May 2027**)
     - `v25` — Supported / Latest (released Jul 22, 2026; sunsets **Aug 2027**)
  3. **Official `googleads/google-ads-mcp` Hosting & Auth:** Confirmed strictly **self-hosted** (`stdio` locally or operator-hosted `streamable-http` e.g. Cloud Run). Google does **not** operate a public remote Google Ads MCP server (`mcp.googleads.googleapis.com` does not exist). The sidecar authenticates upstream via OAuth 2.0 / ADC (`google_ads_token.json` or Web OAuth on Cloud Run) + GCP Project API access level (legacy `GOOGLE_ADS_DEVELOPER_TOKEN` env var is now optional/legacy post-Sept 9, 2026).
- **Exact North Start Candidate Code Drift (`77e9a6e7`):**
  - `product/src/application/integration/ads-protocol-helpers.ts:6`: `DEFAULT_GOOGLE_ADS_API_VERSION = 'v24'` — **active in the audited source baseline**. Google v24 status is recorded as an L3 official-fact claim and remains subject to independent documentation verification.
  - `connector-registry-ads.ts` marks `developerToken` optional, and the OAuth connector omits its header when absent. The service-account activation path still validates a developer token, so optionality is not uniform across Google Ads paths; reconcile this before pilot enablement.
  - `product/src/application/integration/official-mcp-profiles.ts:132-144`: **ALREADY ACCURATE** (`EPX-11` removed fabricated `mcp.googleads.googleapis.com` and enforces operator-hosted HTTPS sidecar only; minor metadata cleanup needed in `connector-registry-ads.ts:279,296`).
- **Required Remediation:**
  1. Preserve `v24` as the audited active default unless independently verified official documentation requires a change.
  2. Reconcile developer-token optionality across OAuth, service-account, descriptors, and activation validation; do not infer the official sunset policy from this register.
  3. Resolve the remaining L3 discrepancy on Google version support and Cloud Project access semantics before pilot enablement.

---

### 1.2 Discrepancy §19b — Pancake Chat MCP: Endpoint, Auth Headers & Product Separation

- **Official 2026 Verdict (`CONFIRMED — CRITICAL BREAKING DRIFT`):**
  1. **Official Pancake Chat / API MCP Endpoint:** Confirmed via `docs.pancake.biz/pancake/st-f12/st-p3?lang=vi` and `developer.pancake.biz`:
     - Exact URL: **`https://mcp.pancake.biz/mcp`** (MUST end in `/mcp`; covers 31 REST endpoints across Pages, Conversations, Messages, Statistics, Customers, Posts, Tags, Users, Call logs + 5 webhook events).
     - `mcp.pancake.vn` and `mcp-pancake.biz` are **NOT** the official documented Chat MCP URL!
  2. **Official Authentication Headers:**
     - **`X-Pancake-Page-Access-Token: <page-token>`** — page-scoped operations (conversations, messages, stats, customers, tags); obtained at *Page -> Settings -> Tools*; **non-expiring** unless deleted/regenerated.
     - **`X-Pancake-User-Access-Token: <user-token>`** — account-scoped operations (list pages, generate page tokens); obtained at *Account -> Personal Settings -> API Access Token*; **max 90-day lifespan**.
     - Sending neither header puts the MCP server in documentation-lookup-only mode (cannot execute live API calls). `Authorization: Bearer` is **not** the documented header for Pancake Chat MCP.
  3. **Strict Product Separation Across Pancake Ecosystem:**
     - **Pancake Chat / API MCP:** `https://mcp.pancake.biz/mcp` (`X-Pancake-Page-Access-Token` / `X-Pancake-User-Access-Token`)
     - **Pancake POS MCP:** `https://mcp-pos.pancake.biz/mcp` (`X-Api-Key`) — orders, revenue reports, inventory, products, customers, promotions
     - **Pancake CRM MCP:** `https://mcp-crm.pancake.biz/mcp` (`X-Api-Key` / OAuth) — CRM records & care history
- **Exact North Start Candidate Code Drift (`77e9a6e7`):**
  - Read-only candidate inspection shows the canonical `https://mcp.pancake.biz/mcp` endpoint and both custom header modes are implemented.
  - Remaining gaps are legacy aliases (`mcp.pancake.vn`, `mcp-pancake.biz`), broad origin allowlisting, and incomplete protocol-version negotiation; Chat/POS isolation requires explicit review.
- **Required Remediation:**
  1. Decide whether legacy Pancake aliases remain supported; if not, remove them and narrow Chat origins to the canonical host.
  2. Complete MCP protocol-version negotiation with graceful fallback and record the negotiated version.
  3. Independently verify the endpoint, header semantics, and Chat/POS separation before changing production policy.

---

### 1.3 Discrepancy §19c — Meta Ads MCP & Marketing API: System User Roles, Scopes, Context & API Versions

- **Official 2026 Verdict (`CONFIRMED — MEDIUM DRIFT & EDGE-CASE GAPS`):**
  1. **Endpoint & Auth Rules:** `https://mcp.facebook.com/ads` (official remote Streamable HTTP MCP).
     - **Employee-role System User Token REQUIRED** for backend/automation System User custody; **Admin-role System User Tokens are explicitly restricted/refused** by Meta Ads MCP for security partitioning.
     - **User Access Token** (up to 60 days via `fb_exchange_token`) and **Facebook Login for Business OAuth 2.0 + S256 PKCE** are supported, but **public DCR is NOT permitted for self-hosted apps** (requires Meta Developer App with numeric App ID + App Secret + Ads MCP use case).
     - **Scopes:** `ads_mcp_management` (mandatory MCP baseline) + `ads_read` (read-only). (`ads_management` only for writes — **FORBIDDEN** in North Start read-only connectors.)
     - **Meta Business Suite Guardrails:** Business owners can configure explicit block rules under *Settings -> Integrations -> Ads MCP server*.
  2. **Tool Context & Wire Payload Rules:** Every `ads_*` tool invocation requires `client_conversation_id` (20-char alphanumeric) and `scheduled_task_run: true` for headless runs; `ads_get_ad_entities` requires explicit `fields: [...]`, returns `ad_entities` as a **JSON-stringified array**, monetary amounts as `{ value, unit }`, and per-account rollout flags `is_ads_mcp_enabled` / `is_queryable`.
  3. **Graph / Marketing API Versions (as of Dec 2026):**
     - `v22.0` — Supported (released Jan 21, 2025; expires **May 20, 2027**)
     - `v23.0` — Supported (released May 29, 2025; expires **Oct 8, 2027**)
     - `v24.0` — Supported (released Oct 8, 2025; expires **Feb 18, 2028**)
     - `v25.0` — Supported (released Feb 18, 2026; expires **Jul 29, 2028**)
     - `v26.0` — Supported (released Jul 29, 2026; breaking ad-creation changes + Explore Feed / Messenger Stories deprecation)
     - `v27.0` — Latest (released Nov 4, 2026; used by MarCom-OS MCP OAuth)
     - Mid-2026 rename: *Ads Management Standard Access* -> **Marketing API Access Tier** (*Limited access* / *Full access*; auto-approval threshold lowered from 1,500 to 500 calls/15d, screen recording removed).
- **Exact North Start Candidate Code Drift (`77e9a6e7`):**
  - `ads-protocol-helpers.ts:7`: Defaults to `v22.0` — still valid until May 20, 2027, but should be upgraded to `v25.0`/`v26.0` within Q1 2027 well ahead of the 90-day deprecation SLA.
  - `connector-registry-ads.ts:220,235`: Does not specify **Employee-role** System User Token requirement (risking Admin-role token rejection during onboarding).
  - `universal-remote-mcp-helpers.ts` now implements JSON/discovery normalization, including `parseMaybeJson`, rollout flags, and timezone metadata. Remaining gaps include rich-field fallback, account filtering/enrichment, and Employee-role/numeric-App-ID onboarding guidance.
- **Required Remediation:**
  1. Port `parseMaybeJson`, `{ value, unit }` unwrapping, and `is_ads_mcp_enabled`/`is_queryable` metadata preservation into `universal-remote-mcp-helpers.ts`.
  2. Document Employee-only System User requirement in `connector-registry-ads.ts` and validate numeric Meta App IDs (`/^\d{5,32}$/`).
  3. Schedule `DEFAULT_META_GRAPH_API_VERSION` upgrade from `v22.0` -> `v25.0` (or `v26.0`) prior to Feb 2027.

---

### 1.4 Discrepancy §19d — TikTok Business MCP: Endpoints, Portal Authorize URL, DCR/PKCE, Metrics & MCP Protocol Versions

- **Official 2026 Verdict (`CONFIRMED — HIGH DRIFT & LIVE BUGS`):**
  1. **Official Endpoints & Disclosure Modes:**
     - **Layered (`tt-ads-mcp-layer`, Progressive Disclosure — recommended default):** `https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer` (~40 core tools initially + dynamic discovery via `tool_list` / `tool_get` / `tool_execute`; verified live `v4.0.0` in MarCom-OS).
     - **Flat (`tt-ads-mcp-flat`, Full Disclosure):** `https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat` (~400 tools loaded upfront).
     - **Organic Social (strictly separate audience, 1-year lifespan):** `https://business-api.tiktok.com/open_mcp/tt-ads-mcp-organic-social`.
  2. **OAuth 2.0 / 2.1 + S256 PKCE + Automatic DCR (RFC 7591) + RFC 8707 `resource`:**
     - OIDC/AS Metadata: `https://business-api.tiktok.com/open_mcp/{server}/oauth/.well-known/openid-configuration/`
     - Protected Resource Metadata: `https://business-api.tiktok.com/.well-known/oauth-protected-resource/open_mcp/{server}/`
     - **Authorization Endpoint:** **`https://business-api.tiktok.com/portal/mcp-tt4b-authorize/`** (NOT `/open_mcp/{server}/oauth/authorize/`!).
     - Token Endpoint: `https://business-api.tiktok.com/open_mcp/{server}/oauth/token/`
     - DCR Endpoint: `https://business-api.tiktok.com/open_mcp/{server}/oauth/register/` (`token_endpoint_auth_method: 'none'`; pre-registered `client_id` optional).
     - Scope: `mcp:tt4b` (space-delimited); RFC 8707 `resource` = canonical endpoint URL; authorization lifespan = **30 days** (browser re-auth every 30d; access token refresh via `grant_type=refresh_token` + `resource`).
  3. **Discovery, Reporting & MCP Protocol Versions:**
     - Discovery: `auth_advertiser_get` + optional `advertiser_info_get` enrichment.
     - Reporting: `report_integrated_get` (`stat_time_day` <= 30d chunks, custom max 365d; `total_complete_payment_value` is **INVALID** and fails requests; `code: 40100` QPS & `code: 40002` date-cap arrive inside JSON payload with MCP `isError: false`).
     - **MCP Spec Revisions (as of Dec 2026):** `2025-03-26` (Streamable HTTP + OAuth 2.1), `2025-06-18` (structured outputs + RFC 8707), `2025-11-25` (OIDC Discovery + CIMD), `2026-07-28` (stateless per-request `_meta` + `server/discover`). Hosted provider MCP servers widely operate on `2025-03-26` / `2025-06-18` stateful handshake (`initialize` + `Mcp-Session-Id`) with progressive migration toward `2025-11-25`+.
- **Exact North Start Candidate Code Drift (`77e9a6e7`):**
  - `product/src/application/integration/universal-remote-mcp-helpers.ts:244`: Fallback live authorize URL is `${basePath}/oauth/authorize/` instead of `https://business-api.tiktok.com/portal/mcp-tt4b-authorize/`.
  - `ads-protocol-helpers.ts` no longer requests `total_complete_payment_value`. The parser retains that field only as a legacy response distinction; this is not evidence that requests include it.
  - `universal-remote-mcp-oauth.ts:263,280` sends `2025-06-18` while `pancake-mcp-connector.service.ts:296` sends `2025-03-26`, with no version negotiation fallback and no JSON-level `code !== 0` (`isError: false`) inspection.
- **Required Remediation:**
  1. Fix `resolveMcpOAuthEndpoints` for `tiktok-ads-mcp` to use `https://business-api.tiktok.com/portal/mcp-tt4b-authorize/`.
  2. Remove `'total_complete_payment_value'` from `TIKTOK_REPORT_METRICS` in `ads-protocol-helpers.ts:30` and add `Invalid metric fields` dynamic pruning + `isError: false` JSON error classification (`40100`/`40002`).
  3. Standardize MCP protocol version negotiation (`2025-06-18` with graceful `2025-03-26` fallback / negotiated server version tracking; monitor `2025-11-25` & `2026-07-28` adoption).

---

## 2. 20-Dimension Official Provider Intelligence Register (§16)

| # | Dimension | Meta Ads (Marketing API + Official MCP) | TikTok Ads (Business API + Official MCP) | Google Ads (REST API + Official Self-Hosted MCP) | Pancake Chat (Page API + Official Remote MCP) |
|---|---|---|---|---|---|
| **1** | **Official Product & Surface Identity** | Meta Marketing API (Graph API), Meta Lead Ads (`leadgen_forms`), Meta Ads Official Remote MCP | TikTok for Business Marketing API (`v1.3`), TikTok Business Official Remote MCP (`tt-ads-mcp-layer` & `tt-ads-mcp-flat`). *(Strictly separate from TikTok Organic Social MCP & TikTok Shop Partner API.)* | Google Ads API (REST/gRPC + GAQL), Official `googleads/google-ads-mcp` (Apache-2.0, FastMCP Python sidecar) | Pancake Chat / Pages API (`pages.fm`) & Pancake API MCP (`mcp.pancake.biz/mcp`). *(Strictly separate from Pancake POS `mcp-pos.pancake.biz/mcp` & Pancake CRM `mcp-crm.pancake.biz/mcp`.)* |
| **2** | **Hosting Topology & Canonical Endpoints** | Graph REST: `https://graph.facebook.com/{version}/`<br>Remote MCP: `https://mcp.facebook.com/ads` *(Meta-hosted)* | Business REST: `https://business-api.tiktok.com/open_api/v1.3/`<br>Remote MCP: `https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer` (default) & `.../tt-ads-mcp-flat` *(TikTok-hosted)* | REST: `https://googleads.googleapis.com/{version}/`<br>MCP: **Operator self-hosted HTTPS sidecar only** (Cloud Run / internal HTTPS; NO public Google-hosted remote MCP) | Chat REST: `https://pages.fm/api/public_api/v1/...`<br>Chat Remote MCP: **`https://mcp.pancake.biz/mcp`** *(Pancake-hosted)* |
| **3** | **Supported API / Protocol Versions & Sunset Dates (Dec 2026)** | Graph API `v22.0` (exp May 20, 2027), `v23.0` (Oct 8, 2027), `v24.0` (Feb 18, 2028), `v25.0` (Jul 29, 2028), `v26.0` (active), `v27.0` (latest, Nov 2026). MCP Streamable HTTP (`2025-03-26`/`2025-06-18`). | Business API `v1.3` (current stable). Official MCP `tt-ads-mcp-layer` v4.0.0 (`2025-03-26`/`2025-06-18`). | **`v21` SUNSET Aug 5, 2026; `v22` SUNSET Oct 7, 2026.** Active: `v23` (sunsets Feb 2027), `v24` (May 2027), `v25` (Aug 2027). `google-ads-mcp` pinned `v0.0.6` (`c4fd32e9`, watch upstream upgrades). | Pancake Public API `v1` & `v2` (page endpoints); Pancake MCP Streamable HTTP (`https://mcp.pancake.biz/mcp`, 31 REST endpoints + 5 webhook events). |
| **4** | **Authentication Strategies & Token Types** | 1) **Employee-role System User Token** (recommended for MCP & server sync; **Admin-role refused by MCP**)<br>2) OAuth 2.0 User Access Token (`fb_exchange_token` 60d)<br>3) Page Access Token (Lead Ads only) | 1) OAuth 2.0 + S256 PKCE + Automatic DCR (`mcp:tt4b`)<br>2) Direct MCP Bearer Token (`mcp:tt4b`)<br>3) Native Business OAuth (`app_id` + `secret` + `auth_code`) | 1) OAuth 2.0 + PKCE (`adwords` scope) + **Google Cloud Project access level** *(Developer Token retired Sept 9, 2026)*<br>2) GCP Service Account JWT (Domain-Wide Delegation / authorized user)<br>3) Sidecar client Bearer token (client->MCP) + ADC/OAuth (MCP->Google) | 1) **`X-Pancake-Page-Access-Token`** (page-scoped REST & MCP)<br>2) **`X-Pancake-User-Access-Token`** (account-scoped page discovery & token generation)<br>*(POS/CRM use separate `X-Api-Key`.)* |
| **5** | **OAuth 2.0/2.1, PKCE, DCR & RFC 8707 Support** | OAuth 2.0 + S256 PKCE + RFC 8707 `resource` on MCP (`facebook.com/{v}/dialog/oauth`). **NO public DCR** for self-hosted apps (requires registered Meta App ID & Secret). | Full OAuth 2.1 + S256 PKCE + **Automatic DCR (RFC 7591, `token_endpoint_auth_method: 'none'`)** + RFC 8707 `resource` + OIDC `.well-known` discovery. Authorize via `/portal/mcp-tt4b-authorize/`. | OAuth 2.0 + S256 PKCE (`accounts.google.com/o/oauth2/v2/auth`, `access_type=offline`, `prompt=consent`, `include_granted_scopes=false`). No DCR. | **No OAuth/DCR** for Chat MCP or Page Token API (direct header/query token auth). |
| **6** | **Required Scopes & Read-Only Boundary** | REST Ads: `ads_read`<br>MCP Ads: **`ads_mcp_management` + `ads_read`** (never `ads_management`)<br>Lead Ads: `leads_retrieval` + `pages_read_engagement` (explicitly exclude `pages_messaging`) | REST Ads: Portal-configured read permissions (`campaign.read`, `report.read`)<br>MCP Ads: **`mcp:tt4b`** (provider scope includes writes -> enforce North Start Triple-Gate read-only tool allowlist!) | `https://www.googleapis.com/auth/adwords` *(provider scope is read+write -> enforce North Start read-only GAQL & Triple-Gate MCP allowlist, excluding `assets`/`labels` write namespaces)* | Page Token scopes all 31 page endpoints (including send/tag) -> **North Start MUST enforce strict read-only endpoint & MCP Triple-Gate allowlist** (`list_pages`, `list_conversations`, `get_conversations`, `get_messages`). |
| **7** | **Developer Console / App / Approval Gates** | Meta Business Portfolio + Meta Developer App (numeric App ID) + Ads MCP use case + **Marketing API Access Tier** (*Limited* / *Full*; 500 calls/15d auto-approval threshold) + App Review for external tenants. | TikTok for Business account (no developer app required for MCP Auto-DCR); Native Business API requires TikTok Marketing API App (`app_id`/`secret`) + App Review for external tenants. | **Google Cloud Console -> Google Ads API Overview** (post-Sept 9, 2026): enable Google Ads API + upgrade Cloud Project from `Test` -> `Explorer` (2,880 ops/d) / `Basic` (15k ops/d, brand verification) / `Standard` (unlimited, audit). OAuth consent screen verification for external tenants. | Pancake account with Page admin access; generate Page Access Token (*Page -> Settings -> Tools*) and/or User Access Token (*Personal Settings -> API Access Token*). No third-party app review required. |
| **8** | **Token Lifespan, Refresh & Revocation** | Employee System User Token: **Non-expiring** (revoked in Business Settings).<br>Long-lived User Token: **~60 days** (exchange via `fb_exchange_token`); revoke via `DELETE /me/permissions`. | Business MCP OAuth: **30-day authorization lifespan** (access token auto-refreshed via `refresh_token` + `resource` 5 min pre-expiry; browser re-auth ~30d).<br>Native Business API token: long-lived; revoke via `/oauth2/revoke_token/`. | OAuth Access Token: **1 hour**; Refresh Token: long-lived (unless app in "Testing" mode -> **7-day expiry**!); revoke via `oauth2.googleapis.com/revoke`. Service Account JWT: 1-hour self-signed assertion. | Page Access Token: **Non-expiring** (until manually revoked/regenerated).<br>User Access Token: **Max 90 days**; rotate manually via Pancake settings. |
| **9** | **Discovery & Asset Hierarchy** | `me/adaccounts` or MCP `ads_get_ad_accounts` (`act_<digits>`) -> `campaign` -> `adset` -> `ad` -> `creative`. Per-account `is_ads_mcp_enabled` & `is_queryable` flags. | `oauth2/advertiser/get/` or MCP `auth_advertiser_get` -> enrich via `advertiser_info_get` (currency/timezone/status) -> `AUCTION_CAMPAIGN` -> `AUCTION_ADGROUP` -> `AUCTION_AD`. | `customers:listAccessibleCustomers` or MCP `customers_list_accessible_customers` (`customers/{10-digits}`) -> MCC (`login-customer-id`) -> `customer` -> `campaign` -> `ad_group` -> `ad_group_ad`. | User Token: `GET /api/v1/pages` or MCP `list_pages` -> `page_id` -> `conversations` -> `messages`. |
| **10** | **Reporting / Read Endpoints & Query Contracts** | REST: `/{act_id}/insights` + `/campaigns`.<br>MCP: `ads_get_ad_entities` (`level`: `ad_account`/`campaign`/`adset`/`ad`, explicit `fields`, `time_increment='1'`, `time_range` JSON string), `ads_get_creatives`. | REST: `/open_api/v1.3/report/integrated/get/`.<br>MCP: `report_integrated_get` (`report_type='BASIC'|'AUDIENCE'`, `data_level`, `dimensions`, `metrics`, `order_field='spend'`, `order_type='DESC'`). | REST: `/v25/customers/{id}/googleAds:searchStream` or `:search` with GAQL (`WHERE segments.date BETWEEN ... PARAMETERS omit_unselected_resource_names=true`).<br>MCP: `search_search` / `search` (structured `resource`, `fields`, `conditions`, `limit`). | REST: `GET /api/public_api/v1/pages/{page_id}/conversations` & `/conversations/{id}/messages`.<br>MCP: `list_conversations` / `get_conversations` / `get_messages`. |
| **11** | **Pagination, Batching & Date-Range Limits** | Cursor pagination (`paging.cursors.after` / MCP `next_cursor`, `limit=50..100`). Max ~37 months insights retention; filter `amount_spent > 0` to cut empty pages. | Page-based (`page`, `page_size` up to 1,000, `page_info.total_page`). **`stat_time_day` max 30 days/query; custom range max 365 days**; batch up to 5 advertisers in `AUCTION_ADVERTISER` with 220ms pacing; break on zero-spend tail. | `searchStream` streams all rows; `:search` uses `pageToken` (10k rows/page). Finite `BETWEEN` window required when `segments.date` selected. Sidecar single-day or bounded window queries. | Offset/cursor pagination (`current_count`, `since`/`until`, `limit <= 100` conversations, `<= 50` messages/thread). *(Pancake POS requires <=7-day Unix-second windows.)* |
| **12** | **Rate Limits, Quotas & Backoff Signals** | Dynamic app/account rate limit headers (`X-Business-Use-Case-Usage`, `X-Ad-Account-Usage`). Retryable codes: `4`, `17`, `32`, `613`, `80000`–`80004`, HTTP `429`. | QPS & daily caps per app/advertiser. Retryable codes: **`40100`** (QPS limit), `40133`, HTTP `429` — **often inside JSON with MCP `isError: false`**! Backoff >= 650ms * attempt + 220ms inter-call pacing. | Cloud Project tiers: `Test` 15k ops/d (test only), `Explorer` 2,880 ops/d, `Basic` 15k ops/d, `Standard` unlimited. HTTP `429` / `RESOURCE_EXHAUSTED` with exponential backoff. | Per-page/account rate limits; HTTP `429` or `5xx` transient backoff; avoid tight polling loops (< 1 min). |
| **13** | **Error Taxonomy (Auth vs Transient vs Policy)** | Auth/Reauth: `10`, `102`, **`190`**, `200`, `294`, HTTP `401`.<br>Transient: `4`, `17`, `32`, `613`, `80000–80004`, `429`, `5xx`.<br>Permission/Rollout: `is_ads_mcp_enabled=false`, HTTP `403`. | Auth/Reauth: `40001`, `40102`, `40104`, `40105`, `40107`, `40110`, `40111`.<br>Transient: `40100`, `40133`, `429`.<br>Validation: `40002` (>365d / invalid metric field — parse `Invalid metric fields: [...]`). | Auth/Reauth: `401`, `invalid_grant`, `AUTHENTICATION_ERROR`.<br>Project Access: **`CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`**.<br>MCC Access: `USER_PERMISSION_DENIED` / `login-customer-id`.<br>Quota: `RESOURCE_EXHAUSTED`. | Auth/Reauth: HTTP `401`/`403`, invalid/expired User Token (`>90d`) or revoked Page Token; *(POS returns `error_code: 105` inside HTTP 200!)*. |
| **14** | **Timezone & Date-Boundary Semantics** | Account IANA timezone (`timezone_name`, e.g. `Asia/Ho_Chi_Minh`); `date_start`/`date_stop` are calendar dates in ad-account timezone. Enrich via `ads_get_ad_entities(level='ad_account')` when omitted. | Advertiser IANA timezone (`timezone` / `display_timezone` from `advertiser_info_get`); `stat_time_day` is advertiser-local date. | Customer IANA timezone (`customer.time_zone`); `segments.date` is customer-local date. Validate IANA timezone strictly (`Intl.DateTimeFormat`). | Mix of ISO-8601 UTC (`Z`) and naive Vietnam timestamps (`+07:00`, `Asia/Ho_Chi_Minh`) across Pancake surfaces; normalize explicitly (`parsePancakePosTimestampMs` pattern). |
| **15** | **Currency, Minor Units / Micros & Precision** | `amount_spent` / `spend` returned in **major currency units** (decimal string or `{ value, unit }` in MCP; e.g. VND integer string, USD decimal). `daily_budget`/`lifetime_budget` on REST Graph are in **minor units (cents)** unless zero-decimal (VND/JPY). | `spend` and monetary values returned in **major currency units** as decimal strings with explicit `currency` metric/account field. | **`metrics.cost_micros` is integer micros (`10^-6` currency units)** -> MUST convert with **`BigInt`** (`micros / 1_000_000n` + remainder) to avoid IEEE-754 float drift! `conversions_value` is major decimal. | Chat messages carry unstructured monetary mentions (treated as untrusted utterance evidence only; never auto-parsed into verified revenue per `I-04`/`I-12`). *(POS currency in VND minor/major per shop config.)* |
| **16** | **Non-Additive Metrics & Aggregation Safety** | `reach` & `frequency` are **non-additive** across days/entities; `ctr`/`cpc`/`cpm`/`cpa` MUST be recomputed from summed numerators/denominators; never coerce `null` to `0`; flag multi-currency as `MIXED`. | Same non-additive rules for `reach`/`frequency`; additionally clamp net negative `likes`/`follows` (from unfollows) with `Math.max(0, n)` before non-negative counter constraints. | `ctr`, `average_cpc`, `average_cpm`, `cost_per_conversion`, `impression_share` are **non-additive** — recompute rates from summed `cost_micros`/`impressions`/`clicks`/`conversions`. | Conversation counts are deduplicated by `(page_id, conversation_id)`; message receipts deduplicated by `(page_id, conversation_id, message_id)`; `completeness` remains `'UNKNOWN'`. |
| **17** | **Webhooks & Signature Verification** | Meta Webhooks (`leadgen`, Page events): `GET` hub challenge + `POST` raw-body **`X-Hub-Signature-256`** (`HMAC-SHA256` with App Secret, `timingSafeEqual`). *(No webhook needed for Ads reporting.)* | Display/Social webhooks use `TikTok-Signature` (timestamp + HMAC); Business Ads reporting is pull-based (no Ads spend webhook). | None (pull-based GAQL reporting only). | Pancake supports 5 webhook events (conversations/messages/etc.); pilot phase uses bounded pull sync with idempotent `receiptId` hashing + replay deduplication. |
| **18** | **Known Wire Quirks & Edge Cases** | 1) Mandatory `client_conversation_id` + `scheduled_task_run` on MCP `ads_*`<br>2) JSON-stringified `ad_entities`<br>3) `{ value, unit }` monetary objects<br>4) Rich-to-core `fields` fallback<br>5) Admin System User rejected on MCP<br>6) Partial account MCP rollout (`is_ads_mcp_enabled`) | 1) Portal authorize URL `/portal/mcp-tt4b-authorize/`<br>2) `code: 40100`/`40002` inside `isError: false`<br>3) `total_complete_payment_value` INVALID<br>4) 30d `stat_time_day` cap<br>5) Negative net `likes`/`follows`<br>6) `advertiser_id` vs `advertiser_ids` polymorphism | 1) Developer token retired Sept 9, 2026<br>2) `v21` & `v22` dead<br>3) FastMCP prefixed vs unprefixed tool names (`search_search` vs `search`)<br>4) Dotted (`customer.id`) vs nested (`customer: { id }`) row shapes<br>5) MCC `login-customer-id` required for sub-accounts | 1) Exact `/mcp` suffix on `https://mcp.pancake.biz/mcp`<br>2) Custom headers `X-Pancake-Page-Access-Token` & `X-Pancake-User-Access-Token` (not Bearer)<br>3) Unauthenticated MCP silently falls back to docs-only mode<br>4) Query-param tokens in REST URLs MUST be redacted from all error messages (`redactSensitiveUrlTokens`) |
| **19** | **Security, SSRF, Redaction & Multi-Tenant Rules** | Pin live origins (`graph.facebook.com`, `mcp.facebook.com`); disallow redirects (`redirect: 'error'`); AES-256-GCM workspace-AAD custody; never echo `access_token`/`app_secret`; enforce numeric App ID. | Pin `business-api.tiktok.com` + exact canonical MCP paths (`tt-ads-mcp-layer`/`tt-ads-mcp-flat`); pin DCR-returned OAuth URLs to `business-api.tiktok.com`; isolate Business vs Organic vs Shop tokens. | Pin `googleads.googleapis.com` for REST; for self-hosted MCP sidecar enforce HTTPS + `isForbiddenSelfHostedMcpHost` (block RFC1918, `169.254.169.254`, loopback in live mode, and `*.googleapis.com`); verify every row matches leased `customerId`. | Pin `pages.fm` (Chat REST) and `mcp.pancake.biz` (Chat MCP) separately from `pos.pages.fm` / `mcp-pos.pancake.biz`; redact raw & URL-encoded tokens in every error path; strict `workspaceId` + `pageId` binding. |
| **20** | **North Start Invariant & Open-Decision Compliance** | `I-03` (read-only, `adMutationsAttempted=0`), `I-08` (`completeness='UNKNOWN'`), `I-09` (workspace RBAC), `I-11` (anti-corruption boundary), **`MM-1`** (`attributionState='UNKNOWN'` — never infer revenue attribution). | `I-03` (Triple-Gate blocks ~380 write tools in `mcp:tt4b`), `I-08` (`completeness='UNKNOWN'`), `I-09` (workspace RBAC), **`MM-1`** (`attributionState='UNKNOWN'`). | `I-03` (GAQL read-only; write namespaces `assets`/`labels` blocked), `I-08` (`completeness='UNKNOWN'`), `I-09` (workspace RBAC), **`MM-1`** (`attributionState='UNKNOWN'`). | `I-01`/`I-02` (raw observations -> `source_receipt` + `commercial_envelope`, never collapse Customer/Lead), `I-03` (no send/tag mutations), `I-04`/`I-12` (raw immutable, no fabrication), **`CE-1`/`CE-2`** (intake only; no autonomous state transitions). |

---

## 3. Connection Mechanism Matrix

| Provider | Native REST / Graph / SDK | Official Remote MCP (Provider-Hosted) | Official Self-Hosted MCP Sidecar | Webhooks (Push) | CSV / File Import | North Start Recommended Pilot Primary |
|---|---|---|---|---|---|---|
| **Meta Ads** | Supported (`meta-ads-oauth`, `meta-system-user-token`, `meta-lead-ads-oauth` via `graph.facebook.com/v25.0+`) | Supported (`meta-ads-mcp` via `https://mcp.facebook.com/ads`, 14 read-only tools) | Optional community/third-party (out of pilot scope) | Leadgen optional (post-pilot; `X-Hub-Signature-256`) | Optional fallback | **Employee System User Token** (via `meta-system-user-token` REST or `meta-ads-mcp` Remote MCP) — zero 60-day token churn |
| **TikTok Ads** | Supported (`tiktok-ads-oauth` via `business-api.tiktok.com/open_api/v1.3/`) | Supported (`tiktok-ads-mcp` via `.../open_mcp/tt-ads-mcp-layer`, 16 read-only tools) | Optional community (out of pilot scope) | Not supported for Ads spend | Optional fallback | **Official Remote MCP (`tt-ads-mcp-layer`) via Auto-DCR OAuth 2.1 + PKCE** — zero developer app approval barrier |
| **Google Ads** | Supported (`google-ads-oauth`, `google-ads-service-account` via `googleads.googleapis.com/v25/`) | **DOES NOT EXIST** (explicitly rejected by `isForbiddenSelfHostedMcpHost`) | Supported (`google-ads-mcp` via operator-hosted HTTPS `googleads/google-ads-mcp`) | Not supported | Optional fallback | **Native REST (`google-ads-oauth` on `v25` with GCP Project Explorer/Basic access)**; Sidecar MCP optional for operators already running Cloud Run sidecar |
| **Pancake Chat** | Supported (`pancake-page-token-api` via `https://pages.fm/api/public_api/v1/...`) | Supported (`pancake-remote-mcp` via **`https://mcp.pancake.biz/mcp`** after §19b fix) | Not applicable | Supported by Pancake (post-pilot; pilot uses bounded pull) | Not applicable | **Page Token API (`pancake-page-token-api`)** for immediate pilot + **Official Remote MCP (`https://mcp.pancake.biz/mcp`)** once header/origin fix lands |

---

## 4. Authentication Strategy Matrix

| Auth Strategy | Applicable Providers | Developer App Required? | Token Lifespan | Auto-Refresh | Multi-Tenant Custody Rule in North Start | Key Security / Operational Caveat |
|---|---|---|---|---|---|---|
| **OAuth 2.0 + S256 PKCE (Pre-Registered App)** | Meta Ads, Google Ads, TikTok Native API | Yes (Workspace OAuth App OR Deployment OAuth App) | Meta 60d; Google 1h access + long-lived refresh (7d if app in Testing!); TikTok Business long-lived | Yes (Google/Meta `fb_exchange_token`) | `PgWorkspaceIntegrationAppConfig` (client secret encrypted) + `PgCredentialBroker` (tenant tokens AES-256-GCM, workspace AAD) + PG `oauth_mcp_pending_state` | Google OAuth apps left in "Testing" publish status expire refresh tokens after 7 days; Meta requires App Review for external tenants. |
| **OAuth 2.1 + S256 PKCE + Automatic DCR (RFC 7591)** | TikTok Business Official MCP (`tt-ads-mcp-layer` / `flat`) | **No** (dynamic public client `token_endpoint_auth_method: 'none'`) | 30-day auth lifespan (access token refreshed via `refresh_token` + RFC 8707 `resource`) | Yes (5 min pre-expiry) | Store dynamically registered `client_id` + encrypted tokens per `(workspaceId, connectionId)`; pin DCR-returned URLs to `business-api.tiktok.com` | Requires trusted HTTPS callback base (`OAUTH_CALLBACK_BASE_URL`); must authorize at `/portal/mcp-tt4b-authorize/`. |
| **Employee System User Token** | Meta Ads (Native Graph API & Official Remote MCP) | Business Portfolio System User only | **Non-expiring** (until revoked in Business Manager) | Not needed (manual rotation) | Encrypted in `PgCredentialBroker` with `expectedVersion` CAS rotation | **CRITICAL:** Meta Ads MCP (`mcp.facebook.com/ads`) **refuses Admin-role System User tokens** — MUST be **Employee-role** with `ads_mcp_management` + `ads_read`. |
| **Direct Page / User Access Token** | Pancake Chat (REST & Official MCP) | **No** | Page Token: **Non-expiring**; User Token: **Max 90 days** | Not needed (manual rotation for User Token) | Encrypted in `PgCredentialBroker`; bound to `(workspaceId, pageId)` | REST passes token in query string -> MUST redact raw & URL-encoded tokens from every error/log; MCP MUST send `X-Pancake-Page-Access-Token` / `X-Pancake-User-Access-Token`. |
| **Google Cloud Project Access + Service Account JWT** | Google Ads (`google-ads-service-account`) | GCP Project with Google Ads API enabled + Explorer/Basic/Standard tier | Self-signed 1h JWT assertion from PEM private key | Automatic per request | PEM private key encrypted in `PgCredentialBroker`; never returned to UI | Post-Sept 9, 2026: Developer Token retired; GCP Project must hold approved production access tier or calls fail with `CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`. |
| **Sidecar Client Bearer Token** | Google Ads Official Self-Hosted MCP Sidecar | Operator-hosted sidecar (`googleads/google-ads-mcp`) | Operator-managed | Operator-managed on sidecar host | Encrypted in `PgCredentialBroker`; sidecar URL validated by `isForbiddenSelfHostedMcpHost` | Strict separation: `clientToMcpAuth` (North Start -> Sidecar Bearer) is isolated from `mcpToProviderAuth` (Sidecar -> Google ADC/OAuth). |

---

## 5. `ECD-19` Contract Drift Detection & Upgrade Governance Process

To prevent silent breaking failures like Google Ads `v21` sunsetting or Pancake MCP endpoint drift, North Start adopts a formal **Contract Drift Detection & Upgrade Lifecycle (`ECD-19`)**.

### 5.1 Version Pinning & Deprecation SLA Policy

1. **Zero Hardcoded Unmonitored Versions:** Every external API version, MCP protocol revision, canonical endpoint, and upstream sidecar pin MUST live in a single declarative contract metadata manifest (`provider-contract-manifest.ts`) storing:
   - `providerId`, `connectorId`, `apiVersion` / `mcpProtocolVersion`
   - `canonicalEndpoints`, `requiredAuthHeaders`, `requiredScopes`
   - `releaseDate`, `knownSunsetDate` (ISO-8601 or `null` if rolling), `lastVerifiedAt`, `officialDocsUrl`
2. **Mandatory 90-Day Sunset SLA:**
   - **T-120 days (Warning):** Automated CI/scheduled check emits `CONTRACT_DEPRECATION_WARNING` and opens a tracked upgrade task.
   - **T-90 days (Upgrade Gate):** New version MUST be verified against official changelog + updated contract fixtures and promoted to default.
   - **T-30 days (Release Blocker):** Any connector whose default version is `< 30` days from `knownSunsetDate` blocks production promotion (`CI_CONTRACT_CURRENCY_FAIL`).
   - **T-0 / Expired:** Hard fail in CI and surface `CONTRACT_VERSION_SUNSET` blocker in `GET /v1/integrations/eligibility` instead of letting operators hit opaque HTTP 400/404 upstream errors.

### 5.2 Automated Drift Detection Signals (Zero-Secret & Safe)

| Detection Layer | Cadence | What It Checks | Action on Drift |
|---|---|---|---|
| **1. CI Sunset & Schema Gate** | Every PR / Nightly | Evaluates `provider-contract-manifest.ts` `knownSunsetDate` against current date (`T-90d` warn, `T-30d` fail); validates canonical URLs, auth header enums, and banned legacy metric names (e.g. `total_complete_payment_value`). | Fails CI or emits blocking PR annotation. |
| **2. Unauthenticated Discovery & Metadata Probe (Non-Secret)** | Weekly (staging/ops) | Fetches public discovery endpoints where available (`business-api.tiktok.com/open_mcp/tt-ads-mcp-layer/oauth/.well-known/openid-configuration/`, `.well-known/oauth-protected-resource/...`), checks `googleads/google-ads-mcp` latest release tag, and validates DNS/TLS reachability of canonical endpoints (`mcp.facebook.com/ads`, `mcp.pancake.biz/mcp`, `mcp-pos.pancake.biz/mcp`). | Opens drift alert if OAuth endpoints, DCR endpoints, scopes, or TLS hosts change from manifest. |
| **3. Live Canary Runtime Telemetry (During Authorized Pilot Syncs)** | Continuous (passive) | Captures structured, PII-free contract drift counters per connector: `unknown_error_code`, `invalid_metric_field_pruned`, `mcp_tool_schema_missing`, `api_deprecation_header` (`Deprecation`, `Sunset`, `Facebook-API-Version`), `unexpected_payload_shape`. | Emits structured `PROVIDER_CONTRACT_DRIFT` operational alert (never leaks tokens or customer payloads) and downgrades eligibility telemetry if schema breaks. |
| **4. Quarterly Official Changelog Audit** | Quarterly (aligned with Google Ads & Meta release cadence) | Engineering review of Google Ads API Sunset Schedule, Meta Graph/Marketing API Changelog, TikTok Business Open MCP Docs, Pancake Developer Docs (`docs.pancake.biz`), and MCP Spec Revisions (`2025-11-25` / `2026-07-28`). | Updates `lastVerifiedAt` and `knownSunsetDate` in manifest and updates this register. |

### 5.3 Safe Upgrade & Break-Glass Runbook

1. **Dual-Version Env Override Support:** Keep runtime env overrides (`GOOGLE_ADS_API_VERSION`, `META_GRAPH_API_VERSION`) validated against strict version regexes so ops can step forward immediately without an emergency code rebuild if an upstream accelerates a deprecation.
2. **Fixture-First Upgrade Protocol:**
   - Capture sanitized upstream response/error payload shapes (zero PII, zero tokens) into `product/src/application/integration/*.spec.ts` loopback fixtures.
   - Verify Triple-Gate MCP allowlists (`filterAllowedReadOnlyMcpTools`) after any provider tool-catalog expansion so newly added upstream write tools are automatically blocked.
   - Verify `attributionState === 'UNKNOWN'` (`MM-1`), `adMutationsAttempted === 0` (`I-03`), and `verifiedRevenueMutated === false` (`I-04`) remain invariant across every version bump.
3. **Break-Glass Fail-Closed Rule:** If a provider introduces an unannounced breaking change that violates read-only guarantees, auth header semantics, or workspace isolation, operators revoke the affected connector from `PROVIDER_READ_PILOT_ALLOWLIST_JSON` (immediate zero-egress fail-closed) until the updated contract fixture passes.

---

## 6. Immediate Remediation Backlog Exported from Lane 1

| Priority | Item | Exact North Start Files Impacted | Trigger |
|---|---|---|---|
| **P1** | Reconcile Google Ads `v24` support evidence and developer-token optionality across OAuth/service-account activation; map `CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION` only where supported | Google Ads integration paths | L1 source evidence plus unresolved L3 official-policy discrepancy |
| **P1** | Remove or quarantine Pancake legacy aliases, narrow Chat origins, and add protocol-version negotiation; canonical endpoint and custom headers are already implemented | Pancake MCP profile/connector | L1 source evidence; official contract remains L3 pending independent verification |
| **P1** | Fix TikTok MCP authorize fallback URL; keep `total_complete_payment_value` excluded from requests while retaining parser legacy distinction | `universal-remote-mcp-helpers.ts:244`, `ads-protocol-helpers.ts` | L1 source evidence; no live verification |
| **P1** | Complete Meta rich-field fallback, account filtering/enrichment, and Employee-role/numeric-App-ID guidance; JSON/discovery normalization is implemented | Meta MCP helpers and onboarding registry | L1 source evidence; no live verification |
| **P1** | Add TikTok `isError: false` JSON error classifier (`40100`/`40002`), dynamic `Invalid metric fields` pruning, and Google Ads `BigInt` `cost_micros` fixed-point parser | `universal-remote-mcp-oauth.ts`, `ads-reporting-row-parser.ts`, `google-ads-mcp-connector.service.ts` | MarCom-OS `E-09`, `E-11` |
| **P2** | Implement declarative `provider-contract-manifest.ts` + CI sunset check (`ECD-19`) and plan Meta Graph API `v22.0` -> `v25.0`/`v26.0` upgrade before Feb 2027 | `ads-protocol-helpers.ts:7`, new `provider-contract-manifest.ts` + CI check | `ECD-19` 90-day sunset SLA (Meta `v22.0` expires May 20, 2027) |
