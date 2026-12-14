# 05 — EPX, ECDOE & External Provider Technical Audit

- **Audit SHA:** `b151f0b2af18b2d22e35d41917aeedffc1f1e1c0`
- **Truthful Denominator:** **`7` Platform Families · `17` Registered Connector Methods · `1` Near-G3 Emulator-Complete (Pancake REST) · `0/17` G4 Live-Verified · `0/17` G5 Operationally Verified**

---

## 1. Durable OAuth Grant Custody Audit (D1–D4 — `570fe0f` / Migration `060`) — **P0 FAILED**

| Phase | Target Capability | Actual State at `b151f0b2` | Confirmed Code Defects (`GR02-D-01` / `GR02-H-01`) |
|---|---|---|---|
| **D1 — PostgreSQL Custody Store** | Encrypted durable grant table + PG store | **UNWIRED & CRASHES PG16** | `product/src/infra/integration/pg-exchanged-oauth-grant.store.ts` has **`0` DI providers, `0` callers, `0` tests**. (1) `create()` (L16–19) omits `status`, while `060_oauth_exchanged_grant_custody.up.sql:11` has `status TEXT NOT NULL` with NO `DEFAULT` → **guaranteed `23502 not_null_violation`**. (2) `cancel()` (L45) executes `SET status='cancelled', ciphertext=NULL`, while `060:9` has `ciphertext BYTEA NOT NULL` → **guaranteed `23502 not_null_violation`**. (3) `updateDiscovery()` (L32–35, L46) reads outside `tx` (no `FOR UPDATE`) and overwrites `ciphertext` without updating `key_id` → undecryptable row post-key-rotation. (4) `finalize()` leaves raw `ciphertext` unzeroized. (5) `public()` leaks internal `claimToken`. (6) `060` omits `REFERENCES workspace(id)` and is absent from `RESTORE_TABLES`. |
| **D2 — OAuth Flow DI Wiring** | Replace process-local `PendingOAuthGrantStore` | **0% — RAM Map still active** | `ConnectorsModule` and `OAuthAuthorizationFlowService` still instantiate in-memory `PendingOAuthGrantStore`. Process restart invalidates every in-flight grant. |
| **D3 — MCP Pending Grant & Activation Lock** | Replace `PendingMcpGrantStore` + atomic activation lock | **0% — RAM Map & Race Condition** | `UniversalRemoteMcpService.activatePendingGrant()` (`L257–277`) has **NO activation lock** — concurrent calls create duplicate connections and duplicate credentials. |
| **D4 — Restart / Multi-Instance Proof** | PG restart + concurrency + key-rotation acceptance | **0% — Not Implemented** | Cannot claim restart durability or multi-instance OAuth until D1–D3 are wired and PG-tested. |

---

## 2. Priority 4 Providers + Secondary Connectors (S1–S10 Readiness Matrix)

Stage key: `S1` Catalog/Eligibility · `S2` Auth/Consent · `S3` Custody · `S4` Resource Discovery/Selection · `S5` Emulator Sync & Destination Readback (`G3`) · `S6–S9` Authorized Live (`G4`) · `S10` Recurring Live (`G5`).

