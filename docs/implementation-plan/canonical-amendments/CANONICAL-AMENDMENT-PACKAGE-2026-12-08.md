# Canonical Amendment Package — 2026-12-08

**Package ID:** `CAP-2026-12-08`
**Status:** `ACCEPTED & APPLIED — Owner approval (Phạm Đình Hải) 2026-12-08`
**Prepared by:** Governance & Canonical Decision Architecture (Branch `w3/gov`)
**Target Owner Sign-Off:** Product Lead / Repository Owner (`Phạm Đình Hải`)
**Governing ADRs:** `ADR-010`, `ADR-011`, `ADR-012`, `ADR-013`

> [!IMPORTANT]
> **Canonical Freeze Compliance (`AGENTS.md`, `PRODUCT_CONSTITUTION.md` §7):**
> Zero files inside `docs/canonical/**` or `docs/north-star/**` have been edited on branch `w3/gov`. This document specifies the exact section-by-section amendments for Owner review and signature. Apply these edits to `docs/canonical/**` and `docs/north-star/**` **only after** Owner approval is recorded.

---

## 0. Invariant Impact Verification (`I-01..I-12`)

**Result: ZERO INVARIANTS RELAXED OR MODIFIED.**
`docs/canonical/DOMAIN_INVARIANTS.md` requires **no normative change**. Every amendment below preserves:
- `I-01` (`Customer != Lead`), `I-02` (3-way attribution split), `I-03` (AI draft-only), `I-04` (Commercial Event pipeline), `I-05` (append-audited, reversible), `I-06` (zero auto-merge, manual + evidence + undo), `I-07` (immutable Lead ID), `I-08` (`UNKNOWN` visible), `I-09` (Lead-scoped RBAC), `I-10` (CRM adapters do not own semantics), `I-11` (external providers = integration boundaries), `I-12` (raw immutable evidence).

---

## 1. Amendments to `docs/canonical/PRODUCT_CONSTITUTION.md`

### 1.1 Section 1 — `## 1. Product category` (L13–L17)
- **Governing ADR:** `ADR-010`
- **Current Anchor:** Defines product category as a Revenue Continuity overlay layer between Ad platforms, Pancake, and CRM ("continuity layer, not full CRM").
- **Proposed Replacement:**
  ```markdown
  ## 1. Product category

  **AI-Native CRM & Commercial Operations Platform (Revenue Continuity Platform)** — operating in **Dual Modes on ONE shared canonical domain**:
  1. **Native CRM Mode (primary default):** serves as the primary commercial System of Record for SMB and vertical commercial teams (first default Business Profile: Education / Training `education_training`).
  2. **CRM-connected Mode (optional sync):** integrates with an external CRM (HubSpot, Salesforce, Twenty, etc.) under explicit object/field authority (`ADR-013`) while preserving end-to-end commercial meaning from acquisition through conversation, lead, handoff, Sales action, outcome, revenue, attribution, and learning.

  > **Amended:** 2026-12-08 by `ADR-010` (Owner approval); retains original North Star lineage (`docs/north-star/NORTH_STAR.md`, `03_PRODUCT/PRODUCT_VISION.md`).
  ```

### 1.2 Section 2 — `## 2. Product promise` (L19–L27)
- **Governing ADR:** `ADR-010`
- **Proposed Insertion (after existing LVP promise bullet):**
  ```markdown
  - **Active Dual-Mode Native CRM operational promise (`ADR-010`):** *A commercial team (starting with Education / Training admissions) can capture real leads across conversations, manual entry, and CSV/Excel imports, manage configurable pipeline stages with evidence-backed AI drafts grounded in an Approved Knowledge Base, and track handoffs, commitments, and outcomes in one auditable workspace — with optional external CRM sync when needed.*
  ```
  Retain the honesty notice distinguishing operational promise from validated long-term North Star promise.

### 1.3 Section 3 — `## 3. Scope - what the platform does` (L29–L49)
- **Governing ADR:** `ADR-010`, `ADR-011`, `ADR-012`, `ADR-013`
- **Current Anchor (L49):** Restricts active scope solely to synthetic/manual LVP pilot loop (`ADR-007` §1).
- **Proposed Replacement of L49:**
  ```markdown
  **Active operational scope (`ADR-010`, superseding `ADR-007` §1):** Dual-Mode AI-native CRM & Commercial Operations Platform on ONE canonical domain:
  - **Native CRM Mode (default, `education_training` Business Profile):** Governed Real Lead Intake (Conversation-to-Lead, Operator Manual Capture with provenance, CSV/Excel Import with non-merging duplicate review per `ADR-012`), canonical 7-state `CommercialState` + configurable business pipeline stages (`ADR-011`), Handoff + Sales execution queue + work commitments + SLA attention, Approved Knowledge Base for evidence-cited AI drafts (`I-03`, `ADR-005`), audit/provenance, and Data Health.
  - **CRM-connected Mode (optional):** Read/projection external CRM adapters governed by `ADR-013` (`ID-2`) object/field authority.
  - **Preserved Safety Gates (`ADR-007` §§2–5):** Live Pancake read (`NCB-PROV-01`) and all consequential outbound messaging/write-back capabilities (`NCB-PROV-03`) remain separately gated and deny-by-default.
  ```

