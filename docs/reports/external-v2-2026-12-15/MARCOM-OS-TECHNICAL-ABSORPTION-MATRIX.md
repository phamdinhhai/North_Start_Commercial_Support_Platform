# MarCom-OS Technical Absorption Matrix (Read-Only Reference Review)

**Date:** 2026-12-15 ICT
**Source Reviewed (Read-Only, Zero Modifications, Zero Credential Copying):** `D:\AI-for-Enterprise\MarCom-OS`
**Files Inspected:** `lib/cloud/mcp-client.ts`, `lib/cloud/mcp-live-runner.ts`, `lib/cloud/mcp-operations.ts`, `lib/cloud/connection-catalog.ts`, `app/api/marcom/mcp/oauth/callback/route.ts`.

## 1. Absorbed Patterns vs Explicitly Rejected Limitations

| Area | MarCom-OS Pattern Inspected | Disposition in North Start External V2 | Exact North Start Target File(s) |
|---|---|---|---|
| MCP Streamable HTTP Handshake | Sends `initialize` -> `notifications/initialized`, handles JSON + SSE, preserves `mcp-session-id` & `mcp-protocol-version` | **ABSORBED & HARDENED** (added 2 MiB `tools/list` limit, `tools/list` cursor pagination, 5-min catalog cache, same-origin redirect guard, sanitized diagnostics) | `product/src/adapters/mcp-sdk/remote-mcp-http-client.ts`, `mcp-client-transport.ts`, `governed-mcp-read.ts` |
| Post-OAuth Probe Isolation | Callback saves OAuth token first and catches probe errors separately instead of discarding token | **ABSORBED & UPGRADED** (persists AES-256-GCM durable grant BEFORE discovery; sets `DISCOVERY_FAILED_RETRYABLE` and exposes `POST /grants/:grantId/discover` retry) | `product/src/application/integration/universal-remote-mcp.service.ts`, `account-first-integration.service.ts` |
| Meta Ads MCP Account Discovery | Uses `ads_get_ad_accounts` with `limit: 50` and pagination cursor | **ABSORBED & IMPROVED** (paginates up to 8 pages / 400 accounts; explicitly **REMOVED** MarCom-OS `targets.slice(0, 12)` truncation!) | `product/src/application/integration/universal-remote-mcp.service.ts`, `universal-remote-mcp-helpers.ts` |
| TikTok Ads MCP Endpoints | Supports both `tt-ads-mcp-layer` and `tt-ads-mcp-flat`, plus DCR OAuth | **ABSORBED & IMPROVED** (flipped primary to `tt-ads-mcp-flat` to avoid layered Catch-22, added governed read-only layered meta-tool inspection for `tt-ads-mcp-layer`, added same-origin 307 redirect handling for `/oauth/token/`) | `product/src/application/integration/official-mcp-profiles.ts`, `governed-mcp-read.ts`, `universal-remote-mcp-oauth.ts` |
| Error Classification | Separates auth errors from transient transport/rate-limit errors | **ABSORBED & HARDENED** (upstream 401/403 mapped strictly to HTTP `422 TOKEN_VALIDATION_FAILED` so North Start browser session is never terminated) | `pancake-token-http.ts`, `universal-remote-mcp.service.ts`, `frontend/src/providers/north-start.tsx` |
| Target/Account Truncation | MarCom-OS capped discovered targets at `.slice(0, 12)` and truncated advertisers | **EXPLICITLY REJECTED** (North Start supports full paginated discovery + multi-select search UI + bulk activation up to 50 resources per batch) | `MultiResourcePicker.tsx`, `account-first-integration.service.ts` |
| Local `.env` / Credential Files | MarCom-OS stored provider configs/tokens in local environment/workspace files | **EXPLICITLY REJECTED** (zero credential copying; North Start enforces server-side AES-256-GCM credential custody broker + UI-driven setup) | `AesGcmCredentialBroker`, `WorkspaceOAuthConfigStore` |
| Outbound Write Tools | MarCom-OS included campaign management capabilities | **EXPLICITLY REJECTED** (North Start enforces strict read-only acquisition with triple-gate allowlist + `MUTATING_VERB_RE` + `readOnlyHint`) | `official-mcp-profiles.ts`, `governed-mcp-read.ts` |
