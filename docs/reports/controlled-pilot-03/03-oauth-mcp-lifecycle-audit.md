# CONTROLLED-PILOT-03 — OAuth, Remote MCP & Process-Restart Durability Audit

**Program:** CONTROLLED-PILOT-03 (§19, §20, §22, §43)
**Audit Date:** 2026-12-10
**Scope:** Source-verified audit of Strategic OAuth 2.0/PKCE flows, Universal Remote MCP OAuth/DCR flows, workspace callback origin governance, hosting truth for all 5 MCP connectors, and PostgreSQL process-restart HTTP loopback synchronization verification.

---

## 1. Honest Verdict on Restart Durability (§20)

> **Explicit §20 Boundary:** North Start does **NOT** claim complete end-to-end process-restart durability across the entire interactive OAuth/MCP onboarding window. Pre-exchange PKCE/CSRF authorization state and post-activation credentials/app configs are **durable in PostgreSQL**, whereas post-exchange pending grants awaiting resource selection remain **process-local (`process_local_single_instance`)**.

| Lifecycle Stage | Component / Store | Backing Storage | Restart Durable? | Multi-Instance Safe? | Exact Code Evidence |
|---|---|---|---|---|---|
| **Workspace OAuth App Config** (`clientId`, `clientSecret`, `developerToken`, `redirectBaseUrl`) | `PgWorkspaceIntegrationAppConfig` | PostgreSQL `workspace_integration_app_config` (AES-256-GCM keyring, AAD `['app', workspaceId, family]`) | **YES** (survives restart & keyring rotation `k1 → k2`) | **YES** (`FOR NO KEY UPDATE` workspace row lock) | `product/migrations/054_workspace_integration_app_config.up.sql`, `product/src/infra/integration/pg-workspace-integration-app-config.ts`, `pg-workspace-integration-app-config.integration.spec.ts` |
| **Pre-Exchange OAuth Authorization State** (Strategic OAuth `state`, PKCE `codeVerifier`, bound config) | `OAuthAuthorizationState` | PostgreSQL `oauth_mcp_pending_state` when `WORKSPACE_OAUTH_CONFIG_STORE` wired (`postgres_single_use`); falls back to in-memory `Map` in memory mode (`process_local_single_instance`) | **YES** (PG mode; atomic single-use `FOR UPDATE` + `ciphertext = NULL` on consume) | **YES** (PG mode; verified concurrent replay race in `pg-workspace-integration-app-config.integration.spec.ts`) | `product/src/application/integration/oauth-authorization-state.ts`, `product/src/infra/integration/pg-workspace-integration-app-config.ts` |
| **Pre-Exchange MCP OAuth State** (`state`, PKCE `codeVerifier`, DCR client config, `endpointUrl`, `tokenUrl`) | `McpOAuthStateManager` | PostgreSQL `oauth_mcp_pending_state` when `WORKSPACE_OAUTH_CONFIG_STORE` wired; in-memory `localStates` (cap 500) + `consumedStates` (cap 2000) otherwise | **YES** (PG mode) / **NO** (memory mode) | **YES** (PG mode) / **NO** (memory mode) | `product/src/application/integration/universal-remote-mcp-oauth.ts` |
| **Post-Exchange Pending Strategic OAuth Grant** (exchanged tokens awaiting resource selection & activation) | `PendingOAuthGrantStore` | **Process-local** `Map<string, PendingOAuthGrantRecord>`, sealed in RAM with ephemeral per-process `randomBytes(32)` AES-256-GCM key (15m TTL, max 250 grants) | **NO** — lost on API process restart; admin must restart OAuth consent | **NO** — requires sticky routing to the callback-handling process until `/activate` | `product/src/application/integration/oauth-grant-lifecycle.ts` (`durability = 'process_local_single_instance'`), honestly disclosed as `stateStoreDurability` in `oauth-authorization-flow.ts` |
| **Post-Exchange Pending MCP OAuth Grant** (exchanged MCP token & discovered resources awaiting activation) | `PendingMcpGrantStore` (bridged via `buildMcpOAuthGrantBridge`) | **Process-local** `Map<string, PendingMcpGrantRecord>`, sealed in RAM with ephemeral per-process `randomBytes(32)` AES-256-GCM key (15m TTL, max 250 grants) | **NO** — lost on API process restart; admin must restart MCP OAuth consent | **NO** — requires sticky routing until `/activate` | `product/src/application/integration/universal-remote-mcp-helpers.ts`, `universal-remote-mcp.service.ts`, `universal-remote-mcp-oauth.ts` |
| **Activated Connection & Encrypted Credential Bundle** (OAuth tokens, refresh tokens, developer token, MCP bearer/API keys) | `PgSourceIntegrationStore` + `PgCredentialBroker` | PostgreSQL `source_connection` + `connector_credential` (AES-256-GCM keyring) | **YES** | **YES** (optimistic `credentialVersion` rotation on token refresh) | `product/src/application/integration/oauth-authorization-flow.ts`, `universal-remote-mcp.service.ts`, `pg-runtime-restart-sync.integration.spec.ts` |
| **Concurrent Token Refresh Deduplication** | `OAuthAuthorizationFlowService.inflightRefreshes` | Process-local `Map<string, Promise<...>>` | N/A (ephemeral flight coalescing) | Process-local coalescing; DB integrity guarded by `broker.rotate(..., expectedVersion)` | `product/src/application/integration/oauth-authorization-flow.ts` |

