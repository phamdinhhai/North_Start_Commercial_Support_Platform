# GRAND-REVIEW-01 — Consolidated Findings Register (Reconciled — Wave 8 Batch 3)

**Immutable Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54` (CI `#48028051186`)
**Last Verified Green Milestone:** `511cd569ef7493950c6a2aed8961c5d9e9bc3d62` (CI `#48116295987` & `#48116280560` — 4/4 PASS; prior milestones: `756f56b` CI `#48099568307`, `36a28d8` CI `#48053054440`)
**Current Execution Stream:** Wave 8 Batch 3 (Product Reality, Controlled Pilot Activation, Complete Business Journeys & Live Data Closure — Migration `053`, 79 PG16 suites)
**Lifecycle Values:** `DISCOVERED` | `REPRODUCED` | `FIX_ASSIGNED` | `FIX_IMPLEMENTED` | `FIX_INTEGRATED` | `REGRESSION_VERIFIED` | `PRODUCT_VERIFIED` | `CLOSED` | `DEFERRED`

> Historical discovery baseline `a857e42` and verified green milestones are preserved verbatim. Reopened Batch 2 residual scopes are tracked transparently alongside Batch 3 remediation evidence.

---

## 1. Critical P0 Findings

| ID | Capability | Original Defect (`a857e42`) | Fix Stream / SHA | Verification Evidence | Disposition | Residual Scope |
|---|---|---|---|---|---|---|
| **GR02-F01** | Revenue continuity / Journey I | Revenue UI read `orderId`/`paymentId` vs backend `id`; invalid `deposit` entryKind, missing `currency`/`evidenceRef`, wrong intelligence keys. | `3b103ee`, `511cd56` | Frontend contracts, `wave8-cross-boundary-http.e2e-spec.ts` #8, Hosted CI `#48116295987` | `REGRESSION_VERIFIED` | Local interactive check pending Docker restart (`GR-E`) |
| **GR02-F02** | Native CRM intake & lifecycle / Journey B | `LeadCreate` & `CustomerDirectoryPage` mismatched backend validators; Batch 2 Playwright allowed API fallback. | `29d9e9f`, `511cd56`, W8-B3 | `native-crm-ui-only.browser.spec.ts` (0 API fallback, Manager + Sales + RBAC on PG16 + Chromium) | `PRODUCT_VERIFIED` *(Hosted CI)* | Local desktop browser walkthrough pending Docker restart (`GR-E`) |
| **GR02-F03 / GR10-F01** | ADR-011 CE-1 | `commercial-state-adr011.ts` was unit-tested dead code, not called by runtime Pilot command path. | `98e76d0` | `253/253` Pilot/ADR-011 specs, CI `#48053054440` | `REGRESSION_VERIFIED` | Audit-record vs dedicated ledger evaluation (`W8-G`) |
| **GR03-F01** | Distribution bulk & policies / Journey D | `POST /v1/crm/bulk/distribution-proposals` wrote audit only; no policy CRUD UI or pilot starter policies. | `32f084f`, `4252760`, `511cd56`, W8-B3 | `DistributionPolicyPanel.tsx`, `pilot-starter-policies.spec.ts`, `owner-policy-ratification-package.md` | `REGRESSION_VERIFIED` | Owner ratification of `DIST-POL-01..04` & `ATT-POL-01..05` |
| **GR05-F01-ADS** | External sync — Ads (6 connectors) | Batch 2 bridge lacked real reporting acquisition on Meta/Google/TikTok and did not invoke `store.revise()` on metric updates/renames. | `511cd56` + W8-B3 | Meta `/insights`, Google GAQL `segments.date`+`currency_code`, TikTok `/report/integrated/get/`, `store.revise()` + rename dedup + PG16 `pg-connector-checkpoint.integration.spec.ts` | `REGRESSION_VERIFIED` | Authorized live provider credentials (`LIVE_VERIFIED = 0/14`) |
| **GR05-F01-POS** | External sync — Pancake POS (1 connector) | Batch 2 routed POS orders into `source_receipt` with synthetic conversation/message IDs. | `511cd56` + W8-B3 | Migration `053` `pos_order_observation` (`verified_revenue_mutated = FALSE`), `GET /v1/crm/pos-orders`, PG16 `pg-pos-order-observation.integration.spec.ts` (0 lead/conversation/SLA pollution) | `REGRESSION_VERIFIED` | Authorized live POS credential (`LIVE_VERIFIED = 0/14`) |
| **GR05-F01-CRM** | External sync — External CRM (2 HubSpot connectors) | `hubspot-private-app` & `hubspot-oauth` normalize via `ADR-013` with `recordsPersisted: 0`. | `16a1522` + `756f56b` | `connector-truthful-counts.spec.ts`, `ADR-010` Native CRM First addendum | **`DEFERRED` (P2)** | Optional future migration/coexistence capability; existing adapters & `ADR-013` normalizer preserved |
| **GR05-F06** | Live/synthetic classification | Frontend `workspaceClassification` treated `sourceIntegration=true` in live mode as `'synthetic'`. | `330296a` | `uif-c06-session-wizard.test.mjs`, CI `#48053054440` | `REGRESSION_VERIFIED` | Local browser check pending Docker restart (`GR-E`) |
| **GR06-F01** | AI Copilot / Journey H | `AiCopilotPanel` mismatched keys; deterministic rules only without governed model slice or human correction audit. | `b31a725`, `511cd56`, W8-B3 | `HttpModelProvider` (`MODEL_ASSISTED_TEST_DOUBLE` loopback test-double + citation/SSRF/PII/injection guards), `POST /v1/copilot/corrections` | `REGRESSION_VERIFIED` | External LLM activation requires Owner DPA, secrets & cost approval |
| **GR06-F02** | Workflow automation | `WorkflowAutomationTab` invalid payload; scheduled evaluation had no governed internal business action. | `b31a725`, `511cd56`, W8-B3 | Idempotent `CREATE_INTERNAL_WORK_ITEM`, resolve/cancel endpoints, explicit `single_worker_verified` topology | `REGRESSION_VERIFIED` | Distributed leases only if horizontal multi-worker scale-out is enabled |
| **GR06-F03** | Knowledge approval / Journey H | `KnowledgePage` approve sent `{}` while backend required `expectedRevision`. | `b31a725`, `511cd56` | `w3-native-crm-ux.test.mjs`, `wave8-cross-boundary-http.e2e-spec.ts` #11 | `REGRESSION_VERIFIED` | Local browser check pending Docker restart (`GR-E`) |
| **GR08-F01** | Production transport | `validateProductionTransportConfig` env mismatch vs compose/`.env.production.example`. | `a8edbe5` | `production-http-hardening.spec.ts`, `production-infra.test.mjs` `8/8` | `REGRESSION_VERIFIED` | Production remains `NO-GO` pending external staging infra (`W8-H`) |

