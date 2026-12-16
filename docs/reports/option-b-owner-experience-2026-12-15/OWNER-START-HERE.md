# OWNER — START HERE (North Start Option B Local Runtime)

**Date:** 2026-12-15 ICT
**Status:** Option B (`c19f4bdd95d0daf13db84374a3425e15808587c7`) **PROMOTED & LIVE-VERIFIED** on `http://127.0.0.1:3000/v1/app/`

---

## 1. Quick-Start Operational Identity (All 17 Mandatory Items — §34)

| # | Item | Live-Verified Value |
|---|---|---|
| **1** | **Verified Product URL** | `http://127.0.0.1:3000/v1/app/` |
| **2** | **Verified Live Build SHA & Migration Head** | `c19f4bdd95d0daf13db84374a3425e15808587c7` (`c19f4bdd95d0`) · `67` applied migrations · head `068_h2_durable_agent_runtime_and_proposals` |
| **3** | **Runtime Health & Readiness Status** | `GET http://127.0.0.1:3000/health/readiness` = **`200 OK`** (`store: postgres durable`, `database: ok 1ms`, `migrations: ok`) · API `PID 3412` · Sync-Worker `PID 13820` · Frontend `index.html` SHA-256 `d3cabf8c6d9c4e0a221bb3891471b1af5c190e87938c772f50b2e952b9ca5e25` |
| **4** | **Owner Login Method & URL** | Real Keycloak OIDC PKCE login: `http://127.0.0.1:3000/v1/auth/login` -> `http://127.0.0.1:8081/realms/north-start` (use your existing Owner account `owner@northstart.local`, which now has **Admin** access to all 3 workspaces!) |
| **5** | **Existing Operational Workspace** | `ws-pilot-owner` (`North Start Pilot Workspace`) — preserved untouched |
| **6** | **General Sales Demo Workspace** | `owner-demo-general-sales` (`[SYNTHETIC DEMO] General Sales — North Start B2B`, Starter Kit `general_sales_default`, 5 stages) — direct login URL: `http://127.0.0.1:3000/v1/auth/login?workspace=owner-demo-general-sales` |
| **7** | **Education & Telesales Demo Workspace** | `owner-demo-education-telesales` (`[SYNTHETIC DEMO] Education & Telesales — Học viện Sashi`, Starter Kit `education_telesales_sashi`, 7 stages L0–L8, 2 branches) — direct login URL: `http://127.0.0.1:3000/v1/auth/login?workspace=owner-demo-education-telesales` |
| **8** | **How to Switch Workspaces** | Open the top workspace switcher in the app header OR open `http://127.0.0.1:3000/v1/auth/login?workspace=<workspaceId>` directly in your browser (supports `ws-pilot-owner`, `owner-demo-general-sales`, `owner-demo-education-telesales`) |
| **9** | **Synthetic Role-Specific Demo Accounts** | `demo-admin@northstart.local` (Admin) · `demo-manager@northstart.local` (Manager) · `demo-sales@northstart.local` (Sales) · `demo-viewer@northstart.local` (Viewer). **Passwords are NEVER stored in Git or reports** — read them locally from `D:\ns-runtime\owner-demo-credentials.local.txt` |
| **10** | **Direct Integration Center URL** | `http://127.0.0.1:3000/v1/app/#/integrations` |
| **11** | **Direct AI Center URL** | `http://127.0.0.1:3000/v1/app/#/ai-center` |
| **12** | **Direct Daily Work Center URL** | `http://127.0.0.1:3000/v1/app/#/tasks` |
| **13** | **Current Provider & AI Mode** | `PROVIDER_EXECUTION_MODE=disabled` (`0/17` live-verified; zero unauthorized outbound calls) · `MODEL_PROVIDER_MODE=disabled` (deterministic rule-based AI agents & copilot fully active) · Public Production: **`NO-GO`** |
| **14** | **Recommended First Live Connection** | **Pancake Chat (`pancake-page-token-api` / `pancake-remote-mcp`, Wave `P0-A`)** — zero OAuth App registration required, zero HTTPS domain needed, supports strict Option B `allowedPageIds` + `maxConversations` + `maxMessages` server-side caps! *(Alternative: **Google Ads `google-ads-service-account`** or **`google-ads-oauth`**, which supports `http://127.0.0.1:3000` loopback redirect natively.)* |
| **15** | **Exact Credentials Owner Needs for First Live Connection** | For **Pancake Chat (`P0-A`)**: `1` Pancake Page Access Token (`page_access_token`) + `1` target `page_id` (entered directly in Integration Center UI — never hardcoded or pasted in Git!). For **Meta Ads MCP (`P0-C`)**: Meta Access Token + 1 Ad Account ID (`act_...`). For **Google Ads (`P0-D`)**: Service Account JSON + 10-digit Customer ID (post-Sept-2026 `developerToken` optional). |
| **16** | **What Still Blocks Live External Calls Right Now** | **ONLY explicit Owner authorization for Scoped Read-Only Pilot Allowlist (`PROVIDER_READ_PILOT_ALLOWLIST_JSON`)** specifying: (a) target clean workspace (`owner-live-commercial` recommended, or `ws-pilot-owner`), (b) approved Wave (`P0-A` Pancake Chat first, or `P0-A..E`), (c) exact pilot resource ID(s) (`page_id` / `act_...` / `customer_id`), and (d) expiry date (default 14 days: `2026-12-29T16:59:59Z`). Engineering & Option B runtime blockers are **CLOSED**. |
| **17** | **Exact Single Next Action for Owner** | (1) Open `http://127.0.0.1:3000/v1/app/` and explore both synthetic demo workspaces (`owner-demo-general-sales` & `owner-demo-education-telesales`) using `OWNER-PRODUCT-WALKTHROUGH.md`. (2) When ready for first live read-only data sync, reply with 1 line approving Scoped Read-Only Pilot Wave `P0-A` (or `P0-A..E`) + workspace ID (`owner-live-commercial` recommended) + target `page_id` / expiry `2026-12-29T16:59:59Z`. |

