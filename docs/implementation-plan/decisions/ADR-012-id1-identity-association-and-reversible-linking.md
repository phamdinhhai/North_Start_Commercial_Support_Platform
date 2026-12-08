# ADR-012 — ID-1: Identity Association Policy, Duplicate-Contact Signals and Reversible Linking (Resolves ID-1)

**Date:** 2026-12-08
**Status:** Proposed — ID-1 Decision Package (pending Product / Data / Trust / Security review & Owner signature)
**Resolves:** `OPEN_DECISIONS.md` `ID-1` (closes RFC `docs/reports/decision-demand-2026-11-13/rfcs/ID-1.md`; unblocks `NCB-SASHI-02`)
**Related:** `I-01`, `I-05`, `I-06`, `I-07`, `I-08`, `I-09`, `I-12` · `ADR-005`, `ADR-006`, `ADR-009`, `ADR-010`, `ADR-013` · `IDENTITY_MODEL.md` · `NCB-SASHI-02`

---

## Context

`OPEN_DECISIONS.md` (`ID-1`) deferred identity linkage thresholds, merge policy, and undo mechanics. With `ADR-010` authorizing real lead intake in Native CRM Mode (Conversation-to-Lead, Operator Manual Capture, CSV/Excel Batch Import) and the default Education / Training (`education_training`) profile, operators immediately face repeat-contact and duplicate-phone scenarios (`NCB-SASHI-02`):

- The same prospect may inquire on Facebook Messenger, then call by phone, then appear in an imported event spreadsheet.
- Conversely, in Education / Training, **a single parent/guardian phone number frequently belongs to multiple distinct students or multiple distinct enrollment episodes across semesters**. Auto-merging on phone number would silently destroy `Customer != Lead` (`I-01`), corrupt ownership (`I-09`), and violate `I-06`.

North Start therefore needs a formal `ID-1` policy that enables safe candidate detection and governed, reversible human linking with **strictly zero auto-merge**.

---

## Options

1. **Deterministic auto-merge on normalized phone/email:** Fast deduplication, but **rejected** — violates `I-06`, breaks shared-phone/guardian households in Education, and destroys reversible lineage.
2. **Prohibit all identity linking indefinitely:** Safe against false merges, but leaves repeat inquiries and multi-channel contexts fragmented across Native CRM records.
3. **Strict Six-Entity Separation + Non-Destructive Candidate Detection + Governed Manual Linking & Append-Only Reversible `Unlink / Undo` (Selected):** Preserves every original entity ID and audit trail while allowing authorized humans to link and undo associations with explicit evidence.

---

## Decision

### Part A — Strict Identity & Commercial Entity Separation (Zero Collapse)

Six distinct primitives are enforced at both domain and persistence layers. None may be aliased or collapsed into another:

| Primitive | Role | Cardinality & Mutability Rules |
|---|---|---|
| **`Customer`** | One real person (e.g., student or individual buyer). | Has immutable internal `customerId`. May be associated with `0..N` `Lead`s (`I-01`), `0..N` `ContactPoint`s, `0..N` `ExternalIdentity`s, and `0..N` `Organization`s. |
| **`ContactPoint`** | One normalized channel endpoint (`phone_e164`, `email_normalized`, `zalo_oa_uid`, etc.). | Indexed via workspace-scoped keyed HMAC-SHA256 digest (`ADR-009`). Carries `isSharedPossible: boolean` (default `true` for phone in `education_training`). One `ContactPoint` may reference `>= 1` `Customer` (e.g., guardian phone). |
| **`ExternalIdentity`** | One provider-scoped external subject (`{workspaceId, provider, accountScope, externalSubjectId}`). | Immutable provider key; display name is metadata only, never a join key (`INTEGRATION_PRINCIPLES.md` §2). |
| **`Organization`** | Optional institutional/corporate/household entity (e.g., partner school, corporate sponsor, family account). | Linked to `Customer` via explicit `CustomerOrganizationLink` with relationship role (`employee`, `guardian`, `student`, `sponsor`). Never substitutes for `Customer`. |
| **`Lead` (`AcquisitionEpisode`)** | One commercial/acquisition episode with immutable `leadId` (`I-07`). | Survives channel transitions, handoffs, and identity link/unlink operations. Linking two `Customer`s never merges two distinct `Lead` episodes. |
| **`Deal` (`CommercialOpportunity`)** | Operational commercial opportunity / enrollment commitment tied to a configurable pipeline (`ADR-011`). | Anchored to a canonical `Lead` (`leadId`); never replaces `Lead` or `Customer`. |

