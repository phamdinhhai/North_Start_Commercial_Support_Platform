# Capability Design Decision Register — Wave 7 (§13 Governance)

**Owner:** Product & Architecture  
**Status:** Normative Architecture Register (Tier 2 — operationalizes `PRODUCT_DESIGN_DOCTRINE.md`)  
**Date:** 2026-12-08  
**Canonical & ADR Anchors:** `I-01..I-12` (`docs/canonical/DOMAIN_INVARIANTS.md`), `ADR-005..013`, `045_native_crm_core_and_education_profile`, `048_workflow_automation_and_copilot`, `049_revenue_orders_payments_attribution`, `051_adr012_organization_and_identity_graph`.

---

## Governance Overview (§13 Schema)

Every Wave 7 capability MUST specify all **10 mandatory §13 decision fields** before implementation:
`(1) Invariant / fixed semantics` · `(2) Standard Product behavior` · `(3) Recommended default` · `(4) Available business configuration (Layer 4)` · `(5) Available personal preferences (Layer 5)` · `(6) Advanced configuration requirements` · `(7) Configuration owner & authority` · `(8) Validation & dependency rules` · `(9) Historical compatibility` · `(10) UX justification (incl. rejected unnecessary options & rejected business-specific hardcoding)`.

| ID | Wave 7 Capability | Primary Doctrine Layer(s) | Key ADR / Schema Anchor |
|---|---|---|---|
| `CAP-W7-01` | Configurable Business Pipelines & Optional Level Codes / Sub-Status Reasons | L1 + L2 + L4 | `ADR-011`, `045` (`crm_deal`, `crm_deal_stage_history`) |
| `CAP-W7-02` | Field Taxonomy (System / Standard / Custom) & Contextual Mandatory Fields (`UNKNOWN`) | L1 + L2 + L4 | `I-08`, `I-12`, `045`, `051` |
| `CAP-W7-03` | Business Starter Kits (`general_sales_default`, `education_telesales_sashi`, `b2b_consultative_sales`) | L3 -> L4 | `ADR-010`, `ADR-011`, `045` (`crm_workspace_profile`) |
| `CAP-W7-04` | Governed Rotting & Stage SLA Policies | L2 + L4 | `I-03`, `ADR-007` §3, `048` |
| `CAP-W7-05` | Fixed-Shell + Configurable-Zone Lead & Care Cockpit | L2 + L3 + L4 | `I-01`, `I-02`, `I-09`, `ADR-010`, `051` |
| `CAP-W7-06` | Smart Views & Personal Preferences (Layer 5) | L5 (bounded by L1/L2) | `I-09`, `ADR-006` (`platform_user`) |
| `CAP-W7-07` | Controlled Bulk Operations (Bulk Distribution Proposals & Bulk Stage Move) | L2 + L4 | `ADR-006`, `ADR-011`, `I-05`, `I-09` |
| `CAP-W7-08` | Four Standard Commercial Reporting Perspectives + Weighted Forecast Separation | L1 + L2 + L4 | `I-05`, `I-08`, `ADR-008`, `045`, `049` |
| `CAP-W7-09` | Repeat-Purchase & Renewal Episodes (Customer 360 -> New Lead/Deal) | L1 + L2 | `I-01`, `I-07`, `ADR-011`, `ADR-012`, `045` |
| `CAP-W7-10` | Optional Branch / Campus Organizational Complexity & Governed Config Versioning | L4 (Tier 3 Adv) + L1 audit | `I-05`, `I-09`, `ADR-006`, `ADR-013`, `051` |

---

## CAP-W7-01: Configurable Business Pipelines & Optional Level Codes / Sub-Status Reasons

