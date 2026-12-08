# GRAND-REVIEW-01 — Reconciled Implementation Backlog & Wave 8 Execution Plan (18)

**Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54`
**Current Candidate:** `36a28d8a09378ee8ea2dcdc39d16572c9cca1f82` (CI `#48053054440` 4/4 PASS)
**Status Values:** `COMPLETED_VERIFIED` | `IN_PROGRESS` | `READY_FOR_EXECUTION` | `BLOCKED_EXTERNAL` | `DEFERRED`

---

## 1. Completed GRAND-REVIEW-01 Remediation Items (`a857e42..36a28d8`)

- [x] **GR-A-001** Immutable baseline manifest & CI hygiene (`31165a1`, `6968a7f`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-01 (`GR02-F01`)** Align Revenue UI (`LeadOrdersPanel`, `RevenueIntelligencePage`) with backend contracts (`3b103ee`) — `COMPLETED_VERIFIED` (contract/unit; browser E2E in `W8-B`)
- [x] **GR-P0-02 (`GR02-F02`)** Align Native CRM intake & Customer linking payloads/RBAC (`29d9e9f`) — `COMPLETED_VERIFIED` (contract/unit; browser E2E in `W8-B`)
- [x] **GR-P0-03 (`GR02-F03 / GR10-F01`)** Wire ADR-011 CE-1 governed transition evaluator into `PilotCommandContext` (`98e76d0`) — `COMPLETED_VERIFIED` (`253/253` specs)
- [x] **GR-P0-04 (`GR06-F01/F02/F03`)** Align Copilot, Workflow Automation, and Knowledge Approval (`expectedRevision`) contracts (`b31a725`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-05 (`GR05-F06`)** Fix live `workspaceClassification` & session identity rotation (`330296a`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-06 (`GR08-F01/F02`)** Reconcile production transport env parity & full `001..052` readiness probe (`a8edbe5`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-07 (`GR08-F07` core)** Restrict Identity Graph reads to `admin`/`manager` & compute `hasDownstreamReference` server-side (`108e2a9`) — `COMPLETED_VERIFIED` *(residual entity-type & concurrency audit in `W8-D`)*
- [x] **GR-P0-08 (`GR08-F03` & `§20`)** Expand `RESTORE_TABLES` to migrations `030..052` & add mandatory post-build `verify:build-artifacts` CI gate (`6bdbd54`) — `COMPLETED_VERIFIED` (CI `#48053054440` PASS)
- [x] **GR-P0-09 (`GR03-F01` bulk)** Delegate `POST /v1/crm/bulk/distribution-proposals` to `DistributionProposalCommandService` & fix `LeadList.tsx` (`32f084f`) — `COMPLETED_VERIFIED`
- [x] **GR-P1-01 (`GR07-F04/F05`)** Fix UTF-8 mojibake in `north-start.tsx` & `FollowUp`/conditional copy in `LeadDetail`/`SmartViewsBar` (`7a9307d`) — `COMPLETED_VERIFIED`
- [x] **GR-P1-02 (`GR02-F07`)** Support no-prior-deal repeat episodes & Lead-scoped `sales` Customer 360 (`33aa78a`) — `COMPLETED_VERIFIED`

---

## 2. Active Wave 8 Execution Backlog (`W8-0..W8-H`)

### W8-0 — Runtime Recovery, Disk Governance & Review Closure (`W8-GATE-0`, `GR-E`)
- [ ] **W8-0-01** Reconcile all GRAND-REVIEW-01 artifacts (coverage map, Track V QA report, disk cleanup approval package, `DIST-POL`/`ATT-POL` decision package). **Status:** `IN_PROGRESS`.
- [ ] **W8-0-02** Reconcile Docker VHDX / `C:` vs `D:` disk usage and restore isolated local runtime (`:55460`, `:8081`, `:3000`) after Owner approves cleanup package. **Status:** `BLOCKED_EXTERNAL` (Docker Desktop offline; host disk pressure).

### W8-A — External Platform Destination Persistence & Incremental Cursors (`W8-GATE-A`, `GR05-F01-ADS`, `GR05-F01-POS`, `GR05-F04`)
> **Strategic Priority Correction (2026-12-08 — Native CRM First):** `GR05-F01` is split into 3 independent capability findings. **Ads** and **Pancake POS** remain active P0/P1 priorities directly feeding native commercial operations. **External CRM (`GR05-F01-CRM`: HubSpot, Salesforce, Twenty)** is reclassified as an **optional future capability (`DEFERRED` to P2)** for customer migration and enterprise coexistence — never a dependency of Native CRM onboarding or milestone acceptance. Existing HubSpot adapters, SDK, `ADR-013` mapper (`ExternalCrmObservationNormalizer`), and tests are preserved.

- [ ] **W8-A-01 (P0 — `GR05-F01-ADS`)** Wire the 6 Ads connectors (`meta-ads-oauth`, `meta-system-user-token`, `google-ads-oauth`, `google-ads-mcp`, `google-ads-service-account`, `tiktok-ads-oauth`) to persist normalized typed observations into `PgAdsReportingStore` with truthful `recordsPersisted` / `newlyAdmitted` counts. **Status:** `READY_FOR_EXECUTION` *(truthful count-only reporting shipped at `16a1522`)*.
- [ ] **W8-A-03 (P0/P1 — `GR05-F01-POS`)** Wire `pancake-pos-api` to persist normalized order-context observations (strictly separated from `Verified Revenue`, `ADR-008`). **Status:** `READY_FOR_EXECUTION` *(truthful count-only reporting shipped at `16a1522`)*.
- [ ] **W8-A-04 (P1 — `GR05-F04`)** Implement provider-specific incremental cursor/checkpoint persistence consistent with durable admission for Messaging, Ads, and POS connectors. **Status:** `READY_FOR_EXECUTION`.
- [ ] **W8-A-02 (P2 — `GR05-F01-CRM` · DEFERRED)** Optional future external CRM destination persistence (HubSpot/Salesforce/Twenty) for customer migration & coexistence (`ADR-013` normalization already preserved at `16a1522`). **Status:** `DEFERRED`.

### W8-B — Cross-Boundary HTTP Contract Convergence & E2E Acceptance (`W8-GATE-B`)
- [ ] **W8-B-01 (P1)** Add cross-boundary HTTP contract tests (Fastify `.inject()` / real validators consuming pure frontend payload builders) for Revenue, Native CRM, Copilot, Automation, Knowledge, and Bulk Distribution. **Status:** `READY_FOR_EXECUTION`.
- [ ] **W8-B-02 (P1)** Add Playwright E2E acceptance specs for Journeys B, E, G, H, I against isolated PostgreSQL. **Status:** `READY_FOR_EXECUTION`.

### W8-C — Structured Flexibility, Native CRM Completion & Onboarding (`W8-GATE-C`, `W8-GATE-D`)
- [ ] **W8-C-01 (P1)** Complete `CrmConfigBusinessTier` custom-field CRUD (add/edit/archive) and pipeline stage add/remove/reorder (wired to `/v1/crm/profile/preview-impact`) + dynamic `LeadCreate.tsx` fields from workspace profile (`GR07-F01`). **Status:** `READY_FOR_EXECUTION`.
- [ ] **W8-C-02 (P1)** Fix ARIA `tablist`, unassociated stage labels, and remaining unconditional `role="status"` wrappers (`GR07-F03`). **Status:** `READY_FOR_EXECUTION`.
- [ ] **W8-C-03 (P1)** Implement guided first-time workspace onboarding checklist & simplify team membership invite flow without raw OIDC `issuer`/`sub` exposure (`GR02-F05`/`GR07-F02`). **Status:** `READY_FOR_EXECUTION`.

### W8-D — Identity Graph Convergence, Distribution & Attention Operations (`W8-GATE-E`)
- [ ] **W8-D-01 (P1)** Populate durable `crm_identity_candidate` queue on manual intake & CSV commit (`GR02-F04`) and extend `detectDownstreamReferences` to cover all 5 ADR-012 link types + unlink concurrency (`GR08-F07` residual). **Status:** `READY_FOR_EXECUTION`.
- [ ] **W8-D-02 (P1)** Expose `GET/POST /v1/distribution/policies` + admin/manager policy UI in `DistributionCenterTab` (`GR03-F01` remainder). **Status:** `READY_FOR_EXECUTION`.
- [ ] **W8-D-03 (P1)** Deliver `DIST-POL-01..04` & `ATT-POL-01..05` Owner decision package (`W8-0` / `W8-D`). **Status:** `IN_PROGRESS`.

### W8-E — Multi-Auth & Provider Protocol Accuracy (`W8-GATE-F`)
- [ ] **W8-E-01 (P1)** Fix `GoogleAdsServiceAccountConnectorService` JWT-to-OAuth2 token exchange + `developer-token`, align `meta-lead-ads-oauth` to Leadgen forms (or separate Messenger scope), and reconcile `webhooks: true` manifest claims (`GR05-F02`, `GR05-F03`). **Status:** `READY_FOR_EXECUTION`.
- [ ] **W8-E-02 (P2)** Implement 1-click OAuth2 authorization-code (+ PKCE) browser redirect & token refresh lifecycle for the 6 OAuth connectors. **Status:** `READY_FOR_EXECUTION`.

### W8-F — Knowledge, AI Reality & Bounded Automation Worker (`W8-GATE-G`)
- [ ] **W8-F-01 (P1)** Add explicit `generationMode: 'DETERMINISTIC_RULES'` disclosure to `CopilotAnalysisResult` and prepare governed `ModelProvider` RFC (`GR06-F04`). **Status:** `READY_FOR_EXECUTION`.
- [ ] **W8-F-02 (P1)** Wire periodic workspace evaluation of bounded automation rules into `sync-worker.ts` respecting `killSwitchActive` and idempotency (`GR06-F07`). **Status:** `READY_FOR_EXECUTION`.

### W8-G — Revenue & Commercial Measurement Correctness (`W8-GATE-H`)
- [ ] **W8-G-01 (P1)** Fix `won_deals` SQL in `pg-revenue-continuity.intelligence.ts` to classify won deals from workspace pipeline metadata (`canonicalStateHint === 'Won'` / `won_claimed`) rather than hardcoded `enrolled_won`/`%_won` (`GR03-F02`), and evaluate `audit_record` sufficiency for ADR-011 history. **Status:** `READY_FOR_EXECUTION`.

### W8-H — Security, Restore & Staging Preparation (`W8-GATE-I`)
- [ ] **W8-H-01 (P1)** Keep Production `NO-GO` until staging prerequisites pass (Keycloak > `26.1.4` CVE upgrade, KMS, off-host WAL/DR, DNS/ACME, immutable image boot). **Status:** `BLOCKED_EXTERNAL`.

---

## 3. GRAND-REVIEW-01 Deliverable Coverage Map

| Deliverable | Covered By | Status |
|---|---|---|
| 00 Executive Review, 04 Maturity, 13 Journeys, 15 Decisions, 17 Blueprint, 19 Roadmap | `00-04-13-15-17-19-executive-review-and-roadmap.md` | Completed |
| 01 Project Baseline Manifest | `01-project-baseline-manifest.md` | Completed |
| 02 Knowledge/Research Inventory, 06 Competitive & Absorption Matrix | `02-06-knowledge-research-and-absorption-matrix.md` | Completed |
| 03 Capability Inventory, 07 Architecture/Data, 08 External Platform, 11 Flexibility Matrix | `03-07-08-11-reachability-architecture-and-flexibility.md` | Completed |
| 05 Native CRM, 09 AI/KB/Automation, 10 UX, 12 Security/Ops, 16 Dependencies, 20 Independent QA | `05-09-10-12-16-20-domain-ux-ops-qa-and-decisions.md` | Completed |
| 14 Consolidated Findings Register | `14-consolidated-findings-register.md` | Reconciled |
| 18 Reconciled Implementation Backlog | `18-reconciled-implementation-backlog.md` | Reconciled |
