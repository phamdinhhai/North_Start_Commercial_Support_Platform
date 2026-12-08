# ADR-013 — ID-2: External CRM Integration Contract and Dual-Mode Object/Field Authority Matrix (Resolves ID-2)

**Date:** 2026-12-08
**Status:** Proposed — ID-2 Decision Package (pending Engineering / Product / Architecture / Security review & Owner signature)
**Resolves:** `OPEN_DECISIONS.md` `ID-2` (closes RFC `docs/reports/decision-demand-2026-11-13/rfcs/ID-2.md`)
**Related:** `I-01`, `I-02`, `I-05`, `I-06`, `I-07`, `I-08`, `I-09`, `I-10`, `I-11`, `I-12` · `ADR-005`, `ADR-006`, `ADR-007`, `ADR-008`, `ADR-010`, `ADR-011`, `ADR-012` · `INTEGRATION_PRINCIPLES.md` · `docs/reports/decision-demand-2026-11-13/research/crm-domain-integration-report.md` · `product/src/adapters/decision-demand/crm-external-id-mapper.ts`

---

## Context

`OPEN_DECISIONS.md` (`ID-2`) kept external CRM object and field mapping open pending provider feasibility and semantic authority rules. Source-level CRM research (`docs/reports/decision-demand-2026-11-13/research/crm-domain-integration-report.md`) and the executable synthetic spike (`product/src/adapters/decision-demand/crm-external-id-mapper.ts`) established safe provider boundaries and external merge/reparenting diagnostics.

Under `ADR-010`, North Start operates in **Dual Modes** over ONE shared canonical domain:
- **Native CRM Mode** (default primary commercial System of Record — no external CRM dependency).
- **CRM-connected Mode** (optional external CRM sync where North Start integrates with HubSpot, Salesforce via JSforce, or Twenty behind anti-corruption adapters).

To enable `CRM-connected Mode` cleanly without violating `I-07` (immutable internal Lead ID), `I-10` (CRM adapters do not own canonical commercial semantics), or `I-11` (external providers are integration boundaries), this ADR freezes the object/field authority taxonomy, provider target boundaries, and external merge/reparenting quarantine contract.

---

## Options

1. **Bidirectional last-write-wins CRM sync:** Familiar to legacy iPaaS tools, but **rejected** — allows external CRM edits to overwrite canonical `CommercialState`, erase provenance, collapse `Customer != Lead`, and break `I-10`/`I-11`.
2. **Adopt an external CRM schema (e.g., Twenty or Frappe CRM) as core domain:** **Rejected** — violates `I-10`, `I-11`, and introduces AGPLv3 embedding hazards (`frappe/crm`, `erxes`, `OneChat`).
3. **Anti-Corruption Adapter Contract with Explicit Object/Field Authority (`north_start_authoritative`, `external_observed`, `unknown`) & Diagnostic Quarantine (Selected):** Preserves immutable internal Lead IDs and canonical semantics in both modes while supporting structured read/projection and future gated write-back.

---

## Decision

### Part A — Field Authority Taxonomy

Every mapped CRM field in `CRM-connected Mode` carries one of exactly **three explicit `fieldAuthority` values** (standardizing the synthetic spike values in `crm-external-id-mapper.ts`):

| Canonical `fieldAuthority` | Legacy Spike Token (`crm-external-id-mapper.ts`) | Normative Semantics |
|---|---|---|
| **`north_start_authoritative`** | `'north-star'` | North Start owns the canonical truth. External CRM values are recorded strictly as discrepancy/hygiene observations (`CRM Truth Engine`) and **never** overwrite canonical fields. |
| **`external_observed`** | `'provider'` | External CRM holds the operational external record; North Start ingests its value strictly as an `AssertionEnvelope (observed | imported)` with full provenance (`provider`, `externalIdentity`, `observedAt`, `sourceEvidenceId`). It is **never** silently promoted to `CommercialState`, `corroborated` revenue, or North Start RBAC without policy/human confirmation (`ADR-005`, `ADR-011`). |
| **`unknown`** | `'unknown'` | Fail-closed default for any unmapped, custom, ambiguous, conflicted, or unapproved field (`I-08`, `I-12`). Never fabricated or silently coerced. |

