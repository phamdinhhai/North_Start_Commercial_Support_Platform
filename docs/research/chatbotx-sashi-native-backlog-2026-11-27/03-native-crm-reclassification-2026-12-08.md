# 03b — Native CRM & Education Business Profile Reclassification (2026-12-08)

**Date:** 2026-12-08
**Status:** Reclassification Proposal — Conditioned on Owner Signature of `ADR-010..013` and `CANONICAL-AMENDMENT-PACKAGE-2026-12-08.md`
**Reclassifies:** `02-native-capability-backlog.md` (2026-11-27) and `docs/reports/decision-demand-2026-11-13/research/crm-domain-integration-report.md` (2026-11-14)
**Preserves Unchanged:** `03-legal-provenance-and-guardrails.md` (`ZERO_LEGALLY_CLEARED_CANDIDATES`, clean-room native implementation only), `I-01..I-12`, `ADR-005..009`, and all license/invariant rejections.

---

## 1. Reclassification Guardrails

Elevating North Start to a **Dual-Mode AI-Native CRM & Commercial Operations Platform** with **Education / Training (`education_training`)** as the first default Business Profile (`ADR-010`) promotes selected CRM-operational capabilities into sequenced delivery milestones **`M1..M4`**, while keeping every legal, security, and invariant barrier locked:

1. **Zero Legal / License Relaxation:**
   - ChatbotX (`@fdd7ccf4`): remains **`0 / 11` cleared (`ZERO_LEGALLY_CLEARED_CANDIDATES`)** — behavioral clean-room reimplementation only.
   - Sashi (`doc.sashi.vn`): proprietary SaaS — source, UI bundles, and private APIs remain **`PROHIBITED`**.
   - External CRM embedding rejections preserved verbatim from `crm-domain-integration-report.md`: **`frappe/crm` (`AGPL-3.0`)**, **`erxes` (`AGPLv3` + SaaS clause)**, and **`OneChat` (`AGPL-3.0`)** remain **`REJECTED`**.
2. **Zero Invariant Relaxation:** `NCB-REJ-01`, `NCB-REJ-02`, `NCB-REJ-03`, and `NCB-REJ-04` remain **`REJECTED`** permanently.
3. **Separate Provider & Outbound Gates Preserved (`ADR-007` §§3–5, `ADR-010` §5):** `NCB-PROV-01` (live Pancake read) remains gated on `Q-03/Q-04` verification, and **`NCB-PROV-03` (Pancake send / any consequential outbound messaging)** remains **`BLOCKED`** pending its own per-capability ADR, provider authority, readback contract, high-risk `admin` SoD, and kill switch.

---

## 2. Sequenced Milestones (`M1..M4`)

| Milestone | Scope & Operational Objective | Governing ADRs / Gates |
|---|---|---|
| **`M1`** | **Native CRM Core, `CE-1` State/Pipelines & Governed Real Lead Intake (`education_training` v1):** Canonical 7-state `CommercialState` + 6-stage Admissions pipeline, governed Conversation/Manual/CSV intake, non-merging duplicate-phone review (`NCB-SASHI-02`), work commitments (`NCB-SASHI-01`), attention obligations (`NCB-ATT-01`), proposal-only lead distribution (`NCB-DIST-01`), and governed collaboration seam (`NCB-COL-01`). | `ADR-010`, `ADR-011`, `ADR-012`, `ADR-005`, `ADR-006`, `ADR-009` |
| **`M2`** | **Approved Knowledge Base, Evidence-Backed AI Drafts, Policy SLA & Reservation Fairness:** Real workspace Approved Knowledge Base (`ADR-010` §4), KB-cited AI counseling/handoff drafts (`NCB-AI-01`), IANA working-time SLA (`NCB-ATT-02` after `ATT-POL-01..05`), reservation fairness lifecycle (`NCB-DIST-02` after `DIST-POL-01..04`), and initial Admissions funnel/data-health views (`NCB-SASHI-03` subset). | `ADR-010`, `ATT-POL-01..05`, `DIST-POL-01..04` |
| **`M3`** | **Dual-Store RAG, Bounded Internal Timers, Full Cohort Measurement & Live Channel Read:** Separate Conversation Source RAG (`NCB-AI-02`) and Knowledge File RAG (`NCB-AI-03`), bounded internal SLA/enrollment reminder timers (`NCB-WF-01`), live Pancake read-only adapter (`NCB-PROV-01` once `Q-03/Q-04` passes), and full 4-report cohort projections (`NCB-SASHI-03`). | `ADR-007` §4, `ADR-009`, `Q-03/Q-04` Pancake verdict |
| **`M4`** | **CRM-Connected Mode (`ADR-013`), Attribution & Scoped Expansion:** HubSpot first ADAPT read/projection adapter (`NCB-CRM-04`), optional JSforce (Salesforce) / Twenty projection boundaries, multi-model attribution on `corroborated` outcomes (`NCB-PROV-04`, `ADR-008`), official Zalo/Meta/TikTok read adapters (`NCB-PROV-02`), imported tuition/payment/order evidence boundary (`NCB-SASHI-04`), and scoped OpenAPI/MCP surface (`NCB-WF-02`). `NCB-PROV-03` stays `BLOCKED`. | `ADR-013`, `ADR-008`, per-provider capability gates |

