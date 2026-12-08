# GRAND-REVIEW-01 — Reconciled Implementation Backlog & Wave 8 Execution Plan (18)

**Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54`
**Last Verified Green Milestone:** `756f56b` (CI `#48099568307` 4/4 PASS; prior baseline `36a28d8` CI `#48053054440`)
**Current Execution Stream:** Wave 8 Batch 2 (`Native CRM First`, Data-to-Product Convergence, Residual Integrity & Business Journey Acceptance)
**Status Values:** `COMPLETED_VERIFIED` | `IN_PROGRESS` | `READY_FOR_EXECUTION` | `BLOCKED_EXTERNAL` | `DEFERRED`

---

## 1. Completed GRAND-REVIEW-01 Remediation Items (`a857e42..756f56b`)

- [x] **GR-A-001** Immutable baseline manifest & CI hygiene (`31165a1`, `6968a7f`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-01 (`GR02-F01`)** Align Revenue UI (`LeadOrdersPanel`, `RevenueIntelligencePage`) with backend contracts (`3b103ee`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-02 (`GR02-F02`)** Align Native CRM intake & Customer linking payloads/RBAC (`29d9e9f`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-03 (`GR02-F03 / GR10-F01`)** Wire ADR-011 CE-1 governed transition evaluator into `PilotCommandContext` (`98e76d0`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-04 (`GR06-F01/F02/F03`)** Align Copilot, Workflow Automation, and Knowledge Approval (`expectedRevision`) contracts (`b31a725`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-05 (`GR05-F06`)** Fix live `workspaceClassification` & session identity rotation (`330296a`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-06 (`GR08-F01/F02`)** Reconcile production transport env parity & full `001..052` readiness probe (`a8edbe5`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-07 (`GR08-F07` core)** Restrict Identity Graph reads & server-side active-only `hasDownstreamReference` (`108e2a9`, `4252760`, `756f56b`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-08 (`GR08-F03` & `§20`)** Expand `RESTORE_TABLES` to migrations `030..052` & add mandatory post-build `verify:build-artifacts` CI gate (`6bdbd54`) — `COMPLETED_VERIFIED`
- [x] **GR-P0-09 (`GR03-F01` bulk)** Delegate `POST /v1/crm/bulk/distribution-proposals` to `DistributionProposalCommandService` & fix `LeadList.tsx` (`32f084f`) — `COMPLETED_VERIFIED`
- [x] **GR-P1-01 (`GR07-F04/F05`)** Fix UTF-8 mojibake in `north-start.tsx` & `FollowUp`/conditional copy in `LeadDetail`/`SmartViewsBar` (`7a9307d`) — `COMPLETED_VERIFIED`
- [x] **GR-P1-02 (`GR02-F07`)** Support no-prior-deal repeat episodes & Lead-scoped `sales` Customer 360 (`33aa78a`) — `COMPLETED_VERIFIED`

---

## 2. Wave 8 Execution Backlog (`W8-0..W8-H`)

### W8-0 — Runtime Recovery, Disk Governance & Review Closure (`W8-GATE-0`, `GR-E`)
- [x] **W8-0-01** Reconcile all GRAND-REVIEW-01 artifacts & `ADR-010` Strategic Priority Addendum (`6336bff`, `756f56b`, Wave 8 Batch 2). **Status:** `COMPLETED_VERIFIED`.
- [ ] **W8-0-02** Authorized reproducible `C:` dev-cache cleanup freed **+16.84 GB** (`C:` = `17.22 GB` free); local Docker Desktop restart required to bring `:55460` / `:8081` / `:3000` online. **Status:** `BLOCKED_EXTERNAL` (manual Docker Desktop tray restart required).

### W8-A — External Platform Destination Persistence & Incremental Cursors (`W8-GATE-A`, `GR05-F01-ADS`, `GR05-F01-POS`, `GR05-F04`)
> **Strategic Priority Correction (2026-12-08 — Native CRM First):** `GR05-F01` is split into 3 independent findings. **Ads** and **Pancake POS** directly feed native commercial operations. **External CRM (`GR05-F01-CRM`: HubSpot, Salesforce, Twenty)** is reclassified as an **optional future capability (`DEFERRED` to P2)** — existing adapters, `ADR-013` normalizer, and tests are preserved without blocking Native CRM acceptance.

- [x] **W8-A-01 (P0 — `GR05-F01-ADS`)** Converged all 6 Ads connectors through `AdsConnectorDestinationBridge` + `PgLiveAdsReportingAdapter` into existing `ads_reporting_observation`/`ads_reporting_delivery` (fenced by live provider binding + connector credential, 9-state `ConnectorSyncOutcome`, zero synthetic metrics). **Status:** `COMPLETED_VERIFIED` *(unit/contract; live provider credentials pending)*.
- [x] **W8-A-03 (P0/P1 — `GR05-F01-POS`)** Wired `pancake-pos-api` through `PancakePosDestinationBridge` to durable `source_receipt` with `revenueStatus: 'UNVERIFIED_ORDER_OBSERVATION'` and `verifiedRevenueMutated: false` (`ADR-008`). **Status:** `COMPLETED_VERIFIED` *(unit/contract; live provider credentials pending)*.
- [x] **W8-A-04 (P1 — `GR05-F04`)** Added `ConnectorCheckpointStore` and post-persistence checkpoint advancement in `IntegrationSyncService` (zero silent cursor advance on count-only/failed runs). **Status:** `COMPLETED_VERIFIED`.
- [ ] **W8-A-02 (P2 — `GR05-F01-CRM` · DEFERRED)** Optional future external CRM destination persistence (HubSpot/Salesforce/Twenty) for customer migration & coexistence (`ADR-013` normalization preserved at `16a1522`). **Status:** `DEFERRED`.

### W8-B — Cross-Boundary HTTP Contract Convergence & E2E Acceptance (`W8-GATE-B`)
- [x] **W8-B-01 (P1)** Added 11-scenario cross-boundary Fastify `.inject()` HTTP suite (`product/e2e/wave8-cross-boundary-http.e2e-spec.ts`) covering Starter Kits, Archival, Intake typed honesty, Customer 360, Repeat Episode, Funnel Reports + CSV, Distribution fail-closed, Revenue Continuity, Copilot, Automation, and Knowledge. **Status:** `COMPLETED_VERIFIED`.
- [x] **W8-B-02 (P1)** Added Playwright Native CRM independent business journey acceptance spec (`product/e2e/oidc/native-crm-journeys.browser.spec.ts` + `playwright.native-crm.config.ts`) wired into Hosted CI `browser` job on dedicated PostgreSQL database (Journeys B, E, G). **Status:** `COMPLETED_VERIFIED` *(Hosted CI; local interactive walkthrough awaits Docker restart)*.

### W8-C — Structured Flexibility, Native CRM Completion & Onboarding (`W8-GATE-C`, `W8-GATE-D`)
- [x] **W8-C-01 (P1)** Completed `CrmConfigBusinessTier` custom-field CRUD with non-destructive archival (`deprecated: true` + restore), contextual `mandatoryContext`, tri-state `boolean` & `number` `0` honesty, `general_sales_default` convergence, and dynamic `LeadCreate.tsx` fields (`GR07-F01`). **Status:** `COMPLETED_VERIFIED`.
- [x] **W8-C-02 (P1)** Fixed ARIA `tablist`, unassociated stage labels, and unconditional `role="status"` wrappers (`GR07-F03`). **Status:** `COMPLETED_VERIFIED`.
- [x] **W8-C-03 (P1)** Added guided first-time workspace onboarding checklist (`WorkspaceOnboardingCard.tsx`) & non-technical member invite flow (`WorkspaceMembersPanel.tsx` hiding raw OIDC `issuer`/`sub` under Advanced details) (`GR02-F05`/`GR07-F02`). **Status:** `COMPLETED_VERIFIED`.

### W8-D — Identity Graph Convergence, Distribution & Attention Operations (`W8-GATE-E`)
- [x] **W8-D-01 (P1)** Populated durable `crm_identity_candidate` queue on intake (`GR02-F04`), exported explicit heuristic score semantics (`IDENTITY_DUPLICATE_POLICY_DEFAULTS`), expanded `pg-identity-downstream.ts` to all 6 ADR-012 prefixes, and added two-connection concurrent PG16 unlink race test (`GR08-F07`). **Status:** `COMPLETED_VERIFIED`.
- [x] **W8-D-02 (P1)** Exposed `GET/POST /v1/distribution/policies` (`4252760`) and mounted 2-tier `DistributionPolicyPanel.tsx` inside `DistributionCenterTab.tsx` (`GR03-F01`). **Status:** `COMPLETED_VERIFIED`.
- [ ] **W8-D-03 (P1)** Deliver Owner decision sign-off on `DIST-POL-01..04` & `ATT-POL-01..05`. **Status:** `IN_PROGRESS` *(awaiting Owner sign-off)*.

### W8-E — Multi-Auth & Provider Protocol Accuracy (`W8-GATE-F`)
- [x] **W8-E-01 (P1)** Implemented RS256 JWT→OAuth2 `jwt-bearer` exchange + mandatory `developer-token` in `google-ads-sa-auth.ts`, aligned `meta-lead-ads-oauth` to `/{pageId}/leadgen_forms` & `/{formId}/leads` (`leads_retrieval` scope), and downgraded unimplemented `webhooks: false` across manifests (`GR05-F02`, `GR05-F03`). **Status:** `COMPLETED_VERIFIED`.
- [ ] **W8-E-02 (P2)** Implement 1-click OAuth2 authorization-code (+ PKCE) browser redirect & token refresh lifecycle for strategic OAuth connectors (HubSpot OAuth deferred). **Status:** `READY_FOR_EXECUTION`.

### W8-F — Knowledge, AI Reality & Bounded Automation Worker (`W8-GATE-G`)
- [x] **W8-F-01 (P1)** Added `generationMode: 'DETERMINISTIC_RULES'`, industry-neutral default phrasing (`copilot-phrasing.ts`), and governed `ModelProvider` port interface (`ports/model-provider.ts` + `DISABLED_MODEL_PROVIDER`) (`GR06-F04`). **Status:** `COMPLETED_VERIFIED`.
- [x] **W8-F-02 (P1)** Added server-authoritative `listWorkspacesWithActiveRules()`, capability-scoped `system:workflow-automation` service context, per-window duplicate-tick idempotency, and mid-tick `killSwitchActive` protection in `sync-worker.ts` & `WorkflowAutomationService` (`GR06-F07`). **Status:** `COMPLETED_VERIFIED`.

### W8-G — Revenue & Commercial Measurement Correctness (`W8-GATE-H`)
- [x] **W8-G-01 (P1)** Removed unsafe `LIKE '%_won'` wildcard in `pg-revenue-continuity.intelligence.ts`; resolves Won stage keys via exact `= ANY($3::text[])` across both current `crm_workspace_profile.pipelines` and historical `crm_workspace_config_version.pipelines` (`GR03-F02`). **Status:** `COMPLETED_VERIFIED`.

### W8-H — Security, Restore & Staging Preparation (`W8-GATE-I`)
- [ ] **W8-H-01 (P1)** Keep Production `NO-GO` and PR #6 `HOLD` (`DEC-03`) until staging prerequisites pass (Keycloak > `26.1.4` CVE upgrade, KMS, off-host WAL/DR, DNS/ACME, immutable image boot). **Status:** `BLOCKED_EXTERNAL`.

---

## 3. GRAND-REVIEW-01 Deliverable Coverage Map

| Deliverable | Covered By | Status |
|---|---|---|
| 00 Executive Review, 04 Maturity, 13 Journeys, 15 Decisions, 17 Blueprint, 19 Roadmap | `00-04-13-15-17-19-executive-review-and-roadmap.md` | Completed |
| 01 Project Baseline Manifest | `01-project-baseline-manifest.md` | Completed |
| 02 Knowledge/Research Inventory, 06 Competitive & Absorption Matrix | `02-06-knowledge-research-and-absorption-matrix.md` | Completed |
| 03 Capability Inventory, 07 Architecture/Data, 08 External Platform, 11 Flexibility Matrix | `03-07-08-11-reachability-architecture-and-flexibility.md` | Completed |
| 05 Native CRM, 09 AI/KB/Automation, 10 UX, 12 Security/Ops, 16 Dependencies, 20 Independent QA | `05-09-10-12-16-20-domain-ux-ops-qa-and-decisions.md` | Completed |
| 14 Consolidated Findings Register | `14-consolidated-findings-register.md` | Reconciled (Wave 8 Batch 2) |
| 18 Reconciled Implementation Backlog | `18-reconciled-implementation-backlog.md` | Reconciled (Wave 8 Batch 2) |
