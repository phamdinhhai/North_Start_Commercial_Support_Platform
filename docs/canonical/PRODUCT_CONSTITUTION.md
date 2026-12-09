# PRODUCT_CONSTITUTION.md

## Canonical Product Constitution - Revenue Continuity Platform

**Owner:** Product Lead (human-controlled)
**Status:** Canonical (normative)
**Last updated:** 2026-12-08 (amended by `CAP-2026-12-08` / `ADR-010..013`, Owner approval `Phạm Đình Hải`)
**Supersedes:** No prior canonical; consolidates 2026-09-09/10 research lineage.
**Evidence status:** Consolidation of research hypotheses/decisions; not new customer validation.

---

## 1. Product category

**AI-Native CRM & Commercial Operations Platform (Revenue Continuity Platform)** — operating in **Dual Modes on ONE shared canonical domain**:
1. **Native CRM Mode (primary default):** serves as the primary commercial System of Record for SMB and vertical commercial teams (first default Business Profile: Education / Training `education_training`).
2. **CRM-connected Mode (optional sync):** integrates with an external CRM (HubSpot, Salesforce, Twenty, etc.) under explicit object/field authority (`ADR-013`) while preserving end-to-end commercial meaning from acquisition through conversation, lead, handoff, Sales action, outcome, revenue, attribution, and learning.

> **Amended:** 2026-12-08 by `ADR-010` (Owner approval); retains original North Star lineage (`docs/north-star/NORTH_STAR.md`, `03_PRODUCT/PRODUCT_VISION.md`).

## 2. Product promise

- **Long-term promise (North Star):** *Turn every customer conversation into a measurable commercial journey - from acquisition to revenue.*
  - Plain form: Marketing knows which ad spend produced which customers; Sales never loses context or next action; Management sees where customers fall off and where revenue actually came from.
  > Source: `NORTH_STAR.md` - Section 38 "Ban chat cuoi cung" / product promise quote.
- **LVP promise under test (historical baseline):** *When receiving a lead, Sales can quickly understand what the customer needs, inspect original evidence, and know the next action without relying on memory.*
  > Source: `03_PRODUCT/LVP_PRODUCT_SPEC.md` - Product promise under test; `00_EXECUTIVE/LEAN_VALIDATION_PHASE.md` - First working product bet; `00_EXECUTIVE/CURRENT_THESIS.md` - Current solution bet.
- **Active Dual-Mode Native CRM operational promise (`ADR-010`):** *A commercial team (starting with Education / Training admissions) can capture real leads across conversations, manual entry, and CSV/Excel imports, manage configurable pipeline stages with evidence-backed AI drafts grounded in an Approved Knowledge Base, and track handoffs, commitments, and outcomes in one auditable workspace — with optional external CRM sync when needed.*

These promises are distinct in scope. The LVP promise does not imply the long-term promise has been validated.

## 3. Scope - what the platform does

The platform owns **Meaning -> Continuity -> Action -> Intelligence** between the giants (Ad platforms, Pancake, CRM).

Aspirational end-state flow:

```
Acquisition -> Conversation -> Lead -> Handoff -> Sales Action -> Outcome -> Revenue -> Attribution -> Learning -> Acquisition
```

> Source: `NORTH_STAR.md` - Architecture diagram; `03_PRODUCT/PRODUCT_VISION.md` - End-state flow; `03_PRODUCT/PRODUCT_MODEL.md` - Five engines.

Five engines (from `03_PRODUCT/PRODUCT_VISION.md` / `03_PRODUCT/PRODUCT_MODEL.md`):

1. **Acquisition Intelligence** - ad/source connectors beyond Pancake, spend/campaign/ad/creative identity, acquisition-source resolution.
2. **Conversation Intelligence** - summaries, needs/intent/objections/commitments, commercial signals.
3. **Commercial Continuity** - identity graph, lead creation, Marketing->Sales handoff, context/channel continuity, lead-scoped permissions.
4. **Revenue Execution** - owner, CRM-lite state, next action, commitments, SLA, exception-driven queue.
5. **Revenue Intelligence** - funnel, attribution, leakage detection, source x Sales performance, CRM hygiene when CRM exists.