---

## 3. Reclassified Capability Backlog (`02-native-capability-backlog.md` -> `M1..M4`)

### 3.1 Reclassification of Existing `NCB-*` Items

| ID | Prior Disposition (2026-11-27) | New Disposition (2026-12-08) | Target Milestone | Unblocking ADR / Remaining Gate | Education Profile (`education_training`) Role |
|---|---|---|---|---|---|
| `NCB-ATT-01` | `ABSORB_NOW` | **`PROMOTED_M1`** | `M1` | `ADR-010`, `ADR-011`; PG16 `ATT-PG-01,02,04` | Tracks unanswered prospective student/parent inquiries without bot/archive false closure. |
| `NCB-ATT-02` | `BLOCKED` | **`PLANNED_M2_GATED`** | `M2` | `ATT-POL-01..05` Owner record; PG16 `ATT-PG-03` | Enforces campus/admissions office business-hours response SLAs (IANA `Asia/Ho_Chi_Minh`). |
| `NCB-DIST-01` | `ABSORB_NOW` | **`PROMOTED_M1`** | `M1` | `ADR-006`, `ADR-010`; `DIST-PG-01,03,04` | Routes inquiries by course/campus/shift capacity as proposal-only `Handoff` (never auto-ownership). |
| `NCB-DIST-02` | `BLOCKED` | **`PLANNED_M2_GATED`** | `M2` | `DIST-POL-01..04` Owner record; PG16 `DIST-PG-02` | Fair daily reservation lifecycle (`reserve/accept/expire/cancel`) across admissions counselors. |
| `NCB-COL-01` | `ABSORB_NOW` | **`ACTIVE_M1_FOUNDATION`** | `M1` | `ADR-005`, `ADR-006`, `ADR-009` | Enforces propose-preview-authorize-verify-audit & Lead-scoped RBAC across all Native CRM actions. |
| `NCB-SASHI-01` | `ABSORB_NOW` | **`PROMOTED_M1`** | `M1` | `ADR-011` (`CE-1` closed) | Maps 5-status commitment lifecycle to `WorkItem` (placement test follow-ups, tuition callbacks). |
| `NCB-SASHI-02` | `BLOCKED` (`ID-1`/`CE-1`) | **`UNBLOCKED_M1`** | `M1` | **`ADR-012` (`ID-1`) & `ADR-011` (`CE-1`)** | Detects 7-day repeat/duplicate phone on Conversation/Manual/CSV intake; protects guardian shared phones via zero auto-merge + manual reversible linking. |
| `NCB-AI-01` | `DEFERRED` (`L4`) | **`PROMOTED_M2`** | `M2` | `ADR-005`, `ADR-010` §4 (Approved KB) | Generates evidence-cited counseling summaries, objection drafts, and next-action proposals (draft-only `I-03`). |
| `NCB-AI-02` | `DEFERRED` (Post-LVP) | **`PROMOTED_M3`** | `M3` | `ADR-009`, `RAG-PG-01,03` | Lead-scoped Conversation Source RAG for long multi-week enrollment threads. |
| `NCB-AI-03` | `DEFERRED` (Post-LVP) | **`PROMOTED_M3`** | `M3` | `ADR-010` §4, `RAG-PG-02,03` | Indexed Knowledge File RAG over approved syllabi, tuition tables, and scholarship policy revisions. |
| `NCB-WF-01` | `DEFERRED` (`R4.16.4+`) | **`PROMOTED_M3`** | `M3` | `ADR-006`, `ADR-007`, `WF-PG-01..03` | Bounded internal reminders for overdue placement tests, seat-hold deadlines, and SLA escalations (no visual DSL). |
| `NCB-WF-02` | `DEFERRED` (`PH7+`) | **`PLANNED_M4`** | `M4` | `ADR-006`, OpenAPI/HITL contract | Scoped agent/automation API & MCP surface over canonical Native CRM services (read/draft first). |
| `NCB-PROV-01` | `BLOCKED` (`Q-03/Q-04`) | **`BLOCKED_M3_GATE`** | `M3` | `Q-03/Q-04` live official API/webhook spike (`ADR-007` §4) | Official read-only Pancake intake into Native CRM Conversation-to-Lead pipeline (flag OFF fallback). |
| `NCB-PROV-02` | `DEFERRED` (Post-LVP) | **`PLANNED_M4_GATED`** | `M4` | Per-provider official API rights + all-event signature verification | Official Zalo OA / Meta / TikTok read-only intake adapters. |
| `NCB-PROV-03` | `BLOCKED` | **`BLOCKED` (UNCHANGED)** | Separately gated | Per-capability outbound ADR (`ADR-007` §3, `ADR-010` §5, high-risk `admin` SoD) | **Not authorized in `M1..M4` without dedicated outbound ADR.** |
| `NCB-PROV-04` | `DEFERRED` (Post-LVP) | **`PLANNED_M4`** | `M4` | `ADR-008` (`corroborated` enrollment outcomes + currency safety) | Multi-model enrollment attribution (last qualifying touch 30d + first touch alongside). |
| `NCB-SASHI-03` | `DEFERRED` | **`SPLIT_M2_M3`** | `M2` (subset) / `M3` (full) | `ADR-011` (`CE-1` closed); 6-episode UTC fixture | Admissions conversion funnel, status occurrence, and remaining-backlog reporting without formula overclaims. |
| `NCB-SASHI-04` | `DEFERRED` | **`PLANNED_M4_ADAPTER`** | `M4` | `ADR-005`, `ADR-008`, `ADR-013` | Imported tuition invoice/payment/order receipts as corroborating evidence only (never ERP/LMS core). |
| `NCB-REJ-01..04` | `REJECTED` | **`REJECTED` (UNCHANGED)** | `NEVER` | Frozen invariants `I-01..I-12`, `NORTH_STAR.md` §36, legal provenance | Contact-centric inbox, auto-ownership/auto-merge, visual chatbot/DSL builder, proprietary Sashi/ERP reuse remain permanently forbidden. |

