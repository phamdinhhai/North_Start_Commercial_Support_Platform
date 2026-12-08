# Wave 7 Product Acceptance Matrix (§15 Verification Charter)

**Date:** 2026-12-08  
**Branch:** `candidate/integrated-ads-j02-j01`  
**Scope:** Wave 7 — Structured Flexibility, Opinionated Defaults & Progressive Complexity (`CAP-W7-01..10`)  
**Governing Sources:** `docs/canonical/DOMAIN_INVARIANTS.md` (`I-01..I-12`), `ADR-005..013`, [PRODUCT_DESIGN_DOCTRINE.md](file:///D:/AI-for-Enterprise/ns-integrated-candidate/docs/north-star/PRODUCT_DESIGN_DOCTRINE.md), [CAPABILITY_DESIGN_DECISION_REGISTER.md](file:///D:/AI-for-Enterprise/ns-integrated-candidate/docs/architecture/CAPABILITY_DESIGN_DECISION_REGISTER.md), and baseline [PRODUCT-JOURNEY-REGISTER.md](file:///D:/AI-for-Enterprise/ns-integrated-candidate/docs/reports/product-operationalization/PRODUCT-JOURNEY-REGISTER.md).

---

## 1. Purpose & Verification Contract

This matrix translates §15 Product Acceptance into **executable verification checks** across Domain Unit tests, PostgreSQL 16 integration tests, HTTP/RBAC API contract tests, and Playwright UI journeys.

- **Fail-Closed Gate Rule:** Any violation of `I-01..I-12`, `ADR-006` RBAC/lead-scope, `ADR-008` Forecast-vs-Corroborated-Revenue separation, `ADR-011` non-mutating stage transitions, or `ADR-012` zero auto-merge causes an immediate **FAIL**, regardless of UI visual pass.
- **Verification Layers:**
  - `UNIT`: Pure domain & validator specs (`product/src/**/*.spec.ts`)
  - `PG16`: Durable PostgreSQL persistence, trigger immutability, concurrency & workspace isolation tests
  - `API`: Fastify/NestJS endpoint contract + role/scope authorization tests (`admin`, `manager`, `sales`, `viewer`, `ai`)
  - `E2E`: Live Chromium/Playwright journey verification against built frontend + backend

---

## 2. Seven Business Journey Acceptance Matrix (§15.1)

| Journey ID | Realistic Business Journey | Persona(s) | Capabilities Covered | Executable Verification Checks (Pass Criteria) | Verification Layers & Evidence Hook | Status |
|---|---|---|---|---|---|---|
| **W7-J01** | **Default Onboarding (`general_sales_default`)** | Workspace `admin` -> `sales` -> `manager` | `CAP-W7-01`, `03`, `04`, `05`, `08` | 1. Provision fresh workspace with zero manual schema edits; verify `crm_workspace_profile` defaults to `general_sales_default` (`operating_mode='native_crm'`, 5-stage pipeline, level codes OFF, Multi-Branch OFF).<br>2. Capture 1 real manual Lead (`acquisitionMode='claimed'`), hand off to `sales`, accept (`New -> Accepted`), log ContactAttempt (`Accepted -> Contacting`), schedule `WorkItem` (`Contacting -> FollowUp`).<br>3. Move Deal across pipeline stages; confirm same-hint move appends `crm_deal_stage_history` without mutating `CommercialState`, and cross-hint move triggers guided dual-intent confirmation (`ADR-011`).<br>4. Open all 4 reporting perspectives (`Funnel Conversion`, `Funnel Status`, `Status Occurrence`, `Remaining Status`); verify live counts match DB with zero empty-schema errors. | `PG16` + `API` + `E2E` (`w7-j01-default-onboarding`) | Pending W7 Execution |
| **W7-J02** | **Education / Telesales Starter-Kit Adaptation (`education_telesales_sashi`)** | Workspace `admin` + `manager` + `sales` | `CAP-W7-01`, `02`, `03`, `04`, `05`, `07`, `09` | 1. Activate `education_telesales_sashi` Starter Kit; verify 6-stage Admissions pipeline (`ADR-011` Part C), optional `L0..L8` level codes ON, Education custom field pack (`target_course`, `placement_level`, `intake_cohort`), and `crm_contact_point.is_shared_possible = true`.<br>2. Ingest two Inquiries sharing one guardian phone number; verify `crm_identity_candidate` (`evidence_tier='inferred'`, `status='pending_review'`) is created with **zero auto-merge** (`I-06`, `ADR-012`); Manager dismisses with `SHARED_GUARDIAN_PHONE` or links with mandatory evidence.<br>3. Advance Deal into `course_counseling` where `placement_level` is contextually mandatory; save using explicit `UNKNOWN` exception (`not_yet_asked`); verify stage move succeeds and Data Health visibly increments `UNKNOWN` count (`I-08`).<br>4. Execute Bulk Distribution Proposal (preview -> approve) for 5 unassigned Leads (`CAP-W7-07`) and create a second-course Repeat-Purchase episode from Customer 360 (`CAP-W7-09`), confirming new `leadId !== priorLeadId` (`I-01`, `I-07`). | `UNIT` + `PG16` + `API` + `E2E` (`w7-j02-education-starter-kit`) | Pending W7 Execution |
| **W7-J03** | **B2B Non-Code Business Model Switch (`b2b_consultative_sales`)** | Workspace `admin` + `sales` + `manager` | `CAP-W7-01`, `02`, `03`, `05`, `08`, `10` | 1. Without code deployment or core DDL changes, switch/configure a workspace to `b2b_consultative_sales` via Layer 4 API/UI.<br>2. Verify 6-stage consultative pipeline (`prospecting`..`proposal_negotiation`..`closed_won`/`closed_lost`), B2B custom field pack (`decision_maker_role`, `budget_range`, `target_go_live`), `defaultWinProbability` per stage, and `Organization` account panel rendered in Cockpit Zone 2 backed by `crm_organization` + `crm_customer_organization_link` (`051`).<br>3. Create 2 Deals (`VND` and `USD`) in open stages and 1 corroborated payment (`049`); verify Reports render `Weighted Forecast` strictly separated from `Claimed Won` and `Corroborated Revenue`, with zero cross-currency summation (`I-08`, `ADR-008`). | `PG16` + `API` + `E2E` (`w7-j03-b2b-non-code-switch`) | Pending W7 Execution |
| **W7-J04** | **Ordinary Sales — Zero Admin Clutter** | `sales` (and `viewer` negative check) | `CAP-W7-05`, `06`, `07`, `10` | 1. Log in as ordinary `sales` user; inspect navigation DOM and rendered views: confirm **0** Tier 1 Setup / Tier 2 Business Config / Tier 3 Advanced Admin links, tabs, or schema editors appear.<br>2. Direct API probes from `sales` token to Layer 4 config write endpoints (`PUT/POST /v1/crm/profile`, pipelines, custom fields, SLA config, Multi-Branch toggle, config rollback) and Bulk Distribution Proposal all fail closed with `403` (`ADR-006`).<br>3. Confirm `sales` can create/edit/pin personal Layer 5 Smart Views (`CAP-W7-06`), execute Bulk Stage Move **only** on own assigned Deals (`I-09`), and cannot see unassigned or peer Sales leads in Smart Views or reports. | `API` + `E2E` (`w7-j04-sales-zero-admin-clutter`) | Pending W7 Execution |
| **W7-J05** | **Authorized Admin — Progressive Disclosure & Impact Preview** | Workspace `admin` (`manager` read-only check) | `CAP-W7-01`, `02`, `04`, `10` | 1. Log in as `admin`; verify Settings opens on Tier 1 Basic Setup, Tier 2 Business Config is neatly organized, and Tier 3 Advanced Administration (Multi-Branch, Config Version History, CRM-connected Authority, Kill Switch) is collapsed/explicitly gated.<br>2. Attempt to retire a `PipelineStage` holding `>=2` open Deals and add a new contextual mandatory field: verify deterministic **Impact Preview** payload & modal accurately report affected open Deals/Leads count and block blind save without explicit confirmation + `changeReason`.<br>3. Commit change; verify `configVersion` increments (`v -> v+1`), immutable audit record stores `actorUserId`, `diffSummary`, and `changeReason`, and optimistic concurrency (`stale expectedConfigVersion`) returns `409 STALE_VERSION_CONFLICT`.<br>4. Confirm `manager` can read Version History/dry-run previews but receives `403` on mutating Layer 4 config. | `UNIT` + `PG16` + `API` + `E2E` (`w7-j05-admin-progressive-impact`) | Pending W7 Execution |
| **W7-J06** | **Security, History & Metric Preservation on Config Change** | Workspace `admin` + `manager` + cross-workspace attacker | `CAP-W7-01`, `02`, `08`, `10` | 1. Record baseline snapshot of existing `leadId`s, `LeadTransition` rows, `crm_deal_stage_history` rows, `crm_payment_evidence` rows, `attribution_record` rows, and `Status Occurrence` + `Corroborated Revenue` metrics.<br>2. Perform sequential Layer 4 changes: rename a stage, reorder stages, retire a stage, archive a custom field, toggle Multi-Branch ON then OFF, and execute an audited config **Rollback** (`version N+1` restoring prior version).<br>3. Re-query DB and all 4 reports: assert **zero** mutations/deletions to historical rows (`I-05`, `I-07`, `I-12`), `Status Occurrence` historical counts and `Corroborated Revenue` match baseline 100%, archived fields render read-only on old records, and cross-workspace config/Smart-View/report probes fail closed (`403`/`404`, `J-SEC-01`). | `PG16` + `API` + `E2E` (`w7-j06-history-security-preservation`) | Pending W7 Execution |
| **W7-J07** | **Zero Regression on Existing Integrated Workflows** | All roles (`admin`, `manager`, `sales`, `viewer`) | Baseline platform + all Wave 7 | 1. Execute full workspace verification commands: `npm run typecheck`, `npm test` (unit + PG16 integration suites), and `npm run build` in `product/` and frontend build/checks.<br>2. Re-verify all active L3/L2 baseline journeys in `PRODUCT-JOURNEY-REGISTER.md`: Auth (`J-AUTH-01..05`), External Platform & Sync (`J-EP-01..10`, `J-SYNC-01..05`), Core CRM/Inbox/Ads/Sales/Manager/AI/Security (`J-CRM-01..02`, `J-INBOX-01..02`, `J-ADS-01`, `J-SALES-01`, `J-MGR-01`, `J-AI-01`, `J-SEC-01`).<br>3. Verify zero edits to `docs/canonical/**` and zero relaxation of `ADR-007` §§2–5 outbound deny-all gates. | CI (`typecheck` + `vitest` + `PG16` + `build` + `E2E` regression) | Pending W7 Execution |

---

## 3. Measurable UX & Product Quality Targets (§15.2)

Every target below is directly measurable in automated Playwright E2E traces, API contract assertions, or deterministic fixture audits.

| Dimension | Metric | Target Threshold | Measurement Method |
|---|---|---|---|
| **Onboarding Effort** | Time & steps from empty workspace to first active Lead + live pipeline view (`general_sales_default` or Starter Kit) | **<= 3 setup actions** and **<= 5 minutes** human operator time (0 custom fields or pipelines required to start) | Timed E2E walkthrough on `W7-J01` & `W7-J02` from fresh workspace seed |
| **Task Completion Clicks** | Core daily Sales execution flows inside Lead & Care Cockpit: | | Counted in Playwright E2E traces on `W7-J01`, `W7-J02`, `W7-J04`: |
| | - Accept handoff (`New -> Accepted`) | **<= 2 clicks** | Action Rail -> Confirm |
| | - Log contact attempt + schedule next `WorkItem` | **<= 3 clicks** | Action Rail -> Log & Next Action -> Save |
| | - Guided stage move (same-hint / cross-hint dual confirm) | **<= 2 clicks** (same-hint) / **<= 3 clicks** (cross-hint confirm) | Stage selector -> Guided confirm modal |
| | - Open Repeat-Purchase / Renewal episode from Customer 360 | **<= 3 clicks** | Customer 360 -> New Commercial Episode -> Confirm |
| | - Switch / apply personal Layer 5 Smart View | **<= 2 clicks** | Smart View bar -> Select view |
| **Interaction Cost** | Cognitive & navigation overhead for everyday Sales & Managers | - **0** admin/settings screens visited in normal Sales workflows (`W7-J04`)<br>- **<= 1 click** from Cockpit Shell to open immutable Evidence / AI Citation Drawer<br>- **<= 8** prioritized field slots in Key Context Card (prevents vertical sprawl)<br>- **<= 2** confirmations for Controlled Bulk Operations (Select -> Preview -> Execute) | DOM inspection + Playwright step audit across `W7-J04` & `W7-J05` |
| **Configuration Burden** | Effort & safety for Workspace Admin adapting business model | - **0** schema edits required for Day-1 launch (`general_sales_default`)<br>- **1** Starter Kit selection to adopt Education or B2B model (`W7-J02`, `W7-J03`)<br>- **<= 3** actions + **1** deterministic Impact Preview confirm for Business Config edits (`W7-J05`)<br>- **100%** of Tier 3 Advanced controls collapsed/gated away from Tier 1 Basic Setup | Admin E2E audit (`W7-J02`, `W7-J03`, `W7-J05`) |
| **`UNKNOWN` Data Honesty** | Preservation of truth & non-fabrication (`I-08`, `I-12`, `ADR-008`) | - **100%** of business-configured contextual mandatory fields expose explicit `UNKNOWN` exception + structured reason enum<br>- **0** silent coercions of `UNKNOWN` into `"Other"`, `0`, or synthetic source strings<br>- **100%** strict API & UI separation of `Weighted Forecast`, `Claimed Won`, and `Corroborated Revenue` (0 blended headline totals; 0 mixed-currency sums)<br>- **100%** of `UNKNOWN` field/source/attribution counts visibly surfaced in Data Health & 4 Reporting Perspectives | `UNIT` + `API` schema assertions + `E2E` assertions on `W7-J02`, `W7-J03`, `W7-J06` |

---

## 4. Capability-to-Journey & Invariant Coverage Matrix

| Capability | Primary Journeys | Enforced Invariants & ADRs | Verification Gate |
|---|---|---|---|
| `CAP-W7-01` Configurable Pipelines, Level Codes & Sub-Status | `W7-J01`, `W7-J02`, `W7-J03`, `W7-J05`, `W7-J06` | `I-03`, `I-05`, `ADR-011`, `045` | `UNIT` + `PG16` + `API` + `E2E` |
| `CAP-W7-02` Field Taxonomy & Contextual Mandatory (`UNKNOWN`) | `W7-J02`, `W7-J03`, `W7-J05`, `W7-J06` | `I-05`, `I-08`, `I-12`, `ADR-009`, `045`, `051` | `UNIT` + `PG16` + `API` + `E2E` |
| `CAP-W7-03` Business Starter Kits (3 Presets) | `W7-J01`, `W7-J02`, `W7-J03` | `I-01..I-12`, `ADR-010`, `ADR-011`, `045` | `UNIT` + `PG16` + `E2E` |
| `CAP-W7-04` Governed Rotting & Stage SLA Policies | `W7-J01`, `W7-J02`, `W7-J05` | `I-03`, `I-05`, `ADR-007` §3, `048` | `UNIT` + `PG16` + `API` |
| `CAP-W7-05` Fixed-Shell + Configurable-Zone Cockpit | `W7-J01`, `W7-J02`, `W7-J03`, `W7-J04` | `I-01`, `I-02`, `I-03`, `I-07`, `I-08`, `I-09` | `API` + `E2E` |
| `CAP-W7-06` Smart Views & Personal Preferences (Layer 5) | `W7-J04`, `W7-J06` | `I-09`, `ADR-006`, `J-SEC-01` | `PG16` + `API` + `E2E` |
| `CAP-W7-07` Controlled Bulk Operations (Distribution & Stage Move) | `W7-J02`, `W7-J04` | `I-05`, `I-06`, `I-09`, `ADR-006`, `ADR-011` | `UNIT` + `PG16` + `API` + `E2E` |
| `CAP-W7-08` 4 Reporting Perspectives + Weighted Forecast Separation | `W7-J01`, `W7-J03`, `W7-J06` | `I-05`, `I-08`, `ADR-005`, `ADR-008`, `045`, `049` | `UNIT` + `PG16` + `API` + `E2E` |
| `CAP-W7-09` Repeat-Purchase & Renewal Episodes | `W7-J02` | `I-01`, `I-02`, `I-05`, `I-07`, `ADR-011`, `ADR-012` | `PG16` + `API` + `E2E` |
| `CAP-W7-10` Optional Branch/Campus & Governed Config Versioning | `W7-J03`, `W7-J04`, `W7-J05`, `W7-J06` | `I-05`, `I-09`, `I-12`, `ADR-006`, `ADR-013`, `051` | `PG16` + `API` + `E2E` |

---

## 5. Wave 7 Release & Sign-Off Gate Checklist

Wave 7 is eligible for acceptance sign-off only when every gate below records **PASS** with linked evidence:

- [ ] **Doctrine & Register Alignment:** `PRODUCT_DESIGN_DOCTRINE.md` and `CAPABILITY_DESIGN_DECISION_REGISTER.md` reviewed with zero unresolved conflicts against `I-01..I-12` and `ADR-005..013`.
- [ ] **All 7 Journeys Verified (`W7-J01..W7-J07`):** Executed against durable PG16 + built frontend with recorded logs/assertions; 0 skipped fail-closed security checks.
- [ ] **All §15.2 Quantitative Targets Met:** Onboarding effort, task completion clicks, interaction cost, configuration burden, and 100% `UNKNOWN` honesty verified without waivers.
- [ ] **Zero Canonical & Baseline Regression:** `docs/canonical/**` untouched; `npm run typecheck`, `npm test`, and `npm run build` pass cleanly; existing `PRODUCT-JOURNEY-REGISTER.md` L3 journeys remain green.
