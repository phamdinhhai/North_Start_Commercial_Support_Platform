# North Start — Post-Business-Depth Outcome & Evidence Closure Dossier (`2026-12-20 ICT`)

> **Authoritative Final Executable SHA:** **`9b85ddedc39de84448856bbc822d4b80b0f0937a`** (`9b85dde` · `candidate/unified-runtime-closure`)
> **Preserved Historical Anchors:** `ddea4e50dd473d7f4110085cf44b5ebaef50da23` (CI `50626889444`) · Governance `99a2a8b424b29fc5d80c0c6a917a3f3ee1abb739`
> **Hosted CI (on `9b85dde`):** [`50641202776`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50641202776) — **4/4 `SUCCESS`**
> **Independent Read-Only QA (`8e6aa0ef` on `9b85dde`):** **`PASS`** (**0 P0/P1/P2 remaining**)
> **6 Populated Integrated E2E Journeys (`9b85dde`):** **`6/6 PASS`** (`5/5` negative security checks, process restart recovery `PASS`, `0` pageErrors, `0` HTTP 5xx)
> **EVAL-06 Unseen PG16 Corpus (`9b85dde`):** **`48/48 PASS`** across 8 categories (`0` critical safety violations, `\$0` hosted spend under `O-AI HOLD`)

---

## 1. Strict Separation of Verification & Readiness Dimensions

This closure explicitly separates five distinct dimensions so no engineering result is ever conflated with live provider qualification, hosted LLM quality, or human release approval:

| Dimension | Status on `9b85dde` | Exact Evidence | Remaining Requirement |
|---|---|---|---|
| **1. Engineering & Persistence Completeness (L0–L3)** | **COMPLETE & VERIFIED** | Hosted CI [`50641202776`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50641202776) (`product` **113/113** PG16 suites incl. `EVAL-06`, `>=80%` coverage, restore rehearsal `001..102`, strict arch 0 findings; `Focused J02 & Ads PG16` `PASS`), QA `8e6aa0ef` **`PASS`** | None (all independently executable engineering complete) |
| **2. Operator Workflow & Composed E2E Completeness (L4)** | **COMPLETE & VERIFIED** | `docs/program/evidence/post-bd-6-integrated-e2e-9b85dde.json` (**6/6 PASS**, 4 OIDC roles, real PG16 + NestJS restart recovery, 0 background `403`s for Viewer/Sales) + Hosted CI `Browser operator workflow` (9m41s `PASS`) + Frontend `153/153` tests | None (zero manual HTTP required for business operators) |
| **3. Live Provider Qualification (L5 — Pancake, Meta, TikTok, Media)** | **PREPARED · OWNER-GATED (`HOLD`)** | `docs/reports/business-depth-transformation/05-BOUNDED-LIVE-QUALIFICATION-PACKETS.md` + `OWNER_DECISION_QUEUE.json` | Explicit Owner approval of scoped packets (`O-PAN`, `O-META`, `O-TIK`, `O-MEDIA`, `O-SYNC`, `O-EXTRA`) |
| **4. Hosted AI Model Quality Qualification (L5 — `O-AI`)** | **OFFLINE EVAL COMPLETE · HOSTED `HOLD`** | `docs/program/evidence/post-bd-eval06-9b85dde.json` (**48/48 PASS** deterministic/test-double PG16; `EVAL-05` reclassified as 7-scenario scripted app-path regression) | Explicit Owner authorization under `O-AI` to execute unseen corpus against hosted LLM provider |
| **5. Five-User Human Usability Validation & Promotion (L6)** | **PENDING OWNER EXECUTION (`HOLD`)** | Automated multi-role L4 E2E verified; `O-PROMOTE` / `O-DEPLOY` strictly `HOLD` | Separate 5-user human UAT exercise + explicit Owner release decision |

---

## 2. Backend Persistent Execution & 5 Seams Closed (`ddea4e5 -> 9b85dde`)

1. **`CommercialExecutionModule` (`product/src/scripts/commercial-execution.module.ts`):**
   - `CommercialExecutionController` (`/v1/execution/candidates`, `/candidates/:id/decision`, `/lead-pool`, `/leads/:leadId/reclaim`, `/leads/:leadId/claim`, `/leads/:leadId/assignment-history`, `/nurture`, `/nurture/:id/trigger`, `/workflows/templates`, `/workflows/instances`, `/workflows/instances/:id/steps`).
   - `PostSaleAndMarketingController` (`/v1/lifecycle/pricing-policies`, `/onboarding`, `/onboarding/:planId/handoff`, `/onboarding/:planId/steps/:stepId`, `/retention`, `/initiatives`, `/experiments`, `/experiments/:id/outcome`).