### 1.4 Section 4 — `## 4. Non-goals - what the platform will NOT become` (L51–L60)
- **Governing ADR:** `ADR-010`
- **Current Anchor (L53):** Lists "full enterprise CRM" among excluded systems.
- **Proposed Refinement of L53:**
  ```markdown
  Do **not** rebuild: unified social inbox, legacy monolithic enterprise CRM suites (Salesforce/Dynamics clones), ERP/POS/warehouse/LMS/accounting systems, generic task manager, generic BI/report builder, generic visual chatbot/Zapier automation builder, generic call-transcription, generic enrichment platform, automated identity merge, or autonomous opaque AI execution. Native SMB/vertical AI-native CRM capabilities (`ADR-010`) are in scope only where they pass the commercial filter below and uphold `I-01..I-12`.
  ```

### 1.5 Section 5 — `## 5. Architectural boundaries` (L62–L77)
- **Governing ADR:** `ADR-010`, `ADR-013`
- **Current Anchor (L69):** CRM boundary row states external CRM owns enterprise commercial system of record when it exists.
- **Proposed Replacement of CRM Row (L69):**
  ```markdown
  | **CRM (Native Mode vs HubSpot / Salesforce / Twenty)** | **Native Mode:** Primary commercial System of Record + all canonical semantics (`ADR-010`). **CRM-connected Mode:** Authoritative for Lead ID, Commercial Events, `CommercialState`, evidence, handoff, Acquisition Lineage, Revenue Attribution, and Data Health (`ADR-013`). | **CRM-connected Mode only:** External `Account`/`Contact`/`Deal` records ingested strictly as `external_observed` assertions behind anti-corruption adapters (`I-10`, `I-11`). |
  ```

---

## 2. Amendments to `docs/north-star/NORTH_STAR.md`

### 2.1 Section 15 — `# 15. CRM-lite cho doanh nghiệp chưa muốn CRM` (L768–L800)
- **Governing ADR:** `ADR-010`, `ADR-011`
- **Proposed Append Note (after L798):**
  ```markdown
  > **Scope Evolution (`ADR-010`, `ADR-011`, 2026-12-08):** Operational CRM-lite is elevated into **Native CRM Mode** with configurable vertical Business Profiles (first default: Education / Training `education_training`, 6-stage Admissions pipeline) and governed Real Lead Intake + Approved Knowledge Base. The core rule *"Pipeline chỉ là một view"* remains strictly enforced: configurable pipeline stages map via advisory `canonicalStateHint` and never mutate canonical `CommercialState` directly.
  ```

### 2.2 Section 30 — `# 30. Khi doanh nghiệp chưa dùng CRM` (L1379–L1412)
- **Governing ADR:** `ADR-010`
- **Proposed Append Note (after L1411):**
  ```markdown
  > **Dual-Mode Clarification (`ADR-010`, 2026-12-08):** **Native CRM Mode** is a first-class permanent operating mode on North Start's canonical domain — not merely a temporary bridge before buying a legacy CRM.
  ```

### 2.3 Section 31 — `# 31. Khi doanh nghiệp trưởng thành và mua CRM` (L1415–L1458)
- **Governing ADR:** `ADR-010`, `ADR-013`
- **Proposed Append Note (after L1457):**
  ```markdown
  > **Dual-Mode Contract (`ADR-013`, 2026-12-08):** Operating with an external CRM is formally **CRM-connected Mode**, governed by the `ID-2` object/field authority matrix (`north_start_authoritative`, `external_observed`, `unknown`) and external merge/reparenting quarantine (`canonicalMergeApplied: false`).
  ```

### 2.4 Section 36 — `# 36. Những gì tuyệt đối không nên build` (L1622–L1636)
- **Governing ADR:** `ADR-010`
- **Proposed Clarification (under L1630):** Clarify that `enterprise CRM` refers to legacy monolithic enterprise CRM clones; focused, evidence-backed Native CRM Mode capabilities that pass the §36 commercial filter and respect `I-01..I-12` are explicitly authorized under `ADR-010`.

---

## 3. Amendments to `docs/canonical/DOMAIN_MODEL.md`