- **Invariant / fixed semantics:** Canonical 7-state `CommercialState` (`New`, `Accepted`, `Contacting`, `FollowUp`, `Won`, `Lost`, `Unknown`) and `ADR-011` Part B transition matrix are immutable (Layer 1). Moving `crm_deal.stage_key` NEVER directly mutates `CommercialState`; cross-`canonicalStateHint` moves require explicit human confirmation satisfying `ADR-011`. Every move appends `crm_deal_stage_history` (`I-05`, `045`).
- **Standard Product behavior:** Multi-pipeline support per workspace; ordered stages with `stageKey`, `displayName`, `stageKind` (`open|won|lost|deferred`), advisory `canonicalStateHint`, `defaultWinProbability` (0..100), optional `levelCode`, and structured sub-status/disposition reason catalogs (`lostReasonCode`, `subStatusReasonCode`).
- **Recommended default:** 5-stage `general_sales_default` pipeline (`new_inquiry`->`New`, `qualified`->`Accepted`, `consulting`->`Contacting`, `proposal_followup`->`FollowUp`, `closed_won`->`Won`, `closed_lost`->`Lost`), level codes **OFF**, standard 6 lost reasons.
- **Available business configuration (Layer 4):** Add/rename/reorder/retire stages, set `canonicalStateHint` & `defaultWinProbability`, toggle optional Presentation Level Codes (e.g., `L0..L8`, `MQL/SAL/SQL`), customize sub-status and lost reason catalogs.
- **Available personal preferences (Layer 5):** Toggle showing level-code pills on cards/rows; choose Kanban vs list grouping within authorized pipelines.
- **Advanced configuration requirements:** Multiple concurrent pipelines per workspace (e.g., New Sales vs Renewals), stage retirement migration mapping, CRM-connected external stage observation mapping (`ADR-013`).
- **Configuration owner & authority:** Workspace `admin` edits/publishes (`ADR-006`); `manager` read-only & may propose changes; `sales`/`viewer` read-only (403 on write).
- **Validation & dependency rules:** Every pipeline must have `>=1` `open` stage, `>=1` `won` stage (`hint=Won`), `>=1` `lost` stage (`hint=Lost`); unique `stageKey` per pipeline; `canonicalStateHint` must belong to closed 7-state enum; retiring a stage with active Deals triggers Impact Preview and blocks silent orphan states.
- **Historical compatibility:** Retired stages stay readable in `crm_deal_stage_history` and historical reports with `(Retired)` marker; renaming updates display label while preserving immutable `stageKey` and historical transition snapshot.
- **UX justification:** Keeps pipeline vocabulary natural for teams without corrupting cross-workspace truth. *Rejected unnecessary options:* per-stage custom scripting hooks, arbitrary non-canonical terminal states, per-user custom stages. *Rejected business-specific hardcoding:* hardcoding `L0..L8` Sashi codes or Education-only 6-stage enums into core domain code.

---

## CAP-W7-02: Field Taxonomy (System / Standard / Custom) & Contextual Mandatory Fields (`UNKNOWN`)

- **Invariant / fixed semantics:** System fields (`leadId`, `customerId`, `workspaceId`, `commercialState`, `acquisitionMode`, provenance/audit refs) are immutable (Layer 1). Every contextual mandatory Standard/Custom field MUST support an explicit `UNKNOWN` exception (`unknownReason` enum: `not_yet_asked`, `customer_declined`, `not_applicable`, `not_observed`, `redacted` + optional note) per `I-08`/`I-12`. PII contact points stay HMAC-digested and redacted in logs (`ADR-009`).
- **Standard Product behavior:** Typed field registry scoped to `customer`, `lead`, `deal`, or `organization` storing values in validated JSONB (`045`, `051`). Supported custom types: `text`, `number`, `currency`, `date`, `single_select`, `multi_select`, `boolean`, `catalog_ref`. Contextual mandatory rules evaluate at defined stage-entry or outcome gates.
- **Recommended default:** Zero custom mandatory fields at Day-1 intake; only `lostReasonCode` mandatory on `Lost` (`ADR-011`) and `displayName` + intake provenance on manual capture (`ADR-010`).
- **Available business configuration (Layer 4):** Create/edit/archive custom fields (bounded max 50 active per entity), configure select options, rename Standard field display labels, attach contextual mandatory rules to specific pipeline stages or terminal transitions.
- **Available personal preferences (Layer 5):** Choose visible columns and column order in list Smart Views (cannot hide required System identity/state cues in Cockpit Shell).
- **Advanced configuration requirements:** Field archival Impact Preview (referencing active mandatory rules, cockpit zones, or `ADR-013` external CRM mappings).
- **Configuration owner & authority:** Workspace `admin` creates/modifies/archives fields and mandatory rules; `manager` read-only; `sales`/`viewer` fill values within `I-09` Lead scope.
- **Validation & dependency rules:** Immutable `fieldKey` (snake_case, non-colliding with System/Standard keys); field type immutable once populated; cannot archive a field referenced by an active mandatory gate without first removing/updating the gate; `UNKNOWN` exception flag cannot be disabled.
- **Historical compatibility:** Archived custom fields stop appearing on new forms, remain visible read-only on historical records that contain values, and never purge JSONB history (`I-05`, `I-12`).
- **UX justification:** Eliminates fake-data form fatigue ("000", "N/A") while ensuring rich qualification data at the right moment. *Rejected unnecessary options:* arbitrary formula/computed script fields, cross-entity dynamic lookup DSL, disabling `UNKNOWN` escape hatch. *Rejected business-specific hardcoding:* baking `placement_score`, `parent_phone`, or `company_size` into core SQL columns on `lead`.

