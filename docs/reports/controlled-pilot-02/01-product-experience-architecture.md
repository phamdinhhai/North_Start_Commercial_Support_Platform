# CONTROLLED-PILOT-02 — Product Experience Architecture, Design System & Shared Contracts

**Branch:** `candidate/controlled-pilot-02` (branched from frozen PR #8 baseline `3db5fba`)  
**Doctrine:** Hard core. Flexible business policies. Simple defaults. Progressive complexity.

## 1. Evidence-Backed Audit of CP-01 Real Product Screenshots (§6)

| Surface (Screenshot) | Confirmed Friction / Defect | CP-02 Target Fix | Measurable Acceptance |
|---|---|---|---|
| **Navigation & Viewer Reports** (`persona-marketing.png`) | Flat 13-item sidebar exposes `/reports` to Viewer -> dead-end `"Cần quyền Manager hoặc Admin"` | Role/capability-aware grouped navigation hides wholly unauthorized destinations; direct URL keeps RBAC enforcement + recovery link | `0` wholly unauthorized nav links for Viewer/Sales; direct URL still enforces `403`/notice |
| **Daily WorkItems** (`persona-sales.png`) | Giant bordered cards, raw `completed`/`accepted` English pills, full-width redirect button, no inline action | **Daily Work Center**: compact table/rows default, tabs (`Của tôi`, `Hôm nay`, `Quá hạn`, `Chờ tiếp nhận`, `Sắp tới`, `Đã hoàn thành`), inline Accept / Complete (+evidence) / Reschedule | Routine WorkItem completion without navigating away from `/tasks` |
| **Commercial Workspace** (`cp01-sales-decision-header.png`) | Raw `Lead ID` UUID, `New`, `Phiên bản 2`, `UNKNOWN`, `Cấu hình v2`, giant summary cards, technical banners | Compact customer header (identity, stage, owner, urgency, quick actions), 2-column working area + contextual AI Copilot at point-of-work, technical diagnostics collapsed under `Xem dữ liệu kỹ thuật` | Primary actions visible above fold on `1366x768`; `0` raw technical tokens in ordinary labels |
| **Customer 360** (`persona-customerCare.png`) | Sales sees `I-01 / I-06`, `ADR-006 / ADR-012`, `ADR-008`, admin identity governance & empty Pancake POS technical box | Role-appropriate Customer 360: ordinary business language, Sales sees scoped customer context cleanly; Manager/Admin governance & POS context gated/collapsed unless relevant | `0` `I-01`/`ADR-*` strings in ordinary Sales view |
| **Pipeline & Opportunities** (`persona-manager.png`) | Toolbar rendered above page title; Forecast badge **overflows horizontally**; Product Catalog setup occupies operational board; Kanban cards show raw Lead UUIDs & English stage names | Page header first; overflow fixed (`flex-wrap`, contained scroll on board); Product Catalog moved out of main flow into collapsible/drawer config; cards show customer/lead name, localized stage, value, age, owner | `0px` page horizontal overflow across `1440/1366/1024/768/390`; `0` raw Lead UUIDs on Kanban cards |
| **Manager Cockpit & Overview** (`cp01-manager-cockpit.png`, `persona-owner.png`) | Raw `UNKNOWN` values, oversized cards, unclear `433` vs `499` WorkItem semantics, empty cards for disabled features | Compact `MetricStrip` + actionable `"Cần xử lý ngay"` queue; Vietnamese semantic labels (`Chưa đủ dữ liệu xác minh`, `Chưa bật theo dõi SLA`); explicit active vs total WorkItem breakdown | Actionable drill-down on every exception; `0` raw `UNKNOWN` tokens in ordinary cards |
| **Reports** (`general-sales-pilot.png`, `education-telesales-pilot.png`) | Oversized ADR-008 warning box, mixed English-Vietnamese headers (`Funnel Conversion`, `Rotting`, `Cohort`) | Business Vietnamese titles (`Tỷ lệ chuyển đổi`, `Phân bổ theo giai đoạn`, `Biến động trạng thái`, `Cơ hội còn mở`), compact visual bars, concise financial disclosure tooltip/footer | Reaches funnel tables without scrolling past giant warning boxes |
| **Integration Center & App Config** (`cp01-integrations-logos-and-mcp.png`, `cp01-app-config-drawer.png`) | HubSpot shown beside primary acquisition channels; connector-count pills prioritized over business value; generic OAuth drawer lets users edit redirect base URL | Business-outcome sections (`Nền tảng đã kết nối`, `Nền tảng khả dụng`), HubSpot moved to collapsed `Tương tác & Di trú CRM ngoài (Tùy chọn)`; read-only deployment-derived Callback URL with 1-click Copy & provider-specific guidance | `0` editable arbitrary redirect base URLs in normal UI; HubSpot separated from primary channels |
| **Settings & Account Identity** (`persona-administrator.png`) | Top bar shows generic `Admin`/`Manager`/`Sales`; Settings exposes raw user UUID & workspace ID above fold | Rich Account Menu (Display Name, Role, Workspace, Settings, Sign Out); structured Settings sections with dismissible onboarding & collapsed `Quản trị kỹ thuật (Nâng cao)` | Display name + workspace shown in header; raw UUID tucked in advanced/copy |

## 2. Target Information Architecture & Capability Visibility Matrix (§10–§11)

| Group | Route | Label (Vietnamese) | Admin | Manager | Sales | Viewer |
|---|---|---|---|---|---|---|
| **Không gian làm việc** | `/` | Tổng quan | Yes | Yes | Yes | Yes |
| | `/tasks` | Trung tâm công việc | Yes | Yes | Yes | No (hidden; direct route gated) |
| **Khách hàng & Bán hàng** | `/inbox` | Hộp thư đa kênh | Yes | Yes | Yes | No |
| | `/leads` | Khách tiềm năng | Yes | Yes | Yes | Yes (scoped read-only) |
| | `/customers` | Khách hàng 360 | Yes | Yes | Yes (scoped view) | No |
| | `/pipeline` | Cơ hội & Pipeline | Yes | Yes | Yes | No |
| **Vận hành thương mại** | `/operations` | Điều hành & SLA | Yes | Yes | No | No |
| **Tiếp thị & Quảng cáo** | `/ads` | Quảng cáo & Chiến dịch | Yes | Yes | No | Yes (read-only) |
| **Báo cáo & Tri thức** | `/reports` | Báo cáo thương mại | Yes | Yes | No | No |
| | `/intelligence` | Doanh thu & Đối soát | Yes | Yes | No | Yes (read-only) |
| | `/knowledge` | Kho tri thức | Yes | Yes | Yes | Yes (read-only) |
| **Quản trị** | `/integrations` | Trung tâm tích hợp | Yes | Yes (read-only) | No | No |
| | `/settings` | Cài đặt | Yes | Yes | Yes (personal) | Yes (personal) |

> Backend RBAC and direct-route enforcement remain 100% independent of sidebar visibility.

## 3. Unified Vietnamese Business Terminology Dictionary (§20, §42)

Canonical identifiers (`New`, `FollowUp`, `Won`, `UNKNOWN`, `completed`, `accepted`) remain intact in backend/domain/API; presentation is centralized in `frontend/src/design-system/terminology.ts`:
- Lead status: `New` → `Mới tiếp nhận`, `Contacting` → `Đang liên hệ`, `Qualified` → `Đủ điều kiện`, `FollowUp` → `Đang chăm sóc`, `Won` → `Thành công`, `Lost` → `Không thành công`, `Closed` → `Đã đóng`
- WorkItem status: `pending` / `proposed` → `Chờ tiếp nhận`, `accepted` / `open` / `in_progress` → `Đang thực hiện`, `completed` → `Đã hoàn thành`, `overdue` → `Quá hạn`, `cancelled` → `Đã hủy`
- Unknown / unavailable states: `revenue_unknown` → `Chưa đủ dữ liệu xác minh`, `sla_disabled` → `Chưa bật theo dõi SLA`, `integration_empty` → `Chưa có kết nối`, `history_incomplete` → `Dữ liệu chưa đầy đủ`, `unassigned` → `Chưa phân công`
- Report perspectives: `Funnel Conversion` → `Tỷ lệ chuyển đổi`, `Funnel Status` → `Phân bổ theo giai đoạn`, `Status Occurrence` → `Biến động trạng thái`, `Remaining Status` → `Cơ hội còn mở`

## 4. Shared Design System & Cross-Agent Ownership (§8, §45–§46)

- **Shared Foundations (`frontend/src/design-system/`):** `terminology.ts`, `navigation.ts`, `components.tsx`, `design-system.test.mjs`
- **Lane `PX-03-BACKEND`:** Migration `055_attention_exact_warning_seconds`, Attention API/PG exact `600s` persistence, `/v1/auth/session` `displayName` + `workspaceName`, PG16 real-HTTP process-restart sync test (`§22, §34, §44`)
- **Lane `PX-01-SHELL`:** `Layout.tsx`, `App.tsx`, `north-start.tsx`, `SettingsPage.tsx`, `WorkspaceOnboardingCard.tsx`, `WorkspaceMembersPanel.tsx`, `InviteAcceptPage.tsx`
- **Lane `PX-02-CRM-WORK`:** `TasksPage.tsx`, `LeadDetail.tsx`, `LeadSalesDecisionHeader.tsx`, `LeadCareCockpitBar.tsx`, `LeadReadableAuditTimeline.tsx`, `CustomerDirectoryPage.tsx`, `OrganizationIdentityPanel.tsx`, `PosOrdersContextPanel.tsx`, `EducationPipelinePage.tsx`, `PipelineForecastAndBulkBar.tsx`
- **Lane `PX-04-MGR-REPORTS`:** `Overview.tsx`, `ManagerOperationalCockpit.tsx`, `ReportsPage.tsx`, `CommercialFunnelReportsPanel.tsx`, `KnowledgePage.tsx`, `AttentionSlaTab.tsx`
- **Lane `EP-01-AI-DOCS`:** `IntegrationsPage.tsx`, `ProviderCatalog.tsx`, `ConnectWizard.tsx`, `ConnectWizardSteps.tsx`, `IntegrationAppConfigDrawer.tsx`, `OAuthConnectStep.tsx`, `UniversalMcpWizardPanel.tsx`, `workspace-integration-app-config.ts`, `first-live-provider-enablement-pancake.md`, `first-model-activation-proposal.md`
