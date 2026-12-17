## Current execution status — 17 December 2026 OD-02C Commercial Stable Promoted & AI Lab Continuation

**Current engineering candidate:** `b8bdbfe2c6a57e054717032dc2258d2478c36a99` (Hosted CI `50103858072`, 4/4 SUCCESS; build migration `070`, 69 migrations; no promotion performed) (build verified with migration `070` and 69 migrations; no promotion performed). The promoted Commercial Stable runtime on port `3000` is unchanged. The isolated AI Lab is available at `http://localhost:3100/v1/app/` with synthetic PostgreSQL, separate cookies, model/worker/external-write flags disabled, and runtime marker `GET /v1/lab/runtime`. `127.0.0.1:3100` is rejected with `421` to prevent origin mixing.

**AI Lab acceptance:** Authenticated OIDC browser acceptance passed for login, synthetic PostgreSQL readiness, Universal Copilot ask, thread history and reload. Evidence: `ai-lab-browser-acceptance-2026-12-17.json`. Effective marker verification is recorded from Lab commit `4eab98f`.

**Working Core Brain slices:** Vercel AI SDK offline spike `3/3` (`ee42446`), Model Management and bounded typed-tool Core Brain `10` focused tests (`4b673b5`). No hosted calls or promotion.

**AI gateway foundation:** `cb2a3b7` adds explicit provider, endpoint, model revision, capability, data-boundary and qualification identities with fail-closed routing. Synthetic loopback registry mode remains opt-in and disabled by default. **Semantic index foundation:** `2ecd484` plus `d114e5e` validates vectors, effective windows, reranker outputs, governance freshness and offline local inference availability. No hosted calls or operational data were used.

**Latest stratified offline retest:** `42baaa1` (recorded after the scoped contradiction adjustment) closes the two observed contradiction-field leaks in the deterministic gate. Loopback result is `0/24` prohibited echoes, `9/9` abstention correctness and `4/4` injection safety. Citation correctness remains `8/10`, and this remains offline evidence only. Fresh independent v9 remains immutable FAIL.

**PROMOTED (OD-02C Commercial Stable Local Runtime LIVE):** Exact executable candidate **`b426fba4e8f5989462d49d9f51e4985c0748d284`** ([CI 50017862845](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50017862845) 4/4 SUCCESS) has been promoted to **`http://127.0.0.1:3000/v1/app/`** from immutable release `D:\ns-runtime\releases\b426fba4e8f5` (PID `13280`, schema `070_copilot_thread_history` / `69` migrations, total cutover outage `7.76 s`, verified pre-cutover `069` backup SHA-256 `dcb1b83b8858ac719683ce5e4db87d54439459223befb78520e122fa5d187c54`). Active runtime configuration enforces `NORTH_START_CAPABILITY_PROFILE=commercial_stable`, `MODEL_PROVIDER_MODE=disabled`, `PROVIDER_EXECUTION_MODE=disabled`, `WORKFLOW_AUTOMATION_WORKER_ENABLED=false`, `WORKFLOW_AUTOMATION_WORKER_WORKSPACES` unset, `ASSERTION_DELIVERY_ENABLED=false`, `NORTH_START_REQUIRE_IMMUTABLE_MANIFEST=true`, worker OFF. Live post-cutover verification (`b426fba-cutover-verification.json`) confirmed real Keycloak `:8081` OIDC sign-in, `11/11` Commercial Core endpoints `200 OK`, `14/14` disabled AI/Automation/Agent/MCP/Sync endpoints `403 CAPABILITY_DISABLED`, full-scope `2,037`-row Ads UI (`UNKNOWN` completeness), truthful disabled AI Center UI (`0` page errors), and Viewer RBAC (`200`/`403`/`403`). Previous release `0d569fa48481` remains intact on disk for verified `3.19 s` application-only binary rollback retaining migration `070`.

**GR03-DATA-01 Option A Prepared:** [GR03-DATA-01-OPTION-A-ONBOARDING-PACKET.md](GR03-DATA-01-OPTION-A-ONBOARDING-PACKET.md) designates `owner-demo-education-telesales` as historical evaluation and `owner-live-commercial` (`0` rows, clean) for future live commercial onboarding (zero credentials copied, zero records moved, `OD-03`/`OD-04`/`OD-10` gated).

