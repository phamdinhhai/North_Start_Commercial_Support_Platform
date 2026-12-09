# ADR-010 — Operational Scope Expansion and Dual-Mode AI-Native CRM (Supersedes ADR-007 §1)

**Date:** 2026-12-08
**Status:** Accepted — Owner approval (`Phạm Đình Hải`) 2026-12-08; applied via `CANONICAL-AMENDMENT-PACKAGE-2026-12-08.md`
**Supersedes:** `ADR-007` §1 (active product scope layer only). `ADR-007` §§2–5 (platform foundation hygiene, outbound/consequential deny-all capability gate, Pancake official API order, private API prohibition) remain **in full force**.
**Related:** `I-01..I-12` · `ADR-005`, `ADR-006`, `ADR-007`, `ADR-008`, `ADR-009`, `ADR-011`, `ADR-012`, `ADR-013` · `PRODUCT_CONSTITUTION.md` · `NORTH_STAR.md` §§15, 30, 31, 36 · `CANONICAL-AMENDMENT-PACKAGE-2026-12-08.md`

---

## Context

Under `ADR-007` §1 (2026-11-18), North Start constrained active product scope to a minimal CRM-lite LVP overlay (`Conversation input -> Context handoff -> Sales action -> Next action/follow-up -> Minimal outcome assertion`) using synthetic or manual pilot fixtures, treating CRM operational primitives as deferred until an external CRM existed.

Field validation with target SMB commercial teams — beginning with **Education / Training** admissions teams — shows two structural realities:

1. Most target SMBs do **not** run HubSpot, Salesforce, or Twenty. Leaving them with an overlay-only LVP forces them to keep shadow spreadsheets for lead intake, admissions pipeline stages, course counseling notes, knowledge lookup, and enrollment tracking — breaking commercial continuity at the exact moment Sales takes ownership.
2. Mature organizations that already run an external CRM still need North Start as their evidence-backed commercial continuity, conversation intelligence, and CRM truth/hygiene layer (`NORTH_STAR.md` §§31–32).

Splitting these needs into two separate domain models would duplicate invariants and break migration when a Native CRM customer later connects an external CRM. Therefore, the Product Owner directed drafting an operational scope expansion elevating North Start into an **AI-native CRM & Commercial Operations Platform** operating in **Dual Modes on ONE shared canonical domain**, while keeping all frozen invariants (`I-01..I-12`) and external provider/outbound safety gates strictly intact.

---

## Options

1. **Remain CRM-lite overlay only (`ADR-007` §1 unchanged):** Preserves minimal surface, but cannot serve CRM-less SMBs as a real daily operating system and forces shadow spreadsheets for lead intake, pipelines, and knowledge lookup.
2. **Build a separate Native CRM product / schema beside the continuity overlay:** Fast short-term UI freedom, but creates split identity semantics, breaks `Customer != Lead` (`I-01`), and makes transitioning to an external CRM destructive.
3. **Dual-Mode AI-Native CRM & Commercial Operations Platform on ONE shared canonical domain (Selected):** One canonical domain (`Customer`, `Lead`, `CommercialEvent`, `AssertionEnvelope`, `CommercialState`, `Evidence`, `Audit`) powers both **Native CRM Mode** and **CRM-connected Mode**, with vertical Business Profiles (starting with `education_training`) layered as configuration rather than forked core logic.

---

## Decision

### 1. Product Category & Dual Modes on One Canonical Domain

North Start operates as an **AI-native CRM & Commercial Operations Platform** preserving closed-loop revenue continuity across **two explicit workspace operating modes** over the same canonical domain:

| Dimension | Mode A: **Native CRM Mode** (Primary Default) | Mode B: **CRM-connected Mode** (Optional Sync) |
|---|---|---|
| **Primary System of Record** | North Start is the primary commercial System of Record (`Customer`, `Organization`, `ContactPoint`, `Lead`, `Deal`, `PipelineStage`, `WorkItem`, `Approved Knowledge Base`, `Outcome`). | External CRM (HubSpot first ADAPT target; Salesforce/JSforce; Twenty projection) holds external CRM records under `ADR-013` authority boundaries. |
| **Canonical Semantics Owner** | North Start (`I-01..I-12`). | North Start (`I-10`, `I-11`) — Commercial Events, Evidence, Provenance, `CommercialState`, Handoff, Acquisition Lineage, Revenue Attribution, and Data Health remain North Start authoritative. |
| **Identity & Lead ID** | Immutable `leadId` (`I-07`); `Customer != Lead` (`I-01`); zero auto-merge (`I-06`, `ADR-012`). | Identical canonical `leadId` and identity rules; external CRM IDs stored in `ExternalObjectMapping` (`ADR-013`). |
| **Workspace Transition** | Workspaces may enable or disable `CRM-connected Mode` via admin-gated configuration (`ADR-006`) without rewriting `leadId`, collapsing entities, or mutating append-only audit history (`I-05`). | Disconnecting an external CRM degrades cleanly to Native CRM Mode while preserving all observed external assertions as historical evidence (`I-12`). |

