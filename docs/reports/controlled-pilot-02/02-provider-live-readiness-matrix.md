# CONTROLLED-PILOT-02 — Provider Live Readiness Matrix (17 Registered Connectors)

**Date:** 2026-12-09  
**Branch:** `candidate/controlled-pilot-02`  
**Portfolio Truth:** `17/17` connectors implemented, composed, and synthetic-verified · **`LIVE_VERIFIED = 0/17`** (strictly truthful — zero live external provider runs have been executed or signed off).  
**Canonical Registry Sources:** [connector-registry.ts](../../../product/src/application/integration/connector-registry.ts) · [connector-registry-ads.ts](../../../product/src/application/integration/connector-registry-ads.ts) · [official-mcp-profiles.ts](../../../product/src/application/integration/official-mcp-profiles.ts)

---

## 1. Ten-Stage Evidence Scale (`CONTROLLED-PILOT-02` §36)

Every registered connector is evaluated independently across 10 progressive evidence stages. Passing Stages 1–5 proves engineering readiness and governed configuration boundaries only; a connector is counted toward `LIVE_VERIFIED` **only** after recording authorized evidence through Stages 6–9 (with Stage 10 confirming sustained recurring operation).

| Stage | Name | Required Evidence |
|---|---|---|
| **S1** | Profile available | Manifest, capabilities, prerequisites, auth strategy, and product destination registered in catalog |
| **S2** | Code implemented | Connector client, normalizer, read-only capability guard, and secret custody wiring implemented |
| **S3** | Composed & wired | Registered in NestJS composition root, sync dispatcher, and executable registry projection |
| **S4** | Synthetic contract verified | Automated unit/integration/E2E tests against loopback synthetic servers, RBAC & redaction negative tests |
| **S5** | Workspace/App config & governance ready | Encrypted custody (`AES-256-GCM`), callback origin governance (read-only deployment-derived callback URLs), setup/revocation guidance, or direct-token/Auto-DCR flow |
| **S6** | Owner scope & credential authorization | Owner-approved dedicated test asset, credentials/app review/risk exception provisioned out of band |
| **S7** | Live auth & resource discovery verified | Real provider OAuth/token handshake + read-only resource discovery recorded in isolated pilot window |
| **S8** | Live read-only sync & destination projection verified | Bounded real sync into Inbox / Ads / CRM / Pre-Lead with zero provider mutation and honest `UNKNOWN` completeness |
| **S9** | Revocation, rollback & redaction verified | Governed credential/connection revocation, provider-side token rotation, and verified URL/log/screenshot redaction |
| **S10** | Recurring operational verification | Multi-cycle scheduled sync stability, token refresh/reauth handling, rate-limit resilience, and health monitoring |

Legend: `PASS` = evidenced in codebase/tests · `READY` = governed config flow ready (needs deployment `PUBLIC_BASE_URL` or direct token) · `SIDECAR` = requires customer-deployed HTTPS sidecar · `EXCEP` = requires signed risk exception + local companion · `DEFER` = deferred optional external CRM interop · `PENDING` = not yet executed (awaits Owner gate & live run).

---

## 2. Full 17-Connector Live Readiness Matrix

| # | Connector ID | Provider | Integration Class & Hosting Truth (§32) | Destination | S1 Profile | S2 Code | S3 Wired | S4 Synth | S5 Config Gov | S6 Owner Auth | S7 Live Auth | S8 Live Sync | S9 Revoke/Redact | S10 Recurring | Live Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `pancake-page-token-api` | Pancake | Official REST API (Page Access Token · no OAuth app) | Inbox | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 2 | `pancake-remote-mcp` | Pancake | **Official Provider-Hosted Remote MCP** (`mcp.pancake.vn` / `mcp-pancake.biz`) | Inbox | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 3 | `pancake-pos-api` | Pancake | Official REST API (Shop API Key · no OAuth app) | CRM Context | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 4 | `pancake-pos-mcp` | Pancake | **Official Provider-Hosted Remote MCP** (`mcp-pos.pancake.biz/mcp`) | CRM Context | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 5 | `meta-ads-oauth` | Meta | Official Graph/Marketing API (Customer-managed OAuth App) | Ads | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 6 | `meta-system-user-token` | Meta | Official Graph API (System User Token · no OAuth app) | Ads | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 7 | `meta-lead-ads-oauth` | Meta | Official Graph API (Leadgen Forms · OAuth / Page Token) | Leads / Pre-Lead | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 8 | `meta-ads-mcp` | Meta | **Official Provider-Hosted Remote MCP** (`mcp.facebook.com/ads`) | Ads | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 9 | `google-ads-oauth` | Google Ads | Official REST API (Customer-managed OAuth App + Developer Token) | Ads | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 10 | `google-ads-mcp` | Google Ads | **Self-Hosted MCP Sidecar** (customer-operated HTTPS sidecar — NOT Google-hosted remote MCP) | Ads | PASS | PASS | PASS | PASS | SIDECAR | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 11 | `google-ads-service-account` | Google Ads | Official REST API (GCP Service Account + Domain-Wide Delegation) | Ads | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 12 | `tiktok-ads-oauth` | TikTok Ads | Official Marketing API (Customer-managed OAuth App) | Ads | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 13 | `tiktok-ads-mcp` | TikTok Ads | **Official Provider-Hosted Remote MCP** (`business-api.tiktok.com/open_mcp/*` · Auto-DCR OAuth 2.1 or Bearer) | Ads | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 14 | `zalo-oa-oauth` | Zalo OA | Official REST API (Customer-managed OAuth 2.0 v4 PKCE / Token) | Inbox | PASS | PASS | PASS | PASS | READY | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 15 | `zalo-personal-companion` | Zalo Personal | **Unofficial Local Companion** (workstation-local · policy-restricted) | Inbox | PASS | PASS | PASS | PASS | EXCEP | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 16 | `hubspot-oauth` | HubSpot | Optional External CRM Interop (OAuth App · **Deferred** per Native CRM doctrine) | CRM Context | PASS | PASS | PASS | PASS | DEFER | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |
| 17 | `hubspot-private-app` | HubSpot | Optional External CRM Interop (Private App Token · **Deferred** per Native CRM doctrine) | CRM Context | PASS | PASS | PASS | PASS | DEFER | PENDING | PENDING | PENDING | PENDING | PENDING | `NOT_LIVE_VERIFIED` |

