# Live Enablement Register — North Start External Platforms & Identity

**Date:** 2026-12-07  
**Security rule:** Never paste secrets, client secrets, developer tokens, or session cookies into chat. Provision all secrets via deployment environment / secret manager only.

## 1. Identity Provider (Real User Login — Wave 1)

| Item | Detail |
|---|---|
| What North Start implements | Standard OIDC Authorization Code + PKCE (S256), JWKS verification, state/nonce binding, HttpOnly SameSite=Lax cookie BFF, CSRF + Origin protection, per-request server-side workspace membership & RBAC. |
| What is independently completable | Same-tab login, safe `returnTo` redirect, expired-session recovery to login shell, durable session storage, member administration UI. |
| Owner / Infrastructure prerequisite | Select real OIDC IdP (e.g., Keycloak self-hosted, Auth0, Clerk, Okta, or Google Workspace OIDC) + HTTPS deployment origin. |
| Required config (via secret manager / env) | `AUTH_MODE=oidc`, `OIDC_BROWSER_ENABLED=true`, `OIDC_BROWSER_ORIGIN=https://<domain>`, `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URI`, `OIDC_AUTHORIZATION_ENDPOINT`, `OIDC_TOKEN_ENDPOINT`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` (if confidential client). |
| Blocker type | Infrastructure + Owner IdP decision. |

## 2. External Provider Families (Wave 3)

| Provider | Implemented in North Start (L2 Synthetic) | Provider-Side Prerequisite | App Registration & Approval | Required Read-Only Scopes | Redirect Origin | Blocker Classification |
|---|---|---|---|---|---|---|
| **Google Ads** | `@openpromo/google-ads` GAQL reader, OAuth custody, `ads_provider_binding`, durable reporting, recurring worker, Google Ads MCP donor, Ads Workspace UI | Google Cloud OAuth 2.0 client + Google Ads Developer Token (Test or Basic/Standard access) + designated test/pilot Customer ID (and Manager ID if MCC) | Yes (Google Cloud OAuth consent + Google Ads API Center developer token) | `https://www.googleapis.com/auth/adwords` (adapter enforces read-only GAQL) | `https://<domain>/v1/integrations/oauth/google-ads/callback` | Owner authorization + Provider approval |
| **Meta (Ads, Pages, Lead Ads, Messenger)** | Facebook Business SDK, Graph Insights, Lead Forms, Messenger reader, signed webhook handler, recurring Ads worker, GoMarble MCP donor, Ads Workspace + Inbox + J02 | Meta Developer App + designated Business/Ad Account/Page/Lead Form + App Roles/Review | Yes (Meta App Review & Business Verification required for production Lead/Messenger/Ads scopes) | Ads: `ads_read`; Pages/Leads: `pages_show_list`, `leads_retrieval`, `pages_manage_metadata`; Messenger: `pages_messaging` (strictly separated per purpose) | `https://<domain>/v1/integrations/oauth/meta/callback` | Owner authorization + Provider approval |
| **TikTok Ads** | TikTok Business API v1.3 request adapter, OAuth custody, advertiser binding, durable reporting, recurring worker, `ysntony` MCP donor, Ads Workspace UI | TikTok for Business Developer App + authorized Advertiser ID | Yes (TikTok Marketing API App approval) | Reporting read scope (`ads.reporting.read` / TikTok Marketing API report permission) | `https://<domain>/v1/integrations/oauth/tiktok-ads/callback` | Owner authorization + Provider approval |
| **Pancake** | Conversation reader, POS reader + MCP donor, webhook signature verifier, recurring sync worker, MV3 Browser Companion, governed tag fixture | Confirmed official Pancake integration method for target Page/Shop + API key or OAuth credentials | Depends on Pancake partner/API access | Page conversation read; POS order/product read (outbound send & write remain disabled) | Per Pancake integration method | Owner authorization + Provider access |
| **Zalo OA** | OA reader, MAC-verified webhook parser, reply contract (disabled) | Zalo Developer App + Zalo Official Account (OA) admin consent + HTTPS webhook endpoint | Yes (Zalo App & OA tier/review) | OA info & read scopes per approved OA package | `https://<domain>/v1/integrations/oauth/zalo-oa/callback` | Owner authorization + Provider approval + potential OA package cost |
| **Zalo Personal** | Offline `zca-js` message model + clean-room synthetic intake/readback slice (`034_zalo_personal_source_authority`) | Policy decision on unofficial personal-account session methods (account ban risk; no official personal inbox API) | N/A (unofficial) | N/A — cannot be represented as official OAuth | N/A | Business policy + Provider ToS risk |
| **HubSpot** | Official `@hubspot/api-client` SDK dependency & synthetic contact reader | HubSpot Developer Public App or designated Portal Private App | Yes (Public App or Portal Admin install) | `crm.objects.contacts.read`, `crm.objects.companies.read`, `crm.objects.deals.read` (read-only first) | `https://<domain>/v1/integrations/oauth/hubspot/callback` | Owner authorization |

## 3. Recommended First Live Vertical Slice

1. **Google Ads (Read-Only Reporting)** or **Meta Ads Insights (Read-Only Reporting)** — whichever the Owner already has an active developer app and test ad account for, because both already have full end-to-end PostgreSQL reporting, credential fencing, recurring workers, and Ads Workspace UI.
2. **HubSpot (Read-Only Portal Contacts/Deals)** — fast enablement if Owner has a HubSpot sandbox/portal private app or OAuth app.
