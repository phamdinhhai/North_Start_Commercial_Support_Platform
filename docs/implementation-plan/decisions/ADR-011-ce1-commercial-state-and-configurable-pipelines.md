# ADR-011 — CE-1: Canonical CommercialState Transition Matrix and Configurable Pipelines (Resolves CE-1; Supersedes ADR-001 §1)

**Date:** 2026-12-08
**Status:** Accepted — Owner approval (`Phạm Đình Hải`) 2026-12-08 (Human Gate #A approved; resolves `CE-1`)
**Resolves:** `OPEN_DECISIONS.md` `CE-1` (supersedes `ADR-001` §1 interim hypothesis; closes RFC `docs/reports/decision-demand-2026-11-13/rfcs/CE-1.md`)
**Related:** `I-01`, `I-03`, `I-04`, `I-05`, `I-07`, `I-08`, `I-09`, `I-12` · `ADR-005`, `ADR-006`, `ADR-010`, `ADR-013` · `COMMERCIAL_EVENT_MODEL.md` · `product/src/domain/lead/lead-state.ts`

---

## Context

`OPEN_DECISIONS.md` (`CE-1`) left the canonical `CommercialState` enumeration and transition matrix unresolved, holding `product/src/domain/lead/lead-state.ts` on an interim hypothesis (`ADR-001` §1). With `ADR-005` (`CE-2`) resolved and `ADR-010` expanding North Start into a Dual-Mode AI-Native CRM starting with the Education / Training (`education_training`) profile, two requirements must be resolved together:

1. **Canonical Commercial Integrity:** Every Lead across all workspaces and verticals needs one deterministic, auditable, reversible `CommercialState` lifecycle so funnel health, SLA alerts, handoff tracking, and outcome corroboration work consistently (`I-03`, `I-04`, `I-05`, `I-08`).
2. **Vertical Operational Flexibility:** Admissions and sales teams need configurable business pipeline stages (e.g., Education 6-stage Admissions pipeline) without polluting canonical states or letting Kanban drag-and-drop silently bypass commercial evidence and audit policy (`NORTH_STAR.md` §15: *"Pipeline is only a view"*).

---

## Options

1. **Make vertical pipeline stages the canonical `CommercialState` enum:** Simple UI binding, but destroys cross-workspace analytics, couples core invariants to tenant labels, and allows arbitrary stage edits to bypass governance.
2. **Allow unconstrained transitions between all canonical states:** Maximizes operator convenience, but permits invalid jumps (e.g., `New -> Won` with zero evidence or acceptance) and hides missing funnel steps.
3. **Two-Layer Model — Frozen 7-state canonical `CommercialState` with deterministic governed transition matrix + Configurable Business Pipeline Stages mapped via advisory `canonicalStateHint` (Selected):** Preserves universal commercial truth while giving each vertical customizable workflow stages that never mutate canonical state directly.

---

## Decision

### Part A — Canonical `CommercialState` Enumeration & Projection Semantics

The canonical `CommercialState` enum is frozen to exactly **seven states**:

| Canonical State | Wire / Legacy Alias Note | Commercial Meaning | Outcome / Attribution Posture |
|---|---|---|---|
| `New` | `New` | Acquisition episode (`Lead`) captured/ingested; not yet accepted for active sales execution. | Open |
| `Accepted` | `Accepted` | Assigned human owner (`sales`/`manager`/`admin`) has explicitly accepted responsibility for the Lead/Handoff. | Open |
| `Contacting` | `Contacting` | Active outreach or live consultation/assessment engagement is underway with documented interaction/activity. | Open |
| `FollowUp` | Legacy LVP string `'Follow-up'` (normalized via versioned adapter on read; canonical persistence uses `FollowUp`) | Active commercial commitment, quotation, seat hold, or scheduled next action is pending completion. | Open |
| `Won` | `Won` | Commercial success asserted (e.g., student enrolled, purchase confirmed). Operator entry = `claimed` assertion (`ADR-005`); revenue attribution requires `corroborated` evidence (`ADR-008`). | Terminal-Claim / Reversible via Correction |
| `Lost` | `Lost` | Commercial episode concluded without conversion (requires structured `lostReasonCode` or `UNKNOWN` reason). | Terminal-Claim / Reversible via Correction |
| `Unknown` | `Unknown` | Explicit truth state (`I-08`, `I-12`) when evidence is missing, conflicting, corrupted, or quarantined pending human resolution. | Non-terminal / Sticky until resolved |

**Single-Active Projection & Ordering Rules:**

- Each `Lead` has **exactly one active projected `CommercialState`** at any point in time, derived from its append-only `LeadTransition` / `CommercialAssertion` log (`I-05`).
- Optimistic concurrency (`expectedStateVersion`) is mandatory on every transition command; stale writes fail closed with `STALE_VERSION_CONFLICT`.
- Late-arriving or conflicting provider/import observations never overwrite active `CommercialState`; they append as `AssertionEnvelope (observed | imported)` and raise a Data Health conflict flag (or transition to `Unknown` only via explicit policy/human quarantine).

### Part B — Deterministic Governed Transition Matrix

**Global Invariant Guards (applied before every row):**

1. **AI Prohibition (`I-03`, `ADR-005`):** Actor `ai` may **never** invoke a state transition. AI emits only `CommercialEvent` (`inferred`, `draft`) containing `>= 1` evidence pointer and `suggestedState`. Violation -> `AI_MUTATION_FORBIDDEN`.
2. **Verified Action Outcome Prohibition (`ADR-005` R2-P-02):** A verified governed action outcome produces an `AssertionEnvelope (observed)` and **never** transitions `CommercialState` directly.
3. **RBAC & Lead Scope (`I-09`, `ADR-006`):** `viewer` has zero transition rights (`UNAUTHORIZED_ACTOR`). `sales` may transition **only** Leads where they are the assigned owner or active handoff recipient (`work-mutation-policy`). `manager` (within managed scope) and `admin` may execute supervisory transitions and terminal corrections.
4. **Append-Only Audit (`I-05`):** Every transition writes an immutable `LeadTransition` record (`transitionId`, `leadId`, `workspaceId`, `fromState`, `toState`, `stateVersion`, `actorUserId`, `assertionRef`, `evidenceRefs`, `reason`, `supersedesTransitionId?`, `occurredAt`, `recordedAt`).

| From | To | Trigger / Assertion Basis | Authorized Actors (`ADR-006`) | Required Evidence / Fields | Policy Gate & Notes |
|---|---|---|---|---|---|
| `New` | `Accepted` | `Handoff` accepted (`RecipientAcceptance`) or manual owner acceptance (`AssertionEnvelope user_confirmed`) | Assigned `sales`, `manager`, `admin` | `reason`, `ownerUserId` | Standard entry into active ownership. |
| `New` | `Lost` | Disqualified / spam / duplicate episode closed prior to outreach | Assigned `sales`, `manager`, `admin` | `reason`, `lostReasonCode` | Prevents junk leads inflating active queue; preserves `Lead` record (no delete). |
| `Accepted` | `Contacting` | First documented outreach attempt, call, or consultation (`observed` interaction or `claimed` activity) | Owner `sales`, `manager`, `admin` | `reason`, `>= 1` activity or `evidenceRef` | Proves real contact work began. |
| `Accepted` | `Lost` | Lead unresponsive/declined before consultation | Owner `sales`, `manager`, `admin` | `reason`, `lostReasonCode` | Requires explicit lost reason. |
| `Contacting` | `FollowUp` | Buyer/Seller commitment or scheduled next action created (`WorkItem` due date) | Owner `sales`, `manager`, `admin` | `reason`, `nextActionRef` or `evidenceRef` | Links state to follow-up discipline (`NCB-SASHI-01`). |
| `Contacting` | `Won` | Direct conversion during initial consultation | Owner `sales`, `manager`, `admin` | `reason`, `outcomeAssertionRef` (`claimed` or `corroborated`), `>= 1` `evidenceRef` | Fast-track allowed only with explicit evidence ref; `Won` stays `claimed` until corroborated (`ADR-008`). |
| `Contacting` | `Lost` | Buyer declines during contact/assessment | Owner `sales`, `manager`, `admin` | `reason`, `lostReasonCode` | Requires explicit lost reason. |
| `FollowUp` | `Contacting` | Re-engaged live consultation / re-assessment | Owner `sales`, `manager`, `admin` | `reason`, `activityRef` or `evidenceRef` | Supports multi-touch consultative cycles (e.g., Education counseling). |
| `FollowUp` | `Won` | Enrollment / deal closed | Owner `sales`, `manager`, `admin` | `reason`, `outcomeAssertionRef`, `>= 1` `evidenceRef` | Same corroboration boundary as above. |
| `FollowUp` | `Lost` | Deferred / price objection / competitor / timed-out | Owner `sales`, `manager`, `admin` | `reason`, `lostReasonCode` | Requires explicit lost reason. |
| `Won` | `FollowUp`, `Lost`, `Unknown` | **Terminal Correction / Reopen** (`I-05`: refund, erroneous win, unverified claim) | `manager`, `admin` only | `correctionReason`, `supersedesTransitionId`, `evidenceRef` (mandatory except `-> Unknown`) | Appends superseding assertion; original `Won` remains in audit trail; triggers attribution recalculation flag (`ADR-008`). |
| `Lost` | `FollowUp`, `Contacting`, `Won`, `Unknown` | **Terminal Correction / Reopen** (`I-05`: buyer returned to same episode or erroneous loss) | `manager`, `admin` only | `correctionReason`, `supersedesTransitionId`, `evidenceRef` (mandatory except `-> Unknown`) | If a genuinely new acquisition campaign/episode occurred, create a **new Lead** under same Customer (`I-01`) instead of reopening. |
| Any state | `Unknown` | Evidence conflict, corrupt import, or manual quarantine (`I-08`) | Owner `sales` (non-terminal only), `manager`, `admin` | `unknownReason` (explicit enum + note) | Sticky until resolved; surfaced in Data Health. |
| `Unknown` | `New`, `Accepted`, `Contacting`, `FollowUp`, `Won`, `Lost` | Explicit human resolution of uncertainty | `manager`, `admin` (or owner `sales` for non-terminal states if Lead assigned) | `reason`, `resolutionEvidenceRef` | Cannot be resolved by AI or unattended batch job. |

**Explicitly Forbidden Transitions (Fail-Closed):**

- `New -> Contacting`, `New -> FollowUp`, `New -> Won` (skips explicit acceptance/ownership) -> `INVALID_STATE_TRANSITION`.
- `Accepted -> FollowUp`, `Accepted -> Won` (skips documented contact evidence) -> `INVALID_STATE_TRANSITION`.
- Any self-transition `<S> -> <S>` except audited `Unknown -> Unknown` reason refinement -> `NO_OP_TRANSITION_REJECTED`.
- Deterministic error contract codes: `INVALID_STATE_TRANSITION`, `AI_MUTATION_FORBIDDEN`, `UNAUTHORIZED_ACTOR`, `EVIDENCE_REQUIRED`, `REASON_REQUIRED`, `LOST_REASON_REQUIRED`, `CORRECTION_REQUIRES_SUPERSESSION`, `STALE_VERSION_CONFLICT`.

### Part C — Configurable Business Pipeline Stages & `canonicalStateHint`

A workspace defines one or more **Configurable Business Pipelines** (`PipelineDefinition` + ordered `PipelineStage`s) scoped to its Business Profile (`ADR-010`).

**Strict Separation Contract:**

1. `PipelineStage` is an **operational workflow position** (e.g., Kanban column / admissions checklist), **not** canonical `CommercialState`.
2. Each `PipelineStage` declares: `{stageKey, displayName, sortOrder, stageKind ('open' | 'won' | 'lost' | 'deferred'), canonicalStateHint: CommercialState, requiredCustomFields?, slaPolicyRef?}`.
3. **Non-Mutation Rule:** Moving a Lead/Deal to a different `PipelineStage` **NEVER directly mutates `CommercialState`**.
   - Within stages sharing the same `canonicalStateHint`, only an append-only `PipelineStageTransition` record is written.
   - Across stages where `targetStage.canonicalStateHint !== lead.commercialState`, the UI/API returns a **guided state-transition suggestion** (`suggestedTransition: { from, to: targetStage.canonicalStateHint, requiredInputs }`). Canonical `CommercialState` changes **only** when the authorized human actor explicitly confirms and submits the governed `transitionLead` command satisfying Part B (which may be bundled as an explicit dual-intent human confirmation request that executes and audits both transitions atomically, failing both if Part B guards fail).
4. External CRM stages imported in `CRM-connected Mode` (`ADR-013`) map only to `external_observed` stage observations, never to `CommercialState`.

**Default Reference Pipeline — Education / Training (`education_training` 6-Stage Admissions Pipeline):**

| Sort | `stageKey` | Display Label | `stageKind` | `canonicalStateHint` | Operational Purpose & Typical Evidence |
|---|---|---|---|---|---|
| 1 | `inquiry_received` | Inquiry Received | `open` | `New` | Lead captured from conversation, manual form, or CSV import awaiting admissions triage. |
| 2 | `level_assessment` | Level Assessment | `open` | `Accepted` | Admissions counselor accepted Lead; placement test or proficiency screening scheduled/logged. |
| 3 | `course_counseling` | Course Counseling | `open` | `Contacting` | Live counseling session underway; target course, schedule, and study plan discussed. |
| 4 | `awaiting_enrollment` | Awaiting Enrollment | `open` | `FollowUp` | Tuition quote / scholarship offer / seat-hold commitment issued with due date (`WorkItem`). |
| 5 | `enrolled_won` | Enrolled (Won) | `won` | `Won` | Student enrolled (`claimed` confirmation; payment receipt/invoice upgrades outcome to `corroborated`). |
| 6 | `deferred_lost` | Deferred / Lost | `lost` | `Lost` | Prospect deferred to a future term or declined (structured `lostReasonCode` recorded). |

Workspaces may add, rename, or reorder stages (e.g., splitting `level_assessment` into `test_booked` and `test_completed`, both hinting `Accepted`) without changing the 7-state canonical core.

---

## Why This Is the Best Fit

- Closes `CE-1` with a finite, testable, fail-closed transition table that satisfies every requirement in `docs/reports/decision-demand-2026-11-13/rfcs/CE-1.md`.
- Gives Education / Training and future verticals full Native CRM pipeline usability while preserving North Start's core thesis that canonical commercial truth is evidence-backed and cannot be silently corrupted by drag-and-drop or AI guesses.
- Keeps `Won` claims cleanly separated from `corroborated` revenue (`ADR-005`, `ADR-008`).

---

## Consequences / Implementation

- Upon Owner signature at Human Gate #A:
  - Update `product/src/domain/lead/lead-state.ts` to enforce the exact Part B transition matrix, `FollowUp` canonical enum (with backward-compatible parser/migration for `'Follow-up'`), optimistic `stateVersion`, actor/evidence guards, and deterministic refusal codes.
  - Replace `// OPEN: CE-1 — see ADR-001` comments with `// ADR-011`.
  - Introduce `pipeline_definition`, `pipeline_stage`, and append-only `pipeline_stage_transition` tables seeded with the `education_training` 6-stage Admissions template for `education_training` workspaces.
  - Apply canonical supersession for `CE-1` in `OPEN_DECISIONS.md`, `DOMAIN_MODEL.md`, and `COMMERCIAL_EVENT_MODEL.md` via `CANONICAL-AMENDMENT-PACKAGE-2026-12-08.md`.

---

## Revisit Trigger

- Pilot evidence demonstrating a missing canonical state or an overly restrictive transition guard (requires a new ADR amending Part B; never silently bypassed in code).
- Introduction of team-level manager scope (`ADR-006` revisit) affecting terminal correction authority.