---

## 2. Direct Navigation Map (All Verified Option B UI Routes)

- **Overview Dashboard:** `http://127.0.0.1:3000/v1/app/#/`
- **Leads & Intake:** `http://127.0.0.1:3000/v1/app/#/leads` · Create Lead: `http://127.0.0.1:3000/v1/app/#/leads/create`
- **Customer 360 Directory:** `http://127.0.0.1:3000/v1/app/#/customers`
- **Deals & Pipeline Board:** `http://127.0.0.1:3000/v1/app/#/pipeline`
- **Product & Course Catalog (with Immutable Price History):** `http://127.0.0.1:3000/v1/app/#/products`
- **Daily Work Center:** `http://127.0.0.1:3000/v1/app/#/tasks`
- **Omnichannel Inbox:** `http://127.0.0.1:3000/v1/app/#/inbox`
- **Ads & Campaigns:** `http://127.0.0.1:3000/v1/app/#/ads`
- **Knowledge Base:** `http://127.0.0.1:3000/v1/app/#/knowledge`
- **AI Center (Durable Agents, Step Traces & Proposal Approvals):** `http://127.0.0.1:3000/v1/app/#/ai-center`
- **Operations & Automation Center:** `http://127.0.0.1:3000/v1/app/#/operations`
- **Revenue Intelligence (Quotes, Orders, Corroborated vs Claimed Revenue):** `http://127.0.0.1:3000/v1/app/#/intelligence`
- **Integration Center (Preparation UX + 17 Connectors):** `http://127.0.0.1:3000/v1/app/#/integrations`
- **Funnel & Conversion Reports:** `http://127.0.0.1:3000/v1/app/#/reports`
- **Workspace Settings & Starter Kits:** `http://127.0.0.1:3000/v1/app/#/settings`