### 3.2 Newly Promoted Native CRM Capabilities (`ADR-010..013`)

| ID | Capability Summary | Target Milestone | Governing ADR | Core Acceptance Evidence |
|---|---|---|---|---|
| `NCB-CRM-01` | **Business Profile (`education_training`) & Configurable 6-Stage Admissions Pipeline:** Profile schema, custom field packs, ordered stages with advisory `canonicalStateHint` strictly decoupled from `CommercialState`. | `M1` | `ADR-010`, `ADR-011` | Stage-move never mutates `CommercialState`; all `CE-1` refusal codes tested; append-only `pipeline_stage_transition`. |
| `NCB-CRM-02` | **Governed Real Lead Intake Suite:** Conversation-to-Lead, Operator Manual Capture (with provenance/unknown reason), and CSV/Excel Batch Import with fail-closed validation and `NCB-SASHI-02` duplicate review queue. | `M1` | `ADR-010`, `ADR-012` | Workspace isolation; `ADR-009` HMAC matching; zero auto-merge; synthetic vs `real` workspace separation. |
| `NCB-CRM-03` | **Governed Approved Knowledge Base:** Workspace-scoped `draft -> approved -> superseded/archived` document store (`admin`/`manager` publish authority, immutable checksum & audit) feeding `NCB-AI-01` & `NCB-AI-03`. | `M2` | `ADR-010` §4, `ADR-006` | Only `approved` active revisions retrievable by AI; `sales`/`viewer` publish denied (`403`); citation pointer verified. |
| `NCB-CRM-04` | **Dual-Mode External CRM Read/Projection Adapter (`CRM-connected Mode`):** HubSpot first ADAPT target (`Apache-2.0`), followed conditionally by JSforce (`MIT`) and Twenty API projection, enforcing `ADR-013` authority matrix & merge/reparenting quarantine. | `M4` | `ADR-013` (`ID-2`) | `contactLeadEquivalent: false`; `canonicalMergeApplied: false`; `EXTERNAL_OBJECT_MERGED`/`REPARENTED`/`DELETED` diagnostics; read-only default. |

