# Wave 3 decision packages

**Status:** Draft for Product, Data, Trust and Architecture approval  
**Prepared:** 2026-12-08  
**Baseline:** cce9a86dbd8  

These packages respond to the Owner's request to prepare four decisions. They do not amend canonical documents or close an open decision. Implementation may prepare contracts, fixtures and read-only screens behind feature flags, but cannot enable a new canonical state, identity merge, or external CRM authority until the corresponding package is approved.

## Pkg-01 — ADR-010, controlled operational scope

### Decision requested

Approve a phased expansion from the current LVP scope to a controlled operational product with two modes on one canonical domain:

* Native CRM mode owns configured workspace records and commercial continuity.
* CRM-connected mode adapts external CRM records while North Star retains evidence, permissions and commercial meaning.

The expansion permits real, authorized Lead and Knowledge Base records with provenance, workspace RBAC, append-only audit and explicit source classification. It does not authorize automatic identity merge, autonomous AI mutation, provider writes, or release promotion.

### Options

| Option | Benefit | Cost or risk |
|---|---|---|
| Keep LVP only | Smallest policy surface | Blocks real Lead intake and governed knowledge operations |
| Expand all CRM and revenue scope now | Fastest feature breadth | Conflicts with unresolved CE-1, ID-1 and ID-2 and increases policy risk |
| **Controlled expansion (recommended)** | Enables M1 real intake and M2 foundations behind named gates | Requires staged acceptance and product policy review |

### Proposed guardrails

Real records require source classification, provenance, workspace scope, actor and audit event. Synthetic records remain available only in isolated test or sandbox modes. AI remains draft-only. External writes require a separate capability decision and human approval. Each new capability gets an L3/L4/L5 maturity entry.

### Acceptance evidence

The first acceptance is a real Lead intake with source evidence and a real approved knowledge document in an authorized pilot workspace. Evidence must include product build, database migration identity, actor, workspace and readback. This package must be approved before removing the UI's synthetic-only create path.

## Pkg-02 — ADR-011, configurable stages and canonical state

### Decision requested

Approve a two-layer model. A workspace may configure business-facing pipeline stages. Each stage maps to one canonical Commercial State through a versioned, auditable mapping. A stage cannot create a new canonical state by configuration.

### Options

| Option | Benefit | Cost or risk |
|---|---|---|
| Fixed LVP state only | Simple transition rules | Does not represent education workflows |
| Let each workspace invent states | Flexible UI | Breaks evidence, reporting and automation semantics |
| **Configurable stages mapped to canonical state (recommended)** | Industry fit with stable domain semantics | Requires mapping validation and version history |

### Proposed initial canonical mapping

New, Accepted, Contacting, FollowUp, Won, Lost, and Unknown remain the canonical set until Product and Data approve a transition table. Education stages such as Tiếp nhận, Tư vấn lộ trình, Thi xếp lớp, Chờ đóng phí, Đã nhập học, and Không tiếp tục map to those states. The mapping is configuration data, not a state-machine override.

### Acceptance evidence

Create, edit and archive an education pipeline configuration in a workspace, execute one authorized transition, reject an invalid transition, and read back the canonical state, configured stage, mapping version and audit event. CE-1 remains open until the transition table is signed.

## Pkg-03 — ADR-012, identity links and reversible review

### Decision requested

Approve explicit separate entities for Customer, Contact or ExternalIdentity, Lead and Deal. Permit evidence-backed human review of possible duplicate contacts. Every accepted link records evidence, actor, reason, confidence and an undo reference.

### Options

| Option | Benefit | Cost or risk |
|---|---|---|
| Never link records | Lowest merge risk | Loses continuity across channels |
| Automatic merge by phone or email | Low operator effort | Violates evidence and ambiguity requirements |
| **Human-reviewed link with reversible action (recommended)** | Preserves continuity and trust | Requires a review queue and audit UI |

### Proposed rules

Phone and email are candidate signals, never proof on their own. Provider identity, workspace, observation time, consent and provenance contribute evidence. Ambiguous matches remain UNKNOWN. Linking must not overwrite original Lead provenance, delete records, or create a Customer automatically. Undo creates a compensating audit record and restores the prior graph.

### Acceptance evidence

Submit two possible matches, show evidence and ambiguity, approve one as an authorized manager, verify the link in Customer 360, execute undo, and verify that original records and provenance remain intact. ID-1 remains open until thresholds and roles are approved.

## Pkg-04 — ADR-013, external CRM field authority

### Decision requested

Approve a field-level authority contract for CRM-connected mode. Every mapped field declares one authority: North Star-owned, external-CRM-owned, observed-only, or explicitly conflict-reviewed. Adapters cannot redefine canonical commercial semantics.

### Options

| Option | Benefit | Cost or risk |
|---|---|---|
| External CRM owns every field | Easy adapter | Loses North Star evidence and policy |
| North Star owns every field | Clear semantics | Prevents useful CRM-connected operation |
| **Field-level authority with conflict review (recommended)** | Supports safe interoperability | Requires mapping configuration and conflict handling |

### Proposed initial HubSpot boundary

North Star owns Lead, Commercial State, evidence, qualification decision and work authority. HubSpot may own provider-native contact properties only where explicitly mapped. External identifiers and source observations are observed-only. Conflicts retain both values, provenance and resolution actor. No automatic bidirectional write is enabled by this package.

### Acceptance evidence

Run a mapping dry-run, display conflicts without mutation, approve one field mapping, import a read-only record, and verify workspace isolation and audit. ID-2 remains open until Product and Engineering approve provider-specific mappings.

## Approval record

For each package, Product, Data and Trust should record approval, rejection, or requested changes with date and evidence reference. An implementation agent must not edit docs/canonical based on this draft alone.
