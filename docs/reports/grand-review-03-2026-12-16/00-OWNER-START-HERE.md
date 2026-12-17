## Current execution status — 17 December 2026 Commercial Stable & CI qualification

The latest pushed, **4/4 Hosted-CI-green** integrated candidate on `origin/candidate/gr03-pdx-integrated` is **`b426fba4e8f5989462d49d9f51e4985c0748d284`** ([CI 50017862845](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50017862845): `product`, `React frontend build and contract`, `Focused J02 and typed Ads PostgreSQL acceptance`, and `Browser operator workflow` all **SUCCESS**). All `349` offline unit-run skips are classified as `TEST_DATABASE_URL`-guarded PostgreSQL integration suites (`85` files), executed with `0` missing / `0` skipped in Hosted CI. Operational runtime `http://127.0.0.1:3000/v1/app/` remains untouched on `0d569fa48481953ce134e389aacb0a96907ac968` (schema `069`, readiness `200 OK`, worker OFF, model DISABLED).

**Commercial Stable Fast-Track (`NORTH_START_CAPABILITY_PROFILE=commercial_stable`)** is **QUALIFICATION READY — HOLD FOR OWNER OD-02C DECISION**: all 9 unqualified AI/Automation/Agent/MCP/Sync capability classes are fail-closed server-side (`403 CAPABILITY_DISABLED`), `/v1/auth/session` exposes truthful capability flags, frontend renders disabled states truthfully (`119/119`), composed PG16 + compiled binary smoke passed, and **zero-data-loss binary rollback to `0d569fa` with retained populated migration `070`** passed (`readiness: 200 OK`, `retainedCopilotRows: 1`, `retainedAdsRows: 2037`). See [COMMERCIAL-STABLE-CAPABILITY-INVENTORY.md](COMMERCIAL-STABLE-CAPABILITY-INVENTORY.md) and [OD-02C-LOCAL-PROMOTION-AND-ROLLBACK-PACKET.md](OD-02C-LOCAL-PROMOTION-AND-ROLLBACK-PACKET.md).

**AI Intelligence, Safety & OD-06:** Full-response safety suite passes (`3/3`, `0` canary echoes), 4-arm offline comparative benchmark passes (`Arm A` 5/8 → `Arm B` 6/8 → `Arm C/D` 8/8; `Arm E` GATED `OD-06`), and exposed `v9` regression replay on `b426fba` reached `162/200` strict with **`0/200` prohibited echoes** and **`0/184` extended-surface echoes** (`9/24` multi-turn, `73/98` useful/grounded, `63/76` abstention — **EXPOSED REGRESSION ONLY; AI gate remains FAIL** and immutable fresh `v9` first-run `141/200` on `d4f2b2f` is preserved). OD-06 durable ledger stress tests (`9/9`) and loopback benchmark (`13/13`, `0/20` echoes both arms, `0` hosted calls, `USD 0.00`) passed; live OD-06 remains GATED pending vendor billing cap `<= USD 2.00` and Owner sign-off.

**Credential Incident `CRED-2026-12-17-MCP-01`** (`onepanel-hjienmqchosting`) remains **OPEN (`OWNER_REVOCATION_PENDING`)** with connector use and secret requests blocked. See [credential-incident-2026-12-17.json](credential-incident-2026-12-17.json) and [credential-safe-process-inspection.md](credential-safe-process-inspection.md). Local promotion (`OD-02C`), protected `main` (`OD-02B`), data relocation (`GR03-DATA-01`/`OD-03`), live sync (`OD-04`), Finance W2 (`OD-07-W2`), Fulfillment W3 (`OD-08`), real cohorts (`OD-10`) and Public Production remain **HOLD / NO-GO**.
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