### 3.1 Section 2 — `## 2. Canonical entities` (L15–L34)
- **Governing ADR:** `ADR-010`, `ADR-011`, `ADR-012`
- **Proposed Updates:**
  1. Replace `CommercialState` bullet (L28) with:
     ```markdown
     - **CommercialState** — one active asserted canonical commercial state per Lead from the frozen 7-state enum (`New`, `Accepted`, `Contacting`, `FollowUp`, `Won`, `Lost`, `Unknown`), governed by the deterministic transition matrix in `ADR-011` (resolves `CE-1`). Separate from configurable pipeline stages.
     ```
  2. Insert canonical Native CRM & identity primitives in §2:
     ```markdown
     - **ContactPoint** — normalized channel endpoint (e.g., E.164 phone, email) indexed via workspace-scoped HMAC digest (`ADR-009`), explicitly allowing shared-phone realities (`ADR-012`).
     - **Organization** — optional institutional/corporate/household entity linked to Customers via explicit role links; never substitutes for Customer (`ADR-012`).
     - **Deal / CommercialOpportunity** — operational commercial commitment anchored to a canonical `Lead` (`leadId`) and positioned on a configurable pipeline (`ADR-010`, `ADR-011`).
     - **BusinessProfile & PipelineStage** — workspace-scoped vertical configuration (first default: `education_training`) and operational workflow stages mapped via advisory `canonicalStateHint` (`ADR-010`, `ADR-011`).
     - **IdentityLinkRecord / IdentityUnlinkRecord** — append-only, evidence-backed, reversible manual association records (`ADR-012`, `I-06`).
     - **ApprovedKnowledgeDocument** — versioned, admin/manager-approved workspace knowledge revision used strictly for evidence-cited AI drafts (`ADR-010`, `I-03`).
     ```

### 3.2 Section 3 — `## 3. Critical distinctions (must never collapse)` (L36–L45)
- **Governing ADR:** `ADR-011`, `ADR-012`
- **Proposed Insertions (items 5 & 6):**
  ```markdown
  5. **Customer ≠ ContactPoint ≠ ExternalIdentity ≠ Organization ≠ Lead ≠ Deal (`ADR-012`).** Shared phones (e.g., parent/guardian) and external CRM objects never collapse distinct entities.
  6. **Canonical CommercialState ≠ Configurable PipelineStage (`ADR-011`).** Moving a Deal/Lead between business pipeline stages never mutates canonical `CommercialState` directly.
  ```

### 3.3 Section 5 — `## 5. Identity at the core` (L68–L75)
- **Governing ADR:** `ADR-012`
- **Proposed Append Bullet:**
  ```markdown
  - Identity association, evidence tiers (`Known` / `Inferred` / `Unknown`), duplicate-contact candidate detection, manual linking authority (`admin` / `manager`), and append-only reversible `Unlink / Undo` are governed by `ADR-012` (resolves `ID-1`). Auto-merge remains strictly prohibited (`I-06`).
  ```

### 3.4 Section 7 — `## 7. Non-goals encoded in the model` (L89–L93)
- **Governing ADR:** `ADR-010`
- **Proposed Refinement:** Replace `full enterprise CRM` with `legacy monolithic enterprise CRM` while preserving every other exclusion (`unified social inbox`, `ERP/POS`, `generic task manager/BI/chatbot/automation/call transcription/enrichment`, `automated identity merge`, `autonomous opaque AI mutations`).

---

## 4. Amendments to `docs/canonical/COMMERCIAL_EVENT_MODEL.md`

### 4.1 Section 4 — `## 4. Event classes` (L58–L66)
- **Governing ADR:** `ADR-011`
- **Current Anchor (L64):** `Enumeration of the full transition table is an OPEN DECISION - see OPEN_DECISIONS.md (CE-1).`
- **Proposed Replacement of L64:**
  ```markdown
  ~~Enumeration of the full transition table is an OPEN DECISION - see `OPEN_DECISIONS.md` (CE-1).~~ **Resolved 2026-12-08 by `ADR-011`** (Owner approval). Canonical `CommercialState` is frozen to `{New, Accepted, Contacting, FollowUp, Won, Lost, Unknown}` with a deterministic governed transition matrix; configurable business pipeline stages map via advisory `canonicalStateHint` and never mutate `CommercialState` directly. See `docs/implementation-plan/decisions/ADR-011-ce1-commercial-state-and-configurable-pipelines.md`.
  ```

### 4.2 Section 6 — `## 6. Policy before Action` (L76–L80)
- **Governing ADR:** `ADR-005`, `ADR-011`
- **Proposed Append Sentence:**
  ```markdown
  AI actors (`ai`) are strictly forbidden from executing state transitions (`AI_MUTATION_FORBIDDEN`, `ADR-011`); verified governed action outcomes emit `AssertionEnvelope (observed)` (`ADR-005` R2-P-02) and never directly mutate `CommercialState`.
  ```

