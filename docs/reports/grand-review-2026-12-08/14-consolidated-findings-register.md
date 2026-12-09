# GRAND-REVIEW-01 — Consolidated Findings Register (Reconciled — M1 Freeze `576e72c`)

**Immutable Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54` (CI `#48028051186`)
**Verified M1 Engineering Baseline Milestone:** `576e72ca454b53fb40289aa99bd9ae8a0285246a` (CI `#48206164022` & `#48206156619` — 4/4 PASS; prior milestones: `511cd56`, `756f56b`, `36a28d8`)
**Successor Execution Stream:** `candidate/m2-m3-controlled-pilot` (M2 Controlled Native CRM Pilot + M3 Live External Data & Intelligence Pilot)
**Lifecycle Values:** `DISCOVERED` | `REPRODUCED` | `FIX_ASSIGNED` | `FIX_IMPLEMENTED` | `FIX_INTEGRATED` | `REGRESSION_VERIFIED` | `PRODUCT_VERIFIED` | `CLOSED` | `DEFERRED`

> Historical discovery baseline `a857e42` is preserved verbatim. Unfinished engineering capabilities are recorded explicitly as engineering residual scope (never misclassified as `BLOCKED_EXTERNAL`).

---

## 1. Critical P0 Findings

| ID | Capability | Original Defect (`a857e42`) | Fix SHA | Verification Evidence | Disposition | Residual Scope (Type) |
|---|---|---|---|---|---|---|
| **GR02-F01** | Revenue continuity / Journey I | Revenue UI read `orderId`/`paymentId` vs backend `id`; invalid `deposit` entryKind, missing `currency`/`evidenceRef`, wrong intelligence keys. | `3b103ee`, `511cd56` | Frontend contracts, `wave8-cross-boundary-http.e2e-spec.ts` #8, Hosted CI `#48206164022` | `REGRESSION_VERIFIED` | Local browser UX pass (Operational — M2) |
| **GR02-F02** | Native CRM lifecycle / Journey B | `LeadCreate` & `CustomerDirectoryPage` mismatched backend validators; Batch 3 UI-only test caught 3 real defects (`a16a4e2`, `31d8b69`, `576e72c`). | `29d9e9f`, `a16a4e2`, `31d8b69`, `576e72c` | Mandatory UI-only Playwright (`native-crm-ui-only.browser.spec.ts`, 0 API fallback, Manager+Sales+RBAC on PG16+Chromium) PASS in `#48206164022` | `PRODUCT_VERIFIED` | Daily Operations persona UX polish (Engineering — M2) |
| **GR02-F03 / GR10-F01** | ADR-011 CE-1 | `commercial-state-adr011.ts` was dead code, not called by runtime Pilot command path. | `98e76d0` | `253/253` Pilot/ADR-011 specs, CI `#48053054440` | `REGRESSION_VERIFIED` | None on M1 baseline |
| **GR03-F01** | Distribution bulk & policies / Journey D | Bulk proposals wrote audit only; no policy CRUD UI or starter policy presets. | `32f084f`, `4252760`, `511cd56`, `7cc8129` | `DistributionPolicyPanel.tsx`, `pilot-starter-policies.spec.ts`, `owner-policy-ratification-package.md` | `REGRESSION_VERIFIED` | Engineering: reconcile 10m vs 594s warning threshold (`§13`); External: Owner ratification of `DIST-POL`/`ATT-POL` |
| **GR05-F01-ADS** | External sync — Ads (6 connectors) | Fetch/count only (`recordsPersisted: 0`); Batch 3 added reporting queries + `store.revise()`. | `511cd56`, `7cc8129` | Meta `/insights`, Google GAQL `segments.date`+`currency_code`, TikTok `/report/integrated/get/`, `store.revise()` + PG16 `pg-connector-checkpoint.integration.spec.ts` | `REGRESSION_VERIFIED` *(partial)* | Engineering (M3): malformed reporting row accounting (`fetched/valid/invalid/quarantined`) + Ads Workspace latest readback; External: live provider credentials (`0/14`) |
| **GR05-F01-POS** | External sync — Pancake POS (1 connector) | Fetch/count only; Batch 2 used synthetic conversations; Batch 3 added `pos_order_observation` + `GET /v1/crm/pos-orders`. | `7cc8129` | Migration `053` `pos_order_observation` (`verified_revenue_mutated=FALSE`), PG16 `pg-pos-order-observation.integration.spec.ts` (0 conversation/Lead/SLA pollution) | `REGRESSION_VERIFIED` *(partial)* | Engineering (M2/M3): Product UI readback in Customer 360 & Revenue pages; External: live POS credentials (`0/14`) |
| **GR05-F01-CRM** | External sync — External CRM (2 HubSpot connectors) | `hubspot-private-app` & `hubspot-oauth` normalize via `ADR-013` with `recordsPersisted: 0`. | `16a1522`, `756f56b` | `connector-truthful-counts.spec.ts`, `ADR-010` Native CRM First addendum | **`DEFERRED` (P2)** | Optional future migration/coexistence capability; adapters & `ADR-013` normalizer preserved |
| **GR05-F06** | Live/synthetic classification | Frontend `workspaceClassification` misclassified live mode as `'synthetic'`. | `330296a` | `uif-c06-session-wizard.test.mjs`, local `:3000` `data=real` verified | `REGRESSION_VERIFIED` | Local interactive walkthrough (Operational — M2) |
| **GR06-F01** | AI Copilot / Journey H | `AiCopilotPanel` mismatched keys; no governed model provider slice. | `b31a725`, `7cc8129` | `HttpModelProvider` (`MODEL_ASSISTED_TEST_DOUBLE` loopback test-double), `POST /v1/copilot/corrections` | `REGRESSION_VERIFIED` *(partial)* | Engineering (M2/M3): expanded PII minimization & honest billing-vs-app-budget guardrails (`§15`); External: Owner DPA & LLM billing approval |
| **GR06-F02** | Workflow automation | `WorkflowAutomationTab` invalid payload; Batch 3 persisted action record via `audit_record`. | `b31a725`, `7cc8129` | `workflow-automation.service.spec.ts`, `GET/POST /v1/automation/actions/*` | `REGRESSION_VERIFIED` *(partial)* | Engineering (M2): invoke authoritative `PilotWorkItem` service so Sales sees & completes real WorkItem (`§14`) |
| **GR06-F03** | Knowledge approval / Journey H | `KnowledgePage` approve omitted `expectedRevision`. | `b31a725`, `511cd56` | `w3-native-crm-ux.test.mjs`, `wave8-cross-boundary-http.e2e-spec.ts` #11 | `REGRESSION_VERIFIED` | Local interactive check (Operational — M2) |
| **GR08-F01** | Production transport | Transport env mismatch vs compose/`.env.production.example`. | `a8edbe5` | `production-http-hardening.spec.ts`, `production-infra.test.mjs` `8/8` | `REGRESSION_VERIFIED` | Operational/External (M4): Production remains `NO-GO` pending external staging infra |

