# Product Journey Register — North Start

**Baseline:** `candidate/integrated-ads-j02-j01` (`4e7ba38` -> operationalization wave)  
**Maturity scale:** `L0` Research · `L1` Technical Implementation · `L2` Integrated Synthetic Verification · `L3` Complete Product Journey Ready · `L4` Authorized Live Verification · `L5` Operational Readiness

| ID | Journey | Persona | Current Maturity | Synthetic Evidence | Live Status | Remaining Blocker | Owner |
|---|---|---|---|---|---|---|---|
| J-AUTH-01 | Unauthenticated user opens product and logs in | All users | **L2 -> L3 (in progress)** | Loopback OIDC PKCE verified in CI `47756586280`; fixing same-tab redirect + `/v1/app/` return | Blocked (L4) | Real OIDC IdP configuration & HTTPS origin | AUTH |
| J-AUTH-02 | Authorized user opens a deep link | All users | **L1 -> L3 (in progress)** | Adding safe `returnTo` (`/v1/app/#/...`) preservation across OIDC login | Blocked (L4) | Real OIDC IdP | AUTH |
| J-AUTH-03 | Expired session recovers correctly | All users | **L1 -> L3 (in progress)** | Fixing `GET /v1/app/` 401 `SESSION_EXPIRED` so React login shell loads cleanly while APIs remain 401 | Blocked (L4) | Durable session store + refresh policy | AUTH |
| J-AUTH-04 | Logout terminates access | All users | **L2/L3 (synthetic)** | CI `47756586280` verified 503 failure notice + 204 retry + cookie revocation + Back guard | Blocked (L4) | Multi-tab/global IdP logout policy | AUTH |
| J-AUTH-05 | Workspace membership and role enforcement | Admin/Manager/Sales/Viewer | **L2** | RBAC + live membership recheck verified in CI; Admin membership UI still needed in Settings | Blocked (L4) | Workspace member management UI + real IdP | AUTH |
| J-EP-01 | Discover and select a platform | Workspace Admin | **L1 -> L3 (in progress)** | Upgrading `ProviderCatalog` to server-authoritative capability registry (`GET /v1/integrations/catalog`) | Blocked (L4) | Real app-level configuration per provider | EP |
| J-EP-02 | Complete provider-specific authorization | Workspace Admin | **L2 (synthetic)** | Fixture OAuth works for Google/Meta/TikTok/Pancake; real Connect Wizard UI in progress | Blocked (L4) | Live provider OAuth apps & secrets | EP |
| J-EP-03 | Discover real authorized accounts and resources | Workspace Admin | **L1** | Synthetic advertiser/page/form fixtures only | Blocked (L4) | Live provider discovery endpoints + real creds | EP |
| J-EP-04 | Select data sources and create connection | Workspace Admin | **L1 -> L2** | Connection API exists (`POST /v1/source-integrations/connections`); Wizard UI in progress | Blocked (L4) | Live discovery + Wizard wiring | EP |
| J-EP-05 | Start initial synchronization | Workspace Admin | **L2 (synthetic)** | On-demand & recurring Ads/Pancake/Meta sync verified in CI; user-facing trigger UI needed | Blocked (L4) | Live provider credentials | SYNC |
| J-EP-06 | Review actual synchronization outcomes | Admin/Manager | **L2** | Sync health API + UI (`IntegrationsPage`) shows stream state, retries, receipts, pause/resume | Blocked (L4) | User-friendly state labels + live data | SYNC |
| J-EP-07 | Open synchronized data in destination module | All roles | **L2 (synthetic)** | Ads Workspace, Inbox, CRM readback verified in CI `47756586280` | Blocked (L4) | Live data ingestion | CORE |
| J-EP-08 | Add a second authorized account or resource | Workspace Admin | **L1** | Multi-connection DB schema exists; Wizard multi-account UX pending | Blocked (L4) | Wizard + live accounts | EP |
| J-EP-09 | Handle expired or revoked credentials | Admin/Manager | **L2 (synthetic)** | Refresh/revocation/fencing verified in PG tests; user-facing reauth banner needed | Blocked (L4) | Live OAuth refresh & reauth UX | EP |
| J-EP-10 | Disconnect and reconnect | Workspace Admin | **L2 (synthetic)** | Revoke + reconnect verified in `ads-binding-lifecycle.integration.spec.ts` | Blocked (L4) | User-facing disconnect/reconnect flow | EP |
| J-SYNC-01 | Manual Sync Now | Admin/Manager | **L1** | Backend acquire endpoints exist; unified UI "Đồng bộ ngay" trigger needed | Blocked (L4) | Unified trigger + live creds | SYNC |
| J-SYNC-02 | Recurring synchronization | System / Admin | **L2 (synthetic)** | Google/Meta/TikTok/Pancake recurring workers verified in CI `47756586280` | Blocked (L4) | Live credentials + production scheduler config | SYNC |
| J-SYNC-03 | Incremental synchronization | System | **L2 (synthetic)** | Checkpoints & page ledger verified in PG tests | Blocked (L4) | Live provider cursors | SYNC |
| J-SYNC-04 | Retry and restart recovery | System | **L2 (synthetic)** | Lease expiry, retry backoff, restart recovery verified in CI | Blocked (L4) | Production worker deployment | SYNC |
| J-SYNC-05 | Overlapping acquisition and deduplication | System | **L2 (synthetic)** | `ON CONFLICT` delivery dedupe & metric revision lifecycle verified | Blocked (L4) | Live provider replay | SYNC |
| J-CRM-01 | External Lead admission and qualification | Marketing/Sales | **L2 (synthetic)** | J02 Meta admission + qualification + contact verified in CI `47756586280` | Blocked (L4) | Live Meta Lead Ads webhook/app | CORE |
| J-CRM-02 | Authorized Distribution and handoff | Manager/Sales | **L2 (synthetic)** | Distribution proposal + human handoff + recipient acceptance verified in CI | Blocked (L4) | Live Lead flow | CORE |
| J-INBOX-01 | External conversation appears in Inbox | Sales/Manager | **L2 (synthetic)** | Native conversation list + pagination verified in CI `47756586280` | Blocked (L4) | Live Pancake/Meta/Zalo connections | CORE |
| J-INBOX-02 | Conversation context and customer association | Sales/Manager | **L2 (synthetic)** | Protected context + source association verified in CI | Blocked (L4) | Live conversation data | CORE |
| J-ADS-01 | Actual provider reporting appears in Ads Workspace | Marketing/Manager | **L2 (synthetic)** | Google, Meta, TikTok durable rows rendered in `AdsPage` in CI `47756586280` | Blocked (L4) | Live Ads credentials | CORE |
| J-SALES-01 | External context through Sales and follow-up | Sales | **L2 (synthetic)** | ContactAttempt + Follow-up WorkItem verified in CI | Blocked (L4) | Live Lead volume | CORE |
| J-MGR-01 | Manager reviews commercial activity | Manager | **L2 (synthetic)** | Manager exceptions & reports verified in CI | Blocked (L4) | Live commercial activity | CORE |
| J-AI-01 | Knowledge-grounded assistance in authorized context | Sales/Manager | **L2 (synthetic)** | KB ingestion/search + OIDC draft citations & revocation verified in CI `47756586280` | Blocked (L4) | Approved LLM/model decision if beyond deterministic draft | CORE |
| J-SEC-01 | Cross-workspace access rejection | All roles | **L2 (synthetic)** | Cross-workspace 403/404 isolation verified across APIs & PG stores | Ongoing | Continuous live audit | QA |