---

## 4. External CRM Candidate Reclassification (`crm-domain-integration-report.md`)

All pinned commits and license verdicts from `crm-domain-integration-report.md` (2026-11-14) remain **unchanged** and are mapped onto Dual-Mode architecture:

| Candidate | Verified Commit & License | Native CRM Mode Role | CRM-Connected Mode Role (`ADR-013`) | Safe Disposition |
|---|---|---|---|---|
| **HubSpot SDK/API** | `56870357...` (`Apache-2.0`) | None | **First conditional ADAPT read/projection target (`M4`)** | `ADAPT_M4_READ_FIRST` |
| **JSforce (Salesforce)** | `d0837cb3...` (`MIT`) | None | **Second conditional ADAPT read adapter behind narrow port (`M4+`)** | `ADAPT_M4_CONDITIONAL` |
| **Twenty** | `1dd1c249...` (`AGPLv3` + Sec. 7) | None (never core schema) | **External API projection boundary ONLY (`M4+`)** | `REFERENCE_EXTERNAL_PROJECTION_ONLY` |
| **Chatwoot** | `1ef1d2b4...` (`MIT` outside `enterprise/`) | None | Inbox/conversation projection pattern reference only | `REFERENCE_ONLY` |
| **Frappe CRM** | `73ec05a1...` (`AGPL-3.0`) | **REJECTED** | **REJECTED** | `REJECT_EMBEDDING` (AGPL-3.0) |
| **erxes** | `65713f85...` (`AGPLv3` + SaaS clause) | **REJECTED** | **REJECTED** | `REJECT` (SaaS anti-compete license) |
| **OneChat** | `7c68fdf1...` (`AGPL-3.0`) | **REJECTED** | **REJECTED** | `REJECT_CODE_REUSE` (AGPL-3.0) |

---

## 5. Full Research-to-Product Traceability Matrix (Dual-Mode Native CRM)