---

## 2. High P1 & Medium P2 Findings

| ID | Area | Original Defect (`a857e42` / Batch 2 Residual) | Fix Stream / SHA | Verification Evidence | Disposition | Next Action |
|---|---|---|---|---|---|---|
| **GR02-F04** | Identity graph | Candidate persistence errors risked silent loss; score semantics opaque. | `511cd56`, W8-B3 | `identityCandidateStatus`, `getCandidatePersistenceDiagnostics()`, structured PII-free warning log | `REGRESSION_VERIFIED` | Optional background reconciliation job |
| **GR02-F05 / GR07-F02** | Employee invitation & membership | Batch 2 `WorkspaceMembersPanel` derived OIDC `sub = email` when hidden. | W8-B3 | Migration `053` `workspace_invitation` (`sha256` token), verified OIDC `issuer`+`subject` acceptance, `WorkspaceMembersPanel` uses `/v1/workspace/invitations`, PG16 `pg-workspace-invitation.integration.spec.ts` | `REGRESSION_VERIFIED` | Local IdP interactive verification after Docker restart |
| **GR02-F06 / GR07-F01** | Structured flexibility | `mandatoryContext` needed authoritative backend transition enforcement across operating models. | `511cd56`, W8-B3 | Backend enforcement for `intake`, `stage_exit`, `outcome`, `expectedConfigVersion` 409, `multi-model-flexibility.spec.ts` (3 models) | `REGRESSION_VERIFIED` | None on core contract |
| **GR02-F07** | Retention / Journey E | Repeat episode failed without prior Deal; `sales` blocked from Customer 360. | `33aa78a`, `511cd56`, W8-B3 | `native-crm-ui-only.browser.spec.ts` (UI-only Repeat Episode + reload verification) | `PRODUCT_VERIFIED` *(Hosted CI)* | Local browser spot-check (`GR-E`) |
| **GR02-F08** | Identity authority convergence | Overlapping `crm_customer_lead_link` vs `crm_identity_link_record`. | W8-B3 | Canonical/transitional authority boundary defined in `docs/architecture/ADR-012-identity-convergence-gr02-f08.md` | `FIX_INTEGRATED` | Non-destructive projection retirement only in future major milestone |
| **GR03-F02** | Effective historical Won SQL | Batch 2 unioned all historical Won keys, risking false Won if a stage key was repurposed. | `511cd56`, W8-B3 | `resolveEffectiveWonStageKeys` excludes keys repurposed to non-Won in current profile while preserving retired Won stages; numerical tests PASS | `REGRESSION_VERIFIED` | `DIST-POL`/`ATT-POL` Owner approval remains open |
| **GR05-F02** | Multi-auth & protocol | 5 strategic OAuth connectors lacked auth-code + PKCE redirect/callback foundation. | `511cd56`, W8-B3 | `OAuthAuthorizationFlowService` (`S256` PKCE, single-use state, fail-closed `503`), `strategic-oauth-enablement-guide.md` (HubSpot deferred) | `REGRESSION_VERIFIED` | Deployment-level OAuth app registration by Owner for live auth |
| **GR05-F03** | Webhooks | Manifests advertised `webhooks: true` while live ingress was unimplemented. | `511cd56` | `verify-connector-live-readiness.mjs` `14/14` | `CLOSED` | Re-enable per connector only when verified live ingress ships |
| **GR05-F04** | Durable checkpoints | Batch 2 `connectors.module.ts` composed `InMemoryConnectorCheckpointStore`. | W8-B3 | Migration `053` `connector_sync_checkpoint`, `PgConnectorCheckpointStore` wired in `postgres` mode, independent restart PG16 suite (`pg-connector-checkpoint.integration.spec.ts`) | `REGRESSION_VERIFIED` | Live provider cursor pagination check pending live credentials |
| **GR06-F04 / F07** | AI & Automation | Model-assisted Copilot slice & governed internal WorkItem action. | W8-B3 | `http-model-provider.spec.ts` (loopback test-double), `workflow-automation.service.spec.ts` (`CREATE_INTERNAL_WORK_ITEM`) | `REGRESSION_VERIFIED` | Owner DPA/credentials for real LLM (`MODEL_PROVIDER_MODE=openai_compatible`) |
| **GR08-F02 / F03 / F07 / §20** | Readiness, Restore, Identity, Build Gate | Covered migrations `001..053` (`RESTORE_TABLES` updated for Migration `053`), 79 registered PG16 suites. | `6bdbd54`, `511cd56`, W8-B3 | `restore-rehearsal.test.mjs` (`030..053`), Hosted CI disposable PG16 restore PASS | `REGRESSION_VERIFIED` | Production off-host DR remains `NO-GO` (`W8-H`) |

---

## 3. Evidence Limitations (Honest Boundary)

- **Host Runtime (`GR-E`):** `C:` has `17.22 GB` free, but local project stack (`127.0.0.1:55460`, `:8081`, `:3000`) remains offline pending Docker Desktop restart/startup (`GR-E` stays **BLOCKED**).
- **Live Providers (`LIVE_VERIFIED`):** Remains **0/14** pending authorized live credentials & OAuth app registration.
- **External LLM (`MODEL_ASSISTED`):** Verified with an explicit loopback HTTP test-double (`MODEL_ASSISTED_TEST_DOUBLE`), NOT live external LLM execution.
- **Release Governance:** PR #6 remains **HOLD** (`DEC-03`); Production cutover remains **NO-GO**.
