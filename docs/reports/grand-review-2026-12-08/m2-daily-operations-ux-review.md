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
| `LeadCareCockpitBar.tsx` | `ADR-011: Business Stage ≠ Canonical State`, `(ADR-008)`, `append-only` | Plain Vietnamese boundary badge + tooltip (requires coordinated update with `w7-crm-flexibility-cockpit.test.mjs`) | Backlog (P1) |
| `EducationPipelinePage.tsx` | `Canonical State (CE-1)`, `Active`/`Delay`/`Cancel`, `Business Stage` | Vietnamese labels (`Đang xử lý`/`Tạm hoãn`/`Đã hủy`) + coordinated test update (`w3-native-crm-ux.test.mjs`) | Backlog (P1) |
| `SettingsPage.tsx` | `BFF`, `POST /v1/auth/logout`, `POST /v1/auth/logout-sso` | Keep boundary notice; move raw HTTP paths into collapsible technical details (`uif-c06-session-wizard.test.mjs`) | Backlog (P2) |

---

## 4. Prioritized UX Improvement Backlog

### P0 — Pilot Daily Flow Blockers (Immediate / Next Sprint)
1. **Resolve User Display Names Everywhere (`LeadList`, `LeadDetail`, `WorkspaceMembersPanel`):** Replace raw UUIDs in `ownerUserId`, `handoffRecipient`, and member rows with server-resolved display names (with masked ID fallback only in tooltip). *Preserves ADR-006 internal UUID authority while cutting Manager/Sales lookup friction.*
2. **Real Browser Invitation Onboarding (`/v1/app/#/invite/accept`):** Implemented in M2 §12 — scrubs raw invite token from URL immediately, handles pre-membership OIDC sign-in cleanly, upgrades session cookie on acceptance, and provides actionable Vietnamese errors for expired/replayed/revoked/wrong-email invitations.

### P1 — Cognitive Load & Daily Efficiency
3. **Sub-Tab or Collapsible Layout for `LeadDetail` `Ngữ cảnh` Tab:** Split `Đơn hàng & Thanh toán` (`LeadOrdersPanel`) and `Trợ lý AI` (`AiCopilotPanel`) into dedicated tabs or compact collapsible panels so Sales sees Context + Contact History + Outcomes above the fold.
4. **Localize Remaining Pipeline & Cockpit Badges (`EducationPipelinePage`, `LeadCareCockpitBar`, `LeadList` bulk bar):** Replace remaining `ADR-011`, `ADR-008`, `CE-1`, `DIST-POL-04`, and `Active/Delay/Cancel` strings in JSX with clear Vietnamese labels and update the corresponding string assertions in `frontend/scripts/w3-native-crm-ux.test.mjs` and `w7-crm-flexibility-cockpit.test.mjs` in the same PR.
5. **Quick Copy Link Button in `WorkspaceMembersPanel`:** Add a one-click "Sao chép liên kết mời" action next to "Sao chép mã" so Managers/Admins can paste the `/v1/app/#/invite/accept?token=...` link directly into internal chat without manual text selection.

### P2 — Polish & Role Ergonomics
6. **Marketing Read-Only Funnel Access Evaluation:** Evaluate a scoped read-only funnel report view for `viewer`/Marketing personas (pending `PM-1` permission matrix ratification — do not widen RBAC unilaterally before Gate).
7. **Collapsible Technical Diagnostics in `SettingsPage`:** Group `buildSha`, `providerExecutionMode`, and raw `/v1/auth/logout*` endpoints under an expandable "Thông tin kỹ thuật & chẩn đoán" section to keep daily Settings clean for Owners and Sales.
8. **Human-Readable Audit Timeline in `LeadDetail` `Lịch sử & Bằng chứng`:** Render structured Vietnamese timeline rows by default with a toggle to inspect raw JSON payload for Administrators/Auditors.