### Part B — Evidence Tiers (`Known`, `Inferred`, `Unknown`) and Zero Auto-Merge Policy

Reusing `DATA_QUALITY_RULES.md` conventions, every identity signal or association carries an explicit `evidenceTier`:

| Evidence Tier | Qualifying Criteria | Permitted System Action | Auto-Merge Allowed? |
|---|---|---|---|
| **`Known`** | Verified same-workspace exact match on an immutable authenticated identity proof **or** explicit `admin`/`manager` human confirmation backed by `>= 1` immutable `evidenceRef`. | Attaches verified `ExternalIdentity` / `ContactPoint` to its own originating entity on initial ingest, or marks an `IdentityLinkRecord` as `known` after human approval. | **NO (Zero Auto-Merge)** |
| **`Inferred`** | Heuristic candidate match: identical normalized phone/email HMAC digest within workspace (including Sashi 7-day repeat-contact window `NCB-SASHI-02`), cross-channel heuristic, or AI-extracted hint (`CommercialEvent`, `ADR-005`). | Creates an `IdentityCandidate` review record (`status = 'pending_review'`, `ruleId`, `windowDays`, `confidence`, `rationale`, `evidenceRefs`). Surfaces visibly to operators. | **NO (Zero Auto-Merge)** |
| **`Unknown`** | Missing contact point, display-name-only similarity, shared-phone ambiguity (e.g., parent/sibling), or conflicting provider assertions. | Preserved explicitly as `Unknown` (`I-08`) with `unknownReason`; surfaced in Data Health. Never promoted by guessing. | **NO (Zero Auto-Merge)** |

**Hard Rule:** No confidence threshold — including `1.0` — authorizes automatic Customer collapse, Lead collapse, Deal collapse, or automatic Sales ownership transfer.

### Part C — Duplicate-Phone / Repeat-Contact Candidate Detection (`NCB-SASHI-02`)

Applies uniformly across **Conversation-to-Lead**, **Operator Manual Capture**, and **CSV / Excel Batch Import** (`ADR-010`):

1. **Workspace-Scoped Keyed Matching (`ADR-009`):** Phone numbers (normalized E.164) and emails (lowercased trimmed) are digested with the workspace's server-held HMAC-SHA256 key (`ContentDigester`). Matching is strictly scoped to a single `workspaceId`; cross-workspace matching is architecturally impossible and fail-closed (`CROSS_WORKSPACE_DENIED`).
2. **Configurable Repeat-Contact Window:** Default repeat-contact detection highlights exact `ContactPoint` digest matches within a configurable workspace window (default `7` days per `NCB-SASHI-02` operational signal, plus all-time exact Customer `ContactPoint` index notice).
3. **Observation-Only Output:** Detection writes an append-only `IdentityCandidate` observation (`candidateId`, `workspaceId`, `sourceRef`, `matchedRef`, `matchSignal`, `evidenceTier = 'inferred'`, `evidenceRefs`, `status = 'pending_review'`).
4. **Human Review Outcomes:**
   - **Link (Associate):** Authorized `admin`/`manager` creates a governed `IdentityLinkRecord` (Part D).
   - **Dismiss (Keep Separate):** Authorized reviewer marks `status = 'dismissed'` with explicit reason (e.g., `SHARED_GUARDIAN_PHONE`, `DIFFERENT_PERSON`, `SEPARATE_EPISODE`), suppressing repeat noise for that exact pair without deleting evidence.
   - **Leave Unknown:** Candidate remains visible in Data Health (`I-08`).

### Part D — Manual Linking Authority, Mandatory Evidence & Append-Only Reversible `Unlink / Undo`

1. **Role Authority Matrix (extends `ADR-006`):**

| Action | `admin` | `manager` | `sales` | `viewer` | `ai` / service |
|---|---|---|---|---|---|
| View `IdentityCandidate` / `IdentityLinkRecord` | Workspace | Managed scope | Assigned Lead/Customer scope (`I-09`) | Assigned scope (read-only) | — |
| Propose / flag duplicate candidate | ✓ | ✓ | On assigned Lead (`I-09`) | — | Draft `CommercialEvent` only (`ADR-005`) |
| Execute **Link (Associate)** | ✓ | ✓ (within managed scope) | — (`UNAUTHORIZED_ACTOR`) | — | — (`AI_MUTATION_FORBIDDEN`) |
| Execute **Unlink / Undo** | ✓ | ✓ (within managed scope) | — (`UNAUTHORIZED_ACTOR`) | — | — (`AI_MUTATION_FORBIDDEN`) |
| Dismiss duplicate candidate | ✓ | ✓ (within managed scope) | — | — | — |