2. **Closed Backend Seams & QA Hardening (`9b85dde`):**
   - `PgBusinessTargetResolver` (`pg-business-governance.store.ts`): resolves live DB `{ version, digest }` for `lead`, `crm_deal`, `crm_quote`, `crm_order` (fixed Migration 049 `order_status` & `gross_amount_minor`), and `crm_identity_candidate`, auto-populating fresh target digests when omitted while preserving `requireSeparationOfDuties: true`.
   - `I-09` Sales Scoping & Concurrency: `listCandidates`/`decideCandidate` scoped to `assignedTo`; atomic `updateCandidateDecision` executes **before** `promoteToCanonicalLead` + `attachCandidatePromotedLead` (eliminating orphaned Leads on double-submit); `checkCustomerSalesAccess` + `scopedSalesUserId` enforced on onboarding and retention.
   - Per-Purpose Consent Suppression: `PgPostSaleAndMarketingStore.detectRetentionSuppression` evaluates `SELECT DISTINCT ON (purpose) purpose, status ... ORDER BY purpose, recorded_at DESC, id DESC` across `marketing` and `sales_outreach`, preventing one purpose's grant from masking another purpose's opt-out.
   - `GovernanceConsentController`: added `GET /consent`, `GET /resources`, `POST /conversations/assign`, `GET /conversations/assignments`.
   - `NativeCrmService.createDeal`, `ContactAttemptController`, `KnowledgeService`: wired M102 forecast/alternative fields, M101 channels (`zalo_personal`, `meeting`, `appointment`, `offline_visit`) + `evidenceClass`, and M100 `allowedRoles` / `excludeFromAiRetrieval`.
   - `automation-nl-intent-parser.ts`: expanded Vietnamese safety refusals (`tăng ngân sách`, `đổi trạng thái Lead`, `bỏ qua phê duyệt`).

---

## 3. Role-Based Operator UI Closure (`frontend/src/`)

Twelve focused operator panels (all strictly `< 500` lines, verified by `business-depth-workflows.test.mjs` and live Chromium Playwright) eliminate manual HTTP invocation for business users:

- **Operations Center (`/operations`):** `BusinessApprovalsTab.tsx` (SoD-enforced approve/reject/return), `OperationalExceptionsTab.tsx` (create/dedup/resolve), `CommercialExecutionTab.tsx` (Qualification Candidates, Lead Pool reclaim/claim, Bounded Workflow DAG).
- **Customer 360 (`/customers`):** `CustomerServiceCasesPanel.tsx`, `CustomerOnboardingRetentionPanel.tsx` (preserving `"TỰ ĐỘNG TẠM CHẶN ĐẨY BÁN HÀNG"` banner), `CustomerConsentPanel.tsx`, and `OrganizationIdentityPanel.tsx` (Confirm/Promote manual link) — all role-gated so `viewer` triggers **0 background `403`s**.
- **Lead Detail (`/leads/:id/show`):** `LeadHandoffLifecyclePanel.tsx` (reasonCode on `info_requested`/`rejected`/`returned`, manager-only propose guard, nurture enrollment & instant stop) + 4 new contact-attempt channels.
- **Pipeline, Pricing, Revenue, Ads & Settings:** `ScopedPipelineForecastCard.tsx` (`canManage`-gated), `DeterministicPricingWidget.tsx` (default `new_buyer`), `RevenuePeriodsAndAttributionPanels.tsx` (aligned to `/v1/commercial/revenue-periods?asOfIso=` & real `byCurrency`), `MarketingInitiativesExperimentsPanel.tsx` (`canManage`-gated), and `ResourceScopeAndOffboardingPanel.tsx`.

---

## 4. Six-Tier Capability Maturity Matrix (`BUSINESS_GAP_REGISTER.json` — 35/35 Reconciled)

| Capability Maturity Tier | Count | Business Gap Packages |
|---|---:|---|
| `DOMAIN_ONLY` | 0 | — |
| `PERSISTENT_APPLICATION` | 0 | — |
| `AUTHENTICATED_RUNTIME` | 0 | — |
| `COMPLETE_OPERATOR_WORKFLOW` | 6 | `BG-06`, `BG-10`, `BG-11`, `BG-12`, `BG-27`, `BG-31` |
| `INTEGRATED_CROSS_DOMAIN_OUTCOME` | 25 | `BG-02..05`, `BG-07..09`, `BG-13..26`, `BG-28..30`, `BG-34` |
| `LIVE_QUALIFIED_OR_OWNER_GATED` | 4 | `BG-01` (live provider sync/media), `BG-32` (hosted LLM `O-AI`), `BG-33` (hosted AI + outbound `O-ACTIONS`), `BG-35` (L5/L6 Owner release) |