| Provider Family | Registered Method(s) | S1–S3 | S4–S5 (`G3`) | S6–S10 (`G4/G5`) | Confirmed Technical Findings at `b151f0b2` |
|---|---|---|---|---|---|
| **Pancake Chat** | `pancake-page-token-api` (REST), `pancake-remote-mcp` | Partial | **Partial (P0/P1 bugs)** | `0` (Gated `OD-04`) | **P0 `GR02-E-02`:** `source-integration.service.ts:188–222` retained-history fallback sets `scope = ['pancake-page-token-api', 'pancake-remote-mcp']` whenever `enabled === false && hasRetainedPancakeInbox`, bypassing `!ctx.isDemo`, `identityMode`, and `PILOT_SYNTHETIC_ONLY`; `pg-source-integration.store.ts:229–239` does not join `connector_credential`. **P1 `GR02-E-03`:** targeted pilot bounds (`conversationId`, `maxMessages`) are caller-supplied (not allowlist-bound), ignored by `PancakeTokenSyncHandler:55`, and `pancake-token-http.ts:286,388,407` sends `current_count=maxMessages` (Pancake API `current_count` is a pagination offset starting at `0`, NOT a limit!). |
| **Meta Ads** | `meta-ads-mcp`, `meta-ads-oauth`, `meta-system-user-token`, `meta-lead-ads-oauth` | Partial | **MCP PG OK / OAuth Broken** | `0` (Gated `OD-04`) | Meta MCP PG fixture readback/replay/revision/revoke passes. **P1 `GR02-E-04`:** `OAuthAuthorizationFlowService` (`L268–289,377`) never calls `bindReportingAccount()` on `activateGrant()` or `refreshConnectionToken()` → `meta-ads-oauth` fails PG sync with `CREDENTIAL_FENCE_CONFLICT`. **P1 `GR02-E-05`:** `meta-lead-ads-oauth` stores `oauth2-bundle` (`accessToken`) while `MetaLeadAdsSyncHandler` matches only `'page-access-token'` (`pageAccessToken`). **P2 `GR02-D-02`:** `meta-system-user-token` lacks `withCheckpointLease`/`readIncrementalWindow`. Native Marketing API still on `v22.0` (upgrade track to `v25`). |
| **TikTok Ads** | `tiktok-ads-mcp`, `tiktok-ads-oauth` | Partial | **BROKEN P0** | `0` (Gated `OD-04`) | **P0 `GR02-E-01` / `GR02-H-02`:** `product/src/application/integration/tiktok-ads-mcp-report.ts:6,38` (`4451c6c`, R4.1) requires synthetic tool `'read_tiktok_campaign_report'`, which is **ABSENT** from `TIKTOK_ADS_MCP_READ_ONLY_TOOLS` (`official-mcp-profiles.ts:67–72`, official tool is `'report_integrated_get'`) → guaranteed `501 REPORTING_NOT_SUPPORTED` / `403 TOOL_NOT_ALLOWED`. Also requires `resource.metadata.currency` & `timezoneName` (L39–41) which `normalizeDiscoveredMcpResources('tiktok-ads-mcp')` (`universal-remote-mcp-helpers.ts:253`) never populates (`metadata: {}`) → guaranteed `502`. `payloadOf()` ignores `content[0].text` JSON (`extractMcpResultPayload`), ignores `isError: true`, uses `cursor`/`next_cursor` instead of TikTok `page`/`data.page_info.total_page`, off-by-one `pages: 0`, rejects `"YYYY-MM-DD 00:00:00"` `stat_time_day`. **P1 `GR02-E-04`:** `tiktok-ads-oauth` missing `bindReportingAccount()`. |
| **Google Ads** | `google-ads-mcp` (operator sidecar), `google-ads-oauth`, `google-ads-service-account` | Partial | **Incomplete P1** | `0` (Gated `OD-04`) | **P1 `GR02-E-06`:** `google-ads-oauth-connector.service.ts:325–329` silently drops `developerToken` even when provided. **P1 `GR02-E-07`:** `google-ads-service-account-connector.service.ts:168,290` fails closed requiring `developerToken`, yet UI manifest (`connector-registry-ads.ts:311–317`) omits the field; **`google-ads-mcp` has zero sidecar Dockerfile/compose/supervisor artifact**. **P2 `GR02-D-02`:** `google-ads-mcp` & `google-ads-service-account` omit `withCheckpointLease`/`readIncrementalWindow`; `google-ads-mcp:204` drops `loginCustomerId` on rotate. |
| **Pancake POS** | `pancake-pos-api` | Fixture OK | Fixture OK | `0` | Receipt & order observation persistence verified on PG; separated from verified revenue (`I-10`); POS context restricted to managers (`f9c07b7`). |
| **Zalo** | `zalo-oa-oauth`, `zalo-personal-companion` | Partial | Partial | `0` | **P2 `GR02-D-03`:** `parseScopedReadPilotAllowlist:132` permits `zalo-personal-companion` despite high-risk classification requiring separate explicit decision. |
| **External CRM (HubSpot / Pancake CRM / etc.)** | `hubspot-crm-oauth` (+ remaining catalog profiles) | **DEFERRED** | **DEFERRED** | `0` (`DEFERRED`) | Explicitly preserved in code/ADR-013 and classified `DEFERRED` under Native CRM First doctrine; never required for Native CRM acceptance. |

---

## 3. Shared ECDOE Infrastructure & UI Seam Defects

1. **`ConnectWizard.tsx:279` (`GR02-D-03` [P2]):** Collects `syncWindowDays` in UI state but never sends it in the initial sync POST payload.
2. **`IntegrationEligibilityService:470` (`GR02-D-03` [P2]):** Ignores workspace-configured `app.redirectBaseUrl` when projecting OAuth readiness.
3. **`IntegrationSyncService:250` (`GR02-D-02` [P2]):** Omits `expectedConnectorId` verification during sync dispatch.
4. **Checkpoint Durability Gap (`GR02-D-02` [P2]):** `meta-system-user-token`, `google-ads-mcp`, and `google-ads-service-account` bypass `withCheckpointLease` / `readIncrementalWindow`, reopening `GR05-F04` for those 3 methods.
5. **Phase E Immediate Remediation Scope (Batch 1):** Fixes `GR02-D-01/H-01` (D1 PG schema + store + real PG integration test), `GR02-E-01/H-02` (TikTok MCP official `report_integrated_get` + metadata + pagination + real allowlist test), and `GR02-E-02` (Pancake retained-history strict demo/identity/synthetic/credential gate). Remaining items (`D2–D4` wiring, `GR02-E-03..07`, `GR02-D-02..03`) are scheduled in Batch 2.
