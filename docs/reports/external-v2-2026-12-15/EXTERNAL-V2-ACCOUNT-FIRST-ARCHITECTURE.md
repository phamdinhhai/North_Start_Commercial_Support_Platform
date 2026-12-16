# External Platform V2 — Account-First Architecture Specification

**Date:** 2026-12-15 ICT
**Migration Version:** `069_external_v2_account_first_connections` (additive, zero destructive DDL)

## 1. Core Architectural Shift

External Platform V2 transitions North Start from **resource-first manual setup** (1 login / manual ID per connection) to a two-tier **Account-First Multi-Resource** hierarchy:

```
External Parent Account (1 authentication / OAuth grant / Account Token)
  ├── Discovered Resources Inventory (auto-discovered, paginated, refreshed on demand)
  └── Active Resource Bindings (1..N selected Ad Accounts / Pages / Customers)
        └── SourceConnection + Encrypted Credential Custody + Sync Schedule + Data Readback
```

## 2. Additive Schema (`069_external_v2_account_first_connections`)

1. **`integration_parent_account`**
   - Scoped by `workspace_id` (tenant isolation I-09).
   - Tracks `provider_family`, `connector_id`, `auth_strategy`, `external_principal_id`, `principal_label`, `execution_mode`.
   - Enforces the 10-state lifecycle check constraint (§8):
     `AUTHENTICATING | AUTHENTICATED | DISCOVERY_PENDING | DISCOVERY_FAILED_RETRYABLE | RESOURCE_SELECTION_REQUIRED | ACTIVE | DEGRADED | REFRESH_REQUIRED | REAUTHORIZATION_REQUIRED | REVOKED`.
   - Records `discovered_count`, `selected_count`, `last_discovered_at`, `last_synced_at`, `last_error_code`.
2. **`integration_discovered_resource`**
   - Unique per `(parent_account_id, resource_id)`.
   - Persists `resource_type`, `display_name`, `parent_resource_id` (e.g. MCC / Business Manager), `currency`, `timezone_name`, `eligibility_status`, `capability_summary_json`, `raw_metadata_json`.
3. **`integration_resource_binding`**
   - Links `parent_account_id` + `source_connection_id` + `resource_id`.
   - Stores `selected_datasets_json`, `sync_window_days` (1..90), `status` (`active | paused | revoked | error`).

## 3. Decoupled Lifecycle: Durable Auth BEFORE Discovery (§8)

```
OAuth Callback -> Exchange Code -> Persist Encrypted Durable Grant (AUTHENTICATED)
                                           |
                                           v
                                  Execute Discovery
                                   /            \
                             Success            Failure
                               /                  \
       RESOURCE_SELECTION_REQUIRED         DISCOVERY_FAILED_RETRYABLE
                                           (redirect with oauthGrant + retry button,
                                            token NEVER discarded, NO re-login!)
```

- Endpoint: `POST /v1/integrations/oauth/grants/:grantId/discover` retries discovery using the already-persisted encrypted token.
- Endpoint: `POST /v1/integrations/oauth/grants/:grantId/activate-bulk` activates 1..50 selected authorized resources from ONE grant with per-resource validation and partial-success reporting (`activated[]`, `failed[]`).
- Endpoints: `GET /v1/integrations/accounts` & `POST /v1/integrations/accounts/:accountId/revoke` manage parent account lifecycle and cascading revocation of child bindings.

## 4. Production MCP Transport Layer (`product/src/adapters/mcp-sdk/`)

- **Actual DI path:** `ConnectorsModule` -> `callStreamableHttpMcp` (`governed-mcp-read.ts`) -> `openStreamableHttpMcpSession` (`mcp-client-transport.ts`) -> `StreamableHttpRpcChannel` (`remote-mcp-http-client.ts`).
- **Operation-Specific Response Limits:** `initialize` 256 KiB, `tools/call` 1 MiB, `tools/list` 2 MiB (accommodates Meta 116-tool and TikTok Flat catalogs safely).
- **Cursor Pagination:** `tools/list` follows `nextCursor` (bounded max 10 pages).
- **Catalog Cache:** Bounded 5-minute TTL (max 64 entries, SHA-256 keyed by endpoint + auth header mode + token) eliminates redundant `tools/list` calls before `tools/call`.
- **Layered MCP Meta-Tool Governance:** When `allowLayeredMetaTools` is enabled (TikTok Layered), `call_tool`/`execute_tool` inspects the nested `tool_name` against both the connector allowlist and `MUTATING_VERB_RE` (fail-closed read-only).
- **Same-Origin Redirect Safety:** Bounded max 2 same-origin hops (`307`/`308` e.g. TikTok `/oauth/token/`), rejecting any cross-origin redirect fail-closed with `MCP_LIVE_TRANSPORT_FORBIDDEN`.
- **Provider Error Isolation (§12):** All upstream provider 401/403 rejections return HTTP `422 TOKEN_VALIDATION_FAILED`, reserving HTTP `401` strictly for North Start session auth.