---

## CAP-W7-03: Business Starter Kits (`general_sales_default`, `education_telesales_sashi`, `b2b_consultative_sales`)

- **Invariant / fixed semantics:** Starter Kits are **Layer 3 configuration presets** that materialize Layer 4 settings in `crm_workspace_profile` (`045`). They NEVER alter `I-01..I-12`, canonical `CommercialState`, 6-entity separation (`ADR-012`), or RBAC (`ADR-006`).
- **Standard Product behavior:** Ships three versioned kits: (1) `general_sales_default` (5-stage general SMB sales, no level codes, minimal fields), (2) `education_telesales_sashi` (6-stage Admissions pipeline per `ADR-011` Part C, optional `L0..L8` level codes, student/guardian shared-phone `is_shared_possible=true`, course/level/schedule/intake fields), (3) `b2b_consultative_sales` (6-stage consultative pipeline `prospecting`->`discovery`->`solution_scoping`->`proposal_negotiation`->`closed_won`/`closed_lost`, `Organization` account panel enabled via `051`, B2B stakeholder/budget/timeline fields, weighted forecast probabilities).
- **Recommended default:** `general_sales_default` for brand-new generic workspaces; existing `education_training` workspaces (`045`) map seamlessly to `education_telesales_sashi` v1.
- **Available business configuration (Layer 4):** Select a Starter Kit at onboarding or apply/clone a kit as a new draft Layer 4 configuration version; customize any generated stage, field, SLA, or zone afterward.
- **Available personal preferences (Layer 5):** None (Starter Kits are workspace-level presets).
- **Advanced configuration requirements:** Switching kits on an active workspace with existing Deals requires explicit Tier 3 confirmation + Impact Preview (existing pipelines/fields preserved as archived/parallel rather than overwritten).
- **Configuration owner & authority:** Workspace `admin` only (`ADR-006`).
- **Validation & dependency rules:** Kit version pinned in `crm_workspace_profile`; applying a kit validates zero key collision with active pipelines/custom fields and runs through the same Layer 4 config validator.
- **Historical compatibility:** Applying or switching a Starter Kit creates a new config version and adds/activates new templates without mutating or deleting existing `crm_deal`, `crm_deal_stage_history`, `lead`, or `crm_customer` rows (`I-05`, `I-07`).
- **UX justification:** Delivers immediate vertical fit without forcing schema setup on Day 1 or locking North Start to a single industry. *Rejected unnecessary options:* public tenant marketplace for executable plugins/code bundles, live auto-mutating kit upgrades that overwrite admin edits. *Rejected business-specific hardcoding:* `if (workspace.profile === 'education')` branches inside domain state or identity engines.

---

## CAP-W7-04: Governed Rotting & Stage SLA Policies

