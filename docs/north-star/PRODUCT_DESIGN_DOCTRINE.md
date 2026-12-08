# Product Design Doctrine — Structured Flexibility, Opinionated Defaults & Progressive Complexity

**Owner:** Product & Architecture  
**Status:** Active Operational Doctrine (Tier 2 — Strategic / Product Design)  
**Effective Date:** 2026-12-08  
**Authority Hierarchy:** Subordinate to Tier 1 `docs/canonical/DOMAIN_INVARIANTS.md` (`I-01..I-12`) and `docs/canonical/OPEN_DECISIONS.md`. Operationalizes `ADR-005..013` and `docs/north-star/NORTH_STAR.md`.  
**Implementation Grounding:** `045_native_crm_core_and_education_profile`, `048_workflow_automation_and_copilot`, `049_revenue_orders_payments_attribution`, `051_adr012_organization_and_identity_graph`.

---

## 1. Doctrine Statement & Strategic Mandate

North Start is a **Dual-Mode AI-Native CRM & Commercial Operations Platform** (`ADR-010`) built on one immutable revenue-continuity core. Its product design is governed by three coupled principles:

1. **Structured Flexibility:** Businesses differ in sales motion, terminology, qualification depth, and reporting vocabulary, yet share the same commercial physics (identity, evidence, handoff, execution, corroborated revenue). Flexibility is delivered through bounded, schema-validated configuration layers—never by letting tenants fork canonical semantics or by hardcoding one vertical into core code.
2. **Opinionated Defaults:** A new workspace must become operationally useful within minutes without designing pipelines, fields, or dashboards from scratch. Every configurable surface ships with a battle-tested default grounded in commercial best practice.
3. **Progressive Complexity:** Complexity is revealed only when an organization's scale, role authority, or operating model requires it. Everyday Sales operators see a calm, exception-driven workspace; Business Configuration and Advanced Administration stay out of their way.

> **Anti-Pattern Guardrail (`NORTH_STAR.md` §36):** North Start rejects both extremes—a rigid single-vertical tool hardcoded to one team's spreadsheet, and an unconstrained "blank-canvas enterprise builder" (`Pancake + Salesforce + Zapier + PowerBI`). Every configurable option must pass the commercial continuity test: *Does it clarify commercial meaning, preserve relationship continuity, strengthen follow-up execution, or improve honest revenue measurement?*

---

## 2. The Five Product Flexibility Layers

All product behavior, data structures, and UI controls belong to exactly one of five layers. Higher layers **never** override or weaken lower-layer guarantees.

| Layer | Name | Purpose & Scope | Mutability & Owner | Canonical / Implementation Anchors |
|---|---|---|---|---|
| **Layer 1** | **Immutable Core** | Frozen commercial truth, safety boundaries, identity separation (`Customer != ContactPoint != ExternalIdentity != Organization != Lead != Deal`), 7-state `CommercialState` & transition guards, `CommercialEvent` draft-only AI, Lead-scoped RBAC, `UNKNOWN` honesty, `corroborated` revenue rule, dual-mode CRM authority, outbound deny-all gate. | **Zero tenant toggles.** Changes require Owner-approved RFC/ADR. | `I-01..I-12`, `ADR-005..013`, `045`, `049`, `051` |
| **Layer 2** | **Standard Product** | Industry-neutral commercial operating system: Intake triad (Conversation / Manual / CSV + duplicate candidate review), Handoff & Acceptance, Attention/WorkItem SLA discipline, Approved Knowledge Base, Fixed Cockpit Shell, 4 Commercial Reporting Perspectives, bounded 5-rule advisory workflow automation, Data Health & Audit Trail. | Fixed platform behavior; parameterized only through Layer 4 slots. | `ADR-010`, `045`, `047`, `048`, `049` |
| **Layer 3** | **Business Starter Kits** | Curated, versioned business presets (`general_sales_default`, `education_telesales_sashi`, `b2b_consultative_sales`) bundling default pipelines, advisory `canonicalStateHint` maps, optional level codes, field packs, SLA thresholds, and cockpit zone layouts. | Platform-maintained presets; selected at onboarding or cloned into Layer 4. Never forked core code. | `crm_workspace_profile` (`045`), `ADR-010`, `ADR-011` |
| **Layer 4** | **Governed Business Configuration** | Workspace-scoped commercial policy: pipelines & stages, optional level codes & sub-status reasons, custom fields & contextual mandatory rules, stage rotting/SLA policies, cockpit content zones, bulk distribution policies, optional Branch/Campus scoping, CRM-connected mappings. | Versioned, impact-previewed, append-audited. Owned by Workspace `admin` (with bounded `manager` proposal/read per `ADR-006`). | `crm_workspace_profile`, `ADR-006`, `ADR-011`, `ADR-013` |
| **Layer 5** | **Personal Preferences** | User-local ergonomic choices: saved Smart Views, filter/sort presets, visible table columns, list density, default workspace tab, personal notification digest cadence. | Per `platform_user.id` within their `I-09` / `ADR-006` scope. Zero impact on shared truth or other users. | `ADR-006` (`platform_user`), `I-09` |

