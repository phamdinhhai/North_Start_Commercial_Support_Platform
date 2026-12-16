# EPX Backend Activation, Eligibility Projection & 4-Provider Stage Matrix (`EPX-BACKEND-R1`)

**Branch:** `candidate/strategic-epx-rcx-r1` (baseline `2559ffe337771f00790427d8958f9a4b94f68746`)
**Scope:** `EPX-01`, `EPX-03`, `EPX-04`, `EPX-08`, `EPX-09`, `EPX-10`, `EPX-11`
**Evidence Class:** `Regression-verified` *(unit + loopback protocol-faithful E2E; `LIVE_VERIFIED = 0/17` until live credentials are entered)*

The matrix below records the R1 baseline. R2 verifies a persisted Pancake schedule through the HTTP controller and a loopback REST provider with PostgreSQL credential custody, receipts and local revoke fencing. Exact route classification and schedule admission now run server-side. The remaining ECD-02 work includes multi-page and in-flight fencing, retained-history access, and Sync Health policy parity. [R2 evidence](01-execution-recovery-register.md) · [Current provider methods](06-provider-intelligence-and-currency-register.md)

---

## 1. Root Cause & Fix — Provider Count Mismatch (`12 active` / `1 active` vs `Kết nối của tôi 0`) (`EPX-01`)

### Root Cause
1. In PostgreSQL (`north_start_op`), `source_connection` contained **12 active synthetic Pancake rows** and **1 active synthetic Google Ads row** in workspace `ws-pilot-owner` (and `0` rows in `acceptance-general-9d39aa63`).
2. When `PROVIDER_EXECUTION_MODE=disabled`, `operationalSourceMode()` evaluates to `false` (`session.sourceIntegration = false`), so `IntegrationsPage.tsx` skipped `GET /v1/source-integrations/connections` and rendered `Kết nối của tôi: 0`.
3. Meanwhile, `GET /v1/integrations/catalog` (`IntegrationCatalogService.list`) queried `PgSourceIntegrationStore.listConnections(ctx.workspaceId)` directly and counted **all** `status === 'active'` rows regardless of whether `connection.route` was a synthetic fixture (`pancake-synthetic`, `google-ads-reporting`, `*-synthetic`) or whether `providerExecutionMode` was `'disabled'` / `'live'`, without defensive workspace verification.

### Remediation
- **`IntegrationCatalogService` (`product/src/application/integration/integration-catalog.service.ts`):**
  - Enforces defensive `connection.workspaceId === ctx.workspaceId` verification on every row.
  - Excludes synthetic/fixture routes (`isSyntheticSourceRoute(connection.route)`) from `activeConnectionCount` whenever `providerExecutionMode !== 'synthetic'`.
- **`IntegrationEligibilityService` (`product/src/application/integration/integration-eligibility.service.ts`) & `GET /v1/integrations/eligibility`:**
  - Returns authoritative workspace-scoped counts (`workspaceActiveConnectionCount` vs explicitly separated `workspaceSyntheticConnectionCount`) and a concise `workspaceConnections` list strictly filtered by `ctx.workspaceId`.
  - Explicitly classifies every connection as `authority: 'synthetic_fixture'` (`liveEvidenceClass: 'SYNTHETIC_ONLY'`) vs `authority: 'live_unverified'` (`liveEvidenceClass: 'NOT_LIVE_VERIFIED'`), never mislabeling synthetic fixtures as live-verified connections.

---

## 2. Scoped Read-Only Pilot Activation (`EPX-03`)

