# GRAND-REVIEW-01 — Consolidated Findings Register (Reconciled — M1 Released + M2/M3 Controlled Pilot)

**Immutable Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54` (CI `#48028051186`)
**Released M1 Engineering Baseline (`main`):** `76e2da46a4b72e25da8b86e9f5074b5a02ba1a10` (PR #6 merged from `6c1e32431f498b8602712ae75c8fffbe085871cd`; post-merge `main` CI `#48236722890` — 4/4 PASS)
**Active Successor Stream (Draft PR #7 — DO NOT MERGE):** `candidate/m2-m3-controlled-pilot` (reconciled with merged M1 at `ef936bb`, invite persistence fix at `ecac7f8`, plus Controlled Pilot UX / Automation / OAuth / Sync / AI acceptance pass)
**Six-Tier Evidence Scale (§16):** `Implemented` | `Integrated` | `Regression-verified` | `Product-verified` | `Live-verified` | `Operationally verified`

> Historical discovery baseline `a857e42` is preserved verbatim. Unfinished engineering work is tracked explicitly as engineering residual scope (never misclassified as `BLOCKED_EXTERNAL`). External Owner decisions (credentials, DPA/billing, policy ratification, production infra) are tracked separately.

---

## 1. Critical P0 Findings

| ID | Capability | Original Defect (`a857e42`) | Fix Lineage | Verification Evidence | 6-Tier Status | Residual Scope (Type) |
|---|---|---|---|---|---|---|
| **GR02-F01** | Revenue continuity / Journey I | Revenue UI key mismatches & missing currency/evidenceRef. | `3b103ee`, `511cd56`, Draft PR #7 | Cross-boundary HTTP #8, 6-persona local walkthrough on `:3000`, `PosOrdersContextPanel` separation | `Product-verified` | Production cutover (External — M4) |
| **GR02-F02** | Native CRM lifecycle / Journey B | `LeadCreate`/Customer 360 mismatches & RBAC races. | `29d9e9f`, `576e72c`, `6c1e324`, Draft PR #7 | Mandatory UI-only Playwright (CI 4/4 PASS) + Local Dual-Model Pilot (`General Sales` + `Education / Telesales`) on `:3000` + Keycloak `:8081` + PG `north_start_op` + 6/6 Persona UX PASS | `Product-verified` | Ongoing daily UX P1/P2 polish (`m2-daily-operations-ux-review.md`) |
| **GR02-F03 / GR10-F01** | ADR-011 CE-1 | `commercial-state-adr011.ts` dead code. | `98e76d0` | `253/253` Pilot/ADR-011 specs, merged in M1 `76e2da46` | `Regression-verified` | None |
| **GR03-F01** | Distribution & Attention / Journey D | Bulk proposals audit-only; 10m vs 594s warning mismatch. | `511cd56`, `31bfe3f`, Draft PR #7 | Exact `600s` warning consistency, `controlled-distribution-attention-pilot.spec.ts` (94/94 unit/controlled tests PASS), `DistributionPolicyPanel.tsx` accessible controls | `Regression-verified` *(controlled synthetic)* | External: Owner ratification of `DIST-POL`/`ATT-POL` (`owner-policy-ratification-package.md`) before enabling flags |
| **GR05-F01-ADS** | External sync — Ads (6 connectors) | Fetch/count only; missing pagination & revision loop. | `511cd56`, `7cc8129`, `94cd035`, Draft PR #7 | Meta `/insights`, Google GAQL (`segments.date`+`currency_code`+`nextPageToken`), TikTok `/report/integrated/get/`, multi-page SSRF-safe pagination, `store.revise()`, malformed row quarantine, `DurableAdsReporting` readback (`connector-checkpoint-and-pos-readback.e2e.spec.ts`) | `Regression-verified` *(loopback protocol-faithful)* | External: Authorized live provider credentials (`Live-verified = 0/14`) |
| **GR05-F01-POS** | External sync — Pancake POS (1 connector) | Fetch/count only; synthetic conversations in Batch 2. | `7cc8129`, `94cd035`, Draft PR #7 | Migration `053` `pos_order_observation` (`verified_revenue_mutated=FALSE`), multi-page pagination, `PosOrdersContextPanel` in Customer 360 & Revenue UI, 0 conversation/Lead/SLA pollution | `Regression-verified` *(loopback + UI contract)* | External: Authorized live POS credentials (`Live-verified = 0/14`) |
| **GR05-F01-CRM** | External sync — External CRM (2 HubSpot connectors) | HubSpot normalizes via `ADR-013` with `recordsPersisted: 0`. | `16a1522`, `756f56b` | `connector-truthful-counts.spec.ts`, Native CRM First directive | **`DEFERRED` (P2)** | Optional future interoperability/migration milestone; never blocks Native CRM |
| **GR05-F06** | Live/synthetic classification | Misclassified live mode as `'synthetic'`. | `330296a` | `uif-c06-session-wizard.test.mjs`, local `:3000` `data=real` + 6-persona walkthrough | `Product-verified` | None |
| **GR06-F01** | AI Copilot / Journey H | Payload mismatch; no governed model provider slice; limited PII regex. | `b31a725`, `7cc8129`, `94cd035`, Draft PR #7 | Extended PII redaction (phone/email/CCCD/bank/address), `vendorBillingCapEnforced: false` disclosure, 6 Copilot slices verified (`ai-sales-copilot-slices.spec.ts`) across `DETERMINISTIC_RULES` & `MODEL_ASSISTED_TEST_DOUBLE` | `Regression-verified` *(deterministic + test-double)* | External: Owner DPA, vendor billing limit & key approval (`MODEL_PROVIDER_MODE=disabled`) |
| **GR06-F02** | Workflow automation | Persisted action via `audit_record` only; missing `leadId` on handoff/attention evaluators. | `7cc8129`, `94cd035`, Draft PR #7 | `PilotWorkItemExecutor` authoritative `pilot_work_item` creation (never `audit_proposal_only` for Native CRM Leads), `pg-workflow-evaluators.ts` `leadId` fix, `native-crm-overdue-workitem.spec.ts` + PG16 suite #80 (`pg-native-crm-automation-workitem.integration.spec.ts`) | `Regression-verified` | Operational: Single-worker topology verified; distributed lease execution out of scope for pilot |
| **GR06-F03** | Knowledge approval / Journey H | Approve omitted `expectedRevision`. | `b31a725`, `511cd56` | `w3-native-crm-ux.test.mjs`, cross-boundary HTTP #11, `ai-sales-copilot-slices.spec.ts` | `Regression-verified` | None |
| **GR08-F01** | Production transport | Transport env mismatch vs compose. | `a8edbe5` | `production-http-hardening.spec.ts`, `production-infra.test.mjs` `8/8` | `Regression-verified` | External (M4): Production remains **NO-GO** |

---

## 2. High P1 & Medium P2 Findings

| ID | Area | Original Defect / Scope | Fix Lineage | Verification Evidence | 6-Tier Status | Residual Scope (Type) |
|---|---|---|---|---|---|---|
| **GR02-F04** | Identity graph | Silent candidate persistence error risk. | `511cd56`, `7cc8129` | `identityCandidateStatus`, `getCandidatePersistenceDiagnostics()`, concurrent PG16 unlink test | `Regression-verified` | Optional background reconciliation job |
| **GR02-F05 / GR07-F02** | Employee invitation & membership | Derived `sub = email`; token lost across Keycloak redirect (`62fc4f5`). | `7cc8129`, `31bfe3f`, `ecac7f8` | Real Keycloak `:8081` + live `:3000` browser acceptance PASS (`patched-invite-evidence.json`): token survival without re-entry, wrong-identity `403`, account switch + CSRF rotation `200`, cross-workspace `400`, replay `409`, revocation `409`, expiry `410`, manager escalation blocked | `Product-verified` | None on single-instance pilot |
| **GR02-F06 / GR07-F01** | Structured flexibility | Archival, dynamic intake, `mandatoryContext`, multi-model verification. | `511cd56`, `7cc8129`, Draft PR #7 | `multi-model-flexibility.spec.ts` + Local Dual-Model Pilot (`General Sales` + `Education / Telesales` on `:3000` + Keycloak `:8081`, same codebase) + dynamic Pipeline heading | `Product-verified` | Ongoing B2B Starter Kit browser rehearsal |
| **GR02-F07** | Retention / Journey E | Repeat episode without prior Deal + Lead-scoped Customer 360. | `33aa78a`, `576e72c`, Draft PR #7 | Mandatory UI-only Playwright + Local Education repeat-purchase episode on `:3000` (`dual-model-crm-evidence.json`) | `Product-verified` | None |
| **GR02-F08** | Identity convergence | Overlapping `crm_customer_lead_link` vs `crm_identity_link_record`. | `7cc8129` | `docs/architecture/ADR-012-identity-convergence-gr02-f08.md` | `Integrated` | Non-destructive projection retirement in future major milestone |
| **GR03-F02** | Effective historical Won SQL | Repurposed non-Won stage keys. | `7cc8129` | `resolveEffectiveWonStageKeys` numerical tests PASS | `Regression-verified` | None |
| **GR05-F02** | Strategic OAuth | Protocol foundation only at `7cc8129`; `synthetic` activation `baseUrl` mismatch. | `94cd035`, Draft PR #7 | Full 8-endpoint OAuth-to-Product lifecycle + `OAuthConnectStep.tsx` + `oauth-to-product-lifecycle.e2e.spec.ts` (loopback HTTP emulator across Meta, Google Ads non-read-only scope guard, TikTok `app_id`/`auth_code`, Zalo OA PKCE+`secret_key`, cancel/expiry/replay/actor/restart fail-closed) | `Regression-verified` *(loopback protocol-faithful)* | Engineering (future multi-instance): process-local pending grant store disclosed; External: Owner OAuth app registration & live verification (`0/14`) |
| **GR05-F03** | Webhooks | Unimplemented `webhooks: false`. | `511cd56` | `verify-connector-live-readiness.mjs` `14/14` PASS | `Regression-verified` | Re-enable only per verified live ingress |
| **GR05-F04** | Durable incremental acquisition | Checkpoint store existed without connector consumption/pagination. | `7cc8129`, `94cd035`, Draft PR #7 | `readIncrementalWindow` + `withCheckpointLease` + malformed row quarantine + multi-page pagination verified via real connector loops (`connector-checkpoint-and-pos-readback.e2e.spec.ts` + PG16 `pg-connector-checkpoint.integration.spec.ts`) | `Regression-verified` | External: Live recurring sync soak (`Live-verified = 0/14`) |
| **GR08-F02 / F03 / F07 / §20** | Readiness, Restore, Identity, Build Gate | Migrations `001..053`, 80 PG16 suites, local `north_start_op` backup + runtime restore. | `6bdbd54`, `511cd56`, `7cc8129`, Draft PR #7 | `npm run runtime:verify` PASS on `:3000` + `:55460` + `:8081` + managed worker; backup in `.runtime-local/backup-20261209-62fc4f5/` | `Product-verified` *(local single-host)* | External (M4): Production off-host WAL/DR & immutable image boot remain **NO-GO** |

---

## 3. Honest Governance & Evidence Boundaries

- **Local Product Runtime (`GR-E`):** **ONLINE & VERIFIED** at `http://127.0.0.1:3000/v1/app/` (`north_start_op` on `:55460`, 53 migrations preserved; Keycloak on `:8081`; `managed-sync-worker` heartbeat fresh; `Provider exec mode: disabled`; `MODEL_PROVIDER_MODE: disabled`).
- **Authorized Live Providers (`Live-verified`):** **`0/14`** (unchanged; zero external provider tokens/OAuth apps activated).
- **External LLM:** **`disabled`** (deterministic rules & loopback `MODEL_ASSISTED_TEST_DOUBLE` only; zero live LLM spend).
- **HubSpot / External CRM:** **`DEFERRED`** (Native CRM First preserved).
- **Release Governance:** M1 merged to `main` (`76e2da46`); **Draft PR #7** (`candidate/m2-m3-controlled-pilot`) kept `OPEN` & `DRAFT` (do NOT merge without Owner authorization); **Production remains `NO-GO`**.