---

## 3. Opinionated Defaults & Progressive Disclosure

### 3.1 Opinionated Defaults
- Every new workspace initializes immediately with a complete, usable operating model (`general_sales_default` unless the admin selects `education_telesales_sashi` or `b2b_consultative_sales` during setup).
- Default pipelines, standard fields, stage SLAs, cockpit zones, and all four commercial reports work out of the box on Day 1 with zero schema authoring.
- Existing `education_training` workspaces (`045`) remain 100% compatible as the `education_telesales_sashi` lineage without breaking migrations or rewriting historical data.

### 3.2 Three Progressive Disclosure Tiers

| Disclosure Tier | Target Persona | Shown By Default? | Capabilities Surfaced | Guardrails |
|---|---|---|---|---|
| **Tier 1: Basic Setup** | Workspace `admin` (Day 1) | Yes (Onboarding & Settings Home) | Starter Kit selection, workspace operating mode (`native_crm` default), team members (`ADR-006`), product/course catalog (`crm_product_catalog`), connector setup. | Zero schema builders; Sales & Viewer never see Setup menus. |
| **Tier 2: Business Configuration** | Workspace `admin` (`manager` read/propose) | Collapsed inside Settings -> Business Config | Pipeline stages, advisory `canonicalStateHint`, optional level codes, sub-status/lost reasons, custom fields, contextual mandatory rules, stage rotting/SLA thresholds, cockpit content zones. | Validation against Layer 1 invariants + pre-commit Impact Preview + versioned save. |
| **Tier 3: Advanced Administration** | Workspace `admin` only | Explicitly gated behind Advanced section | Optional Branch/Campus organizational units, `CRM-connected Mode` field authority (`ADR-013`), config version diff/rollback, bulk distribution rules, integration schedules & credential keyring (`041`, `044`), kill switches (`048`). | Fail-closed RBAC (`403` for non-admin), mandatory reason & audit record, rollback safety. |

---

## 4. Pipeline & Status Architecture (`ADR-011` Compliance)

To prevent the classic CRM failure mode where Kanban labels, call outcomes, tasks, and executive funnel definitions collapse into one overloaded status dropdown, North Start enforces a **six-concept separation**:

| Concept | Layer | Purpose & Normative Semantics | Mutability / Governance Rule |
|---|---|---|---|
| **1. Canonical Commercial State** | Layer 1 | Frozen 7-state lifecycle: `New`, `Accepted`, `Contacting`, `FollowUp`, `Won`, `Lost`, `Unknown` (`ADR-011` Part A). | Mutated **only** via governed `transitionLead` satisfying `ADR-011` Part B matrix. Never mutated by AI (`I-03`) or drag-and-drop alone. |
| **2. Business Pipeline Stage** | Layer 4 | Operational workflow position on a `crm_deal` (`pipeline_id`, `stage_key`, `stageKind`, advisory `canonicalStateHint`, `defaultWinProbability`). | Appends `crm_deal_stage_history` (`045`). Cross-hint moves never mutate `CommercialState` silently; they return a guided dual-intent confirmation prompt (`ADR-011` Part C). |
| **3. Status Occurrence History** | Layer 1 | Append-only chronological record of every `LeadTransition` and `crm_deal_stage_history` entry (`from`, `to`, `actor`, `reason`, `evidenceRef`, `recordedAt`). | Strictly immutable (`I-05`). Powers Status Occurrence reporting, cycle-time analysis, and lossless audit even after stages are renamed or retired. |
| **4. Disposition / Sub-Status Reason** | Layer 2 / 4 | Structured operational explanation for *why* a state/stage/attempt ended as it did (e.g., `lostReasonCode`, `deferred_next_term`, `no_answer_3x`, `price_objection`). | Required on `Lost` and terminal corrections (`ADR-011`); optional sub-status codes attach to stage/contact events without multiplying canonical states. |
| **5. WorkItem / Attention Obligation** | Layer 2 | Concrete next action with owner, due date, commitment type (`buyer_commitment` / `seller_commitment`), and completion state. | Governs daily execution and overdue escalation (`048`). A Lead in `FollowUp` without an active `WorkItem` is surfaced as an execution gap—not hidden by a stage name. |
| **6. Presentation Level Codes** | Layer 3 / 4 | Optional shorthand business codes mapped 1:1 or N:1 over Pipeline Stages (e.g., `L0..L8` in Education/Telesales, `MQL/SAL/SQL` in B2B). | Pure presentation & reporting grouping layer. Disabled by default in `general_sales_default`; opt-in via Starter Kit or Business Config. Never replaces `CommercialState`. |