| Research Lineage & Donor Finding | Preserved Invariants | Governing ADRs | Backlog IDs | Milestone | Mandatory Verification / Gate |
|---|---|---|---|---|---|
| `CX-SLA-01` / `ATT-01..02,04,07..08` (ChatbotX human watermark; reject `member-scope.ts`) | `I-05`, `I-07`, `I-08`, `I-09` | `ADR-006`, `ADR-010`, `ADR-011` | `NCB-ATT-01`, `NCB-REJ-01` | `M1` / `NEVER` | PG16 `ATT-PG-01,02,04`; fail-closed `I-09` tests |
| `CX-SLA-02` / `LX-02` (IANA working-time SLA; POSIX offset trap defense) | `I-08`, `I-12` | `ADR-010` | `NCB-ATT-02` | `M2` | `ATT-POL-01..05`; PG16 `ATT-PG-03`; native Node 22 `Intl` validator (zero `LX-02` copy) |
| `SA-ASSIGN-01` / `DIST-01..09` (Sashi capacity routing; reject auto-ownership) | `I-05`, `I-07`, `I-09` | `ADR-006`, `ADR-010` | `NCB-DIST-01`, `NCB-DIST-02`, `NCB-REJ-02` | `M1`, `M2` / `NEVER` | `DIST-PG-01..04`; `DIST-POL-01..04`; `RecipientAcceptance` proof |
| `SA-WORK-01` (Sashi 5-status commitments) + `education_training` 6-stage Admissions | `I-03`, `I-04`, `I-05`, `I-08` | `ADR-005`, `ADR-010`, `ADR-011` | `NCB-SASHI-01`, `NCB-CRM-01` | `M1` | `CE-1` transition matrix tests; stage-move non-mutation proof |
| `SA-DUP-01` / 7-day duplicate-phone intake signal (Sashi CSV/intake) | `I-01`, `I-05`, `I-06`, `I-07`, `I-08` | `ADR-009`, `ADR-010`, `ADR-012` | `NCB-SASHI-02`, `NCB-CRM-02` | `M1` | Keyed HMAC digest match; guardian shared-phone zero auto-merge; reversible `Unlink / Undo` |
| `CX-AI-01` / `LX-04` + Approved Knowledge Base counseling drafts | `I-03`, `I-04`, `I-08`, `I-09`, `I-12` | `ADR-005`, `ADR-006`, `ADR-009`, `ADR-010` | `NCB-AI-01`, `NCB-CRM-03`, `NCB-COL-01` | `M1` (`COL`) / `M2` (`AI/KB`) | `EVIDENCE_REQUIRED` on AI proposals; approved-only KB filter; prompt-injection isolation |
| `LX-06`, `LX-07`, `LX-09` (Dual-store Conversation vs Knowledge File RAG) | `I-03`, `I-04`, `I-09`, `I-12` | `ADR-005`, `ADR-009`, `ADR-010` | `NCB-AI-02`, `NCB-AI-03` | `M3` | `RAG-PG-01..03`; strict store isolation + model/version/revision fence |
| `CX-WF-01` / `LX-03,05,08,10,11` (Immutable workflow version & bounded timers; reject visual DSL) | `I-03`, `I-05`, `I-08` | `ADR-005`, `ADR-006`, `ADR-007` | `NCB-WF-01`, `NCB-REJ-03` | `M3` / `NEVER` | `WF-PG-01..03`; transactional outbox lease (`A-03`); zero DSL/arbitrary JS |
| `SA-MEASURE-01` (4 cohort/occurrence report semantics; reject ERP/COD shortcut) | `I-02`, `I-05`, `I-08`, `I-10` | `ADR-005`, `ADR-008`, `ADR-011` | `NCB-SASHI-03`, `NCB-SASHI-04`, `NCB-REJ-04` | `M2`/`M3`, `M4` / `NEVER` | 6-episode UTC fixture; `claimed` vs `corroborated` separation |
| `SA-CHAT-01` / Pancake, Zalo, Meta, TikTok official intake + outbound send gate | `I-07`, `I-10`, `I-11`, `I-12` | `ADR-003`, `ADR-007`, `ADR-009`, `ADR-010` | `NCB-PROV-01`, `NCB-PROV-02`, `NCB-PROV-03` | `M3` (`Q-03/Q-04`), `M4`, `BLOCKED` | Official API/webhook signature verification; `NCB-PROV-03` deny-all until dedicated ADR |
| `CX-ADS-01..02` (Ad-touch normalization & currency-safe multi-model attribution) | `I-02`, `I-08`, `I-11`, `I-12` | `ADR-007`, `ADR-008` | `NCB-PROV-04` | `M4` | `AttributionRecord` append-only; `corroborated` outcomes only; mixed currency never summed |
| `CRM-W2c` (`crm-domain-integration-report.md`: HubSpot, JSforce, Twenty; reject AGPL) | `I-01`, `I-06`, `I-07`, `I-10`, `I-11`, `I-12` | `ADR-010`, `ADR-012`, `ADR-013` | `NCB-CRM-04` | `M4` | `ADR-013` authority matrix; `canonicalMergeApplied: false`; AGPL zero-embedding audit |
| `CX-MCP-01` / `SA-TEAM-01` (HITL approval gate & scoped API/CLI/MCP surface) | `I-03`, `I-05`, `I-09` | `ADR-005`, `ADR-006`, `ADR-007` | `NCB-COL-01`, `NCB-WF-02` | `M1` (`COL`) / `M4` (`MCP`) | OpenAPI contract + `ADR-006` server-side membership + SoD |
