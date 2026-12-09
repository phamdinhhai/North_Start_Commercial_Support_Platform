# M2 §11 — 6-Persona Daily Operations Product Usability Review

- **Date:** 2026-12-09
- **Branch:** `candidate/m2-m3-controlled-pilot`
- **Screens Audited:**
  - `frontend/src/modules/crm/LeadCreate.tsx`
  - `frontend/src/modules/crm/LeadDetail.tsx` (+ `LeadCareCockpitBar.tsx`, `LeadCrmContextPanel.tsx`)
  - `frontend/src/modules/crm/LeadList.tsx`
  - `frontend/src/modules/crm/EducationPipelinePage.tsx`
  - `frontend/src/modules/settings/ReportsPage.tsx`
  - `frontend/src/modules/settings/SettingsPage.tsx` (+ `WorkspaceMembersPanel.tsx`, `InviteAcceptPage.tsx`)

---

## 1. Executive Summary

The pilot surface now covers end-to-end daily operations with strong truth/audit discipline (explicit `UNKNOWN` where unverified, no auto-merge, no unverified revenue claims, fail-closed RBAC, and now a real `/v1/app/#/invite/accept` employee onboarding route). However, daily non-engineering operators face two recurring usability frictions:
1. **Internal Architecture Jargon in Operator Copy:** Identifiers such as `I-01`, `I-06`, `CE-1`, `ADR-008`, `ADR-011`, `PostgreSQL`, `claim`, and `BFF` surfaced directly to Sales/Care/Owner users instead of plain business Vietnamese explanations.
2. **Interaction Density & Identity Legibility:** `LeadDetail` stacks 6+ cards vertically inside the `Ngữ cảnh` tab, and `ownerUserId` / `lead.owner` frequently displays raw internal UUIDs rather than resolved human display names.

High-value jargon cleanup in `LeadCreate.tsx`, `LeadDetail.tsx`, and `LeadCrmContextPanel.tsx` was completed immediately in this wave while preserving every canonical safeguard and all 59 frontend contract tests.

---

## 2. 6-Persona Daily Walkthrough Findings

| Persona | Primary Screens | What Works Well | Top Daily Friction Points | Interaction Cost |
| :--- | :--- | :--- | :--- | :--- |
| **1. Owner** | `ReportsPage`, `EducationPipelinePage`, `SettingsPage` | Clear 4-perspective funnel reports + explicit non-verified revenue distinction; one-click onboarding readiness card in Settings. | `ReportsPage` mixes Vietnamese labels with English tab subtitles (`Manager Exceptions`) and internal code `CE-1` in exception guidance; `SettingsPage` mentions `BFF` and raw API paths (`POST /v1/auth/logout-sso`). | Low–Medium (2 clicks to Funnel vs Exceptions; extra cognitive translation on technical terms). |
| **2. Manager** | `LeadList`, `ReportsPage`, `EducationPipelinePage`, `SettingsPage` | SmartViews + bulk distribution proposals with mandatory audit reason; CSV import tab; kanban branch/sub-status/rotting filters; manager can invite `sales`/`manager`/`viewer` (blocked from `admin`). | `LeadList` shows raw `ownerUserId` UUIDs in the table column, forcing managers to memorize IDs; `EducationPipelinePage` exposes English option labels (`Active`/`Delay`/`Cancel`) and `CE-1` badge jargon; bulk proposal bar prints `I-03 / DIST-POL-04`. | Medium (3–4 clicks per triage: Exception → LeadDetail → Handoff/Proposal; UUID lookup overhead). |
| **3. Sales** | `LeadCreate`, `LeadList`, `LeadDetail`, `EducationPipelinePage` | Dynamic custom fields with contextual mandatory hints (`Bắt buộc ở bước sau — không ép khi tiếp nhận`); LeadCareCockpitBar quick stage pills + Delay/Cancel actions; clear duplicate phone warning without destructive merge. | `LeadDetail` `Ngữ cảnh` tab vertically stacks Context, ContactHistory, LeadCrmContextPanel, AiCopilotPanel, LeadOrdersPanel, Qualification, and Outcomes — requiring heavy scroll; previously showed `PostgreSQL`, `(claim)`, `I-01/I-06/CE-1`. | Medium–High on `LeadDetail` (long scroll to reach Outcomes/Orders; 2-step dialog for every governed command). |
| **4. Customer Care** | `LeadDetail`, `LeadList`, `EducationPipelinePage` | Honest SLA rotting/warning badges on deals; clear non-sending boundary (`Không có tin nhắn nào được gửi từ màn hình này`); append-only contact attempt history. | Switching between conversation attention (`Inbox`) and Lead care (`LeadDetail`) loses inline context; `LeadDetail` `Hạn` and `completionEvidence` display raw enum strings; non-owner care staff see disabled buttons without a direct shortcut to request handoff. | Medium (context-switching across Inbox → LeadDetail → Work tab). |
| **5. Marketing** | `ReportsPage`, `LeadList`, `LeadCreate` | Explicit separation of `real` vs `synthetic` vs `unknown` classification; honest `UNKNOWN` display when acquisition lineage or revenue attribution is unproven; CSV lead intake preserves source channel cleanly. | `LeadCreate` previously exposed `Native CRM`, `I-06`, `I-08 / CE-1`; `LeadDetail` ContactHistory footer showed English `Acquisition` and `Revenue attribution` instead of Vietnamese; `viewer` role cannot access `ReportsPage` funnel readouts (gated to `canManage`). | Low–Medium (read-only marketing analysts need Manager role or a future scoped analytics read permission). |
| **6. Administrator** | `SettingsPage`, `WorkspaceMembersPanel`, `InviteAcceptPage` | Real single-use email invitation flow with SHA-256 server hashing and `/v1/app/#/invite/accept` OIDC IdP binding (token scrubbed from URL immediately, pre-membership workspace fail-closed 403); advanced direct OIDC `(iss, sub)` pre-grant tucked inside `<details>`; clear separation between BFF logout and Keycloak SSO logout. | Active member list still renders raw `subject`/`userId` without human display names; `SettingsPage` runtime diagnostics expose raw technical keys (`providerExecutionMode`) alongside user settings. | Low (2 clicks to invite + copy link; clear progressive disclosure hides admin panels from Sales). |