### 2. First Default Business Profile — Education / Training (`education_training`)

Vertical customization is modeled as a versioned **Business Profile** (`workspace.businessProfile = 'education_training'`) layered above the industry-neutral canonical core:

- Supplies the default configurable **6-stage Admissions Pipeline** (`ADR-011` Part C: `inquiry_received` -> `level_assessment` -> `course_counseling` -> `awaiting_enrollment` -> `enrolled_won` / `deferred_lost`).
- Supplies structured vertical custom field packs (e.g., target program/course, current proficiency level, placement assessment score, study schedule preference, intake cohort, student vs guardian contact role) stored without overloading canonical core columns.
- Explicitly supports **guardian/parent shared-phone reality** by keeping `Customer != ContactPoint != Lead` and prohibiting phone-keyed auto-merge (`ADR-012`).
- Future verticals (e.g., B2B services, clinic/aesthetic, automotive) plug in as additional profiles without altering `I-01..I-12`.

### 3. Governed Real Lead Intake in `real` Workspaces

To operate as a real Native CRM, `real` workspaces are authorized to ingest real Leads through **three governed intake paths**, all enforcing workspace isolation, `ADR-006` RBAC, `ADR-009` keyed HMAC contact digests, and `ADR-012` non-merging duplicate detection:

1. **Conversation-to-Lead Intake:** Converts an observed conversation thread (`ConversationRef` + immutable `InteractionEvidence` pointer) into a new `Lead` (acquisition episode) with `acquisitionMode = 'observed'` or `'user_confirmed'`. Preserves the three-way separation of `Conversation Source`, `Acquisition Lineage`, and `Revenue Attribution` (`I-02`); unknown lineage remains explicitly `UNKNOWN` (`I-08`).
2. **Operator Manual Capture:** Authenticated `admin`, `manager`, or `sales` creates a `Lead` directly in the CRM workspace with mandatory provenance (`acquisitionMode = 'claimed'`, `actorUserId`, `capturedAt`, declared `sourceChannel` or `UNKNOWN` with `unknown_reason`). Manual capture never fabricates conversation evidence (`I-12`).
3. **CSV / Excel Batch Import with Duplicate Review:** Authenticated `admin` or `manager` uploads a structured batch (`import_batch_id`) staged as `acquisitionMode = 'imported'`. Every row is validated fail-closed, checked against workspace-scoped `ContactPoint` HMAC digests (`ADR-009`) for duplicate-phone / repeat-contact signals (`NCB-SASHI-02`, `ADR-012`), and routed through explicit human duplicate review before commit — **strictly zero auto-merge** (`I-06`).

Synthetic fixtures remain strictly isolated in `synthetic` / test workspaces and are never counted as real commercial evidence (`I-12`).

### 4. Governed Real Approved Knowledge Base in `real` Workspaces

`real` workspaces are authorized to maintain a workspace-scoped **Approved Knowledge Base** (e.g., course syllabi, tuition & scholarship schedules, placement policies, admissions FAQs):

- **Governance Lifecycle:** Documents follow `draft -> approved -> superseded | archived`. Only `admin` or `manager` (`ADR-006`) may publish or revoke an `approved` revision; every revision is append-audited with author, approver, effective timestamp, and content checksum.
- **AI Consumption Boundary (`I-03`, `I-04`, `ADR-005`):** AI assistants may retrieve **only `approved`, active, workspace-scoped revisions** to generate cited response drafts, counseling summaries, or next-action proposals. Every AI output remains a draft (`CommercialEvent` `inferred` with `>= 1` evidence/KB citation) and **never** mutates canonical commercial state or auto-sends messages to customers.
- **Dual-Store Isolation (`NCB-AI-02` / `NCB-AI-03`):** Approved Knowledge File indexes remain strictly separated from Conversation Source indexes with `{documentId, revisionId, modelProvider, modelVersion, dimension, chunkerVersion, chunkIndex}` fencing.

