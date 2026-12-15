# Multi-Resource Connection UX Specification (Wave E)

**Date:** 2026-12-15 ICT
**Implemented Frontend Modules:** `frontend/src/modules/integrations/{MultiResourcePicker.tsx, McpOAuthGrantPanel.tsx, ParentAccountsStrip.tsx, UniversalMcpWizardPanel.tsx, OAuthConnectStep.tsx, PancakePageDiscoveryPanel.tsx, ConnectWizard.tsx, IntegrationsPage.tsx, mcp-connect-helpers.ts, epx-profiles.ts}` and `frontend/src/providers/north-start.tsx`.

## 1. Three-Stage Account-First User Journey

1. **Stage 1 — Authenticate Account (`1. Kết nối`):**
   - One primary provider action (`Tiếp tục với TikTok`, `Tiếp tục với Meta`, `Tiếp tục với Google Ads`, `Tiếp tục với Pancake`) — zero hardcoded cross-provider labels.
   - Alternative methods (Direct System User Token, Page/Account Token, Workspace OAuth App config) collapsed cleanly under `Cách kết nối khác`.
   - Decoupled `supportsOAuth` vs `supportsDcr` so both DCR-based MCP connectors (TikTok MCP, Pancake MCP) and app-configured OAuth MCP connectors (Meta MCP) expose their OAuth CTA cleanly.
2. **Stage 2 — Discover & Select Multiple Resources (`2. Chọn dữ liệu`):**
   - `MultiResourcePicker`: multi-select checkboxes, live search filter (when >4 resources), `Chọn tất cả / Bỏ chọn tất cả`, live counter (`Đã chọn X / Y nguồn`), and `Tải lại danh sách nguồn` button calling `POST /v1/integrations/oauth/grants/:grantId/discover` whenever post-OAuth discovery fails (`DISCOVERY_FAILED_RETRYABLE`) — user NEVER loses their OAuth session or re-authenticates.
   - Single-selection uses `/activate`; multi-selection calls `POST /v1/integrations/oauth/grants/:grantId/activate-bulk` with honest partial-success reporting (`Đã kích hoạt X/Y nguồn`).
   - Pancake Chat Account-First panel (`PancakePageDiscoveryPanel`): enter Account Token -> auto-discover all Pages -> check 1..N Pages -> 1-click `Kết nối X Trang đã chọn (Account-First)` calling `POST /v1/integrations/connectors/pancake-token/connect-account` (zero manual Page ID required).
3. **Stage 3 — Sync & Manage Parent Accounts (`3. Hoàn tất` & `Kết nối của tôi`):**
   - `ParentAccountsStrip` renders connected parent accounts from `GET /v1/integrations/accounts` with provider logo, principal label, 10-state lifecycle chip, `selectedCount / discoveredCount`, and cascading `Ngắt tài khoản` (`POST /v1/integrations/accounts/:accountId/revoke`).

## 2. Error Isolation & Session Safety (§12)

- Backend returns HTTP `422 TOKEN_VALIDATION_FAILED` for all upstream provider token rejections.
- `frontend/src/providers/north-start.tsx` adds defense-in-depth so any provider error code on `/v1/integrations/*` NEVER clears the North Start session.
- `NorthStartAuthProvider.login` preserves `?workspace=<workspaceId>` so multi-workspace accounts never hit `403 LOGIN_MEMBERSHIP_REQUIRED` on re-authentication.
- `epx-profiles.ts` provides dedicated Vietnamese recovery cards for `DISCOVERY_FAILED_RETRYABLE` and `TOKEN_VALIDATION_FAILED`.
