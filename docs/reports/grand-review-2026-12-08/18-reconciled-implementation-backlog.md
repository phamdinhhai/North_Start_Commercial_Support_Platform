# GRAND-REVIEW-01 — Reconciled Implementation Checklist

Status values: `OPEN`, `IN_REVIEW`, `READY_FOR_IMPLEMENTATION`, `BLOCKED`, `VERIFIED`, `DEFERRED`.

## P0 — Baseline truth, safety and operational evidence

- [ ] **GR-A-001** Maintain immutable baseline manifest for candidate SHA, worktrees, PR, CI, runtime and database. **Status:** IN_REVIEW. **Owner:** Leader. **Acceptance:** manifest references exact SHA and evidence class.
- [ ] **GR-OPS-001** Restore an isolated local runtime from candidate artifact and verify backend/frontend build identity, readiness, OIDC login, worker heartbeat and restart recovery. **Status:** BLOCKED by Docker/runtime availability. **Owner:** Ops/QA. **Acceptance:** real local runtime evidence bundle; no shared DB.
- [ ] **GR-OPS-002** Complete production-readiness gap closure: staging TLS/OIDC, secret manager/KMS, off-host backup/WAL, restore rehearsal, alert pipeline and immutable image boot. **Status:** BLOCKED. **Owner:** Ops/Security. **Acceptance:** operationally verified L5 evidence; no synthetic substitution.
- [ ] **GR-SEC-001** Independently reproduce tenant isolation, credential custody, cache invalidation, revocation and role downgrade negative paths. **Status:** IN_REVIEW. **Owner:** QA/Security. **Acceptance:** security-negative test evidence.

## P1 — Native CRM and complete commercial journeys

- [ ] **GR-CRM-001** Verify Native CRM journey B end-to-end: approved/manual/import intake → Lead → qualification → Deal → activity → follow-up → outcome. **Status:** IN_REVIEW. **Owner:** CRM + QA.
- [ ] **GR-CRM-002** Verify customer retention journey E and repeat-purchase episode preserves I-01/I-06/I-07. **Status:** IN_REVIEW. **Owner:** CRM + UX + QA.
- [ ] **GR-CRM-003** Reconcile CommercialState, PipelineStage, status occurrence, Deal, Order and verified revenue semantics across source/domain/API/UI. **Status:** IN_REVIEW. **Owner:** CRM + Architecture.
- [ ] **GR-CRM-004** Verify starter kits and governed configuration preserve historical interpretation and impact-preview guards. **Status:** IN_REVIEW. **Owner:** CRM + UX.
- [ ] **GR-OPS-003** Verify Distribution, Handoff, Attention/SLA, WorkItem and Manager Exception form one executable operations journey. **Status:** IN_REVIEW. **Owner:** Operations + QA.
- [ ] **GR-REV-001** Verify revenue continuity separates forecast, claimed outcome, order/payment evidence, verified revenue and attribution. **Status:** IN_REVIEW. **Owner:** Revenue + QA.

## P1 — Integration and synchronization

- [ ] **GR-INT-001** Reconcile declared/implemented/composed/configured/authorized/verified states for every connector. **Status:** IN_REVIEW. **Owner:** External Platform.
- [ ] **GR-INT-002** Verify durable sync lifecycle: job persistence, worker dispatch, lease fencing, idempotency, checkpoint, retry, revocation, recovery and Product readback. **Status:** IN_REVIEW. **Owner:** Integration + QA.
- [ ] **GR-INT-003** Keep live provider authorization separate from 14/14 parity evidence; document per-provider L0–L5 maturity. **Status:** OPEN. **Owner:** Integration/Ops/Owner.
- [ ] **GR-INT-004** Reconcile credential authorities and lifecycle across PgCredentialBroker, OAuth fixture custody, Ads, MCP and companion paths. **Status:** IN_REVIEW. **Owner:** Security/Integration.

## P1 — AI, knowledge and automation

- [ ] **GR-AI-001** Verify approved Knowledge lifecycle, workspace isolation, revision/provenance, retrieval and citation-backed draft output. **Status:** IN_REVIEW. **Owner:** AI/KB + QA.
- [ ] **GR-AI-002** Verify AI remains draft-only and governed actions require human authorization, idempotency, audit, readback and kill switch. **Status:** IN_REVIEW. **Owner:** AI/Security.
- [ ] **GR-AI-003** Reassess bounded automation templates against real business journeys without introducing arbitrary code execution. **Status:** OPEN. **Owner:** AI/Operations.

## P1 — Product experience and flexibility

- [ ] **GR-UX-001** Verify onboarding A: workspace → starter kit → team → config → ready, using actual runtime. **Status:** BLOCKED by runtime. **Owner:** UX/QA.
- [ ] **GR-UX-002** Audit daily Sales/Care interaction cost, inert controls, permissions, empty/error states and mobile behavior. **Status:** IN_REVIEW. **Owner:** UX.
- [ ] **GR-UX-003** Validate Progressive Disclosure layers: standard defaults, starter kits, business config, personal preferences. **Status:** IN_REVIEW. **Owner:** UX/CRM.

## P2 — Research and architecture convergence

- [ ] **GR-RES-001** Inventory prior Sashi/ChatbotX/CRM/provider research and classify absorbed vs reference-only vs deferred/rejected. **Status:** IN_REVIEW. **Owner:** Research.
- [ ] **GR-ARCH-001** Audit duplicate authorities: identity, CommercialState, configuration, sync, metrics, runtime truth and frontend data access. **Status:** IN_REVIEW. **Owner:** Architecture.
- [ ] **GR-DATA-001** Audit migrations 039 onward, append-only constraints, rollback/forward recovery, restore table inventory and cross-workspace FKs. **Status:** IN_REVIEW. **Owner:** Data/Architecture.

## Required review artifacts

- [ ] **GR-ART-001** Executive review and maturity assessment.
- [ ] **GR-ART-002** Knowledge/research inventory and absorption matrix.
- [ ] **GR-ART-003** Product capability inventory and maturity matrix.
- [ ] **GR-ART-004** Native CRM audit/target model.
- [ ] **GR-ART-005** Architecture/data and external-platform audits.
- [ ] **GR-ART-006** AI/KB/automation, UX/flexibility and security/ops audits.
- [ ] **GR-ART-007** Cross-module journey register.
- [ ] **GR-ART-008** Consolidated findings, decision, dependency and roadmap registers.
- [ ] **GR-ART-009** Independent QA/challenge report.
