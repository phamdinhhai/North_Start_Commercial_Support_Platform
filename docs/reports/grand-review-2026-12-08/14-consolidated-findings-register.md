# GRAND-REVIEW-01 — Consolidated Findings Register (Reconciled)

**Immutable Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54` (CI `#48028051186`)
**Last Verified Green Milestone:** `36a28d8a09378ee8ea2dcdc39d16572c9cca1f82` (CI `#48053054440` & `#48053046378` — 4/4 PASS)
**Current Execution Stream:** Wave 8 Batch 1 (`6336bff..4252760`) + Phase 8-Recovery (CI fix & Native CRM First reconciliation)
**Lifecycle Values:** `DISCOVERED` | `REPRODUCED` | `FIX_ASSIGNED` | `FIX_IMPLEMENTED` | `FIX_INTEGRATED` | `REGRESSION_VERIFIED` | `PRODUCT_VERIFIED` | `CLOSED`

> Historical discovery baseline `a857e42` is preserved verbatim. Each finding records its original discovery baseline, remediation SHA, verification evidence, and residual scope.

---

## 1. Critical P0 Findings

| ID | Capability | Original Defect (`a857e42`) | Fix SHA | Verification Evidence | Disposition | Residual Scope |
|---|---|---|---|---|---|---|
| **GR02-F01** | Revenue continuity / Journey I | Revenue UI read `orderId`/`paymentId` vs backend `id`; invalid `deposit` entryKind, missing `currency`/`evidenceRef`, wrong intelligence keys. | `3b103ee` | Frontend `57/57` contracts, backend revenue unit specs, CI `#48053054440` | `REGRESSION_VERIFIED` | Browser E2E Journey I pending (`W8-B`) |
| **GR02-F02** | Native CRM intake & linking / Journey B | `LeadCreate` sourceChannel/utterance/customFields and `CustomerDirectoryPage` channels/evidenceRef/RBAC mismatched backend validators. | `29d9e9f` | `p0-2-crm-payload-rbac.test.mjs`, `57/57` contracts, CI `#48053054440` | `REGRESSION_VERIFIED` | Browser E2E Journey B pending (`W8-B`) |
| **GR02-F03 / GR10-F01** | ADR-011 CE-1 | `commercial-state-adr011.ts` was unit-tested dead code, not called by runtime Pilot command path. | `98e76d0` | `253/253` Pilot/ADR-011 specs, CI `#48053054440` | `REGRESSION_VERIFIED` | Audit-record vs dedicated ledger evaluation (`W8-G`) |
| **GR03-F01** | Distribution bulk / Journey D | `POST /v1/crm/bulk/distribution-proposals` wrote audit only and `LeadList.tsx` sent `reason` instead of `note`. | `32f084f` | `wave7-business-journeys.spec.ts`, `57/57` contracts, CI `#48053054440` | `REGRESSION_VERIFIED` *(partial)* | Distribution Policy CRUD HTTP/UI & `DIST-POL-01..04` remain (`W8-D`) |
| **GR05-F01-ADS** | External sync — Ads (6 connectors) | 6 Ads connectors (`meta-ads-oauth`, `meta-system-user-token`, `google-ads-oauth`, `google-ads-mcp`, `google-ads-service-account`, `tiktok-ads-oauth`) fetch/count only (`recordsPersisted: 0`) without persisting typed reporting into `PgAdsReportingStore`. | `16a1522` (truthful count-only disclosure) | `connector-truthful-counts.spec.ts` | `FIX_ASSIGNED` (**P0** `W8-A`) | Wire typed Ads reporting persistence into `PgAdsReportingStore` |
| **GR05-F01-POS** | External sync — Pancake POS (1 connector) | `pancake-pos-api` fetches/counts only (`recordsPersisted: 0`) without persisting order-context observations. | `16a1522` (truthful count-only disclosure) | `connector-truthful-counts.spec.ts` | `FIX_ASSIGNED` (**P0/P1** `W8-A`) | Persist normalized POS order context separated from `Verified Revenue` (`ADR-008`) |
| **GR05-F01-CRM** | External sync — External CRM (2 HubSpot connectors) | `hubspot-private-app` & `hubspot-oauth` normalize via `ADR-013` (`ExternalCrmObservationNormalizer`) with `recordsPersisted: 0` (no durable CRM projection table yet). | `16a1522` (ADR-013 normalization + truthful counts) | `connector-truthful-counts.spec.ts` | **`DEFERRED` (P2)** | Optional future migration/coexistence capability per Strategic Priority Correction (Native CRM First); all adapters, SDK, `ADR-013` mapper & tests preserved |
| **GR05-F06** | Live/synthetic classification | Frontend `workspaceClassification` treated `sourceIntegration=true` in live mode as `'synthetic'`. | `330296a` | `uif-c06-session-wizard.test.mjs`, CI `#48053054440` | `REGRESSION_VERIFIED` | Local browser check with live `/v1/auth/session` pending (`W8-0`) |
| **GR06-F01** | AI Copilot / Journey H | `AiCopilotPanel` read mismatched keys (`extractedNeeds`, `nextBestAction`, `suggestedQualification`). | `b31a725` | `w4-copilot-ops-revenue.test.mjs`, CI `#48053054440` | `REGRESSION_VERIFIED` | Browser E2E Journey H & deterministic-only disclosure (`W8-B`/`W8-F`) |
| **GR06-F02** | Workflow automation | `WorkflowAutomationTab` sent invalid rule keys (400 on save) and misread runs/findings. | `b31a725` | `w4-copilot-ops-revenue.test.mjs`, CI `#48053054440` | `REGRESSION_VERIFIED` | Periodic worker tick still missing (`GR06-F07`, `W8-F`) |
| **GR06-F03** | Knowledge approval / Journey H | `KnowledgePage` approve sent `{}` while backend required `expectedRevision`. | `b31a725` | `w3-native-crm-ux.test.mjs`, CI `#48053054440` | `REGRESSION_VERIFIED` | Real KB Playwright E2E pending (`W8-B`) |
| **GR08-F01** | Production transport | `validateProductionTransportConfig` required `PUBLIC_BASE_URL`/`OIDC_REDIRECT_URI` absent from compose/`.env.production.example`. | `a8edbe5` | `production-http-hardening.spec.ts`, `production-infra.test.mjs` `8/8` | `REGRESSION_VERIFIED` | Production remains `NO-GO` pending external staging infra (`W8-H`) |