---

## 3. Terminology & Jargon Audit

| Screen / Component | Raw Technical Copy Observed | Business Vietnamese Replacement | Status |
| :--- | :--- | :--- | :--- |
| `LeadCreate.tsx` | `Nguyên tắc chuẩn hóa Native CRM`, `I-01`, `I-06`, `I-07`, `I-08 / CE-1` | `Nguyên tắc ghi nhận hồ sơ`: Tách biệt hồ sơ, Chống gộp nhầm, Mã hồ sơ cố định, Giá trị dự kiến | **Fixed in M2** |
| `LeadCreate.tsx` | `Giá trị dự kiến của Deal không phải doanh thu đã xác minh (UNKNOWN)` | `Giá trị dự kiến không phải doanh thu đã xác minh (Chưa xác nhận)` | **Fixed in M2** |
| `LeadDetail.tsx` | `Đã ghi nhận vào PostgreSQL`, `Ghi nhận kết quả (claim)`, `Tin nhắn (claim)` | `Đã lưu thay đổi. Lịch sử trước đó vẫn được bảo toàn.`, `Ghi nhận kết quả tư vấn`, `Tin nhắn (nhân sự tự ghi nhận)` | **Fixed in M2** |
| `LeadDetail.tsx` | `Kiểm toán append-only`, `Acquisition`, `Revenue attribution`, `Backend luôn kiểm tra lại quyền` | `Lịch sử kiểm toán (chỉ bổ sung, không ghi đè)`, `Kênh tiếp nhận`, `Phân bổ doanh thu` (nút `Audit` giữ nguyên theo `tabs-layout.test.mjs`) | **Fixed in M2** |
| `LeadCrmContextPanel.tsx` | `Business Stage`, `CE-1 độc lập`, `(I-01)`, `I-06 không tự động gộp` | `Giai đoạn cơ hội`, `Trạng thái Lead độc lập`, `Khách hàng 360 đã liên kết`, `Hệ thống không tự động gộp` | **Fixed in M2** |
| `LeadCareCockpitBar.tsx` | `ADR-011: Business Stage ≠ Canonical State`, `(ADR-008)`, `append-only` | `Giai đoạn cơ hội ≠ Trạng thái Lead`, `Chưa phải doanh thu xác thực`, `(chỉ bổ sung, không ghi đè)`, Vietnamese sub-status labels | **Fixed in Wave 8 §7** |
| `EducationPipelinePage.tsx` | Hardcoded `Pipeline Tuyển sinh & Cơ hội`, `Canonical State (CE-1)`, `Active`/`Delay`/`Cancel`, `Business Stage`, `Native CRM` | Dynamic workspace-aware heading (`Pipeline & Cơ hội kinh doanh` for General Sales; Education label only for education templates), `Giai đoạn cơ hội`, `Trạng thái Lead chuẩn`, `Đang xử lý`/`Tạm hoãn`/`Đã hủy` | **Fixed in Wave 8 §7** |
| `SettingsPage.tsx` | Visible technical session metadata (`authMode`, `buildSha`, `deploymentMode`, `providerExecutionMode`), `BFF`, `POST /v1/auth/logout` | Tucked technical session metadata into `<details data-testid="session-technical-details">` (`Thông tin kỹ thuật phiên (Nâng cao)`), kept Workspace/User/Role prominent, cleaned visible `BFF` & raw HTTP path copy | **Fixed in Wave 8 §7** |
| `Overview.tsx` / `ReportsPage.tsx` / `CommercialFunnelReportsPanel.tsx` / `RevenueIntelligencePage.tsx` | `I-01`, `I-06`, `I-08`, `ADR-008`, `NCB-SASHI-03`, `Manager Exceptions`, `Native CRM`, `CE-1`, hardcoded Education quick actions | Clean universal Vietnamese business copy across Overview, Reports, Funnel Truth banner, and Revenue Intelligence while preserving `UNKNOWN` truth disclosures and all contract invariants | **Fixed in Wave 8 §7** |
| `TasksPage.tsx` | `PostgreSQL`, raw WorkItem status enums (`proposed`, `accepted`, `open`, `completed`, `cancelled`, `rescheduled`, `awaiting-external`) | Clear Vietnamese status labels in `<select>` (preserving `<option value="...">` values) and business-friendly Vietnamese copy | **Fixed in Wave 8 §7** |
| `OperationsCenterPage.tsx` / `DistributionCenterTab.tsx` / `DistributionPolicyPanel.tsx` / `AttentionSlaTab.tsx` / `WorkflowAutomationTab.tsx` | `I-03`, `I-05`, `CE-1`, `DIST-POL-04`, unlabeled `<select>` controls, disabled refresh/action buttons without `title`, unconditional `role="status"` wrappers | Clean business Vietnamese copy, explicit `aria-label` on all `<select>` elements, `title` explanations on disabled action buttons, conditional/non-`role="status"` live regions | **Fixed in Wave 8 §7** |
| `LeadList.tsx` / `data-table.tsx` / `list.tsx` / `list-pagination.tsx` | Empty table `<Alert role="alert">` causing false `visibleAlert: true`, phantom empty `<h2>` when `title={false}`, broken cursor pagination `1-%{offsetEnd} of %{total}`, non-`search` input type, raw owner UUID column | Neutral empty-state container (no `role="alert"`), suppressed empty `<h2>`, clean Vietnamese cursor pagination (`Trang N`), `type="search"` on search input, resolved assignee display names | **Fixed in Wave 8 §7** |