### Key Composition & Security Findings

1. **PG Store Gating (`ConnectorsModule`):** `WORKSPACE_OAUTH_CONFIG_STORE` is instantiated with `PgWorkspaceIntegrationAppConfig` **only** when `resolvePilotStoreMode() === 'postgres' && hasExplicitCustodyKeyEnv(process.env)` (`product/src/scripts/connectors.module.ts`). When absent, `WorkspaceIntegrationAppConfigController` fails closed with `503 OAUTH_CUSTODY_UNAVAILABLE`.
2. **Dual Durability Disclosure:** `OAuthAuthorizationFlowService` explicitly separates `authorizationStateDurability` (`'postgres_single_use'` vs `'process_local_single_instance'`) from `stateStoreDurability` (`'process_local_single_instance'`), preventing any overclaim about post-exchange pending grant survival across restarts.
3. **Callback Origin Governance (§19):** Updated `resolveTrustedCallbackOrigin` (`oauth-provider-descriptors.ts`) and `resolveWorkspaceCallbackOrigin` (`workspace-integration-app-config.ts`):
   - Explicit valid `PUBLIC_BASE_URL` → always authoritative (`callbackOriginSource: 'deployment_public_base'`); any conflicting user-supplied `redirectBaseUrl` is rejected with `400 INPUT_INVALID`.
   - Explicit invalid `PUBLIC_BASE_URL` → fails closed (`unconfigured`) with zero fallback to loopback.
   - Unset `PUBLIC_BASE_URL` in `local` / `development` / `dev` → derives `http://127.0.0.1:${PORT}` (validating `PORT` integer `1..65535`, default `3000`) with `callbackOriginSource: 'local_development_loopback'`.
   - Unset `PUBLIC_BASE_URL` in `staging` / `production` / `pilot` / `sandbox` → strictly fails closed (`redirectBaseUrl: null`, `callbackOriginSource: 'unconfigured'`), rejecting even loopback overrides.
   - `GET /v1/integrations/app-configs` and `GET /v1/integrations/app-configs/:providerFamily` expose `callbackOriginSource` alongside read-only `callbackUrls` and masked `clientIdPreview` (write-only secrets never returned).
4. **Remaining Gap for Future Multi-Replica HA (Post-CP-03):** To achieve full restart & multi-instance durability across the post-exchange grant window, `PendingOAuthGrantStore` and `PendingMcpGrantStore` would need a PostgreSQL-backed single-use `oauth_mcp_pending_grant` table sealed with the deployment custody keyring. Until implemented, CP-03 operators MUST treat pending grant activation as single-instance session-local.

---

## 2. Hosting & Security Classification for All 5 Official MCP Connectors (§22)

Source of truth: `OFFICIAL_MCP_PROFILES` in `product/src/application/integration/official-mcp-profiles.ts` and `UniversalRemoteMcpService` in `product/src/application/integration/universal-remote-mcp.service.ts`.

