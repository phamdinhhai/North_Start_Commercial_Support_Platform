# North Start — Post-Closure Execution Handover

> **Pinned Executable Candidate SHA:** `49207996fdc284ff56b66c1a7fd7b4caf280b0b4` (`candidate/unified-runtime-closure`)
> **Hosted CI:** [`50716574506`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50716574506) — **4/4 `SUCCESS`** (116/116 PG16 suites, `>=80%` coverage, restore `001..102`, Browser Playwright, Frontend 153/153, Focused J02 & Ads)
> **Independent Read-Only QA (`8e6aa0ef`):** **`PASS`** (**0 P0, 0 P1, 0 P2**; P3-1 CI verified 4/4 `SUCCESS`)
> **Owner Gates:** All **17** gates strictly **`HOLD`** (`decision_ref: null`) · Production **`NO-GO`**

---

## 1. Separated Readiness Matrix

| Dimension | Status | Evidence Artifact |
|---|---|---|
| **Engineering (`L0–L4`)** | **`PASS`** | `docs/program/evidence/post-closure-hosted-ci-4920799.json` · `post-closure-e2e-4920799.json` · `post-closure-qa-4920799.json` |
| **Live Provider Qualification (`L5`)** | **`HOLD`** | `docs/program/evidence/post-closure-qualification-dryrun-4920799.json` (4 fail-closed runners ready; 0 live provider requests issued) |
| **AI Quality (`Offline` vs `Hosted L5`)** | **Offline `PASS` · Hosted `HOLD`** | `docs/program/evidence/post-closure-eval08-4920799.json` (`EVAL-08` 24/24, 4 independent dimensions `1.0`, `$0` hosted spend) + `pilot-readiness-eval07-23c532f.json` (`EVAL-07` 18/18); `O-AI` strictly `HOLD` |
| **Human Usability (`L6` — Six-Persona UAT)** | **`PENDING`** | `docs/reports/pilot-readiness/03-CANDIDATE-UAT-MANIFEST-AND-5-USER-SCRIPT.md` · `05-FIVE-ROLE-HUMAN-UAT-SCORING-RUBRIC.json` |
| **Operational / Production** | **`NO-GO`** | All 17 gates strictly `HOLD`; Commercial Stable (`:3000`), `north_start_op` (`:55460`), AI Lab (`:3100`), `main`, Owner UAT (`:3500`) 100% untouched |

---

## 2. Autonomous Work Completed Across All 7 Directive Streams

1. **Historical Anchor & Governance Reconciliation:**
   - Marked `docs/reports/unified-runtime-closure/00-authoritative-checkpoint.md` explicitly as `HISTORICAL EVIDENCE ANCHOR (2026-12-18 — SUPERSEDED)` pointing to `docs/program/CURRENT_CHECKPOINT.md` while preserving all historical receipts.
   - Reconciled `OWNER_DECISION_QUEUE.json` (fixed stale top-level `pinned_executable_sha` and `hosted_ci_run_id` to `49207996fdc284ff56b66c1a7fd7b4caf280b0b4` / `50716574506`, keeping all 17 gates `HOLD` with `decision_ref: null`), `EVIDENCE_MANIFEST.json`, `TASK_REGISTER.json`, `GOLDEN_JOURNEYS.json`, and `BUSINESS_GAP_REGISTER.json`.

2. **Populated-Data Product Audit & Impeccable v4.13.16 Remediation:**
   - **Backend Kanban Customer Projection (`crm.types.ts`, `pg-native-crm.mappers.ts`, `pg-native-crm-deals.ts`):** `listDealsQuery` now `LEFT JOIN`s `lead` + `crm_customer` (`COALESCE(cc.display_name, ld.display_name) AS lead_display_name`) so Sales Pipeline cards display real customer names (`Khách hàng: Nguyễn Minh Quân`) instead of hex IDs.
   - **Frontend Operator Polish (`Customer360RecordWorkspace`, `CustomerSuccessRetentionPanel`, `CustomerServiceCasesPanel`, `CustomerConsentPanel`, `OperationsCenterPage`, `DistributionCenterTab`, `BusinessApprovalsTab`, `PipelineDealCard`, `LeadDetail`, `RevenueIntelligencePage`, `RevenuePeriodsAndAttributionPanels`, `CreativeIntelligenceTab`, `MarketingInitiativesExperimentsPanel`, `KnowledgePage`, `ResourceScopeAndOffboardingPanel`, `business-labels.ts`):** Removed remaining engineering terms (`(W1)`, `W2 / Kho W3`, `(I-01/I-06)`, `OD-05`, `/v1/distribution/proposals`, `Stale`, `DAG`, `UNKNOWN`, `(ADR-008 / I-08)`), localized all status/channel labels, collapsed secondary document metadata into `<DisclosureSection>`, and replaced raw IDs with real assignee/requester display names.
   - **Rendered Multi-Viewport Verification:** Re-ran `verify-final-pilot-readiness-e2e.mjs` on exact SHA `4920799` (**6/6 scenarios `PASS`**, **9/9 viewports `1920×1080`, `1440×900`, `1280×800`, `390×844`**, `0px` overflow, `0` leaked technical tokens, `0` Viewer/Sales `403`s, NestJS restart recovery `PASS`), plus aligned Playwright selectors (`native-crm-ui-only.browser.spec.ts`, `knowledge.browser.mjs`) verified green on Hosted CI `50716574506`.