---

## 4. Wave 8 §7 Controlled Pilot UX Polish Summary (Lane P-UX)

Implemented in response to the real 6-persona browser evidence (`personas.json`, 2026-12-09):
1. **Authorized Employee Display Names (`assignee-display.ts` + `use-assignee-directory.ts`):**
   - Resolves `ownerUserId`, `handoffRecipient`, `actor`, `proposedRecipientUserId`, and active workspace member subjects against already-authorized `/v1/pilot/assignees` and `/v1/workspace/invitations` data without exposing extra PII.
   - Falls back cleanly to `Role #xxxxxx` / `Nhân sự #xxxxxx` instead of raw 36-char UUIDs across `LeadList`, `LeadDetail`, `EducationPipelinePage`, `DistributionCenterTab`, `ReportsPage`, and `WorkspaceMembersPanel` (including `aria-label` on role selectors).
   - Preserves exact UUID `<option value="...">` and Settings `Người dùng` identity row for ADR-006 authority and E2E compatibility.
2. **Dynamic Pipeline Heading & Universal Business Copy:**
   - `resolvePipelineHeading()` renders `Pipeline & Cơ hội kinh doanh` (or custom pipeline name) for General Sales / B2B workspaces and reserves `Pipeline Tuyển sinh & Cơ hội` strictly for Education templates.
   - Generalized `Overview.tsx` quick actions so non-Education workspaces no longer display hardcoded Education terminology.