| Connector ID | Hosting Classification | Canonical Live Endpoint(s) | `allowSelfHostedHttps` | Auth Modes Supported | Auth Header Mode(s) | Static Read-Only Tools | Protocol / SSRF Specifics |
|---|---|---|---|---|---|---|---|
| **`tiktok-ads-mcp`** | **Provider-Hosted Official Remote MCP** | `https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer`, `https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat` | `false` (exact canonical URL match enforced in live mode) | OAuth 2.1 + PKCE + **Automatic RFC 7591 DCR** (`mcp:tt4b`), Workspace/Deployment OAuth App, or Direct Bearer Token | `authorization-bearer` | **16** (`auth_advertiser_get`, `report_integrated_get`, etc.) | Exact path pinning (`profile.canonicalEndpoints.includes(normalized)`); RFC 8707 `resource` parameter sent in authorize & token exchange |
| **`meta-ads-mcp`** | **Provider-Hosted Official Remote MCP** | `https://mcp.facebook.com/ads` | `false` (`https://mcp.facebook.com` origin-pinned) | OAuth 2.1 + PKCE (`ads_mcp_management,ads_read`; **no DCR** — requires Workspace or Deployment Meta App) or Direct System User Bearer Token | `authorization-bearer` | **14** (`ads_get_ad_accounts`, `ads_insights_*`, etc.) | Requires 20-char alphanumeric `client_conversation_id` + `scheduled_task_run: true` on discovery calls; Meta Graph API token endpoint origin-pinned to `https://graph.facebook.com` |
| **`pancake-remote-mcp`** | **Provider-Hosted Official Remote MCP** | `https://mcp.pancake.vn`, `https://mcp-pancake.biz/mcp` | `false` (`mcp.pancake.vn`, `mcp-pancake.biz`, `pages.fm`, `pos.pages.fm`) | **Direct Token only** (`supportsOAuth: false`, `supportsDcr: false`) | `authorization-bearer` | **4** (`list_conversations`, `get_conversations`, `list_pages`, `get_messages`) | Origin-pinned allowlist; Streamable HTTP JSON-RPC `2025-06-18` (JSON + SSE) |
| **`pancake-pos-mcp`** | **Provider-Hosted Official Remote MCP** | `https://mcp-pos.pancake.biz/mcp` | `false` (`mcp-pos.pancake.biz`, `pos.pages.fm`) | **Direct Token / API Key only** (`supportsOAuth: false`, `supportsDcr: false`) | `x-api-key` (default), `authorization-bearer` | **8** (`pos_shop`, `list_shops`, `pos_order`, `list_orders`, `pos_product`, `list_products`, `pos_customer`, `list_customers`) | POS observations only — never auto-credited as verified revenue |
| **`google-ads-mcp`** | **Self-Hosted Official MCP Sidecar** (operator-deployed) | Operator HTTPS sidecar URL (canonical fallback `https://mcp.googleads.googleapis.com/mcp`) | **`true`** (SSRF-filtered via `isForbiddenSelfHostedMcpHost`) | **Direct Bearer Token only** on Universal MCP (`supportsOAuth: false`, `supportsDcr: false`) | `authorization-bearer` | **6** (`customers_list_accessible_customers`, `list_accessible_customers`, `search_search`, `search`, `metadata_get_resource_metadata`, `get_resource_metadata`) | Rejects loopback (`127.0.0.0/8`, `::1`, `localhost`), RFC1918 (`10/8`, `172.16/12`, `192.168/16`), CGNAT (`100.64/10`), link-local / cloud metadata (`169.254.169.254`), RFC4193 IPv6 (`fc/fd/fe80`), and `.local`/`.internal`/`.invalid` hosts; FastMCP structured `search_search` schema verified |

### Shared Read-Only & Secret-Protection Controls Across All 5 MCP Connectors

- **Triple-Gate Tool Filter (`filterAllowedReadOnlyMcpTools`):** Every discovered tool must (1) appear in the connector's static `allowedReadOnlyTools` set, (2) not match `MUTATING_MCP_TOOL_VERB_RE` (`create|update|delete|remove|mutate|write|send|publish|pause|resume|set_|add_|edit_|tag_`), (3) not carry `annotations.destructiveHint === true` or `annotations.readOnlyHint === false`, and (4) have a unique tool name (duplicates rejected).
- **Secret-Echo Rejection:** Both `invokeMcp` and `exchangeMcpOAuthCode` reject any provider response payload containing the caller's raw bearer token or `clientSecret` (`502`).
- **Execution Mode Boundary:** Loopback `http://127.0.0.1|localhost` MCP endpoints are permitted **exclusively** when `executionMode === 'synthetic'`; live mode strictly requires `https:`.
- **Live Verification Honesty:** All 5 MCP connectors are `composed` and `syntheticVerified: true` (including real loopback Streamable HTTP E2E in `universal-remote-mcp.spec.ts`), while `liveVerified: false` (`LIVE_VERIFIED = 0/17` until live credentials and Owner authorization are granted).