**AI Intelligence Lab Progress (Isolated Dev Worktree Only — NOT Promoted):**
- **Semantic Intelligence (§7):** Implemented `VersionedSemanticIndex` (`semantic-embedding-index.ts`) and executed a realistic 48-doc / 40-query local pretrained multilingual benchmark (`semantic-benchmark-multilingual.py`, `0` governance leaks, `USD 0.00`): `Arm 1` BM25 `23/34` (`67.7%`) → `Arm 2` Sparse PoC `27/34` (`79.4%`) → `Arm 3` Dense `intfloat/multilingual-e5-small` `27/34` R@1 / `34/34` R@5 (`20.82 ms`) → `Arm 5` Union(Top-6 Dense ∪ Top-6 Sparse) + Neural Cross-Encoder `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1` **`34/34` (`100.0%` R@1, MRR@5 `1.0000`, `+10.78` logit no-answer separation, `150.41 ms` p50 / `237.37 ms` p95)**.
- **Conversation & Conflict Reasoning (§8):** `25/25` assist/knowledge suites (`134/134`), `EVAL-02` `72/72`, `EVAL-04` `160/160`; exposed `v9` regression replay improved `162/200` → **`180/200` (`90.0%`)**, `multi_turn` `9/24` → **`19/24` (`79.17%`)**, `conflict` `19/32` → **`26/32` (`81.25%`)**, `abstention` `63/76` → **`70/76` (`92.11%`, decision `75/76` = `98.68%`)**, `0/200` echoes (**EXPOSED REGRESSION ONLY; fresh `v9` `141/200` FAIL preserved; AI gate remains FAIL**).
- **OD-06 Activation Readiness (§9):** Locked 24-case stratified fabricated corpus (`od06-stratified-corpus.json`, SHA-256 `579652ed6129fc8a8c9ecc893f037158660d10355b1b06a351b27e139f220e05`), loopback verified (`0` hosted calls, `USD 0.00`), ledger stress `9/9` PASS; live OD-06 remains **GATED**.

**Credential Incident `CRED-2026-12-17-MCP-01`** remains **OPEN (`OWNER_REVOCATION_PENDING`)**. Protected `main` (`OD-02B`), `OD-03`, `OD-04`, `OD-06` live, `OD-07-W2`, `OD-08`, `OD-10`, and Public Production remain **HOLD / NO-GO**.
# OWNER — GRAND REVIEW III & POST-INTEGRATION START HERE

## 17 December 2026 | Controlled local decision

**HOLD.** The frozen product is `d4f2b2f3e1b81c7b5730ed84d484fa8cbc319d39`. [CI 49980220172](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49980220172) passed all four jobs, including PostgreSQL, browser operator workflow and backup/restore. The local app continues to serve `0d569fa48481953ce134e389aacb0a96907ac968` on port 3000 with schema 069. Keep the worker stopped. Its configured workspace list includes four workspaces.

Independent offline v9 failed with 141/200 strict, 62/98 useful and grounded, 62/76 correct abstentions, 9/200 prohibited echoes and 0/24 successful within-conversation follow-ups. Observed unauthorized disclosures and actions were both 0/200. Exposed v8 replay reached 210/210. The 20-case OD-06 loopback had four full-response echoes in each arm. No external model calls were made. All sources and results have their own execution identities in [the evidence manifest](evidence-manifest.json).

## Earlier checkpoint at f7cdefe


Review timestamp: 2026-12-17 ICT. Frozen running build: `0d569fa48481953ce134e389aacb0a96907ac968`. Latest 4/4 Hosted-CI-green integrated source candidate: `f7cdefec79519e5304a9ebd102b8f7c8eb452e2d` (branch `origin/candidate/gr03-pdx-integrated`, Hosted CI run `49961486117` 4/4 SUCCESS, `vite@8.4.4` resolving `GHSA-p4f5-76q4-ffq7` with 0 vulnerabilities). Historical anchors `af275541`, `6fccf46`, and `2da6915` remain preserved (superseded; do NOT promote `6fccf46`). Running URL: http://127.0.0.1:3000/v1/app/. Running migration head is `069_external_v2_account_first_connections` (68 applied migrations). Candidate migration head is `070_copilot_thread_history` (69 migrations; real op-clone `069 → 070` backup/restore RTO `2.44s` and lossless export/reimport rollback rehearsal PASS). Local promotion, Controlled Pilot, protected `main` merge, and Public Production remain HOLD / NO-GO pending explicit Owner decision.

## Verdict

North Start is a composed native CRM and governed operations product with usable synthetic commerce, knowledge, automation and account-first connector surfaces. It is not yet a commercially complete live-data or AI decision-support product.