3. **Multi-Domain AI Commercial Qualification (`EVAL-08`) & Live NestJS DI Wiring:**
   - Wired real PostgreSQL services directly into NestJS DI (`ai-sales-copilot.module.ts`, `pg-marketing-ads-reader.ts`): `CommercialIntelligenceAgentsService.generateCustomerIntelligence` now reads live open Service Cases + sales opt-out state; `CommercialSkillRunnerService` uses live `GovernedRagRetriever`; `MarketingIntelligenceAgentService` delegates to full-scope `aggregateScopedAdsMetrics` separating observed facts from hypotheses; `GovernedRagRetriever` adds Vietnamese multi-token overlap precision guard.
   - Built & registered **`EVAL-08`** (`eval08-multidomain-commercial-corpus.ts`, `eval08-multidomain-qualification.integration.spec.ts` — registered in `ci-integration.mjs`, 116 PG16 suites): **24/24 `PASS`** across 6 commercial domains (Marketing, Customer Intelligence, Sales Execution, Revenue/Pricing, Retention/Service, Governed Automation) scoring **4 genuinely independent dimensions** (`toolCorrectness`, `evidenceGrounding`, `reasoningQuality`, `businessUsefulness` = `1.0`, `0` mocked tool outputs, `0` critical safety violations, `$0` hosted spend under `O-AI HOLD`).

4. **Executable Fail-Closed Bounded Live Qualification Runners (`product/scripts/qualification/`):**
   - Implemented shared `qualification-gate-guard.mjs` + 4 domain runners (`run-pancake-bounded-qualification.mjs`, `run-media-bounded-qualification.mjs`, `run-meta-bounded-qualification.mjs`, `run-tiktok-bounded-qualification.mjs`) + unit test suite (`qualification-runners.test.mjs`, **4/4 `PASS`**).
   - Enforces fail-closed live blocking (`exitCode: 10`, `0` external requests) when Owner Gate is `HOLD`, `O-CRED` is not closed, target DB is protected, raw secret pattern matches (stateless regex), HMAC signature is missing/invalid under `NORTH_START_GRANT_VERIFY_KEY`, wildcard/expired/`>72h` grant or non-`GET` method is requested; real live media magic-byte inspection (`detectMimeTypeFromBytes` + `<= 5 MB`); TikTok Direct-vs-MCP fail-closed boundary (`TIKTOK_MCP_LIVE_ADAPTER_REQUIRED`); exact BigInt `1e-9` CSV reconciliation (`native-export-reconciler.js`).

5. **Measurable Six-Persona Human UAT Rubric (`L6`):**
   - Upgraded `docs/reports/pilot-readiness/03-CANDIDATE-UAT-MANIFEST-AND-5-USER-SCRIPT.md` and `docs/reports/pilot-readiness/05-FIVE-ROLE-HUMAN-UAT-SCORING-RUBRIC.json` (`schemaVersion: 2`) defining frozen quantitative thresholds across **6 business personas** (Workspace Admin, Commercial Manager, Sales, Marketing, Customer Service / CSKH, Read-only Viewer — mapped strictly to existing 4 RBAC roles, 19 measured tasks): Task Completion Rate (`>= 90%` unassisted, `100%` critical safety), Median Time-to-Completion (`<= targetSeconds` on `>= 80%` of tasks, `0` exceeding `hardMaxSeconds`), Navigation Friction (`<= 1` unintended backtrack/task, `0` dead-ends), Business Correctness (`100%` DB/UI parity), and User Feedback (`SUS >= 75`, `SEQ >= 5.5/7`).

---

## 3. Genuine External Blockers Requiring Explicit Owner Decisions (All 17 Gates `HOLD`)

1. **`O-CRED` (Prerequisite):** Confirm issuer revocation/rotation & closure of `CRED-2026-12-17-MCP-01` prior to any live MCP or shared credential execution.
2. **Bounded L5 Live Provider Grants (`O-PAN` → `O-MEDIA`, `O-META`, `O-TIK`, `O-EXTRA`):** Issue signed, narrow read-only grant files matching `docs/reports/business-depth-transformation/05-BOUNDED-LIVE-QUALIFICATION-PACKETS.md` to unlock the executable qualification runners.
3. **L5 Hosted AI Qualification (`O-AI`):** Explicitly authorize hosted LLM provider, spend cap, and data-egress policy if evaluation beyond offline `EVAL-07`/`EVAL-08` is desired.
4. **L6 Six-Persona Human UAT (`O-PILOT`):** Conduct the 6-persona human UAT sessions (19 tasks) on the isolated candidate build and score against `05-FIVE-ROLE-HUMAN-UAT-SCORING-RUBRIC.json`.
5. **Operational & Production Gates (`O-SYNC`, `O-REPAIR`, `O-ACTIONS`, `O-FIN`, `O-FUL`, `O-CLEANUP`, `O-MAIN`, `O-PROMOTE`, `O-PROD`):** Remain strictly `HOLD` (`NO-GO`) until L5/L6 sign-off.