### 5. Preserved Frozen Invariants, Provider Gates & Non-Goals

This scope expansion **does not relax** any frozen invariant or safety boundary:

- **Invariants `I-01..I-12`:** 100% preserved and mandatory across both Native CRM Mode and CRM-connected Mode.
- **Provider Authorization Gates (`ADR-007` §§3–5):** Live Pancake read integration (`NCB-PROV-01`) remains gated by `Q-03/Q-04` official API/webhook verification. Private/reverse-engineered APIs remain prohibited in production without written provider authorization.
- **Outbound / Consequential Messaging Gate (`NCB-PROV-03`):** Production outbound messaging (Pancake send, Zalo/Meta/SMS auto-send, ad budget edits, external conversion uploads) remains **deny-all by default** and requires a dedicated per-capability ADR with provider authority, readback contract, high-risk `admin` Separation of Duties (`ADR-006`), consent record, and kill switch.
- **Preserved Non-Goals (`NORTH_STAR.md` §36):** North Start will **not** rebuild a unified social inbox, enterprise ERP/POS/warehouse/accounting suite, LMS/classroom management system, generic visual chatbot/Zapier flow builder (`NCB-REJ-03`), generic BI builder, or autonomous opaque AI executor.

---

## Why This Is the Best Fit

- Delivers an immediately usable AI-native CRM for SMBs (starting with Education / Training) without waiting for them to buy an external CRM.
- Preserves a single evidence-first domain backbone so workspaces can graduate seamlessly into `CRM-connected Mode` (`ADR-013`) with zero schema migration of Lead IDs or loss of commercial lineage.
- Enables real-world lead intake and KB-grounded AI drafts under strict governance (`I-03..I-09`, `ADR-005`, `ADR-006`, `ADR-009`) while keeping high-risk outbound channels safely locked behind independent gates.

---

## Consequences / Implementation

- Requires Owner signature on this ADR and application of `docs/implementation-plan/canonical-amendments/CANONICAL-AMENDMENT-PACKAGE-2026-12-08.md` before modifying `docs/canonical/**`.
- Companion decision packages `ADR-011` (`CE-1`), `ADR-012` (`ID-1`), and `ADR-013` (`ID-2`) close the three remaining canonical open decisions required to implement Dual-Mode Native CRM cleanly.
- Adds workspace configuration fields: `operatingMode ('native_crm' | 'crm_connected')` and `businessProfile ('education_training' | string)`.
- Reclassifies the Sashi/ChatbotX & CRM research backlog into Milestones `M1..M4` (`docs/research/chatbotx-sashi-native-backlog-2026-11-27/03-native-crm-reclassification-2026-12-08.md`).

---

## Revisit Trigger

- Onboarding a second non-Education vertical profile requiring profile schema extensions.
- Enabling any outbound messaging or external write-back capability (`NCB-PROV-03`, `ADR-007` §3).
- Gate L5 strategic review (`Continue / Narrow / Pivot / Stop`).

---

## Owner Strategic Priority Addendum (2026-12-08 — Native CRM First & Structured Flexibility)

Following `PRODUCT_DESIGN_DOCTRINE.md` (`CAP-W7-03`) and the 2026-12-08 Owner Strategic Priority Correction (**Native CRM First — External CRM Optional**), this addendum clarifies operational sequencing without altering `I-01..I-12` or `ADR-011..013`:

1. **Native CRM First (`Mode A` primary; `Mode B` optional/deferred):** North Start must deliver complete, independent Native CRM journeys without requiring any external CRM. External CRM interoperability (HubSpot, Salesforce, Twenty) is reclassified as an **optional future capability (`DEFERRED` to P2)** for customer migration and enterprise coexistence. Existing HubSpot adapters, SDK, `ADR-013` mapper, and tests are preserved.
2. **Default Starter Kit Resolution (`CAP-W7-03` alignment):** General new workspaces default to the industry-neutral `general_sales_default` Starter Kit; `education_telesales_sashi` (and legacy `education_training` compatibility) and `b2b_consultative_sales` are selectable 1-click Business Starter Kits over the same canonical domain and engines.