**Active operational scope (`ADR-010`, superseding `ADR-007` §1):** Dual-Mode AI-native CRM & Commercial Operations Platform on ONE canonical domain:
- **Native CRM Mode (default, `education_training` Business Profile):** Governed Real Lead Intake (Conversation-to-Lead, Operator Manual Capture with provenance, CSV/Excel Import with non-merging duplicate review per `ADR-012`), canonical 7-state `CommercialState` + configurable business pipeline stages (`ADR-011`), Handoff + Sales execution queue + work commitments + SLA attention, Approved Knowledge Base for evidence-cited AI drafts (`I-03`, `ADR-005`), audit/provenance, and Data Health.
- **CRM-connected Mode (optional):** Read/projection external CRM adapters governed by `ADR-013` (`ID-2`) object/field authority.
- **Preserved Safety Gates (`ADR-007` §§2–5):** Live Pancake read (`NCB-PROV-01`) and all consequential outbound messaging/write-back capabilities (`NCB-PROV-03`) remain separately gated and deny-by-default.

## 4. Non-goals - what the platform will NOT become

Do **not** rebuild: unified social inbox, legacy monolithic enterprise CRM suites (Salesforce/Dynamics clones), ERP/POS/warehouse/LMS/accounting systems, generic task manager, generic BI/report builder, generic visual chatbot/Zapier automation builder, generic call-transcription, generic enrichment platform, automated identity merge, or autonomous opaque AI execution. Native SMB/vertical AI-native CRM capabilities (`ADR-010`) are in scope only where they pass the commercial filter below and uphold `I-01..I-12`.

> Source: `NORTH_STAR.md` - Section 36 "Nhung gi tuyet doi khong nen build"; `03_PRODUCT/PRODUCT_BOUNDARIES.md`; `03_PRODUCT/NON_GOALS.md`; `AGENTS.md` - Product identity.

Every feature must pass:

> *Does this help understand what an interaction means commercially, keep the relationship unbroken, ensure the right person does the next action, or show how the result affected revenue?*
> Source: `NORTH_STAR.md` - Section 36 filter question.

## 5. Architectural boundaries

| Boundary | Platform owns | External system owns |
|---|---|---|
| **Ad platforms** (Meta/TikTok/Google/...) | Acquisition Data Hub, source resolution, lead-quality feedback | Ad execution, spend truth |
| **Pancake** | Interaction evidence, handoff context, continuity, intelligence | Conversation operations, inbox |
| **Phone/Zalo/other Sales channels** | Activity/outcome claims, commitment tracking | Channel delivery |
| **CRM (Native Mode vs HubSpot / Salesforce / Twenty)** | **Native Mode:** Primary commercial System of Record + all canonical semantics (`ADR-010`). **CRM-connected Mode:** Authoritative for Lead ID, Commercial Events, `CommercialState`, evidence, handoff, Acquisition Lineage, Revenue Attribution, and Data Health (`ADR-013`). | **CRM-connected Mode only:** External `Account`/`Contact`/`Deal` records ingested strictly as `external_observed` assertions behind anti-corruption adapters (`I-10`, `I-11`). |

Rules:

- CRM adapters **do not own** canonical commercial semantics.
- External providers are **integration boundaries**, not the core domain model.
- Pancake objects are mapped through anti-corruption adapters to neutral concepts; never used directly as the Lead/outcome model.

> Source: `AGENTS.md` - Frozen invariants (CRM adapters / external providers); `03_PRODUCT/PRODUCT_VISION.md` - "Do not replace the giants"; `05_ENGINEERING/INTEGRATION_ARCHITECTURE.md`; `05_ENGINEERING/PANCAKE_INTEGRATION.md` - Role and boundary; `03_PRODUCT/PRODUCT_MODEL.md` - Product modes (CRM-less vs CRM-connected).

## 6. How to read this document

- `NORTH_STAR.md` is the end-state vision; this constitution is the enforceable subset for coding agents.
- Research docs under `docs/research/` are evidence sources, not canonical by repetition.
- Contradictions are recorded in `OPEN_DECISIONS.md`; coding agents must not invent a resolution.

## 7. Change control

Edits require human approval (RFC/ADR). BMad/implementation workflows must not silently override this file. See `docs/canonical/README.md` - Rules.