### Disabled-Mode Guard Inventory Traced
Every guard checking `PROVIDER_EXECUTION_MODE=disabled` across `product/src/application/integration/**`, `product/src/infra/integration/**`, and `product/src/api/**` was traced and wired cleanly:
- Direct & MCP Connectors: `PancakeTokenConnectorService`, `PancakePosConnectorService`, `PancakeMcpConnectorService`, `MetaAdsOAuthConnectorService`, `MetaSystemUserConnectorService`, `MetaLeadAdsConnectorService`, `GoogleAdsOAuthConnectorService`, `GoogleAdsMcpConnectorService`, `GoogleAdsServiceAccountConnectorService`, `TikTokAdsConnectorService`, `UniversalRemoteMcpService`.
- OAuth Authorization Flow: `OAuthAuthorizationFlowService` (`startScopedAuthorization`, `exchangeAndCreatePendingGrant`, `activateGrant`, `refreshConnectionToken`).
- Sync & Worker Orchestration: `IntegrationSyncService` (with `CompositeConnectorSyncDispatcher.resolveConnectorId`), `RecurringSyncWorkerService`.
- Credential Custody Factory: `createCredentialBroker` (`product/src/infra/integration/credential-broker.factory.ts`) now requires durable PostgreSQL custody + explicit keyring whenever scoped read-only pilot is active.

### Fail-Closed Design (`product/src/application/integration/provider-scoped-activation.ts`)
- **Env var:** `PROVIDER_READ_PILOT_ALLOWLIST_JSON` (default unset/blank = `[]`, **100% disabled / zero egress**).
- **Schema:** `Array<{ workspaceId: string, connectorIds: string[], operations: Array<'read' | 'discover' | 'validate' | 'sync'>, expiresAt?: string }>`.
- **Fail-Closed Guarantees:**
  1. Malformed JSON, non-array, unknown fields, wildcards (`*`), unknown connector IDs, invalid `expiresAt`, or **any** non-read-only operation (`write`, `send`, `mutate`, `delete`, `publish`, `tag`) invalidates the entire allowlist to `[]`.
  2. `evaluateScopedReadPilot` unconditionally rejects any non-read-only operation with `WRITE_OPERATION_FORBIDDEN`.
  3. Forbidden in `deploymentMode === 'test' | 'sandbox'` and when `identityMode === 'oidc-fixture'`.
  4. Strict workspace isolation: enabling `ws-a` + `pancake-page-token-api` NEVER enables `ws-b` or unlisted connectors in the same process.
  5. Enforces ISO-8601 `expiresAt` strictly (`Date.parse(expiresAt) <= now` -> `ALLOWLIST_EXPIRED`).

---

## 3. Authoritative Eligibility Projection (`EPX-04`)

- **Endpoint:** `GET /v1/integrations/eligibility` (`product/src/api/integration-eligibility.controller.ts`)
- **Auth & Caching:** Admin & Manager only (`401` unauthenticated, `403` demo/sales/viewer), workspace strictly derived from session `ctx.workspaceId`, `Cache-Control: no-store`.
- **Non-Secret OAuth Setup Detection:** `PgWorkspaceIntegrationAppConfig.listConfiguredFamilies(workspaceId)` checks `provider_family` row presence without decrypting `ciphertext`, enabling truthful `setup: 'configured' | 'not_configured' | 'not_required'` for both Admin and Manager.
- **Honest Evidence:** Every connector entry reports `liveEvidenceClass: 'NOT_LIVE_VERIFIED'`, `eligibility`, `setup`, `authentication`, `resourceBinding`, `sync`, `dataAvailability`, `workspaceActiveConnectionCount`, `workspaceSyntheticConnectionCount`, and structured `primaryBlocker` (`{ code, owner, titleVi, messageVi, safeCanPrepare, docsAnchor }` or `null`).

---

## 4. 4-Provider Protocol, Redaction & Hosting Truth Matrix (`EPX-08..11`)

### Protocol & Hardening Verification
- **Pancake Chat & POS (`EPX-08`):**
  - Added `redactSensitiveUrlTokens` in `product/src/application/integration/pancake-token-http.ts` and wired it across `PancakeTokenConnectorError`, `PancakePosConnectorError`, `PancakeMcpConnectorError`, `defaultPancakeFetcher`, `defaultPancakePosFetcher`, and `defaultPancakeMcpFetcher`.
  - Redacts `access_token=...`, `page_access_token=...`, `api_key=...`, `token=...`, `secret=...`, `Authorization: Bearer ...`, and `x-api-key: ...` from all transport/connector error messages.
  - Strengthened secret-echo checks in `pancake-token-http.ts` and `pancake-pos-connector.service.ts` to block both raw and `encodeURIComponent`-encoded tokens.
