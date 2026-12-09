# ADR-012 — Identity Authority Convergence (`GR02-F08`)

- **Status:** Accepted (Wave 8 Batch 3)
- **Scope:** Canonical Customer & Identity Graph authority across `crm_customer`, `crm_contact_point`, `crm_customer_lead_link`, `crm_identity_candidate`, `crm_identity_link_record`, and `crm_identity_unlink_record`
- **Canonical Invariants:** `I-01` (Customer ≠ Lead), `I-02` (three-concept chain identity), `I-05` (append-audited, reversible), `I-06` (merge deferred — manual + evidence), `I-07` (immutable Lead ID), `I-08` (UNKNOWN visible), `ID-1` (open decision — no auto-merge thresholds resolved here)

---

## 1. Context & Problem (`GR02-F08`)

Two persistence models currently participate in Customer–Lead identity associations:

1. **Transitional legacy ledger (`crm_customer_lead_link`):**
   Introduced during Wave 6/7 Native CRM Core (`linkCustomerLead` / `unlinkCustomerLead`) to record append-only manual Customer ↔ Lead associations directly in `NativeCrmStore`.
2. **Authoritative ADR-012 identity graph (`crm_identity_link_record`, `crm_identity_unlink_record`, `crm_identity_candidate`, `crm_organization`, `crm_customer_organization_link`):**
   Introduced to unify multi-entity identity links (`customer_to_lead`, `customer_to_external_identity`, `customer_to_contact_point`), evidence tiers, downstream reference checks (`IDENTITY_LINK_REVERSED_REVIEW`), and observation-only duplicate candidate queues.

Without an explicit convergence contract, downstream readers could disagree on active Customer–Lead links, and transient failures when persisting duplicate candidates from `NativeCrmService.intakeLead` could silently drop observations.

---

## 2. Decision: Single Canonical Authority & Compatibility Projection

### 2.1 Canonical Authority Boundaries

| Concern | Authoritative Source of Truth | Non-Authoritative / Transitional |
|---------|-------------------------------|----------------------------------|
| Customer entity (`I-01`) | `crm_customer` | External CRM / POS customer records (observations only) |
| Lead entity (`I-07`) | `lead` (PilotLoop immutable ID) | `crm_lead_extension` (CRM projection & normalized match keys) |
| Contact points (`I-02`) | `crm_contact_point` | Raw conversation sender handles |
| Duplicate observations (`I-06`, `ID-1`) | `crm_identity_candidate` (`status: pending_review \| linked \| dismissed`, `autoMerged: false`) | Inline intake `duplicateCandidates` response |
| Manual reversible identity links (`I-05`) | **`crm_identity_link_record` + `crm_identity_unlink_record`** (target authority) | `crm_customer_lead_link` (transitional compatibility ledger) |

### 2.2 Transitional Compatibility Projection Rules

1. **Zero Auto-Merge (`I-06`, `ID-1`):**
   Neither legacy nor authoritative paths may automatically merge Customers, Leads, or ContactPoints. Every link requires an authorized human actor (`admin` / `manager`), explicit `reason`, and `evidenceRef` / `evidenceRefs`.
2. **Append-Only & Reversible (`I-05`):**
   Physical deletion (`DELETE` / `TRUNCATE`) of identity link or unlink records is forbidden. Reversing an active link appends an unlink record and emits `IDENTITY_LINK_REVERSED_REVIEW` whenever downstream Orders, Deals, or Attribution records reference the linked entities.
3. **Compatibility Projection:**
   - Existing `NativeCrmStore` endpoints (`/v1/crm/customers/:id/link-lead`, `/unlink-lead`) remain backward-compatible during the transitional window while reading/writing `crm_customer_lead_link`.
   - Authoritative graph endpoints (`/v1/crm/identity/links`, `/unlink`, `/candidates`) govern all multi-entity identity associations and candidate reviews in `crm_identity_link_record` / `crm_identity_unlink_record`.
   - New downstream consumers (POS order matching, Revenue Continuity attribution, Customer 360 v2) MUST treat `crm_identity_link_record` (excluding rows reversed by `crm_identity_unlink_record`) as authoritative and fall back to `crm_customer_lead_link` only via a read-only compatibility projection until backfill parity is verified.

### 2.3 Inspectable Candidate Persistence Diagnostics

Lead intake (`executeLeadIntakeFlow`) must NEVER fail closed on an observation-only duplicate candidate queue write, **and** must NEVER silently swallow persistence errors:

- Each intake returns `identityCandidateStatus: 'recorded' | 'deferred_error' | 'none'` and `candidatePersistenceFailures: number`.
- On any `identityGraphStore.recordCandidate` error, the service emits a PII-free, secret-free structured JSON diagnostic (`event: 'crm_intake_identity_candidate_deferred'`) and appends an inspectable diagnostic record (`workspaceId`, `leadId`, `matchedEntityType`, `matchedEntityId`, `matchKind`, `errorName`, `recordedAt`) for operator reconciliation.

---

## 3. Non-Destructive Migration & Retirement Criteria

Retiring `crm_customer_lead_link` as a write ledger requires ALL of the following gates:

1. **Idempotent Backfill:** Every historical `action = 'link'` row in `crm_customer_lead_link` has a deterministic, evidence-preserving counterpart in `crm_identity_link_record` (`link_type = 'customer_to_lead'`), and every `action = 'unlink'` row has a corresponding `crm_identity_unlink_record` preserving `actor_id`, `reason`, and timestamps.
2. **Zero-Drift Parity Audit:** Read-only reconciliation query confirms 100% parity between active `(workspace_id, customer_id, lead_id)` pairs in `crm_customer_lead_link` and `crm_identity_link_record` across all workspaces.
3. **Write Cutover:** `NativeCrmService.linkCustomerLead` and `unlinkCustomerLead` delegate writes exclusively to `IdentityGraphService`, with `crm_customer_lead_link` frozen as a read-only audit archive (never dropped destructively while audit retention applies).
4. **Canonical Boundary Check:** Open decision `ID-1` (merge thresholds and automated merge policies) remains **UNRESOLVED** by this ADR; convergence governs manual evidence-backed links only.