- **Invariant / fixed semantics:** Rotting and SLA alerts are **advisory-only** (`I-03`, `048`). They NEVER auto-transition `CommercialState`, auto-close Leads to `Lost`, auto-reassign ownership, or send external customer messages (`ADR-007` §3). Every evaluation run and finding is append-only (`048`).
- **Standard Product behavior:** Evaluates active non-terminal Deals/Leads against per-stage inactivity timers (`warningAfterHours`, `rottingAfterHours`) alongside the 5 bounded workflow automation rules (`048`), surfacing visual aging badges in Cockpit/Pipeline/Remaining Status reports and manager exception queues.
- **Recommended default:** Default stage SLAs enabled with conservative thresholds (e.g., `New/Inquiry` warning 4h / rotting 24h; active stages warning 48h / rotting 120h); kill switch `false`.
- **Available business configuration (Layer 4):** Configure per-stage `warningAfterHours` and `rottingAfterHours`, toggle per-stage rotting tracking, choose business-hours calendar (optional simple Mon–Sat/Mon–Fri window), and tune the 5 bounded `workflow_automation_rule` thresholds (`048`).
- **Available personal preferences (Layer 5):** Filter Smart Views by rotting status (`Healthy`, `Warning`, `Rotting`) and choose personal reminder digest grouping.
- **Advanced configuration requirements:** Workspace automation kill switch (`workflow_automation_workspace_state.kill_switch_active`, `048`), dry-run preview of threshold changes before activation.
- **Configuration owner & authority:** Workspace `admin` configures policies & kill switch; `manager` may view findings/exceptions and run dry-run previews (`ADR-006`).
- **Validation & dependency rules:** `1 <= warningAfterHours < rottingAfterHours <= 4320` (180 days); terminal stages (`won`, `lost`) cannot have active rotting timers; dry-run preview required if change immediately flags `>25%` of open pipeline.
- **Historical compatibility:** Past `workflow_automation_run` and `workflow_automation_finding` rows remain immutable (`048`); threshold changes apply forward to new evaluation runs and live aging badges only.
- **UX justification:** Gives Sales and Managers immediate exception-driven focus ("what is going stale?") without noisy alert storms or dangerous auto-closures. *Rejected unnecessary options:* arbitrary Zapier/DSL triggers, auto-close after N days, auto-SMS/Zalo customer nudges. *Rejected business-specific hardcoding:* hardcoded 2-hour telesales call timer applied to slow B2B enterprise deals.

---

## CAP-W7-05: Fixed-Shell + Configurable-Zone Lead & Care Cockpit

- **Invariant / fixed semantics:** The Fixed Workspace Shell (Identity Header showing `Customer != Lead` & `leadId`, canonical `CommercialState`, Primary Action Rail, immutable Evidence/Provenance/Audit Drawer, duplicate-candidate banner per `ADR-012`) is **non-removable and non-reorderable** (Layer 2 enforcing `I-01`, `I-02`, `I-03`, `I-05`, `I-07`, `I-08`, `I-09`).
- **Standard Product behavior:** Single unified Lead & Care Cockpit rendering Fixed Shell + 4 bounded Configurable Content Zones: (1) Key Context Card (up to 8 prioritized fields), (2) Vertical Relationship Panel (`Organization` / Guardian / Course context), (3) Commercial Lineage Strip (3-way `I-02` view), (4) Care Timeline & Commitments feed.
- **Recommended default:** Populated directly from active Starter Kit (e.g., `general_sales_default` shows product, value, source, next action; `education_telesales_sashi` highlights target course, placement level, guardian contact; `b2b_consultative_sales` highlights `Organization`, stakeholder role, budget/timeline).
- **Available business configuration (Layer 4):** Select up to 8 Standard/Custom fields for Key Context Card, choose Vertical Relationship Panel preset (`standard_contact`, `education_household`, `b2b_organization`), set default Care Timeline filter.
- **Available personal preferences (Layer 5):** Collapse/expand secondary side panels locally; choose compact vs comfortable reading density; toggle Care Timeline filter per session.
- **Advanced configuration requirements:** Per-pipeline Cockpit Zone overrides (only when workspace runs `>=2` distinct pipelines).
- **Configuration owner & authority:** Workspace `admin` edits zone layouts; `sales`/`manager`/`viewer` consume strictly within `I-09` Lead scope.
- **Validation & dependency rules:** Every configured field slot must reference an active System/Standard/Custom field; max 8 slots in Key Context Card (enforces low cognitive load); Fixed Shell components cannot be hidden via API or config payload.
- **Historical compatibility:** If a configured custom field is later archived, the Cockpit gracefully omits empty slots on new leads and renders historical values in a read-only "Archived Details" section without errors.
- **UX justification:** Balances instant vertical relevance with rock-solid Sales muscle memory and constant visibility of trust/evidence cues. *Rejected unnecessary options:* free-form drag-and-drop page-builder grid, custom CSS/HTML widgets, hiding Evidence or `UNKNOWN` badges. *Rejected business-specific hardcoding:* separate `/education-cockpit` vs `/b2b-cockpit` frontend pages.