- **Meta Ads (`EPX-09`):**
  - Verified Marketing API `v22.0` defaults, `fb_exchange_token` long-lived token exchange/refresh, read-only `ads_read` / Leadgen `leads_retrieval` + `pages_read_engagement` (explicitly excluding `pages_messaging`), and Meta Official Remote MCP (`https://mcp.facebook.com/ads`, 14 read-only tools, `client_conversation_id` + `scheduled_task_run`, Triple-Gate filter).
- **TikTok Ads (`EPX-10`):**
  - Verified Marketing API `v1.3` (`app_id`, `auth_code`, `40100` rate-limit handling, `metrics.campaign_name`, ≤30-day date chunking).
  - Verified Official Remote MCP (`https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer` & `tt-ads-mcp-flat`, 16 read-only tools) truthfully separates **Auto-DCR OAuth 2.1 (RFC 7591)** (`source: 'dcr_automatic'`, requires trusted callback base) from **Direct Bearer Token** (`scope: mcp:tt4b`, `supportsDirectToken: true`, no OAuth app or DCR required).
- **Google Ads (`EPX-11`):**
  - Removed fabricated Google-hosted `https://mcp.googleads.googleapis.com/mcp` endpoint from `connector-registry-ads.ts`, `official-mcp-profiles.ts`, and `google-ads-mcp-connector.service.ts`.
  - `google-ads-mcp` now truthfully advertises `executionMechanisms: ['local-mcp']` (operator-hosted self-hosted HTTPS MCP sidecar), `canonicalEndpoints: []`, `allowedOrigins: Set()` (empty), and explicitly rejects `mcp.googleads.googleapis.com` / `*.googleapis.com` as well as private/metadata IPs (`169.254.169.254`, RFC1918, loopback in live mode).

### Per-Provider S1–S5 Stage Matrix