**Mode Switching Rule:** In `Native CRM Mode`, all commercial primitives are natively `north_start_authoritative`. Enabling `CRM-connected Mode` activates the Part B authority matrix per connected provider without modifying internal `leadId`, `customerId`, or historical audit logs.

### Part B — Object & Field-Level Authority Matrix (`CRM-connected Mode`)

| Canonical Object / Field Group | Authority in `CRM-connected Mode` | Anti-Corruption Mapping & Invariant Rules |
|---|---|---|
| **Immutable `Lead.id` (`leadId`) & `Customer.id`** | `north_start_authoritative` | External CRM object IDs are stored **only** in `ExternalObjectMapping` keyed by injective tuple `[workspaceId, provider, objectType, externalIdentity]` (e.g., `[portalId, objectId]`). External IDs never rewrite `leadId` (`I-07`). `contactLeadEquivalent: false` is always enforced (`I-01`). |
| **`InteractionEvidence` (raw envelopes) & `AuditLog`** | `north_start_authoritative` | External timeline/engagement text is a projection reference only; never replaces immutable raw evidence (`I-12`) or append-only audit (`I-05`). |
| **`CommercialEvent` (AI drafts) & `ProvenanceEnvelope`** | `north_start_authoritative` | AI drafts live strictly inside North Start (`I-03`, `I-04`, `ADR-005`); external CRM fields never inject unverified AI assertions. |
| **`CommercialState` (`ADR-011`)** | `north_start_authoritative` | External CRM Lead Status / Deal Stage is ingested as `external_observed`. Divergence from canonical `CommercialState` emits a CRM Hygiene / Truth discrepancy alert; never auto-transitions `CommercialState`. |
| **`Handoff`, `RecipientAcceptance`, `WorkItem`, `Lead-scoped RBAC`** | `north_start_authoritative` | External CRM Owner / Queue / Team is `external_observed` only. External owner never proves Sales acceptance and **never** grants North Start access (`I-09`, `ADR-006`). |
| **`Acquisition Lineage` & `Revenue Attribution` (`I-02`, `ADR-008`)** | `north_start_authoritative` | External CRM UTM/Source, Closed-Won status, and Deal Amount are `external_observed` claims only. Revenue attribution uses only `corroborated` internal outcomes (`ADR-008`). |
| **External `Account / Company` & `Contact` profile metadata** (legal name, billing address, firmographics, external lifecycle tags) | `external_observed` | Stored as versioned observed assertions linked via `ExternalObjectMapping`; never joined by display name (`INTEGRATION_PRINCIPLES.md` §2). |
| **External `Opportunity / Deal` operational fields** (external stage label, external amount, external close date, forecast category) | `external_observed` | Surfaced beside North Start Deal/Lead context for Sales/Manager visibility and CRM Truth checking (`NORTH_STAR.md` §32). |
| **Unmapped / custom external CRM properties** | `unknown` | Fail-closed default until explicitly mapped in a versioned workspace adapter profile. |

### Part C — Provider Target Boundaries & License Guardrails

Preserving all source-verified license findings from `crm-domain-integration-report.md`:

| Provider | License & Pinned Ref | Authorized `CRM-connected Mode` Boundary |
|---|---|---|
| **HubSpot (`hubspot-api-nodejs`)** | `Apache-2.0` (`56870357...`) | **First conditional ADAPT target** (read/projection adapter first: Contacts, Companies, Deals, Engagements/Timeline refs). Any future write-back requires a separate governed capability ADR (`ADR-007` §3). |
| **Salesforce (`jsforce`)** | `MIT` (`d0837cb3...`) | **Second conditional ADAPT target** behind a narrow read-only port (Lead, Contact, Account, Opportunity, Task observations). Salesforce `Lead -> Contact + Opportunity` conversion is tracked via external relation metadata without collapsing North Start `Customer != Lead`. |
| **Twenty (`twentyhq/twenty`)** | `AGPLv3` + Section 7 exception (`1dd1c249...`) | **External HTTP/GraphQL API projection boundary ONLY.** Zero embedding, zero code copy, zero core schema coupling. |
| **Chatwoot (`chatwoot/chatwoot`)** | `MIT` outside `enterprise/` (`1ef1d2b4...`) | Inbox/conversation projection **reference only**; not a CRM System of Record. |
| **`frappe/crm`, `erxes`, `OneChat`** | `AGPL-3.0` / `AGPLv3 + SaaS clause` | **PERMANENTLY REJECTED** for embedding or code reuse (license & anti-compete hazards). |