---

## 2. High P1 & Medium P2 Findings

| ID | Area | Original Defect / Residual Scope | Fix SHA | Verification Evidence | Disposition | Residual Scope (Type) |
|---|---|---|---|---|---|---|
| **GR02-F04** | Identity graph | Candidate persistence errors risked silent loss; score semantics opaque. | `511cd56`, `7cc8129` | `identityCandidateStatus`, `getCandidatePersistenceDiagnostics()`, PII-free structured warning | `REGRESSION_VERIFIED` | Optional reconciliation job (Engineering) |
| **GR02-F05 / GR07-F02** | Employee invitation & membership | Removed `sub = email` derivation; added `workspace_invitation` API + PG16 suite. | `7cc8129` | Migration `053` `workspace_invitation`, `pg-workspace-invitation.integration.spec.ts` PASS | `REGRESSION_VERIFIED` *(partial)* | Engineering (M2): real browser `#/invite/accept` route & pre-membership IdP flow verified end-to-end (`§12`) |
| **GR02-F06 / GR07-F01** | Structured flexibility | Archival, dynamic intake, backend `mandatoryContext` enforcement across 3 business models. | `511cd56`, `7cc8129` | `multi-model-flexibility.spec.ts`, `native-crm-ui-only.browser.spec.ts` | `PRODUCT_VERIFIED` *(General Sales)* | Engineering (M2): browser E2E for Education Starter Kit alongside General Sales (`§16`) |
| **GR02-F07** | Retention / Journey E | Repeat episode without prior Deal + Lead-scoped `sales` Customer 360. | `33aa78a`, `a16a4e2`, `576e72c` | UI-only Playwright Repeat Episode (2x) + reload PASS (`#48206164022`) | `PRODUCT_VERIFIED` | None on core contract |
| **GR02-F08** | Identity convergence | Overlapping `crm_customer_lead_link` vs `crm_identity_link_record`. | `7cc8129` | `docs/architecture/ADR-012-identity-convergence-gr02-f08.md` | `FIX_INTEGRATED` | Non-destructive projection retirement in future major milestone |
| **GR03-F02** | Effective historical Won SQL | Excluded repurposed non-Won keys while preserving retired historical Won stages. | `7cc8129` | `resolveEffectiveWonStageKeys` numerical tests PASS | `REGRESSION_VERIFIED` | None on M1 baseline |
| **GR05-F02** | Strategic OAuth | Protocol foundation (`OAuthAuthorizationFlowService` + POST callback) implemented at `7cc8129`. | `7cc8129` | `oauth-authorization-flow.spec.ts` `13/13` PASS | `FIX_IMPLEMENTED` *(foundation only)* | Engineering (M3): **AUTHORIZATION PROTOCOL FOUNDATION IMPLEMENTED — PRODUCT CONNECTION LIFECYCLE OPEN** (`GET` browser callback, encrypted broker custody, resource discovery/selection, provider-specific scopes, `ConnectWizard` OAuth UI — `§§4–7`) |
| **GR05-F03** | Webhooks | Downgraded unimplemented `webhooks: false`. | `511cd56` | `verify-connector-live-readiness.mjs` `14/14` PASS | `CLOSED` | Re-enable only per verified live ingress |
| **GR05-F04** | Durable incremental acquisition | Migration `053` `connector_sync_checkpoint` + `PgConnectorCheckpointStore` wired in `connectors.module.ts`. | `7cc8129` | `pg-connector-checkpoint.integration.spec.ts` PASS (`#48206164022`) | `REGRESSION_VERIFIED` *(partial)* | Engineering (M3): consume persisted checkpoint & lease fencing inside live Ads/POS acquisition loops (`§8`) |
| **GR08-F02 / F03 / F07 / §20** | Readiness, Restore, Identity, Build Gate | Covered migrations `001..053`, 79 PG16 suites, local `north_start_op` migrated `050 -> 053`. | `6bdbd54`, `511cd56`, `7cc8129` | Hosted CI `#48206164022` + local `runtime:verify` PASS | `REGRESSION_VERIFIED` | Operational/External (M4): Production off-host DR remains `NO-GO` |

---

## 3. Evidence Boundaries (Honest Status)

- **Local Runtime (`GR-E`):** Project-owned isolated topology (`127.0.0.1:55460/north_start_op` migrated `050 -> 053`, `127.0.0.1:8081` Keycloak OIDC HTTP 200, `http://127.0.0.1:3000/v1/app/` HTTP 200, `managed-sync-worker` healthy) passed `npm run runtime:verify` at exact SHA `576e72c`; interactive operator browser walkthrough continues under M2 (`§11`).
- **Live Providers (`LIVE_VERIFIED`):** `0/14` (unchanged).
- **External LLM:** `MODEL_ASSISTED_TEST_DOUBLE` only (zero live external LLM execution).
- **Release Governance:** PR #6 frozen at M1 (`HOLD` preserved); Production remains **NO-GO**.