| Provider | Connector IDs | Hosting Truth | S1: Eligibility & Setup | S2: Auth & Custody | S3: Resource Discovery | S4: Bounded Read-Only Sync | S5: Destination Readback & Live Evidence |
|---|---|---|---|---|---|---|---|
| **Pancake** (`EPX-08`) | `pancake-page-token-api`, `pancake-remote-mcp`, `pancake-pos-api`, `pancake-pos-mcp` | Provider REST API (`pages.fm`, `pos.pages.fm`) & Provider-hosted Remote MCP (`mcp.pancake.vn`, `mcp-pancake.biz`, `mcp-pos.pancake.biz`) | `setup: not_required`; gated by `PROVIDER_EXECUTION_MODE` or `PROVIDER_READ_PILOT_ALLOWLIST_JSON` | AES-256-GCM custody; query token URL redaction enforced (`access_token`, `page_access_token`, `api_key`); zero raw token echo | Page discovery (`/api/v1/pages`, MCP `list_pages`), POS shop discovery (`pos_shop`/`list_shops`), Triple-Gate MCP filter | Conversations (`/conversations` + thread messages), POS incremental `updateStatus=updated_at` + Unix seconds + `error_code: 105` | Inbox (`source_receipt` + `commercial_envelope`) & `pos_order_observation` (`verified_revenue_mutated=false`); `NOT_LIVE_VERIFIED` |
| **Meta Ads / Lead Ads** (`EPX-09`) | `meta-ads-oauth`, `meta-system-user-token`, `meta-lead-ads-oauth`, `meta-ads-mcp` | Provider Graph/Marketing API (`graph.facebook.com/v22.0`) & Provider-hosted Remote MCP (`mcp.facebook.com/ads`) | OAuth apps via Workspace OAuth Config (`configured`/`not_configured`); System User = `not_required`; scoped pilot supported | OAuth 2.0 + `fb_exchange_token` upgrade; PKCE/RFC 8707 for MCP; AES-256-GCM custody | Ad accounts (`meta_ad_accounts`), Pages & Leadgen Forms (`meta_pages_and_lead_forms`), MCP `ads_get_ad_accounts` | Campaign insights/discovery, Leadgen form pagination (`leads_retrieval` only, no `pages_messaging`), MCP 14 read-only tools | Ads reporting bridge (`attributionState=UNKNOWN`) & Lead pre-review; `NOT_LIVE_VERIFIED` |
| **TikTok Ads** (`EPX-10`) | `tiktok-ads-oauth`, `tiktok-ads-mcp` | Provider Marketing API (`business-api.tiktok.com`) & Provider-hosted Remote MCP (`tt-ads-mcp-layer`, `tt-ads-mcp-flat`) | `tiktok-ads-oauth` requires Workspace/Deployment OAuth App; `tiktok-ads-mcp` truthfully separates Auto-DCR OAuth 2.1 vs Direct Bearer (`not_required`) | OAuth (`app_id`/`auth_code`, portal permissions) or Auto-DCR RFC 7591 / Bearer (`mcp:tt4b`); AES-256-GCM custody | Advertiser discovery (`tiktok_advertisers`), MCP `auth_advertiser_get` | Integrated reporting (`metrics.campaign_name`, ≤30d chunks, `40100` rate-limit classification), MCP 16 read-only tools | Ads reporting bridge (`attributionState=UNKNOWN`, `adMutationsAttempted=0`); `NOT_LIVE_VERIFIED` |
| **Google Ads** (`EPX-11`) | `google-ads-oauth`, `google-ads-service-account`, `google-ads-mcp` | Provider REST API (`googleads.googleapis.com`) & **Operator-hosted Self-Hosted MCP Sidecar only** (no Google-hosted remote MCP; `mcp.googleads.googleapis.com` explicitly rejected) | `google-ads-oauth` requires Workspace/Deployment OAuth App + Developer Token; SA & Sidecar MCP = `not_required` (sidecar HTTPS URL required at connect) | OAuth 2.0 PKCE + refresh token, GCP Service Account JWT PEM (AES-256-GCM), or Sidecar Bearer Token | Accessible customers / MCC discovery (`google_ads_accessible_customers`), Sidecar `customers_list_accessible_customers` | GAQL `BETWEEN` finite windows (`v21`), FastMCP `search_search` structured schema, 9 read-only tools | Ads reporting bridge (`attributionState=UNKNOWN`, `adMutationsAttempted=0`); `NOT_LIVE_VERIFIED` |

---

## 5. Residual Risks & Operational Boundaries

1. **Live Verification Remains `0/17` (`NOT_LIVE_VERIFIED`):** All tests ran against unit doubles and loopback protocol-faithful servers; live end-to-end verification awaits Owner-supplied pilot credentials and an operator-configured `PROVIDER_READ_PILOT_ALLOWLIST_JSON` entry.
2. **Source-Integration Connection Guard Interaction:** When `PROVIDER_EXECUTION_MODE=disabled`, `SourceIntegrationService` (`SOURCE_OPERATIONAL_MODE=false`) still gates `/v1/source-integrations/*` endpoints unless live/operational mode is enabled. Enabling a scoped read-only pilot in production/local runtime for full connect+persist flows requires verifying `SourceIntegrationService` operational admission (outside this lane's owned files: `product/src/application/source-integration/**` / `product/src/api/source-integration.controller.ts`), whereas `GET /v1/integrations/eligibility` and `discoverPages` / `discover` work immediately without `SOURCE_OPERATIONAL_MODE`.
3. **Post-Exchange OAuth Grant Store:** Pre-exchange PKCE OAuth state is PG-backed (`oauth_mcp_pending_state`), while post-exchange pending grants remain process-local single-instance memory (existing known boundary).