---

## 5. Field Taxonomy & Contextual Mandatory Fields

### 5.1 Three-Tier Field Taxonomy
- **System Fields (Layer 1 — Immutable):** Canonical identifiers and truth anchors (`leadId`, `customerId`, `workspaceId`, `commercialState`, `acquisitionMode`, `sourceChannel`, provenance & audit refs). Never deletable, re-typed, or suppressed from audit views.
- **Standard Fields (Layer 2 — Governed):** Universal commercial fields shared across verticals (`displayName`, `crm_contact_point` phone/email/zalo, `expected_value_minor`, `currency`, `product_id`, `lostReasonCode`, `nextActionDueAt`). Business Configuration may tune display labels, help text, and zone placement, but cannot corrupt storage semantics or currency integrity (`I-08`, `049`).
- **Custom Fields (Layer 3 / 4 — Typed Extensions):** Workspace-defined attributes attached to `customer`, `lead`, `deal`, or `organization` (`custom_fields` / `custom_field_values` JSONB in `045`/`051`). Restricted to typed primitives (`text`, `number`, `currency`, `date`, `single_select`, `multi_select`, `boolean`, `catalog_ref`) with bounded cardinality and validation schemas—no arbitrary unindexed blobs or formula scripts.

### 5.2 Contextual Mandatory Fields & Honest `UNKNOWN` Exception (`I-08`, `I-12`)
Hard mandatory forms at Day-1 intake cause operators to enter garbage (`"000"`, `"N/A"`, fake budgets) just to save a record. North Start therefore enforces **Contextual Mandatory Rules**:
1. **Context-Bound Enforcement:** A field is marked mandatory only at a specific operational gate (e.g., `target_course` required when entering `course_counseling`; `lostReasonCode` required when transitioning to `Lost`; `decision_maker_role` required before `proposal_sent`).
2. **Mandatory `UNKNOWN` Escape Hatch:** Every business-configured mandatory custom/standard field (except immutable system keys) **must** allow an explicit **`UNKNOWN` exception** carrying a structured `unknownReason` (`not_yet_asked`, `customer_declined`, `not_applicable`, `not_observed`, `redacted`) and optional note.
3. **Visible Truth Accounting:** Records saved with an `UNKNOWN` exception pass operational workflow unblocked, while Data Health and reporting explicitly count and surface `UNKNOWN` rates rather than silently coercing them into valid data (`I-08`).

---

## 6. Lead & Care Cockpit: Fixed Shell + Configurable Content Zones

To guarantee rapid adoption for Sales while supporting vertical context, the Lead & Care Cockpit separates invariant shell ergonomics from configurable content:

- **Fixed Workspace Shell (Layer 2 — Invariant):**
  1. *Identity & Continuity Header:* `Customer` vs `Lead` separation indicator (`I-01`), immutable `leadId` (`I-07`), canonical `CommercialState` badge (`ADR-011`), active pipeline stage + optional level code, owner, and rotting/SLA status.
  2. *Primary Action Rail:* Accept Handoff, Log Contact Attempt, Create/Complete `WorkItem`, Guided Stage/State Transition, and Governed AI Draft / KB Assist (`I-03`, `ADR-010` §4).
  3. *Evidence, Provenance & Audit Drawer:* Always reachable in one click; displays raw interaction citations, `CommercialEvent` confidence/evidence, `AssertionEnvelope` history, and duplicate-contact candidates (`ADR-012`). Never hideable by workspace config.