### Part D — External Merge, Reparenting & Deletion Quarantine

External CRMs routinely merge duplicate contacts, reparent deals/contacts across accounts, or delete records. North Start **quarantines** all such external structural mutations as diagnostics rather than mutating canonical identity or audit history:

1. **External Object Merge (`mergedIntoExternalId` observed):**
   - Adapter updates mapping `relationState = 'merged'`, records `mergedIntoExternalId` in append-only observation history, and emits diagnostic **`EXTERNAL_OBJECT_MERGED`**.
   - **Mandatory Guard:** `canonicalMergeApplied: false` (`I-06`, `ADR-012`). Creates an `Inferred` `IdentityCandidate` for manual `admin`/`manager` review only.
2. **External Object Reparenting (`parentExternalId` changed vs `previousParentExternalId`):**
   - Adapter updates mapping `relationState = 'reparented'`, preserves prior parent pointer, and emits diagnostic **`EXTERNAL_OBJECT_REPARENTED`** with **`canonicalMergeApplied: false`**.
3. **External Object Deletion (soft or hard delete in CRM):**
   - Adapter records `EXTERNAL_OBJECT_DELETED` (`AssertionEnvelope observed`) and marks external projection stale. **Never deletes** North Start `Lead`, `Customer`, `InteractionEvidence`, or append-only audit records (`I-05`, `I-12`).
4. **Fail-Closed Validation Diagnostics:**
   - Reject and surface `CROSS_WORKSPACE_MAPPING`, `MALFORMED_INPUT`, `DUPLICATE_MAPPING`, and `CONFLICTING_MAPPING` (e.g., same external object attempting to bind to two different internal `leadId`s without review).

### Part E — Sync Direction, Credentials & Rollout Gates

1. **Read/Projection First:** Every external CRM adapter ships **read-only / projection ingestion first**, using idempotent cursors/webhooks, immutable raw envelope storage (`I-12`), and workspace-scoped HMAC digests for PII fields (`ADR-009`).
2. **Gated Future Write-Back:** Any outbound write from North Start to an external CRM (e.g., posting a summarized note or governed field update) is **disabled by default (`ADR-007` §3)** and requires: (a) a per-provider ADR with explicit field allowlist, (b) `GovernedAction` execution (`propose -> preview -> authorize -> execute -> readback verify -> audit`), (c) high-risk `admin` Separation of Duties where consequential (`ADR-006`), and (d) workspace kill switch.
3. **Credential Hygiene (`INTEGRATION_PRINCIPLES.md` §6, `ADR-006`):** OAuth/API tokens are provisioned exclusively by workspace `admin`, encrypted server-side, least-privilege scoped, tenant-bound, rotatable, and strictly redacted from logs and telemetry.

---

## Why This Is the Best Fit

- Closes `ID-2` with an enforceable field-level authority matrix that protects `I-07`, `I-10`, and `I-11` across every supported CRM provider.
- Directly connects the already-verified synthetic spike (`crm-external-id-mapper.ts`) to a production-ready Dual-Mode architecture (`ADR-010`).
- Quarantines external CRM merges, reparenting, and deletions so messy external CRM hygiene never corrupts North Start's canonical identity graph (`ADR-012`) or audit trail (`I-05`).

---

## Consequences / Implementation

- Update `product/src/adapters/decision-demand/crm-external-id-mapper.ts` (and production CRM adapter port in Milestone `M4`) to adopt canonical `fieldAuthority` values (`'north_start_authoritative' | 'external_observed' | 'unknown'`) while preserving backward-compatible alias mapping if needed.
- Sequence HubSpot read/projection adapter as the first `CRM-connected Mode` implementation target in Milestone `M4`, followed conditionally by JSforce (Salesforce) and Twenty API projection.
- Replace `// OPEN: ID-2` comments with `// ADR-013` upon Owner signature and canonical supersession (`CANONICAL-AMENDMENT-PACKAGE-2026-12-08.md`).

---

## Revisit Trigger

- Before authorizing any outbound CRM write-back capability for HubSpot, Salesforce, or Twenty (`ADR-007` §3 per-capability gate).
- When a customer workspace requires custom object mapping beyond standard Contact/Company/Account/Lead/Deal/Opportunity primitives.