### Portfolio Rollup Summary

| Metric | Count | Truthful Interpretation |
|---|---|---|
| Total registered connectors | `17` | 4 Pancake + 4 Meta + 3 Google Ads + 2 TikTok + 1 Zalo OA + 1 Zalo Personal + 2 HubSpot |
| Stages S1–S4 complete (engineering + synthetic contract) | `17 / 17` | Full synthetic contract coverage across all 17 connectors |
| Stage S5 ready for ordinary pilot onboarding | `13 / 17` | 13 ready via direct token, workspace OAuth app config, or Auto-DCR (`google-ads-mcp` needs self-hosted sidecar; `zalo-personal-companion` needs risk exception + local companion; 2 HubSpot connectors deferred) |
| Stages S6–S10 (`LIVE_VERIFIED`) | **`0 / 17`** | No live external provider qualification run has been executed or accepted yet |

---

## 3. Truthful MCP Implementation Classification (`CONTROLLED-PILOT-02` §32)

All 5 MCP connectors enforce a triple-gate read-only tool filter (static allowlist + mutating-verb blocklist + tool annotation check) and reject any write/send/mutate tool call. Their hosting models differ materially and are surfaced truthfully in the UI and catalog:

| Connector ID | Hosting Classification | Official Endpoints / Deployment Model | Auth Path |
|---|---|---|---|
| `tiktok-ads-mcp` | **Official Provider-Hosted Remote MCP** | `https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer` & `.../tt-ads-mcp-flat` | OAuth 2.1 + Auto-DCR (no manual app needed) or Bearer token |
| `meta-ads-mcp` | **Official Provider-Hosted Remote MCP** | `https://mcp.facebook.com/ads` | Workspace OAuth App (OAuth 2.1) or System User Bearer token |
| `pancake-remote-mcp` | **Official Provider-Hosted Remote MCP** | `https://mcp.pancake.vn/mcp`, `/sse`, `https://mcp-pancake.biz/mcp` | Pancake Chat MCP Bearer token |
| `pancake-pos-mcp` | **Official Provider-Hosted Remote MCP** | `https://mcp-pos.pancake.biz/mcp` | `X-Api-Key` (default) or Bearer token |
| `google-ads-mcp` | **Self-Hosted MCP Sidecar (NOT Google-hosted)** | Customer-operated HTTPS sidecar endpoint (private/loopback/metadata hosts blocked in live mode via SSRF guard) | Sidecar Bearer token + Google Ads Customer ID (+ optional MCC) |

---

## 4. Recommended Live Qualification Wave Order

1. **Wave 1 (Fastest path to first live-verified connector — zero OAuth app review):**
   - `pancake-page-token-api` (governed runbook ready in [first-live-provider-enablement-pancake.md](../grand-review-2026-12-08/first-live-provider-enablement-pancake.md))
   - `pancake-remote-mcp` & `pancake-pos-api` / `pancake-pos-mcp` (read-only test Page + test Shop)
2. **Wave 2 (Acquisition & Paid Ads):**
   - `tiktok-ads-mcp` (Auto-DCR eliminates manual TikTok App setup)
   - `meta-system-user-token` & `meta-lead-ads-oauth` / `meta-ads-oauth` / `meta-ads-mcp` (requires Owner Meta Business Manager & App Review for OAuth paths)
3. **Wave 3 (Enterprise Search & Messaging):**
   - `google-ads-oauth` (requires Google Cloud OAuth App + Basic/Standard Developer Token) & `zalo-oa-oauth` (requires verified Zalo OA + App Review)
   - `google-ads-mcp` only if an enterprise tenant deploys and operates a hardened HTTPS sidecar
4. **Exception-Only & Deferred:**
   - `zalo-personal-companion`: restricted by platform policy; requires explicit Owner risk exception and workstation Local Companion
   - `hubspot-oauth`, `hubspot-private-app`: hidden from primary Integration Center grid under collapsed *Tương tác & Di trú CRM ngoài (Tùy chọn)* because North Start operates independently as a Native CRM.