- **Configurable Content Zones (Layer 3 / 4):**
  1. *Key Context Card:* Admin-ordered subset of Standard + Custom fields relevant to immediate calls (bounded slot count to prevent scroll fatigue).
  2. *Vertical Relationship Panel:* Renders Starter-Kit / workspace domain context (e.g., Education student/guardian links & placement score; B2B `Organization` account & stakeholder roles via `051`).
  3. *Commercial Lineage Strip:* Preserves three-way separation (`Conversation Source`, `Acquisition Lineage`, `Revenue Attribution` — `I-02`) with explicit `UNKNOWN` badges.
  4. *Care Timeline Defaults:* Configurable default filter (e.g., all activity vs contact attempts + commitments) over immutable evidence.

---

## 7. Distribution, Attention, Rotting & SLA Governance

- **Distribution & Handoff:** Lead routing creates explicit **Distribution Proposals** or governed **Handoffs** (`ADR-006`: Manager/Admin assigns; Sales accepts `New -> Accepted`). Bulk distribution operates strictly through previewed, audited proposals—never silent ownership theft.
- **Attention & Bounded Workflow Automation (`048`):** Internal automation remains bounded to deterministic, advisory, kill-switchable rules (`UNASSIGNED_LEAD_ALERT`, `UNACCEPTED_HANDOFF_REMINDER`, `OVERDUE_WORKITEM_ESCALATION`, `ATTENTION_SLA_BREACH_ESCALATION`, `SYNC_SCHEDULE_DEGRADED_ALERT`) plus governed Stage Rotting signals.
- **Stage Rotting & SLA Policies:** Workspaces configure per-stage inactivity/SLA windows (`warningAfterHours`, `rottingAfterHours`) in Layer 4. Breaches surface visual rotting badges, manager exception queues, and append-only advisory findings (`workflow_automation_finding`).
- **Hard Autonomy Ceiling (`I-03`, `ADR-007` §3):** SLA and rotting policies **never** auto-mutate `CommercialState`, auto-close Leads to `Lost`, auto-reassign owners without policy-authorized human confirmation, or send outbound customer messages.

---

## 8. Four Standard Commercial Reporting Perspectives & Revenue Separation

Every workspace receives four Layer 2 reporting perspectives over immutable history (`I-05`, `045`, `049`), sliceable by pipeline, stage, optional level code, owner, source channel, or optional branch:

| Reporting Perspective | Business Question Answered | Calculation & Honesty Basis |
|---|---|---|
| **1. Funnel Conversion** | What share of a cohort progressed from stage/state A to B to Won? | Cohort-anchored unique `leadId` / `dealId` progression across canonical states or ordered pipeline stages; `UNKNOWN` provenance bucket shown explicitly. |
| **2. Funnel Status (Snapshot)** | Where do our currently active Leads and Deals stand right now? | Live projected count and value by `CommercialState`, `PipelineStage`, or Level Code; respects `I-09` visibility scope. |
| **3. Status Occurrence** | How many times did Leads/Deals enter each stage/state in period T? | Computed directly from append-only `LeadTransition` and `crm_deal_stage_history` (`045`); accurately reflects re-contacting, counseling cycles, and velocity without conflating occurrences with unique leads. |
| **4. Remaining Status (Backlog)** | How many open Leads/Deals remain unresolved in each stage, and how stale are they? | Non-terminal open records grouped by stage/state, rotting tier, and overdue `WorkItem` presence; highlights leakage and stalled queues. |

### Strict Separation of Forecast vs Claimed vs Verified Revenue (`I-08`, `ADR-005`, `ADR-008`, `049`)
Reporting APIs and dashboards **must never blend** estimated pipeline value with verified cash revenue:
1. **Weighted Forecast (Advisory Estimate):** `SUM(crm_deal.expected_value_minor * stage.defaultWinProbability)` per currency. Explicitly labeled *Forecast (Unverified)*; excluded from attribution.
2. **Claimed Commercial Outcome:** `Won` claims (`AssertionEnvelope claimed`), `crm_order.gross_amount_minor`, and unverified `crm_payment_evidence (verification_status = 'claimed')`.
3. **Verified (Corroborated) Revenue:** Strictly `crm_payment_evidence` with `verification_status = 'corroborated'` (`049`), net of corroborated refunds, grouped strictly per ISO currency (mixed currencies never summed). This is the **sole** revenue input eligible for `attribution_record` (`ADR-008`).

---

## 9. Optional Multi-Branch Complexity & Repeat-Purchase Episodes