---

## 3. Process-Restart HTTP Loopback Sync Verification Coverage (§43)

Source of truth:
- `product/src/infra/sync/pg-runtime-restart-sync.integration.spec.ts`
- `product/scripts/runtime-restart-sync-fixture.cjs`

### What Is Verified End-to-End Across Separate OS Processes

1. **Isolated PostgreSQL & Zero-Plaintext Guardrails:**
   - Gated on `process.env.TEST_DATABASE_URL` (skipped when unset; refuses execution if `DATABASE_URL` is set or target DB is not local `north_start_ci*` / `qa_pancake_restart_*`).
   - Seals a fabricated Pancake token in PG16 `connector_credential` via `PgCredentialBroker` (`aes-256-gcm-v1`, `key_id: 'restart-k1'`), asserting ciphertext length `> 28` bytes and zero raw token bytes in DB.
   - Explicitly strips `PANCAKE_RESTART_FIXTURE_TOKEN` from child worker env (`assert.ok(!process.env.PANCAKE_RESTART_FIXTURE_TOKEN)`), forcing each child process to decrypt credentials from PG16 custody at runtime.
2. **Child Process 1 (`commit-and-exit`, abrupt exit code `73`):**
   - Connects over real loopback HTTP (`http://127.0.0.1:<ephemeral>`) to `/api/public_api/v1/pages/<pageId>/conversations/<conversationId>/messages`.
   - Fetches page 1 (`cursor: null`, returns `fixture-message-1` + `next_cursor: 'fixture-page-two'`), persists durable PG16 checkpoint (`cursorVersion: 1`, `pageCount: 1`, `completed: false`) and `source_receipt` (`fixture-message-1`), then terminates abruptly via `process.exit(73)`.
3. **Child Process 2 (`resume`, verified distinct OS PID `restarted.pid !== initial.pid`):**
   - Boots a fresh Node.js worker process, decrypts credentials from PG16, loads the persisted checkpoint from `sync_stream`, and issues the real HTTP loopback request with `next_cursor=fixture-page-two`.
   - Receives overlapping page 2 (`[fixture-message-1, fixture-message-2]`, `next_cursor: null`), deduplicates `fixture-message-1`, admits `fixture-message-2`, and marks stream `completed: true` (`cursor: null`, `cursorVersion: 2`, `pageCount: 2`).
4. **Child Process 3 (`replay`):**
   - Boots a third process against the completed stream and asserts **zero** additional HTTP requests (`requests.length === 2`).
5. **Ledger, Destination Tables, Product Readback & Secret-Leak Assertions:**
   - `sync_page_commit` ledger records exact overlap dedup: `[{ version: 1, accepted_count: 1, duplicate_count: 0 }, { version: 2, accepted_count: 1, duplicate_count: 1 }]`.
   - Durable destination counts match: 2 `source_receipt` rows (both `completeness: 'UNKNOWN'`), 2 `commercial_envelope` rows, 2 `lead` rows.
   - `PgSourceIntegrationStore` Product readback (`listConnections`, `conversationPage`, `evidence`) verifies `receiptCount: 2`, `quarantineCount: 0`, `completeness: 'UNKNOWN'`, `verification: 'UNVERIFIED'`, `associatedLeads.length === 2`, and zero secret token occurrences in `evidence` or `audit_record`.

### Honest Scope Boundary of §43 Coverage

- **Covered:** Real multi-process OS crash/restart + PG16 AES-256-GCM custody + real loopback HTTP pagination + checkpoint resume + overlap dedup + Product readback (Pancake synthetic HTTP fixture in `TEST_DATABASE_URL` PostgreSQL CI job).
- **Not Covered (Honest Disclosure):** Does **not** exercise live external vendor APIs (`LIVE_VERIFIED = 0/17`), and does **not** claim restart durability for post-exchange in-memory OAuth/MCP pending grants (covered honestly in §1 above).