---

## 2. High P1 & Medium P2 Findings

| ID | Area | Original Defect (`a857e42`) | Fix SHA | Verification Evidence | Disposition | Next Action |
|---|---|---|---|---|---|---|
| **GR02-F04** | Identity graph | Intake/CSV do not populate durable `crm_identity_candidate` queue; contact-point HMAC needs audit. | `4252760` + recovery | `native-crm.service.spec.ts` (safe diagnostic added, no silent catch) | `FIX_INTEGRATED` (`W8-D`) | Add durable retry/reconciliation & policy-driven `windowDays`/`confidence` |
| **GR02-F05 / GR07-F02** | Onboarding | No guided onboarding; `WorkspaceMembersPanel` requires raw OIDC `issuer`/`sub`. | — | Source-inspected | `FIX_ASSIGNED` (`W8-C2`) | Guided onboarding checklist + safe invite flow |
| **GR02-F06 / GR07-F01** | Structured flexibility | Settings cannot add/edit custom fields or add/remove stages; `LeadCreate` hardcodes 5 Education fields. | `ac5af39` + recovery | `w7-crm-flexibility-cockpit.test.mjs`, `58/58` contracts (`education_default` fallback fixed) | `FIX_INTEGRATED` *(partial)* | Convert delete to archive/deprecate; separate 5-tier contextual mandatory fields (`W8-C2`) |
| **GR02-F07** | Retention / Journey E | Repeat episode failed without prior Deal; `sales` blocked from Customer 360. | `33aa78a` | `wave7-business-journeys.spec.ts`, `native-crm.service.spec.ts`, CI `#48053054440` | `REGRESSION_VERIFIED` | Browser E2E Journey E (`W8-B`) |
| **GR02-F08** | Data convergence | Overlapping `crm_customer_lead_link` vs `crm_identity_link_record`; N+1 Lead ownership checks. | — | Source-inspected | `DISCOVERED` (`W8-D2`) | Reconcile link authority & batch ownership SQL |
| **GR03-F02** | Operations & Revenue SQL | Attention/Distribution default OFF; `won_deals` SQL misses `won_claimed`; no Wave 6/7 Playwright E2E. | `ab36d32` | `pg-revenue-continuity.intelligence.spec.ts` | `FIX_INTEGRATED` *(partial)* | Policy package `DIST-POL`/`ATT-POL` + Browser E2E (`W8-D2`/`W8-B`) |
| **GR05-F02** | Multi-auth & protocol | 6 OAuth connectors token-paste only; Google Ads SA skips OAuth2 exchange + `developer-token`; Meta Lead Ads reads Messenger. | — | Source-inspected | `FIX_ASSIGNED` (`W8-E`) | Fix Google SA + Meta Lead Ads scope; plan OAuth2 redirect for strategic connectors (HubSpot OAuth deferred) |
| **GR05-F03** | Webhooks | Manifests advertise `webhooks: true` while ingress is fixture-gated. | — | Source-inspected | `FIX_ASSIGNED` (`W8-E`) | Downgrade manifest declarations or build verified ingress |
| **GR05-F04** | Incremental sync | 0/14 connectors persist provider cursors/checkpoints. | — | Source-inspected | `FIX_ASSIGNED` (`W8-A2`) | Wire provider-specific checkpoints on `integration_sync_schedule` |
| **GR06-F04** | AI reality | Copilot is deterministic Education regex/lexical only; no LLM provider boundary/eval. | `2a1317b` | `ai-sales-copilot.service.spec.ts` (`generationMode: 'DETERMINISTIC_RULES'`) | `FIX_INTEGRATED` *(partial)* | Governed `ModelProvider` RFC & vertical slice (`W8-F2`) |
| **GR06-F07** | Automation worker | Bounded automation is manual HTTP only; no `sync-worker` periodic tick. | `2a1317b` | `workflow-automation.service.spec.ts` (opt-in worker tick) | `FIX_INTEGRATED` *(partial)* | Server-authoritative workspace discovery, durable schedule & lease fencing (`W8-F2`) |
| **GR07-F03** | Accessibility | Invalid `role="tablist"` on plain buttons; unassociated labels in `CrmConfigBusinessTier`; unconditional `role="status"`. | `ac5af39` | `w7-crm-flexibility-cockpit.test.mjs`, `58/58` contracts | `FIX_INTEGRATED` | Browser E2E & local a11y pass (`W8-B`) |
| **GR07-F04 / F05** | Frontend UX & UTF-8 | Mojibake in `north-start.tsx`; `LeadDetail` blocked `FollowUp` outcome & hardcoded synthetic copy. | `7a9307d` | `w6-adr011-adr012.test.mjs`, `58/58` contracts, CI `#48053054440` | `REGRESSION_VERIFIED` | Local browser spot-check (`W8-0`) |
| **GR08-F02** | Readiness probe | `PostgresReadinessProbe` hardcoded migrations `001..029` instead of `001..052`. | `a8edbe5` | `health.controller.spec.ts`, CI `#48053054440` | `CLOSED` | None |
| **GR08-F03** | Restore coverage | `RESTORE_TABLES` omitted Wave 3–7 tables (`030..052`). | `6bdbd54` | `restore-rehearsal.test.mjs` + CI `#48053054440` disposable PG16 restore PASS | `REGRESSION_VERIFIED` | Production off-host DR remains `NO-GO` (`W8-H`) |
| **GR08-F07** | Identity authority | Broad `sales`/`viewer` list scope; client-supplied `hasDownstreamReference` trusted. | `108e2a9`, `4252760` + recovery | `identity-graph.service.spec.ts` + PG16 suite `#75` active-only append-only downstream check | `REGRESSION_VERIFIED` *(residual)* | Audit `external_identity:` refs & concurrent two-tx PG16 unlink tests (`W8-D2`) |
| **GR-§20** | Post-build CI gate | Conditional `dist/assets` check in pre-build contract test needed mandatory post-build CI enforcement. | `6bdbd54` | `verify-build-artifacts.mjs` + `.github/workflows/ci.yml` PASS in `#48053054440` | `CLOSED` | None |

---

## 3. Evidence Limitations

- Local Product/Keycloak/PostgreSQL runtime (`:3000`, `:8081`, `:55460`) remains offline due to Docker Desktop / host disk pressure (`GR-E` remains **BLOCKED**).
- `REGRESSION_VERIFIED` findings with frontend contract tests still require live HTTP + Playwright browser verification (`PRODUCT_JOURNEY_VERIFIED`) in `W8-B`.
- Authorized live provider verification (`LIVE_VERIFIED`) and Production cutover (`OPERATIONAL_VERIFIED`) remain **0/14** and **NO-GO**.