---

## CAP-W7-06: Smart Views & Personal Preferences (Layer 5)

- **Invariant / fixed semantics:** Layer 5 preferences are strictly user-scoped (`platform_user.id`) and **always intersected server-side with `ADR-006` / `I-09` Lead-scoped RBAC**. A saved view NEVER expands data visibility, mutates shared records, or leaks across workspaces (`J-SEC-01`).
- **Standard Product behavior:** Built-in system views ("My Active Leads", "Overdue Follow-ups", "Rotting Deals", "Unaccepted Handoffs", "Needs Duplicate Review" for manager/admin) plus personal saved Smart Views (filter + sort + columns + density).
- **Recommended default:** Default landing view for `sales` = "My Active Leads" sorted by `overdue WorkItem` then `rotting severity`; for `manager`/`admin` = "Team Exceptions & Queue".
- **Available business configuration (Layer 4):** Admin/Manager may publish up to 10 **Workspace Recommended Views** (read-only shared templates that users can pin or clone locally, still filtered by each viewer's `I-09` scope).
- **Available personal preferences (Layer 5):** Save/rename/delete personal Smart Views (max 25/user), pick visible table columns & order, set sort order, density (`compact|comfortable`), default landing view, and notification digest cadence.
- **Advanced configuration requirements:** None (explicitly kept lightweight and non-admin).
- **Configuration owner & authority:** Each authenticated user owns their own Layer 5 preferences; `admin`/`manager` own Workspace Recommended Views only.
- **Validation & dependency rules:** Filter criteria validated against closed operator allowlist (`eq`, `in`, `range`, `is_unknown`, `rotting_tier`) and active field keys; zero raw SQL or arbitrary expressions; workspace + user ID derived exclusively from verified session (`ADR-006`).
- **Historical compatibility:** If a workspace retires a stage or archives a custom field referenced in a saved Smart View, the view loads safely with a non-blocking banner showing the retired filter criterion rather than failing with 400/500.
- **UX justification:** Gives every Sales rep a personalized daily cockpit ("my high-intent callbacks today") with zero admin tickets. *Rejected unnecessary options:* user-created shared SQL views, cross-user preference pushing, custom theme color editors. *Rejected business-specific hardcoding:* hardcoded "Today's Telesales Call List" screen that cannot adapt to B2B account reviews.

---

## CAP-W7-07: Controlled Bulk Operations (Bulk Distribution Proposals & Bulk Stage Move)

- **Invariant / fixed semantics:** Every bulk operation is **previewed, bounded, RBAC-checked per record, and individually audited** (`I-05`, `I-09`, `ADR-006`, `ADR-011`). Bulk Stage Move NEVER silently mutates `CommercialState` across `canonicalStateHint` boundaries; Bulk Distribution creates explicit governed handoffs/assignments without bypassing recipient acceptance (`New -> Accepted`). Zero bulk delete or bulk identity merge (`I-06`).
- **Standard Product behavior:** Two strictly bounded bulk actions: (1) **Bulk Distribution Proposal** (assign/reassign selected unassigned or managed Leads to target `sales` owners using manual split or round-robin preview), (2) **Bulk Stage Move** (move selected Deals within a single pipeline to a target stage, with per-item eligibility check showing which Deals pass same-hint moves, which require explicit dual-intent `CommercialState` confirmation + evidence/reason, and which are skipped due to missing contextual mandatory fields unless `UNKNOWN` reason is provided).
- **Recommended default:** Max batch size `50` items per execution; mandatory dry-run preview modal showing exact per-record eligibility (`eligible`, `needs_state_confirm`, `blocked`) before execution.
- **Available business configuration (Layer 4):** Configure bulk batch cap (`10..100`, default `50`), enable/disable round-robin suggestion helper for distribution proposals, require mandatory reason text on bulk reassignments.
- **Available personal preferences (Layer 5):** None.
- **Advanced configuration requirements:** Optional Branch/Campus eligibility filter when Multi-Branch is enabled (`CAP-W7-10`).
- **Configuration owner & authority:** Config owned by `admin`. Runtime execution: Bulk Distribution Proposal = `admin` & `manager` (within managed scope, `ADR-006`); Bulk Stage Move = `admin`, `manager` (managed scope), and `sales` strictly on their own assigned Deals (`I-09`) with same-hint / valid `ADR-011` guards. `viewer` and `ai` = 403 (`UNAUTHORIZED_ACTOR` / `AI_MUTATION_FORBIDDEN`).
- **Validation & dependency rules:** Atomic per-item evaluation with deterministic partial-failure report (never silent drop); all selected IDs verified in caller's workspace; target owners must hold active `sales`/`manager`/`admin` workspace membership (`ADR-006`); bulk terminal correction (`Won`/`Lost` reopen) strictly restricted to `manager`/`admin` with supersession reason (`ADR-011`).
- **Historical compatibility:** Each affected Lead/Deal receives its own standard append-only `crm_deal_stage_history`, `LeadTransition`, or handoff audit record tagged with `bulkOperationBatchId` so every record's lineage remains individually inspectable and reversible (`I-05`).
- **UX justification:** Eliminates tedious 1-by-1 lead distribution after ad bursts or CSV imports while preserving strict governance. *Rejected unnecessary options:* unbounded "select all 10,000 rows" background mutations, bulk delete, bulk auto-merge, AI-triggered bulk execution. *Rejected business-specific hardcoding:* hardcoded telesales round-robin queue with no manager preview.

---

## CAP-W7-08: Four Standard Commercial Reporting Perspectives + Weighted Forecast Separation

- **Invariant / fixed semantics:** Four perspectives (`Funnel Conversion`, `Funnel Status`, `Status Occurrence`, `Remaining Status`) are computed strictly over append-only truth (`I-05`, `045`, `049`). **Weighted Forecast**, **Claimed Outcomes (`Won`/Orders)**, and **Verified (Corroborated) Revenue (`crm_payment_evidence.verification_status = 'corroborated'`)** MUST remain structurally separated in API contracts and UI (`I-08`, `ADR-005`, `ADR-008`). Mixed currencies are never summed (`049`). `UNKNOWN` cohorts/sources are always rendered explicitly.
- **Standard Product behavior:** Out-of-the-box Commercial Analytics workspace providing all 4 views sliceable by date range, pipeline, canonical state vs pipeline stage vs optional level code, owner, acquisition channel, and optional branch—with clear provenance labels (`Forecast [Unverified]`, `Claimed Won`, `Corroborated Revenue`, `Attribution Credit [Model X]`).
- **Recommended default:** Default report date window = last 30 days (aligned with `ADR-008` attribution lookback); default grouping = active Pipeline Stages with toggle to Canonical States (and Level Codes if enabled); Forecast shown in a separate card from Corroborated Revenue.
- **Available business configuration (Layer 4):** Configure per-stage `defaultWinProbability` (0..100%) for Weighted Forecast, default aging buckets for Remaining Status (default `0-2d`, `3-7d`, `8-14d`, `15d+`), and whether Level Code rollup appears in report selectors.
- **Available personal preferences (Layer 5):** Saved report filter presets (date window, pipeline, grouping toggle) scoped to user's `ADR-006` / `I-09` visibility.
- **Advanced configuration requirements:** Multi-model Attribution comparison view (`last_qualifying_touch` vs `first_touch`, `ADR-008`), Branch/Campus rollup dimension (`CAP-W7-10`).
- **Configuration owner & authority:** Workspace `admin` edits forecast probabilities & aging buckets; `admin`/`manager` view workspace/managed-scope reports; `sales`/`viewer` see strictly their own assigned Lead scope (`I-09`).
- **Validation & dependency rules:** Win probability `0..100` integer (`won=100`, `lost=0` enforced); API returns separate typed objects (`weightedForecastByCurrency`, `claimedWonByCurrency`, `corroboratedRevenueByCurrency`)—no combined `totalRevenue` field; synthetic workspace data never mixed with `real` workspace metrics (`ADR-010`).
- **Historical compatibility:** `Status Occurrence` and `Funnel Conversion` read immutable `LeadTransition` and `crm_deal_stage_history` (`045`), preserving exact historical counts even after stages are renamed, reordered, or retired; `attribution_record` rows stay immutable per `model_version` (`049`).
- **UX justification:** Answers the four real commercial questions managers ask every week without turning North Start into a generic BI tool (`NORTH_STAR.md` §36). *Rejected unnecessary options:* free-form SQL/BI drag-and-drop chart builder, blending weighted forecast with verified cash, hiding `UNKNOWN` source slices. *Rejected business-specific hardcoding:* Education-only "Enrolled Students per Class" LMS report.

---

## CAP-W7-09: Repeat-Purchase & Renewal Episodes (Customer 360 -> New Lead/Deal)

- **Invariant / fixed semantics:** Strictly enforces `I-01` (`Customer != Lead`) and `I-07` (each commercial/acquisition episode gets its own immutable `leadId`). A repeat purchase, second course, renewal, or upsell MUST create a **new `Lead`** (and optional `Deal`) linked to the existing `crm_customer` via append-only `crm_customer_lead_link` (`045`), NEVER overwriting or silently reopening a previous closed `Won`/`Lost` episode (`ADR-011` Part B).
- **Standard Product behavior:** Customer 360 page displays the person (`crm_customer`), shared/personal `crm_contact_point`s, linked `crm_organization`s (`051`), full chronological list of prior `Lead` episodes & corroborated orders (`049`), and a one-click **"New Commercial Episode"** action (`episodeKind`: `repeat_purchase | renewal | upsell | referral_new`) that initializes a fresh `Lead` + optional `Deal` in the chosen pipeline while preserving prior relationship history.
- **Recommended default:** Available in all Starter Kits; defaults to active primary pipeline (or dedicated Renewal pipeline if configured) with `acquisitionMode = 'claimed'` / `'user_confirmed'`, `sourceChannel` explicitly chosen or `UNKNOWN`, and `priorEpisodeRef` recorded as lineage context without fabricating ad attribution (`I-02`).
- **Available business configuration (Layer 4):** Enable a dedicated Renewal/Upsell pipeline, configure default `episodeKind` labels, and optionally copy non-ephemeral customer/organization attributes (never copying prior `CommercialState`, `Won` outcomes, or ad click IDs).
- **Available personal preferences (Layer 5):** Filter Customer 360 timeline by episode kind or open vs closed episodes.
- **Advanced configuration requirements:** None (core continuity workflow).
- **Configuration owner & authority:** Layer 4 pipeline defaults owned by `admin`. Runtime episode creation: `admin`, `manager`, and `sales` (for Customers linked to their authorized scope per `I-09`); `viewer`/`ai` prohibited (`ADR-006`).
- **Validation & dependency rules:** Requires valid `customerId` in same workspace, explicit `episodeKind`, valid pipeline/stage, and mandatory `evidenceRef` + `reason` on `crm_customer_lead_link` (`045` constraint); `newLeadId !== priorLeadId` asserted; attribution for the new episode starts fresh (`ADR-008`).
- **Historical compatibility:** All prior `Lead`s, `LeadTransition`s, `crm_order`s, and `attribution_record`s remain untouched and linked to the same `crm_customer`, giving true lifetime commercial history without data corruption (`I-05`).
- **UX justification:** Lets teams handle returning students, multi-course enrollments, and B2B renewals cleanly in 2 clicks without losing acquisition ROI accuracy. *Rejected unnecessary options:* "Reset Lead to New" destructive button, auto-cloning closed deals on a timer without human trigger. *Rejected business-specific hardcoding:* "Next Semester Enrollment" button hardcoded only for Education.

---

## CAP-W7-10: Optional Branch / Campus Organizational Complexity & Governed Config Versioning

- **Invariant / fixed semantics:** Multi-branch is **strictly opt-in** (Layer 4 Tier 3 Advanced) and NEVER splits workspace isolation, rewrites `leadId`/`customerId`, or weakens `I-09` Lead-scoped Sales access. Every Layer 4 config mutation writes an immutable, monotonically versioned snapshot (`configVersion`, `actorUserId`, `changeReason`, `diffSummary`, `recordedAt`) with mandatory pre-commit Impact Preview (`I-05`).
- **Standard Product behavior:** Single-unit mode by default (zero Branch UI anywhere). When Multi-Branch / Campus is enabled, workspaces define lightweight `branch_unit` scopes (harmonized with `crm_organization` / `workspace_id`), tag Leads/Deals/Teams optionally with `branchId` (default `UNKNOWN` / `unassigned` if omitted—never fabricated), and filter queues & all 4 reports by branch. Governed Config Versioning records every Layer 4 change across `CAP-W7-01..10`, supports diff inspection, and supports audited rollback (creating `version N+1` restoring version `K`).
- **Recommended default:** Multi-Branch **OFF** by default; Config Versioning **ALWAYS ON** transparently in Settings -> Advanced -> Version History.
- **Available business configuration (Layer 4):** Toggle Multi-Branch mode ON/OFF (Tier 3 Advanced), create/rename/deactivate branches/campuses, assign default branch per intake channel/connector, inspect config version diffs, execute audited rollback.
- **Available personal preferences (Layer 5):** Choose preferred Branch filter inside personal Smart Views and reports (when Multi-Branch is enabled and within user's authorized scope).
- **Advanced configuration requirements:** Gated strictly under Tier 3 Advanced Administration; turning Multi-Branch ON/OFF or rolling back a config version requires deterministic Impact Preview + mandatory `changeReason`.
- **Configuration owner & authority:** Workspace `admin` exclusively (`ADR-006`); `manager` read-only on Version History and Branch filters; `sales`/`viewer` zero access to Admin/Versioning APIs (`403`).
- **Validation & dependency rules:** Deactivating a branch with open Leads/Deals surfaces Impact Preview (historical records retain `branchId` read-only); rollback validates against current Layer 1 schema invariants and never deletes existing `crm_deal_stage_history` or `custom_field_values`; optimistic `expectedConfigVersion` prevents concurrent admin overwrite (`STALE_VERSION_CONFLICT`).
- **Historical compatibility:** Config versions are append-only (`UPDATE`/`DELETE` prohibited); rollback appends a new version rather than erasing prior versions. Disabling Multi-Branch hides branch selectors from UI while preserving historical `branchId` tags on past records (`I-05`, `I-12`).
- **UX justification:** Keeps small single-site teams uncluttered while letting multi-campus schools or regional sales orgs scale safely with enterprise-grade config auditability. *Rejected unnecessary options:* deep recursive org-chart trees (parent/child/cost-center hierarchies), per-branch forked billing/tenants, destructive config reset. *Rejected business-specific hardcoding:* mandatory "Campus" dropdown forced onto single-office B2B or online SMBs.