- **Optional Branch / Campus Units:** Disabled by default so single-team SMBs face zero organizational overhead. Workspaces with multiple campuses, clinics, or regional branches enable optional Branch/Campus scoping under Tier 3 Advanced Administration (backed by workspace-scoped branch/organization units alongside `crm_organization` in `051`). Branch scoping filters pipelines, reports, and future `ManagerScope` (`ADR-006` fn. 1) without breaking `I-09` Lead-scoped Sales access or splitting the tenant.
- **Repeat-Purchase & Renewal Episodes (`I-01`, `I-07`, `ADR-012`):** Commercial reality includes returning students, second courses, renewals, and upsells. From Customer 360 (`crm_customer`), an authorized user initiates a **new `Lead` (fresh immutable `leadId`) + optional `Deal`** linked via append-only `crm_customer_lead_link` (`045`) tagged with `episodeKind` (`new_acquisition | repeat_purchase | renewal | upsell`). Closed historical Leads (`Won` / `Lost`) are never overwritten to represent a new purchase cycle (`ADR-011` Part B).

---

## 10. AI & Automation Governance Bounds

- **Draft-Only AI (`I-03`, `I-04`, `ADR-005`):** AI generates cited reply drafts, counseling briefs, next-action proposals, and `CommercialEvent` inferences strictly from workspace-scoped `approved` Knowledge Base revisions (`ADR-010` §4, `047`) and raw `InteractionEvidence`. Every AI suggestion requires `>= 1` evidence/KB citation and human confirmation before any canonical mutation.
- **No Arbitrary Automation Builder (`NCB-REJ-03`, `048`):** Workspaces tune thresholds and enable/disable bounded internal rules; they cannot author arbitrary executable scripts, webhooks-as-code, or autonomous state-mutating bots.
- **Outbound Safety (`ADR-007` §3):** External messaging and conversion exports remain deny-all unless separately authorized by per-capability ADR, consent proof, high-risk `admin` Separation of Duties (`ADR-006`), and kill switch.

---

## 11. Configuration Governance: Versioning, Impact Previews & Historical Compatibility

1. **Immutable Config Versioning:** Every Layer 4 change writes a new monotonically increasing workspace config version (`configVersion`, `actorUserId`, `changeReason`, `diffSummary`, `recordedAt`) to append-only audit history (`I-05`). Rollback creates a new version restoring a prior snapshot—never erasing history.
2. **Mandatory Pre-Commit Impact Preview:** Before committing structural Layer 4 changes (retiring/reordering a stage, changing `canonicalStateHint`, adding a contextual mandatory field, altering rotting thresholds or level codes), the system computes and displays a deterministic **Impact Preview** (count of affected active Deals/Leads, open WorkItems, and reporting mappings) requiring explicit `admin` confirmation.
3. **Lossless Historical Compatibility:**
   - Renaming or retiring a `PipelineStage`, Level Code, Sub-Status Reason, or Custom Field affects *new* selections only.
   - Historical `LeadTransition`, `crm_deal_stage_history`, `crm_payment_evidence`, and `attribution_record` rows preserve their original keys/labels/versions so past reports, cohorts, and audit trails remain reproducible and truthful (`I-05`, `I-12`).
   - Switching Starter Kits or operating modes (`native_crm` <-> `crm_connected`, `ADR-013`) never rewrites `leadId`, `customerId`, or historical assertions.

---

## 12. Doctrine Acceptance Criteria

A Wave 7 capability or UI surface conforms to this doctrine only when:
1. It is explicitly classified across Layers 1–5 and registered with all 10 governance fields in [CAPABILITY_DESIGN_DECISION_REGISTER.md](file:///D:/AI-for-Enterprise/ns-integrated-candidate/docs/architecture/CAPABILITY_DESIGN_DECISION_REGISTER.md).
2. Zero Layer 1 invariants (`I-01..I-12`) or ADR boundaries (`ADR-005..013`) are relaxed or made toggleable.
3. Everyday Sales operators encounter zero admin clutter (`Tier 1–3` progressive disclosure enforced in UI and API RBAC).
4. Every contextual mandatory field supports an honest, auditable `UNKNOWN` exception (`I-08`, `I-12`).
5. All 7 realistic business journeys and quantitative UX targets pass in [WAVE7-PRODUCT-ACCEPTANCE-MATRIX.md](file:///D:/AI-for-Enterprise/ns-integrated-candidate/docs/reports/product-operationalization/wave-7/WAVE7-PRODUCT-ACCEPTANCE-MATRIX.md).