2. **Mandatory Preconditions for `Link`:**
   - Both source and target entities belong to the authenticated actor's verified `workspaceId` (fail closed otherwise).
   - Explicit `linkType` from closed enum: `customer_same_person_alias`, `lead_reassociated_to_customer`, `contact_point_shared_attachment`, `external_identity_bound`, `customer_household_guardian_link`.
   - Mandatory **`>= 1` immutable `evidenceRef`** (interaction excerpt, import row ID, verified intake receipt, or document ID) and mandatory non-empty **`reason`**. Missing either -> `EVIDENCE_REQUIRED` / `REASON_REQUIRED`.
   - **Non-Destructive Storage:** Linking inserts an append-only `IdentityLinkRecord` (`linkId`, `workspaceId`, `linkType`, `sourceEntityRef`, `targetEntityRef`, `evidenceTier = 'known'`, `evidenceRefs`, `reason`, `actorUserId`, `status = 'active'`, `createdAt`). **Neither entity row is deleted, and no `leadId` or `customerId` is rewritten.**

3. **Append-Only Reversible `Unlink / Undo` Mechanics (`I-05`, `I-06`):**
   - Any active `IdentityLinkRecord` may be reversed at any time by an authorized `admin` or `manager` via `unlinkIdentity(linkId, { actorUserId, reason, evidenceRef? })`.
   - `Unlink / Undo` **never executes `DELETE`**. It appends an `IdentityUnlinkRecord` (`unlinkId`, `targetLinkId`, `workspaceId`, `actorUserId`, `reason`, `evidenceRef?`, `unlinkedAt`) and transitions the link's projected status to `unlinked` (keeping the original `IdentityLinkRecord` permanently inspectable).
   - **Projection & Downstream Integrity:**
     - Active read models (Customer profile, Lead-to-Customer view, Commercial Timeline, Sales access scope `I-09`) immediately recompute strictly from `status = 'active'` links, restoring the exact pre-link separation.
     - Historical audit entries created while the link was active retain their immutable `linkId` snapshot reference so historical audit truth is never falsified.
     - If downstream governed actions or external CRM mappings (`ADR-013`) referenced the unlinked association, the system emits a `IDENTITY_LINK_REVERSED_REVIEW` Data Health alert rather than mutating external systems automatically.

### Part E — Privacy & Security Controls

- Raw phone/email values are encrypted at rest and redacted from application logs, telemetry, and error messages (`ADR-009`).
- Every candidate review, link, dismiss, and unlink action writes to the append-only security/identity audit log with the actor's internal `platform_user.id` (`ADR-006`).
- Any cross-workspace reference attempt fails closed (`403`/`CROSS_WORKSPACE_DENIED`) and logs an audit event without disclosing whether the foreign entity exists.

---

## Why This Is the Best Fit

- Solves real duplicate-phone and multi-channel intake challenges in Native CRM Mode (`NCB-SASHI-02`, Education guardian phones) without compromising `I-01`, `I-06`, or `I-07`.
- Guarantees true reversibility: because links are non-destructive append-only graph edges rather than destructive row merges, `Unlink / Undo` is exact, deterministic, and lossless.
- Keeps linking authority cleanly governed under `ADR-006` (`admin`/`manager`) while letting `sales` surface field evidence safely within `I-09`.

---

## Consequences / Implementation

- Unblocks `NCB-SASHI-02` for Milestone `M1` once Owner signature is recorded.
- Adds schema tables: `contact_point` (with workspace HMAC digest), `organization`, `customer_organization_link`, `identity_candidate`, `identity_link_record`, and `identity_unlink_record` (append-only, `DELETE` prohibited).
- Replaces `// OPEN: ID-1` comments with `// ADR-012` upon approval and canonical supersession (`CANONICAL-AMENDMENT-PACKAGE-2026-12-08.md`).

---

## Revisit Trigger

- Future demand for probabilistic ML entity resolution (would still be restricted to emitting `Inferred` `IdentityCandidate` drafts unless a new ADR explicitly amends `I-06`).
- Multi-workspace enterprise federation / data-residency requirements.