---

## 5. Amendments to `docs/canonical/OPEN_DECISIONS.md`

### 5.1 Header Metadata (L6)
- Update `Superseded rows:` line to include `2026-12-08 (CE-1, ID-1, ID-2; LG-1 scope updated by ADR-010)`.

### 5.2 Open / Unresolved Decisions Table (L19–L29)
Preserve all historical rows (never delete rows per `OPEN_DECISIONS.md` rules) and prepend resolution markers to rows `CE-1`, `ID-1`, `ID-2`:
- **`CE-1` (L21):** Prefix with `**RESOLVED 2026-12-08 — superseded by ADR-011 (row kept as history).**`
- **`ID-1` (L24):** Prefix with `**RESOLVED 2026-12-08 — superseded by ADR-012 (row kept as history).**`
- **`ID-2` (L25):** Prefix with `**RESOLVED 2026-12-08 — superseded by ADR-013 (row kept as history).**`
- **L29:** Replace `Open rows remaining: **CE-1, ID-1, ID-2**.` with:
  `Open rows remaining: **None** (all 7 canonical open decisions resolved by ADR-005..008 and ADR-011..013; operational/provider capability gates remain governed by ADR-007 §§2–5 and ADR-010).`

### 5.3 Resolved Decisions Supersession Log (L33–L43)
Append the following rows under `## Resolved decisions (supersession log)`:

| ID | Replacement | Decision summary | Evidence |
|---|---|---|---|
| `LG-1` (update) | `ADR-010-operational-scope-and-dual-mode-native-crm.md` (supersedes `ADR-007` §1) | Elevates active scope to Dual-Mode AI-native CRM & Commercial Operations Platform (Native CRM Mode with default `education_training` profile + CRM-connected Mode) on ONE canonical domain; authorizes governed Real Lead Intake and Approved Knowledge Base while preserving `I-01..I-12` and `ADR-007` §§2–5 provider/outbound gates (`NCB-PROV-03` separately gated). | Owner Strategic Scope Expansion Directive 2026-12-08; `CAP-2026-12-08` |
| `CE-1` | `ADR-011-ce1-commercial-state-and-configurable-pipelines.md` (supersedes `ADR-001` §1) | Freezes 7-state canonical `CommercialState` (`New`, `Accepted`, `Contacting`, `FollowUp`, `Won`, `Lost`, `Unknown`), deterministic governed transition matrix (`AI_MUTATION_FORBIDDEN`, append-only terminal corrections), and separation of configurable business pipeline stages via advisory `canonicalStateHint` (default Education 6-stage Admissions pipeline). | `rfcs/CE-1.md`; Human Gate #A package 2026-12-08 |
| `ID-1` | `ADR-012-id1-identity-association-and-reversible-linking.md` | Enforces 6-entity separation (`Customer ≠ ContactPoint ≠ ExternalIdentity ≠ Organization ≠ Lead ≠ Deal`), `Known`/`Inferred`/`Unknown` evidence tiers, zero auto-merge, workspace-scoped HMAC duplicate-phone candidate detection (`NCB-SASHI-02`), manual `admin`/`manager` linking with mandatory evidence + reason, and append-only reversible `Unlink / Undo`. | `rfcs/ID-1.md`; `ADR-009`; `NCB-SASHI-02` |
| `ID-2` | `ADR-013-id2-external-crm-dual-mode-field-authority.md` | Defines Dual-Mode CRM object/field authority (`north_start_authoritative`, `external_observed`, `unknown`), HubSpot first ADAPT target, JSforce/Twenty boundaries, AGPL embedding rejections, immutable internal Lead ID, and external merge/reparenting/delete diagnostic quarantine (`canonicalMergeApplied: false`). | `rfcs/ID-2.md`; `crm-domain-integration-report.md`; `crm-external-id-mapper.ts` |

---

## 6. Owner Sign-Off & Application Checklist

- [x] **Owner Signature (`Phạm Đình Hải`):** Approved `ADR-010`, `ADR-011` (Gate #A), `ADR-012`, `ADR-013`, and `CAP-2026-12-08` on `2026-12-08`.
- [x] **Apply Canonical Amendments:** Exact edits from §§1–5 applied to `docs/canonical/**` and `docs/north-star/NORTH_STAR.md` in an Owner-authorized commit.
- [x] **Flip ADR Statuses:** Updated `ADR-010..013` status lines from `Proposed` to `Accepted — Owner approval (Phạm Đình Hải) 2026-12-08`.
- [x] **Code Seam Cleanup:** Replaced all 53 remaining legacy `// OPEN: CE-1`, `// OPEN: ID-1`, `// OPEN: ID-2` comments across `product/src/**` with `ADR-011`, `ADR-012`, `ADR-013` references (verified with tests and strict architecture check).
