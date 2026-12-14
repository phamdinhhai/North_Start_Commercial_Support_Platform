# 03 — Product Capability, Reachability & Structured Flexibility Audit

- **Audit SHA:** `b151f0b2af18b2d22e35d41917aeedffc1f1e1c0`
- **Reachability Inventory:** `14` React routes (`frontend/src/App.tsx`) · `64` NestJS controllers (`product/src/api/**/*.controller.ts`) · `102` PostgreSQL tables (`migrations/001..060`)
- **Maturity Rubric:** `M0` Missing · `M1` Scaffold/Stub · `M2` Backend/UI Disconnected or Broken · `M3` Fixture/Emulator Usable · `M4` Controlled-Pilot Usable (Native PG + RBAC) · `M5` Live-Verified · `M6` Production-Ready

---

## 1. End-to-End Capability & Reachability Matrix (UI → API → Application → PG)

| Business Capability | UI Route(s) | Primary API Controller(s) | Core PG Table(s) | Maturity | Real-User Usability & Confirmed Gaps |
|---|---|---|---|---|---|
| **Auth, Session & Workspace Switch** | `/login`, Shell header | `AuthOidcController`, `BrowserSessionController`, `WorkspaceController` | `workspace`, `workspace_membership`, `auth_session` | **M4** | Real Keycloak OIDC + invite accept work. `preMembership` sessions are in-memory (`GR02-H-07`); Keycloak healthcheck times out (`5s`). |
| **Overview / Manager Cockpit** | `/` | `DashboardController`, `PilotClosureController`, `AttentionController` | `lead`, `pilot_work_item`, `attention_obligation`, `distribution_proposal` | **M3–M4** | Operational on `local/test`, **but Attention SLA is hard-disabled on `pilot/staging/prod`** (`GR02-B-01`); `verifiedRevenue` hardcoded `'UNKNOWN'` (`GR02-F-05`). |
| **Daily Work Center** | `/work` | `PilotClosureController` (`/v1/pilot/work-items`) | `pilot_work_item`, `governed_action_*` | **M4** | Inline accept/complete/reschedule verified on PG16 + Chromium. Historical 1,249 duplicates await `OD-03`. |
| **Leads & Qualification** | `/leads`, `/leads/:id` | `PilotClosureController`, `NativeCrmController` | `lead`, `commercial_event`, `crm_custom_field_value` | **M4** | Solid core + dynamic intake + contextual fields. `CreateDealDialog` hardcodes `VND` (`GR02-F-05`). |
| **Customer 360 & Directory** | `/customers`, `/customers/:id` | `NativeCrmController` (`/v1/crm/customers`) | `customer`, `crm_customer_contact_point`, `crm_customer_lead_link` | **M3** | **P1 `GR02-H-05`:** `listCustomers` paginates top-200 *before* Sales RBAC (hides older assigned customers); **P1 `GR02-B-02`:** search ignores phone/email & lacks Vietnamese accent-insensitivity; `045` missing `I-05` triggers (`GR02-H-04`). |
| **Pipelines & Deals** | `/pipeline`, `/education-pipeline` | `NativeCrmController`, `StructuredFlexibilityController` | `crm_deal`, `crm_deal_stage_history`, `crm_pipeline_config` | **M4** | General Sales & Education/Telesales verified. `EducationPipelinePage:343` exposes `seed-education` on General Sales (`GR02-F-05`); `listDeals` unbounded N+1 (`GR02-H-05`). |
| **Product & Service Catalog + Price History** | `/catalog` | `NativeCrmController` (`/v1/crm/products`) | `crm_product_catalog_item`, `crm_product_price_revision` (`057`/`059`) | **M2–M3** | Basic CRUD works, **but Price History has 4 code bugs (`GR02-F-03`)**: missing `assertUuid` (500), raw `priceMinor` 100x USD display, cross-workspace modal state leak, missing `encodeURIComponent`; reset filter skips `statusFilter` (`GR02-C-01`); `0` PG behavioral tests (`GR02-F-02`); hidden from `sales`/`viewer` despite read permission (`GR02-A-02`). |
| **Orders, Payments & Revenue Attribution** | `/leads/:id` (`LeadOrdersPanel`), `/reports` | `RevenueContinuityController` | `crm_order`, `crm_payment_evidence`, `attribution_record` (`049`) | **M2–M3** | **P0 `GR02-F-01`:** PG attribution still sorts `computed_at DESC, id DESC` (UUID tiebreak); **P1 `GR02-F-04`:** zero Actor SoD & zero `idempotency_key`; no `/dispute` route; `cancelled` order overwritten on corroborate; `LeadOrdersPanel` hardcodes `VND`. |
| **Omnichannel Inbox (Pancake)** | `/inbox` | `SourceIntegrationController`, `PancakeConnectorController` | `source_connection`, `source_receipt`, `source_episode_link` | **M3** | Native Inbox & Pancake REST fixture verified, **but P0 `GR02-E-02` retained-history fallback bypasses demo/identity/synthetic guards** and **P1 `GR02-E-03` sends `maxMessages` as Pancake `current_count` offset**. `LIVE_VERIFIED = 0`. |
| **Advertising & Campaigns** | `/ads` | `AdsReportingController`, `LiveAdsReportingController` | `ads_reporting_observation`, `ads_reporting_delivery`, `ads_metric_revision` | **M3** | Meta MCP PG fixture readback proven. **P0 `GR02-E-01` TikTok MCP reporting unexecutable**; **P1 `GR02-E-04` Meta/TikTok OAuth missing `bindReportingAccount`**; Google MCP sidecar absent (`GR02-E-07`). `LIVE_VERIFIED = 0`. |
| **Integrations & Connection Center** | `/integrations` | `IntegrationEligibilityController`, `OAuthAuthorizationFlowController`, `UniversalRemoteMcpController`, `WorkspaceOAuthAppController` | `connector_credential`, `connector_sync_checkpoint`, `workspace_oauth_app`, `oauth_exchanged_grant` (`060`) | **M2** | Concise 3-stage UI exists, **but P0 `GR02-D-01` durable OAuth `060` is unwired & crashes PG**; `ConnectWizard` never sends `syncWindowDays`; `IntegrationEligibilityService` ignores workspace `redirectBaseUrl`. |
| **Reports (4 Perspectives)** | `/reports` | `ReportingController`, `CohortReportController` | `lead`, `crm_deal`, `crm_deal_stage_history`, `crm_order` | **M4** | Funnel Conversion, Funnel Status, Status Occurrence, Remaining Status all functional with dynamic Won stage. |
| **AI Copilot, Knowledge & Automation** | `/intelligence` | `CopilotController`, `KnowledgeController`, `AutomationController` | `knowledge_document`, `copilot_draft`, `automation_rule`, `governed_action_*` | **M3** | Deterministic 10/10 rubric passes; `MODEL_PROVIDER_MODE=disabled`. **P1 `GR02-G-01` prompt fence bypass** (`source_receipt` outside untrusted fence); **P1 `GR02-G-02`** no durable budget ledger; Automation full-table `audit_record` scan (`GR02-G-03`); Knowledge GIN index unused & default `approved` (`GR02-G-04`); UI missing correction submit & governed action list (`GR02-G-05`). |
| **Settings & Administration** | `/settings` | `StructuredFlexibilityController`, `DistributionPolicyController`, `AttentionPolicyController`, `WorkspaceInvitationController` | `workspace_business_profile`, `crm_custom_field_definition`, `distribution_policy`, `attention_policy`, `workspace_invitation` | **M4** | Starter Kits, custom fields, pipeline stages, invitations, policies work. Missing DB FK on `workspace_invitation` (`GR02-H-04`). |