3. **Manager `leads` Empty-Alert, Phantom Heading, Pagination & Search Root-Cause Fix:**
   - **Root cause of `visibleAlert: true`:** `DataTableEmpty` in `frontend/src/components/admin/data-table.tsx` wrapped `"Không tìm thấy kết quả."` in `<Alert>` (`role="alert"`), firing a false alert whenever a workspace had 0 leads. Replaced with a neutral dashed empty-state container (`data-testid="datatable-empty"`).
   - **Root cause of empty `""` heading & broken pagination:** `ListView` (`list.tsx`) rendered an empty `<h2>` when `title={false}`, and `ListPagination` interpolated `undefined` cursor `total` into `1-%{offsetEnd} of %{total}`. Both fixed cleanly.
   - **Search input ergonomics:** Added `type="search"` and `data-testid="lead-search-input"` to the `LeadList` search input so both `role="searchbox"` and `input[type="search"]` selectors discover it reliably.
4. **Settings Progressive Disclosure & Accessible Controls:**
   - Moved technical session fields (`Phương thức đăng nhập`, `Phiên bản hệ thống`, `Chế độ vận hành`, `Chế độ kết nối nền tảng`) into `<details data-testid="session-technical-details">` while keeping Workspace, User, and Role prominent.
   - Added explicit `aria-label` attributes to `<select>` controls in `WorkspaceMembersPanel` and `DistributionPolicyPanel`, plus `title` explanations on disabled Operations/Distribution buttons.
5. **Post-Build 6-Persona Live Browser Re-Verification (`http://127.0.0.1:3000/v1/app/` + Keycloak `:8081`, 2026-12-09):**
   - Frontend unit tests (`assignee-display.test.mjs`, 4/4 PASS), `npm run typecheck`, `npm run test:contract` (60/60 PASS), `vite build`, and `verify:build-artifacts` (64 assets) all verified green.
   - Executed live Chromium + Keycloak walkthrough across **all 6 personas** (`Owner`, `Manager`, `Sales`, `Customer Care`, `Marketing`, `Administrator`) against `acceptance-general-9d39aa63` (`personas-post-ux-evidence.json` + 6 sanitized screenshots `persona-*.png`):
     - **6/6 login + logout PASS, 0 uncaught `pageerror`s**.
     - **0 internal jargon hits** (`I-01..I-12`, `CE-1`, `ADR-0xx`, `DIST-POL-0x`, `BFF`, `PostgreSQL`, `Manager Exceptions`) across Overview, Reports, Revenue, Settings, Leads, Pipeline, Tasks, Ads, Integrations, and Operations (only `CustomerDirectoryPage` Sales RBAC notice retains canonical reference `I-0x`/`ADR-0xx` by contract).
     - **0 Education hardcoding** on General Sales Pipeline (`Pipeline & Cơ hội kinh doanh`), **0 raw UUIDs** in Lead table cells or member role selector `aria-label`s, **0 unlabeled `<select>`** in Settings/Operations/Pipeline/Reports/Tasks (`1` remaining minor select on `AdsPage`), **`searchAvailable: true`** and **`visibleAlertCount: 0`** on Leads, and **`technicalDetailsCollapsed: true`** on Settings across all roles.
   - Re-verified dual-model Native CRM live pilot (`General Sales` + `Education / Telesales` on `:3000` + Keycloak `:8081`) on the updated UX build: **100% PASS**.

---

## 5. Remaining UX Improvement Backlog

### P1 — Cognitive Load & Daily Efficiency
1. **Sub-Tab or Collapsible Layout for `LeadDetail` `Ngữ cảnh` Tab:** Split `Đơn hàng & Thanh toán` (`LeadOrdersPanel`) and `Trợ lý AI` (`AiCopilotPanel`) into dedicated tabs or compact collapsible panels so Sales sees Context + Contact History + Outcomes above the fold.
2. **Quick Copy Link Button in `WorkspaceMembersPanel`:** Add a one-click "Sao chép liên kết mời" action next to "Sao chép mã" so Managers/Admins can paste the `/v1/app/#/invite/accept?token=...` link directly into internal chat without manual text selection.

### P2 — Polish & Role Ergonomics
3. **Marketing Read-Only Funnel Access Evaluation:** Evaluate a scoped read-only funnel report view for `viewer`/Marketing personas (pending `PM-1` permission matrix ratification — do not widen RBAC unilaterally before Gate).
4. **Human-Readable Audit Timeline in `LeadDetail` `Lịch sử & Bằng chứng`:** Render structured Vietnamese timeline rows by default with a toggle to inspect raw JSON payload for Administrators/Auditors.
