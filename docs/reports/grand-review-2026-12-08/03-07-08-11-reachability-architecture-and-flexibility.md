# GRAND-REVIEW-01 — Capability Reachability, Architecture & Contract Convergence (03, 07, 08, 11)

**Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54`
**Remediation Candidate:** `32f084f` on `candidate/integrated-ads-j02-j01`
**Coverage Map:** Satisfies GRAND-REVIEW-01 deliverables **03 (Capability Inventory)**, **07 (Architecture & Data Audit)**, **08 (External Platform Audit)**, **11 (Structured Flexibility Matrix)**, **§7 (Reachability Matrix)**, and **§8 (Contract Convergence)**.

---

## 1. Runtime Composition & Capability Reachability Matrix (§7)

| # | Capability | UI Entry & Client | HTTP Route / Controller | Service & Domain Authority | DI / Feature Flag | Store & DB Tables | Classification |
|---|---|---|---|---|---|---|---|
| 1 | **ADR-011 Commercial State (CE-1)** | `LeadDetail.tsx` -> `northStart.command` | `PilotClosureController` (`/v1/pilot/leads/:id/commands/*`), `PilotLoopController` | `PilotLoopService` -> `PilotCommandContext` -> `evaluateGovernedCommercialTransition` (`98e76d0`) | `PilotLoopModule` (always active) | `PgPilotStore` -> `lead`, `handoff`, `outcome`, `audit_record` | **REACHABLE_E2E** |
| 2 | **ADR-012 Identity Graph** | `OrganizationIdentityPanel.tsx` -> `useRemote` | `IdentityGraphController` (`/v1/crm/organizations*`, `/v1/crm/identity/*`) | `IdentityGraphService` (`108e2a9` RBAC + server-side downstream check) + `identity-association-adr012.ts` | `NativeCrmModule` (PG required; 503 if non-PG) | `PgIdentityGraphStore` -> `crm_organization`, `crm_identity_*` (`051`) | **REACHABLE_E2E** *(intake does not auto-populate candidates yet — `GR02-F04`)* |
| 3 | **ADR-013 External CRM Mapper** | None | None | `crm-external-id-mapper.ts` (`df3d34f`) | Not wired into any Nest module | None (pure synthetic mapper) | **UNREACHABLE_DEAD_CODE** |
| 4 | **Native CRM Core** (Intake, Customer, Deal, Pipeline) | `LeadCreate`, `CustomerDirectoryPage`, `EducationPipelinePage`, `LeadDetail` | `NativeCrmController` (`/v1/crm/*`) | `NativeCrmService` (`29d9e9f` UI contracts fixed) | `NativeCrmModule` (always active) | `PgNativeCrmStore` -> `crm_*` (`045`) | **REACHABLE_E2E** |
| 5 | **Wave 7 Flexibility & Reports** (Starter Kits, Config, Smart Views, Funnel Reports, Repeat) | `CrmWorkspaceConfigPanel`, `SmartViewsBar`, `CommercialFunnelReportsPanel`, `RepeatEpisodeDialog` | `CrmOperationsController` (14 endpoints `/v1/crm/*`) | `CrmOperationsService` + `crm-governance.policy.ts` | `NativeCrmModule` (always active) | `PgCrmOperationsStore` -> `crm_workspace_config_version`, `crm_branch`, `crm_smart_view` (`052`) | **REACHABLE_E2E** *(UI custom-field CRUD & stage add/remove incomplete — `GR07-F01`)* |
| 6 | **Distribution & Handoff** | Handoff: `LeadDetail`. Distribution: `DistributionCenterTab`, `LeadList` (`32f084f`) | `PilotClosureController`, `DistributionReadController`, `DistributionProposalController`, `CrmOperationsController` | `DistributionProposalCommandService` (wired into bulk at `32f084f`) | `DISTRIBUTION_ENABLED` **defaults `false`** (fails closed `503` on bulk / `404` on read) | `PgDistributionStore` -> `distribution_*` (`027`) | Handoff: **REACHABLE_E2E**; Distribution: **REACHABLE_FEATURE_GATED** *(policy CRUD HTTP missing)* |
| 7 | **Attention & SLA** | `AttentionSlaTab`, `AttentionReadPanel` | `AttentionController` (`/v1/attention/*`) | `ConversationAttentionService` | `ATTENTION_ENABLED` **defaults `false`**; blocked in `NODE_ENV=production` | `PgAttentionStore` -> `attention_*` (`025`, `026`, `028`) | **REACHABLE_FEATURE_GATED** |
| 8 | **Revenue Continuity & Attribution** | `LeadOrdersPanel`, `RevenueIntelligencePage` | `RevenueContinuityController` (`/v1/revenue/*`) | `RevenueContinuityService` (`3b103ee` UI contracts fixed) | `RevenueContinuityModule` (always active) | `PgRevenueContinuityStore` -> `crm_order`, `crm_payment_evidence`, `attribution_record` (`049`) | **REACHABLE_E2E** |
| 9 | **Workflow Automation** | `WorkflowAutomationTab` | `WorkflowAutomationController` (`/v1/automation/*`) | `WorkflowAutomationService` (`b31a725` UI contracts fixed) | `WorkflowAutomationModule` (always active, manual HTTP only) | `PgWorkflowAutomationStore` -> `workflow_automation_*` (`048`) | **REACHABLE_E2E** *(no background worker tick — `GR06-F07`)* |
| 10 | **AI Sales Copilot & Knowledge Base** | `AiCopilotPanel`, `KnowledgePage` | `AiSalesCopilotController`, `KnowledgeController` | `AiSalesCopilotService` (deterministic), `KnowledgeService` (`b31a725` fixed) | Copilot always active; `KNOWLEDGE_ENABLED` **defaults `false`** | `PgKnowledgeStore` -> `knowledge_*` (`035`, `047`) | Copilot: **REACHABLE_E2E**; KB: **REACHABLE_FEATURE_GATED** |
| 11 | **External Platform (14 Connectors + Sync Worker)** | `IntegrationsPage`, `ProviderCatalog`, `ConnectWizard`, `ConnectionJobsPanel` | `IntegrationCatalogController`, `IntegrationSyncController`, 14 connector controllers | 14 `*ConnectorService` + `CompositeConnectorSyncDispatcher` + `RecurringSyncWorkerService` | `ConnectorsModule` + `runtime-policy.ts` (`PROVIDER_EXECUTION_MODE`) | `source_connection`, `source_receipt`, `connector_credential`, `integration_sync_job/schedule` (`040`–`044`, `046`, `050`) | **5/14 REACHABLE_E2E** (messaging); **9/14 PARTIAL_COUNT_ONLY** (Ads/HubSpot/POS return `recordsPersisted: 0`) |
| 12 | **Operational Metrics** | None (ops scrape only) | `MetricsController` (`GET /v1/ops/metrics`) | `HttpMetrics` (`HTTP_METRICS_READER`) | Fail-closed: `admin` + `OBS_METRICS_OPS_ALLOWLIST` env | In-memory counters only | **REACHABLE_FEATURE_GATED** |

---

## 2. Root-Cause Analysis of Frontend/Backend Contract Drift (§8)

### Systemic Causes
1. **Duplicate hand-maintained types across package boundaries:** Backend defines contracts in `product/src/{domain,ports}/*`; frontend duplicates them in `frontend/src/api/{types,w4-types,crm-types}.ts` with zero shared TypeScript reference.
2. **Untyped HTTP boundaries (`@Body() body: unknown`):** Controllers bypass Nest `ValidationPipe`/DTO metadata in favor of ~30 imperative `validate*Body` helpers, leaving no machine-readable contract artifact.
3. **Regex-only frontend contract tests:** Most W3–W7 frontend tests assert source text via `readFileSync` + regex without executing backend validators or Fastify routes.
4. **Independent wave delivery without a cross-boundary CI check:** Backend and frontend tests run in isolated jobs (`product` vs `frontend`), allowing key/enum mismatches (`orderId` vs `id`, `deposit` vs `payment`, `reason` vs `note`, missing `expectedRevision`) to pass both suites.

### Convergence Options & Recommended Phased Plan

| Option | Compatibility | Runtime Drift Prevention | Cost | Recommendation |
|---|---|---|---|---|
| **A. Shared `@north-start/contracts` package** (types + pure runtime schemas) | Medium (adds workspace + `check-architecture.mjs` allowlist) | High (compile + runtime) | Medium | **Phase 2 (Structural)** |
| **B. OpenAPI 3.1 + `openapi-typescript`** | Low today (45+ `@Body() unknown` controllers, no `@nestjs/swagger`) | Low if decorator-only; high if schema-first rewrite | High | **Defer** unless external public OpenAPI required |
| **C. Consumer-Driven Cross-Boundary HTTP Contract Tests** (pure frontend payload builders tested against real backend validators / Fastify `.inject()`) | **Immediate / Zero-infra friction** (pattern already started in `revenue-contract.ts` & `crm-payload-contracts.ts`) | **High** (exercises real backend validators & serializers) | Low | **Phase 1 (Immediate P1)** |

---

## 3. Architecture Convergence & Data Debt Summary (GR-08)

| Area | Classification | Concrete Finding & Disposition |
|---|---|---|
| `customer` (`001`) vs `crm_customer` (`045`) | **Architectural / Data Debt (`GR08-F04`)** | Deprecate `001` `customer` + `lead.customer_id` formally; enforce zero new writes to `customer`. |
| `crm_customer_lead_link` (`045`) vs `crm_identity_link_record` (`051`) | **Overlapping Authority (`GR02-F08`)** | Define one canonical projection for Customer↔Lead links so `getLeadContext` and `OrganizationIdentityPanel` never diverge. |
| `connector_credential` (`040`/`041`) vs `synthetic_provider_credential` (`029`) | **Transitional Fixture Boundary (`GR08-F05`)** | Keep `PgCredentialBroker` as sole production authority; prohibit new live paths from using `PgFixtureCredentialPersistence`. |
| `integration_sync_job`/`schedule` (`042`/`044`) vs `sync_stream` (`022`) | **Partial Duplication (`GR08-F05`)** | Converge `OperatorSyncHealthQuery` onto `integration_sync_job`/`schedule` + checkpoint cursors. |
| Duplicate DI providers in `NativeCrmModule` / `RevenueContinuityModule` | **Implementation Debt (`GR08-F06`)** | Export `PilotLoopService`, `PILOT_STORE`, `LEAD_ACCESS_POLICY` from `PilotLoopModule` so memory-mode tests share one store. |
| `PostgresReadinessProbe` & `restore-rehearsal.mjs` | **Closed (`a8edbe5`, `6bdbd54`)** | Readiness now enforces full `001..052` head; `RESTORE_TABLES` now covers every table created by migrations `030..052`. |

---

## 4. Structured Flexibility 5-Layer Governance Matrix (Deliverable 11)

| Capability | L1 Immutable Core | L2 Standard Product | L3 Starter Kits | L4 Governed Business Config (Admin) | L5 Personal Preferences (Any Role) | Current UI Gap |
|---|---|---|---|---|---|---|
| **Commercial State & Pipeline** | 7-state `CommercialState` (`ADR-011`), `AI_MUTATION_FORBIDDEN` | Deal linked to Lead, stage history append-only | 3 kits (`general_sales_default`, `education_telesales_sashi`, `b2b_consultative_sales`) | Stage labels, `levelCode`, `subStatus`, `rottingDays`, `mandatoryFields` + `UNKNOWN`, impact preview (`409`) | Kanban sort/collapse, Smart View filters | Cannot add/remove stages in UI (`GR07-F01`); default fallback still `education_training` (`GR10-F02`) |
| **Customer & Lead Fields** | `Customer ≠ Lead ≠ ContactPoint ≠ Deal` (`I-01`, `ADR-012`), zero auto-merge | Phone/email/channel normalization, manual/CSV intake | Kit-recommended custom fields | Add/edit/deprecate custom fields (`configVersion`) | Column visibility, saved search | Custom fields read-only chips in Settings; `LeadCreate` hardcodes 5 Education fields (`GR07-F01`) |
| **Distribution & Responsibility** | Proposal-only (`DIST-POL-04`), `RecipientAcceptance` required | Handoff + Accept/Decline + Bulk proposals (`32f084f`) | Kit default routing template | Round-robin/load/capacity/branch policies | Queue filters | Policy CRUD HTTP/UI missing (`GR03-F01`) |
| **Attention & SLA** | Monotonic human-reply watermark, `UNKNOWN` on invalid policy | Unanswered conversation obligations + escalations | Kit default SLA thresholds | Working-hours calendar (IANA TZ), SLA targets | Alert filter | Feature flag defaults OFF; `ATT-POL-01..05` OPEN |
| **Revenue & Reporting** | `Won ≠ Order ≠ Claimed ≠ Verified Revenue` (`ADR-008`), `mixedCurrencySummed: false` | 4 Sashi funnel/cohort perspectives + CSV injection guard | Kit default reporting cohort | Pipeline stage-to-hint mapping | Saved report filters | `won_deals` SQL misses `won_claimed` (`GR03-F02`) |
| **AI & Automation** | `I-03` draft-only, approved-only KB, workspace kill switch | 3-tier Copilot + 5 bounded SQL rules | Kit prompt/rule templates | Rule thresholds, severities, kill switch, KB approval | Draft copy/review | Copilot hardcoded to Education regexes (`GR06-F04`); manual automation only (`GR06-F07`) |