---

## 2. Shadow Surfaces, Dead Code & Unwired Modules Confirmed

| Category | Exact Path / Symbol | Audit Verdict | Finding ID |
|---|---|---|---|
| **Shadow Legacy HTML Route** | `product/src/api/operator.controller.ts` (`/v1/operator`) | Mounted unconditionally in `AppModule`, renders inline `<script>` with zero CSP headers — bypasses React SPA hardening | `GR02-A-01` [P2] |
| **Unwired PG Store (Dead + Crashing)** | `product/src/infra/integration/pg-exchanged-oauth-grant.store.ts` (`570fe0f` / `060`) | Zero DI providers, zero callers, zero tests; guaranteed PG `23502` on `create()` and `cancel()` | `GR02-D-01` [P0] |
| **Unwired Fixture Controller** | `product/src/api/meta-lead-ads-fixture.controller.ts` | Lacks explicit `DEPLOYMENT_MODE` guard blocking staging/production exposure | `GR02-H-07` [P2] |
| **Orphan Frontend Components** | `frontend/src/modules/ads/PerformanceTable.tsx`, `frontend/src/modules/integrations/EpxPrerequisiteChecklist.tsx` | Zero imports across `frontend/src/**`; dead UI code | `GR02-A-02` [P3] |
| **API-Only Unreached Endpoints** | `pilot/lifecycle`, `pilot/feedback` in `PilotClosureController` | Implemented in backend, no active UI caller | `GR02-A-02` [P3] |
| **Skipped Migration Number** | Migration `058` | Gap between `057_crm_product_price_history` and `059_crm_product_price_history_integrity` (harmless to migrator, confusing to ops/audit) | `GR02-A-02` [P3] |

---

## 3. Structured Flexibility Doctrine Compliance Audit

Evaluating all 5 layers of the Owner's Product Design Doctrine (*Hard Core, Flexible Business Policies, Opinionated Defaults, Progressive Complexity*):

- **Layer 1 (Immutable Core):** Strong enforcement of `I-01..I-12` in domain core, **weakened at DB/Adapter boundaries** by missing `I-05` PG attribution sequence (`GR02-F-01`), missing `045` triggers (`GR02-H-04`), missing `049/053/060` FKs, and Pancake retained-history gate bypass (`GR02-E-02`).
- **Layer 2 (Standard Product):** Native CRM daily loop is clean and immediately usable, **degraded** by broken phone/email/Vietnamese search (`GR02-B-02`), Sales pagination-before-RBAC (`GR02-H-05`), and hardcoded `VND` in `LeadOrdersPanel` & `CreateDealDialog` (`GR02-F-05`).
- **Layer 3 (Business Starter Kits):** General Sales and Education/Telesales profiles work well; minor leak where `EducationPipelinePage:343` exposes `seed-education` on General Sales workspaces and `seedEducationCatalog` skips opening price revision rows (`GR02-F-05`).
- **Layer 4 (Governed Business Configuration):** Custom fields, pipeline stages, Distribution & Attention policies exist through typed APIs, **blocked in pilot** by `attention-feature-mode.ts:8` rejecting `pilot` mode (`GR02-B-01`).
- **Layer 5 (Personal Preferences):** Minimal saved view/filter preferences; `ProductCatalogPage` reset-filter bug (`GR02-C-01`) breaks filter UX.
