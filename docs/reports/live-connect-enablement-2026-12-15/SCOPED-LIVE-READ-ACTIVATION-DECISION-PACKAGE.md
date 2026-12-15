# Scoped Live Read Activation — Consolidated Owner Decision Package

**Date:** 2026-12-15 ICT  
**Decision Authority:** Product Owner  
**Governance Posture Preserved:**
- **Public Production:** **`NO-GO`** (unchanged)
- **External Write / Send / Campaign Mutation:** **PROHIBITED** (read-only operations `["read","discover","validate","sync"]` ONLY)
- **External LLM (`MODEL_PROVIDER_MODE`):** **`disabled`** (unchanged)
- **Protected `main` (`be8000cb`) / PR #9:** **HOLD** (unchanged)
- **HubSpot CRM:** **`DEFERRED`** · **`zalo-personal-companion`:** **`POLICY_RESTRICTED`** (hard-blocked)

---

## 1. Decision Summary — Choose ONE Runtime Option + Rolling Wave Scope

| Decision Item | Option A — Keep Current H1 (`ac46ae1`) | Option B — Promote H2 + Live-Enablement Successor **(RECOMMENDED)** |
|---|---|---|
| **Runtime Artifact** | Existing `D:\ns-runtime\releases\ac46ae136f3c\` (`66` migrations, head `067`) | New immutable release from `candidate/gr02-trains-ad-batch3` (`67` migrations, additive migration `068_h2_durable_agent_runtime_and_proposals`) after backup + rehearsal |
| **Allowlist Schema Support** | **4 fields ONLY** (`workspaceId`, `connectorIds`, `operations`, `expiresAt`). Server-side `allowedPageIds`/`maxMessages`/`maxConversations` **NOT supported** (will fail closed!). | **Full extended schema:** `workspaceId`, `connectorIds`, `operations`, `expiresAt` **PLUS** `allowedPageIds`, `allowedConversationIds`, `maxMessages` (`1..50`), `maxConversations` (`1..100`) + `zalo-personal-companion` hard-block. |
| **Google Ads Post-Sept-2026 SA Fix** | Not present on H1 | **Included** (`developerToken` optional on `google-ads-service-account`) |
| **Integration Center UX Fix** | Old dead-end `CalmUnavailableView` | **Included** (`ConnectPreparationPanel`, method switcher while disabled, copyable `workspaceId`, localhost callback notices, zero-OAuth-App checklist) |
| **Migration Risk / Rollback** | Zero migration change; restart `:3000` only | Additive migration `068` only (no existing table mutations); fresh pre-068 SQL backup + clone rehearsal + instant rollback to `D:\ns-runtime\releases\ac46ae136f3c\` |

---

## 2. Target Workspace & Rolling Wave Enablement Plan (`P0-A` → `P0-E`)

- **Proposed Target Workspace:** `ws-pilot-owner` (`North Start Pilot Workspace`, Owner `14dbd9ec-dbfe-41b1-9f44-33ebef3272c9`, role `admin`) — *or Owner may specify a clean dedicated workspace ID*.
- **Global Mode Remains Safe:** Keep **`PROVIDER_EXECUTION_MODE=disabled`** globally! Outbound read access is granted **exclusively** via fail-closed `PROVIDER_READ_PILOT_ALLOWLIST_JSON` for the exact workspace, exact connector IDs, exact read-only operations, and an explicit ISO-8601 expiry timestamp (**default: 14 days**, e.g. `2026-12-29T16:59:59Z`).

| Wave | Platform | Allowlisted `connectorIds` | Operations | Default Resource / Rate Bounds |
|---|---|---|---|---|
| **`P0-A`** | **Pancake Chat** | `["pancake-page-token-api", "pancake-remote-mcp"]` | `["read", "discover", "validate", "sync"]` | `allowedPageIds: ["<OWNER_PILOT_PAGE_ID>"]`, `maxConversations: 25`, `maxMessages: 20` *(H2 Option B)* |
| **`P0-B`** | **Meta Lead Forms** | `["meta-lead-ads-oauth"]` | `["read", "discover", "validate", "sync"]` | Single owned Page ID; read-only `leads_retrieval` + `pages_read_engagement` |
| **`P0-C`** | **Meta Ads** | `["meta-ads-mcp", "meta-system-user-token", "meta-ads-oauth"]` | `["read", "discover", "validate", "sync"]` | Single pilot Ad Account (`act_...`); read-only insights & campaigns |
| **`P0-D`** | **Google Ads** | `["google-ads-oauth", "google-ads-service-account"]` | `["read", "discover", "validate", "sync"]` | Single 10-digit Customer ID; read-only GAQL search (`google-ads-mcp` omitted unless operator deploys sidecar) |
| **`P0-E`** | **TikTok Ads** | `["tiktok-ads-mcp", "tiktok-ads-oauth"]` | `["read", "discover", "validate", "sync"]` | Single TikTok Advertiser ID; read-only `report_integrated_get` (`tt-ads-mcp-layer` / `tt-ads-mcp-flat`) |

---

## 3. Exact Environment Configuration Templates (Do NOT Apply Without Owner Sign-Off)

### Option B Template (RECOMMENDED — H2 + Enablement Runtime, Starting with `P0-A` Pancake Chat)
```json
[
  {
    "workspaceId": "ws-pilot-owner",
    "connectorIds": ["pancake-page-token-api", "pancake-remote-mcp"],
    "operations": ["read", "discover", "validate", "sync"],
    "expiresAt": "2026-12-29T16:59:59Z",
    "allowedPageIds": ["<OWNER_PILOT_PAGE_ID>"],
    "maxConversations": 25,
    "maxMessages": 20
  }
]
```
*(To authorize all 5 rolling waves `P0-A..E` together on Option B, add a second object in the JSON array for `["meta-lead-ads-oauth", "meta-ads-mcp", "meta-system-user-token", "meta-ads-oauth", "google-ads-oauth", "google-ads-service-account", "tiktok-ads-mcp", "tiktok-ads-oauth"]` with `operations: ["read","discover","validate","sync"]` and `expiresAt: "2026-12-29T16:59:59Z"`.)*

### Option A Template (H1 `ac46ae1` Runtime ONLY — Strict 4-Field Schema!)
> **WARNING:** Do **NOT** include `allowedPageIds`, `allowedConversationIds`, `maxMessages`, or `maxConversations` on H1 `ac46ae1` — H1 will reject the entire JSON fail-closed!
```json
[
  {
    "workspaceId": "ws-pilot-owner",
    "connectorIds": ["pancake-page-token-api", "pancake-remote-mcp"],
    "operations": ["read", "discover", "validate", "sync"],
    "expiresAt": "2026-12-29T16:59:59Z"
  }
]
```

---

## 4. Safety, Audit & Instant Revocation (Kill-Switch)

1. **Zero Outbound Writes:** `ALLOWED_SCOPED_PILOT_OPERATIONS` strictly allows `read`, `discover`, `validate`, `sync`. Any `write`/`send`/`mutate` operation fails closed with `WRITE_OPERATION_FORBIDDEN`.
2. **Automatic Expiry:** Once `expiresAt` passes, all scoped live calls automatically fail closed with `ALLOWLIST_EXPIRED`.
3. **Instant Kill-Switch (< 10 seconds):** Remove `PROVIDER_READ_PILOT_ALLOWLIST_JSON` from `runtime.env` and restart the local API/worker daemon, OR click **Thu hồi kết nối** in North Start UI (immediately revokes the stored credential version and halts all sync jobs while preserving historical CRM records).
4. **Owner Approval Prompt (Reply with 1 line):**
   - Example: *"Duyệt Option B (promote bản H2+Enablement sau backup & rehearsal) và bật scoped read-only pilot trên `ws-pilot-owner` cho Wave `P0-A` (Page ID: `...`) [hoặc `P0-A..E`], hết hạn `2026-12-29T16:59:59Z`."*