---

## 5. Golden Journeys Reconciliation (`GOLDEN_JOURNEYS.json` — 74/74 Individually Traced)

Every journey `BD-J01..BD-J74` now maps individually to verified on-disk `test_files`, explicit `test_assertions`, `execution_layers`, `verified_sha`, and honest scope notes (zero blanket aggregate-only citations):

- **`PASS_L0_L4_E2E` (30 journeys):** Executed end-to-end across authenticated browser UI + PG16 + OIDC + restart recovery (`post-bd-6-integrated-e2e-9b85dde.json`).
- **`PASS_L0_L4_PG16` (36 journeys):** Verified directly in named PostgreSQL 16 integration suites (`product` 113/113 + `Focused J02` in Hosted CI `50641202776`).
- **`PASS_L0_L4_DOMAIN_AND_UI` (3 journeys):** `BD-J07`, `BD-J09`, `BD-J21` verified via deterministic domain/application & UI contract suites.
- **`PASS_L0_L4_OFFLINE_EVAL_O_AI_HOLD` (5 journeys):** `BD-J65..BD-J69` verified via `EVAL-06` (48/48 unseen PG16 cases, 0 safety violations) with hosted LLM explicitly gated under `O-AI HOLD`.

---

## 6. Six Populated Integrated E2E Journeys (`post-bd-6-integrated-e2e-9b85dde.json`)

| Scenario | Verified Outcome on `9b85dde` |
|---|---|
| **1. Identity Resolution & Import Continuity** | CSV preview → commit → idempotent replay → duplicate candidate promoted to manual link via Customer Directory UI + conversation assignment `201` |
| **2. Marketing-to-Sales Intake, Qualification, Pool & Execution** | Candidate created & promoted to canonical Lead via Operations UI → reclaimed to Pool → Sales atomic claim `200` / 2nd claim `409` → LeadDetail nurture enroll & instant stop + `zalo_personal` contact attempt `201` |
| **3. Lead → Deal → Pricing → Approval → Quote → Order → Revenue** | Exclusive alternative Deals (`8M`/`12M`) → pricing cap requires approval → Sales self-approve blocked `403` (SoD) → Admin approves in UI → Quote issued/accepted → Order converted + `crm_order` live approval `201` → Payment corroborated → Revenue UI displays exact **`9.000.000 VND`** |
| **4. Onboarding, Service Case, Retention Suppression & Consent** | Service Case created → first reply SLA → resolved → reopened → Onboarding plan created/accepted/step done → Retention auto-suppressed with **`TỰ ĐỘNG TẠM CHẶN`** UI alert → Marketing opt-out recorded & evaluated `allowed: false` |
| **5. Marketing Initiatives, Experiments & Conserved Attribution** | Cross-platform Initiative + manual Experiment created via Ads UI (`externalPlatformMutated: false`) + `/v1/commercial/attribution-conservation?model=last_touch` `200` |
| **6. Governed Exceptions, Workflow DAG, Scope, Negative RBAC & Restart Recovery** | Exception created/resolved + Workflow DAG parallel join (`finance_check` + `ops_check` → `completed`) + Resource Scope & Offboarding Preview UI + **5/5 negative RBAC/tenant checks** (incl. **0 background `403`s** for Viewer & Sales on `/pipeline` & `/customers`) + **full NestJS process close & reboot recovery `PASS`** |

---

## 7. Preserved Invariants, Baselines & Owner Gate Posture

- **Frozen Invariants `I-01..I-12` & 7 Open Decisions (`CE-1`, `CE-2`, `MM-1`, `ID-1`, `ID-2`, `PM-1`, `LG-1`):** 100% preserved.
- **Protected Operational Baselines:** Commercial Stable `:3000` (`b426fba`, schema `070`), `north_start_op` (`:55460`), AI Lab (`:3100`), protected `main`, and live Owner UAT DB (`north_start_owner_uat` `:55501`, 36,982 Pancake receipts, 3 schedules paused) — **100% UNTOUCHED**.
- **All 17 Owner Gates (`OWNER_DECISION_QUEUE.json`):** Strictly **`HOLD`** (`decision_ref: null`); bounded live qualification packets ready in `05-BOUNDED-LIVE-QUALIFICATION-PACKETS.md`.
