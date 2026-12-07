# Product Reality Audit — North Start Commercial Support Platform

**Date:** 2026-12-07  
**Audited branch:** `candidate/integrated-ads-j02-j01`  
**Audited HEAD:** `4e7ba38fed19b1b675782d6a0c806fd5171568d3`  
**CI-tested executable SHA:** `db446ee4f8801deff6184f31141adb1a894d9e6b` (executable `product/` and `frontend/` trees identical to `4e7ba38`)

## 1. Executive Reality Assessment

North Start has strong isolated technical and synthetic foundations (38 migrations, OIDC PKCE/CSRF BFF, PostgreSQL persistence, Ads reporting for Google/Meta/TikTok, J01/J02 commercial flows, Knowledge Base, AI draft assistance, MCP donors), **but it does not yet deliver a commercial-grade self-service product experience for a business user**.

Specifically, two P0 product experience gaps directly block normal Owner operation:

1. **Authentication UX & Expired-Session Handling (Wave 1 — P0):**
   - `frontend/src/app/LoginPage.tsx` opens `/v1/auth/login` in a new tab (`window.open(..., '_blank', 'noopener')`), forcing the user through a separate tab and then requiring a manual button click (`"Tôi đã đăng nhập — mở workspace"`) to return to the app.
   - `product/src/infra/auth/browser-session.service.ts` hardcodes the post-callback redirect to `${config.origin}/v1/operator` (the legacy technical operator HTML page) rather than returning the user to `/v1/app/` or their originally requested safe route.
   - `product/src/infra/auth/oidc-auth.module.ts` only exempts `/v1/operator`, `/v1/auth/login`, and `/v1/auth/callback` from `SESSION_EXPIRED` rejection, so navigating to `/v1/app/` or `/v1/app/*` with an expired `north_session` cookie returns a raw HTTP `401 SESSION_EXPIRED` JSON response instead of loading the React login shell cleanly.
   - `product/src/infra/auth/browser-session.service.ts` stores sessions in an in-memory `Map` (max 15 min, lost on process restart, single-instance only).
   - No live real IdP (Keycloak/Auth0/Okta/Google Workspace OIDC) is configured in local runtime; local preview launches `product/e2e/oidc/fixture-idp.mjs` (a loopback fixture account selector).

2. **Integration Center & Live External Platform Enablement (Wave 2 & Wave 3 — P0):**
   - `frontend/src/modules/integrations/ProviderCatalog.tsx` is a static hardcoded 7-provider list (`Meta`, `Google Ads`, `TikTok Ads`, `Pancake`, `Zalo OA`, `Zalo cá nhân`, `HubSpot`) with no backend capability registry, no real Connect button, no Connect Wizard, and every provider displaying `"Chưa xác minh kết nối trực tiếp"`.
   - `frontend/src/modules/integrations/IntegrationsPage.tsx` renders technical isolated-environment panels (`SyntheticProviderReadPanel`, `MetaLeadQualificationPanel`, `Đọc API synthetic`, `Browser Companion` with `P3 SEND_UNRESOLVED`) as the primary workspace surface when `sourceIntegration` is enabled.
   - `product/src/api/synthetic-provider-oauth.controller.ts` (`/v1/integration/oauth-fixture/*`) is fixture-only and disabled in `production`. No production provider OAuth app configuration, live resource discovery, or user-facing Connect Wizard exists yet.
   - No live external provider credentials or approved provider apps are provisioned in this environment.

## 2. Defect Classification

| Area | Defect | Severity | Classification |
|---|---|---|---|
| Auth | `GET /v1/app/` with expired `north_session` cookie returns raw `401 SESSION_EXPIRED` JSON instead of loading React login shell | P0 | Engineering (fixing in Wave 1) |
| Auth | React `LoginPage` uses `window.open('/v1/auth/login', '_blank')` + manual `"Tôi đã đăng nhập"` confirmation instead of same-tab redirect with safe `returnTo` | P0 | Engineering (fixing in Wave 1) |
| Auth | `/v1/auth/callback` hardcodes redirect to `/v1/operator` instead of safe `/v1/app/` return path | P0 | Engineering (fixing in Wave 1) |
| Auth | Sessions stored in process-local `Map` (lost on restart, no refresh flow, single-instance) | P0 | Engineering + Architecture decision |
| Auth | Local runtime uses Loopback fixture IdP; no real OIDC IdP configured | P0 | Infrastructure / Owner IdP decision |
| Integration Center | `ProviderCatalog` is static frontend data; no server-authoritative capability registry API | P0 | Engineering (fixing in Wave 2) |
| Integration Center | No user-facing Connect Wizard (select provider -> prerequisites -> authorize -> discover -> select resources -> sync) | P0 | Engineering (Wave 2) |
| External Platform | No live provider apps/credentials provisioned for Meta, Google, TikTok, Pancake, Zalo OA, HubSpot | P0 | Owner / Provider approval blocker |
| Runtime Identity | Product UI / About / Settings does not expose safe build & runtime identity (branch/commit/mode/auth mode) | P1 | Engineering (fixing in Wave 0/1) |
| UX / Perf | Slow-network LCP 4.15–4.90s on Overview/Integrations/Ads (target <= 2.5s) | P1 | Engineering (Wave 6) |
| Commercial / Core | Continuous live-provider data flow into Inbox/CRM/Ads/Sales/Manager not yet verified with real accounts | P0 (L4) | Depends on Wave 2 + Wave 3 live creds |