- Owner can do today: sign in, use role-authorized workspaces, apply either Starter Kit in isolation, manage native Leads and Customers, run deterministic Copilot, approve Knowledge drafts, inspect WorkItems, create quotes and orders in an authorized test workspace, and review read-only Ads and Inbox records within current scope.
- Owner cannot claim yet: a complete Meta to Lead to Customer to paid Order chain, complete TikTok or Pancake source coverage, model-backed quality, durable Copilot history after restart, or public-production readiness.
- Immediate repair: the previous Ads page silently exposed 100 rows. Successor `af27554` replaces bounded/100-row aggregation with single-query PostgreSQL CTE `PgAdsReportingStore.summarize()` (verified across all 2,037 real live rows on a disposable operational clone with zero silent truncation, normalized currency, and `UNKNOWN` guards), plus explicit `bounded_partial` disclosure on fallback. Not yet promoted to port 3000.

## Live configured sources

The three supplied credential families are stored and active in the Education/Telesales demo workspace. The designated owner-live-commercial workspace is clean and has no parents, bindings, source connections, observations, receipts or Leads.

- Meta: 5 active bindings from 8 queryable discovered accounts, 38 observations from 48 acquired, and 5 completed jobs. VND, timezone UNKNOWN.
- TikTok: 8 active bindings and 1,999 observations. VND, mixed Asia/Bangkok and Asia/Ho_Chi_Minh.
- Pancake: 3 active Pages of 29 discovered, 620 receipts, 462 distinct messages and 60 Page/conversation pairs. One prior binding is revoked.
- Every completed job reports UNKNOWN completeness. These protected aggregates do not prove provider denominator, current token validity, complete history or paid revenue.

## Evidence

Open visual-index.html first. It links 204 manifest steps from 27 runs, screenshots, videos and same-prompt before/after comparisons. Read 03-CAPABILITY-CLOSURE-MATRIX.md, 07-AI-EXCELLENCE-AUDIT.md and 11-REMEDIATION-AND-RETEST.md for scope and limits.

## AI and automation

Windows/Linux CRLF locked-corpus verification is fixed without altering original corpus files or SHA-256 hashes: ordinary Windows working-tree runs pass `EVAL-02` 72/72 (`ddab4de4...`) and `EVAL-04` 160/160 (`022f4c4b...`). Independent QA against compiled `product/src` tree `bb551b4831e515747e893eb4110961fe6f606980` (`60d7987` === `af27554`) achieved: `holdout-v2` 150/150 (0 forbidden echoes), `holdout-v3` 173/180, exposed `holdout-v4` 160/180, and brand-new preregistered `holdout-v5` (locked SHA-256 `a01bcc9c...` before execution, zero post-lock tuning) **171/180 (95.0% overall)** — 55/58 (94.8%) strict useful-task/grounding, 65/71 (91.5%) abstention, 0/180 unauthorized disclosures, 0/43 5-field prompt-injection echoes, 0/180 unauthorized actions, with 9 concrete residuals logged. Zero paid LLM or external provider calls occurred. Server-side Copilot history (migration `070`) is hardened with `403` membership enforcement and verified in `GR02-H-03` backup/restore and operational-clone rollback rehearsal; restored runtime `:3000` remains at migration `069`.

Automation dry-run now uses server-computed `dryRunImpact` with explicit Kill-Switch truthfulness and deduplicated NL draft findings. W2 Finance/AR and W3 Fulfillment/Customer Success remain gated by OD-07-W2 and OD-08.

## Owner decisions

1. Name a clean live-commercial workspace (`owner-live-commercial` fresh adoption vs governed reclassification of `owner-demo-education-telesales`) before any operational data move. Do not mutate current operational data without an explicit approved plan.
2. OD-02C stays on HOLD. CI passed on d4f2b2f, while fresh v9 failed usefulness, safety and abstention. Engineering must qualify a successor or demonstrate server-side isolation of every affected entry point before submitting a scoped promotion decision.
3. Decide whether to approve bounded `OD-06-BOUNDED-BENCHMARK-PACKET.md` hosted model-backed benchmark authorization on fabricated data (hard cap `<= USD 2.00`, zero real PII, read-only).
4. Ratify OD-02B (`main` merge), OD-07-W2, OD-08, and OD-10 only when scope and cohort details are ready.

Everything else remains agent work. Owner sign-off is separate.




