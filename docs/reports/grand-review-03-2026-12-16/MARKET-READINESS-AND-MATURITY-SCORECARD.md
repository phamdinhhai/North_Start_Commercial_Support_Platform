## Current status ? 17 December 2026

Current source candidate `3c55e29d4e61a5b4dd468de88119e702dd88ea2a` is build-verified with migration `070` and 69 migrations. Hosted CI `50087828309` is 4/4 SUCCESS. Candidate artifact identity is `3c55e29d4e61a5b4dd468de88119e702dd88ea2a` with migrations manifest SHA-256 `fd64a409f90849ec32120e8b0692fab8a9393e710197a755c9bfc498b54d9df9`. Commercial Stable remains promoted at `http://127.0.0.1:3000/v1/app/` on `b426fba4e8f5989462d49d9f51e4985c0748d284`. AI Lab remains isolated at `http://localhost:3100/v1/app/`. The full Vitest run recorded `2,638 passed`, `352 skipped`, and three timeout failures in existing Google Ads and Commercial Stable HTTP setup tests. Typecheck, build and focused AI/Lab verification pass. The credential incident `CRED-2026-12-17-MCP-01` remains open pending Owner issuer-side revocation or rotation evidence and sanitized access-log review.

This section is the current status. Governance identity correction is recorded in change set `76421e6`. Historical release recommendations below remain evidence records.

## Current execution status — 17 December 2026 Commercial Stable & CI qualification

| AI Lab runtime | **PASS (ISOLATED LOCAL)** | `http://localhost:3100/v1/app/`, synthetic PostgreSQL, separate cookie names, `/v1/lab/runtime` reports model disabled, hosted inference false, worker false, external writes false; host guard rejects `127.0.0.1:3100` with `421` | No operational DB, live credentials, hosted calls or promotion |
| Provider gateway v2 | **PARTIAL (OFFLINE FOUNDATION)** | `cb2a3b7`, explicit provider/endpoint/model/capability/data-boundary registry and fail-closed routing, registry and HTTP tests `10/10` plus existing provider tests `7/7` | Native provider qualification, credentials, streaming/tool calling and hosted execution remain gated |
| Semantic index governance | **PASS (UNIT / LOCAL BRIDGE)** | `2ecd484` and `d114e5e`, validation and sparse+dense union tests `2/2`, offline local inference fails closed when artifacts are incomplete | Full application-connected semantic quality and durable production-scale index remain open |
| Stratified output safety | **PARTIAL (OFFLINE)** | `c033575`, loopback `0/24` echoes, `9/9` abstention, `4/4` injection safety, `8/10` citation correctness | No paid model call; fresh independent acceptance remains required |

| Area | Status | Current evidence | Boundary |
|---|---|---|---|
| Commercial Stable Local Runtime (`OD-02C`) | **PROMOTED & VERIFIED (LOCAL)** | `b426fba4e8f5989462d49d9f51e4985c0748d284` live at `http://127.0.0.1:3000/v1/app/` (PID `13280`, schema `070`, `11/11` Core `200`, `14/14` AI/Auto/MCP/Sync `403`, `2,037` Ads rows, `7.76 s` outage, `3.19 s` rollback rehearsal PASS) | Local loopback only; `main` (`OD-02B`), `OD-04`, `OD-10` & Public Production remain HOLD / NO-GO |
| Semantic Intelligence (§7) | **LOCAL DENSE + NEURAL VERIFIED (DEV)** | `VersionedSemanticIndex` (`2/2`) + 48-doc / 40-query local multilingual benchmark (`0` leaks, `USD 0.00`): `multilingual-e5-small` + `mmarco-mMiniLMv2` Cross-Encoder hit `34/34` (`100%` R@1, MRR `1.000`, `+10.78` no-answer sep, `150ms` p50) | Isolated dev worktree only; product runtime integration & fresh acceptance pending |
| Conversation & Conflict Intelligence (§8) | **IMPROVED / AI GATE FAIL** | `25/25` suites (`134/134`), `EVAL-02` `72/72`, `EVAL-04` `160/160`; exposed `v9` replay `180/200` (`90.0%`), `multi_turn` `19/24` (`79.2%`), `conflict` `26/32` (`81.3%`), `abstention` `70/76` (`92.1%`, decision `75/76`), `0/200` echoes | EXPOSED REGRESSION ONLY; fresh `v9` (`141/200`) FAIL preserved; independent fresh acceptance still required |
| OD-06 model benchmark (§9) | **ACTIVATION PACKET READY / LIVE GATED** | Locked 24-case stratified fabricated corpus (`579652ed...`), loopback PASS (`0` hosted calls, `USD 0.00`), ledger stress `9/9` PASS, final activation command ready | Vendor hard cap `<= USD 2.00` + dedicated key + explicit Owner `OD-06` approval required |
| GR03-DATA-01 Option A (§5) | **PREPARED (NO DATA MOVED)** | `GR03-DATA-01-OPTION-A-ONBOARDING-PACKET.md` (`owner-demo-education-telesales` preserved; `owner-live-commercial` verified clean `0` rows) | `OD-03`, `OD-04`, `OD-10` remain separately gated |
| Credential incident (§11) | **OPEN** | `CRED-2026-12-17-MCP-01` (`onepanel-hjienmqchosting`), connector isolated | Owner issuer revocation/rotation + sanitized access-log evidence pending |

This section is the current status. Historical rows and prior release recommendations below remain evidence records and are not current authorization.
# North Start — Market Readiness, Operational SLO & Product Maturity Scorecard

**Document Class:** Executive Release Qualification & Product Maturity Scorecard (GR03 / Post-Integration)  
**Date:** 2026-12-17 UTC (2026-12-17 ICT)  
**Frozen Operational Baseline:** `0d569fa48481953ce134e389aacb0a96907ac968` (PID `25276`, migration head `069`, 68 migrations, worker OFF, external model DISABLED)  
**4/4 Hosted-CI-Green Candidate:** `af275541c7bf84e4d5f4a7a404ca7d714ca654a6` (GitHub Actions run `49859095515`, migration head `070`, 69 migrations, `pdx-final-af27554` 7/7 PASS)  
**Latest Integrated Source HEAD:** `03c5a758a9284fee67eada21e66acee718fa981d` (PG 16 local verification 21/21 Vitest + 13/13 restore-rehearsal PASS with 0 skips; Hosted CI NOT YET RUN after post-`af27554` commits)  
**Measured A3 Benchmark Artifact:** `C:\Users\admin\AppData\Local\NorthStart\GR03\2026-12-16\op-qual-2026-12-17\a3-latency-and-rto-benchmark.json`

---

## 1. Multi-Dimension Product Maturity Matrix (§1.2)

**Honesty & Grading Rules:**
- **PASS** — Verified end-to-end within the stated dimension with reproducible artifact/test proof.
- **PARTIAL** — Core paths verified, but material scope, edge-case, real-source reconciliation, or scale gaps remain.
- **FAIL** — Confirmed defect or unmet gate on the referenced baseline/candidate.
- **GATED** — Intentionally blocked behind an explicit Owner Decision (`OD-*`) or unresolved canonical open decision (`CE-1..LG-1`).
- **PENDING** — Not yet executed or awaiting Owner UAT / real cohort observation.

### 1.1 Eleven Core Commercial Modules

| # | Commercial Module & Surface | Designed | Implemented | Unit / Contract | Composed PG | Synthetic Browser | Real-Source | Deployed (`LIVE-OP`) | Owner Accepted | Market-Ready | Key Evidence & Honest Residual Limit |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | **Identity, Workspace, RBAC & Onboarding** (`/`, `/settings`) | PASS | PASS | PASS | PASS | PARTIAL | PARTIAL | PARTIAL | PENDING | NO | OIDC (`:8081`), ADR-006 memberships, Starter Kits (General Sales + Education), and `GR03-IAM-01` chooser (`40/40` auth tests) implemented. Multi-workspace active-session browser switch & full invite/revocation visual replay pending. |
| 2 | **Native Leads & Qualification** (`/leads`) | PASS | PASS | PASS | PASS | PARTIAL | PARTIAL | PARTIAL | PENDING | NO | Stable Lead ID (I-07), `PgPilotStore.leads` (`53.45 ms` p50), handoff & qualification persisted on PG. `468` Leads in `owner-demo-education-telesales` (`462` from Pancake receipts) require identity-lifecycle audit before staff intake. |
| 3 | **Customer 360 & Identity Continuity** (`/customers`) | PASS | PASS | PASS | PASS | PARTIAL | PARTIAL | PARTIAL | PENDING | NO | Customer ≠ Lead (I-01), manual deferred merge (I-06), `PgNativeCrmStore.listCustomers` (`2.66–3.69 ms` p50), repeat Lead/Deal continuity in synthetic browser. Cross-module live timeline & full customer-care journey pending. |
| 4 | **Sales Pipeline & Deals** (`/pipeline`) | PASS | PASS | PASS | PASS | PARTIAL | PENDING | PARTIAL | PENDING | NO | Distinct General Sales and Education Starter Kit pipelines persist and render cleanly (L0–L8 profile stages separate from ADR-011 canonical state). All terminal Deal states/corrections & live pipeline adoption pending. |
| 5 | **Product Catalog & Price Revisions** (`/products`) | PASS | PASS | PASS | PASS | PARTIAL | PENDING | PARTIAL | PENDING | NO | Immutable historical price snapshot verified on PG in W1 (`12M` quote preserved after `24M` catalog revision). Full both-kit role matrix & live catalog governance pending. |
| 6 | **Quotes & Native Orders** (`/customers`, `/orders`) | PASS | PASS | PASS | PASS | PASS | PENDING | PARTIAL | PENDING | NO | `GR03-J17` PASS in W1 synthetic browser + PG readback (issue → accept → convert to confirmed order). Alternative/cancellation recovery flows and live commercial orders pending. |
| 7 | **Payment Evidence & Reconciliation** (`/intelligence`) | PASS | PASS | PASS | PASS | PARTIAL | PENDING | PARTIAL | PENDING | NO | PG corroboration & replay tests pass; collection remains distinct from native order and accounting. Full browser maker/checker payment UI journey and live recognized-revenue reconciliation pending. |
| 8 | **Marketing Intelligence / Ads Reporting** (`/ads`) | PASS | PASS | PASS | PASS | PASS (`af27554`) | PARTIAL | FAIL (`0d569fa`) / READY (`af27554`) | PENDING | NO | `LIVE-OP` (`0d569fa`) truncates silently at 100 rows (`GR03-ADS-01`). Successor `af27554`/`03c5a75` fixes via single-query SQL CTE (`PgAdsReportingStore.summarize`: `2,037` real rows, `35.73 ms` p50, `0` truncation) + keyset paging (`9.94–11.86 ms` p50) + `9/9` PG tests + `7/7` `pg-ads-sync`. Provider-side denominator & `UNKNOWN` completeness reconciliation remain open. |
| 9 | **Omnichannel Inbox / Pancake Continuity** (`/inbox`) | PASS | PASS | PASS | PASS | PARTIAL | PARTIAL | PARTIAL | PENDING | NO | Durable `620` receipts / `462` messages / `60` Page-conversation pairs across 3 active Pages; cursor projection measured at `135.92 ms` p50 (50 conversations). Full provider history parity, message-to-Lead deduplication, and live Sales response loop pending. |
| 10 | **Daily Work Center & Manager Operations** (`/tasks`, `/operations`) | PASS | PASS | PASS | PASS | PARTIAL | PARTIAL | PARTIAL | PENDING | NO | Canonical `pilot_work_item` persists across reload; W1 Manager brief & 5-rule evaluation verified. `OD-03` duplicate WorkItem reconciliation (`1,252` open in General acceptance workspace) remains dry-run only (`GR02-H-04` open). |
| 11 | **Knowledge Governance & Executive Reporting** (`/knowledge`, `/reports`) | PASS | PASS | PASS | PASS | PARTIAL | PARTIAL | PARTIAL | PENDING | NO | Draft exclusion, manager approval & reload persistence verified (`J21`); scoped Viewer `200`/`403` split verified on `LIVE-OP`. Knowledge UI layout clipping, full revise/expire/revoke role audit, and matched revenue denominators pending. |

### 1.2 AI, Automation, Integrations & Gated Future Waves

| Capability / Wave | Designed | Implemented | Unit / Contract | Composed PG | Synthetic Browser | Real-Source | Deployed (`LIVE-OP`) | Owner Accepted | Market-Ready | Key Evidence & Honest Residual Limit |
|---|---|---|---|---|---|---|---|---|---|---|
| **Universal Copilot & Durable History (`070`)** | PASS | PASS | PASS | PASS | PASS (`af27554` / `27f8195`) | PARTIAL | FAIL (`0d569fa` in-mem) / READY (`070`) | PENDING | NO | Migration `070` (`4/4` PG tests, `9.90 ms` p50 full 7-step lifecycle, `0.35 ms` indexed list plan) fixes thread loss on reload with `403` membership fencing. `af27554` fixes Ads misrouting (`H3-AI-01`), `03c5a75` adds filter-scope propagation (pending composed retest). Model-backed quality (`OD-06`) & streaming/cancel lifecycle remain open. |
| **AI Evidence Gate & Workforce (`AG-03/04/06/09`)** | PASS | PASS | PASS | PASS | PARTIAL | NOT VERIFIED | PARTIAL (det. only) | PENDING | NO | Offline deterministic: `EVAL-02` `72/72`, `EVAL-04` `160/160`, `holdout-v2` `150/150` (0 echoes), `holdout-v5` fresh preregistered `171/180` (`95.0%`, `9` residuals). Independent fresh `holdout-v6` (`210` cases) scored **`194/210`** on `af27554` (`164/180` = `91.1%` abstention, `14/30` equal-authority conflicts, `0` leaks/echoes/actions) — **below 95% abstention gate**. Post-exposure regression on `03c5a75` improved to `200/210` (`170/180` = `94.4%`, `20/30` conflicts), which is exposed regression only (not fresh holdout acceptance). Zero real-data LLM inference. |
| **Workflow Automation & Kill-Switch (`AUT-T01..10`)** | PASS | PASS | PASS | PASS | PARTIAL | GATED (worker OFF) | PARTIAL | PENDING | NO | `1/1` PG integration spec PASS; server-computed `dryRunImpact` & Kill-Switch truthfulness verified. Worker remains **OFF**; critical `WORKFLOW_AUTOMATION_WORKER_WORKSPACES` 4-workspace exposure must stay gated before any worker start. End-to-end NL rule → scheduled worker trigger → canonical receipt in one UI trace pending. |
| **Account-First External Integrations** (Meta, TikTok, Pancake; HubSpot/Zalo Personal deferred) | PASS | PASS | PASS | PASS | PASS (fixture) | PARTIAL | PARTIAL | PENDING | NO | Migration `069` active; 3 credential families stored in `owner-demo-education-telesales` (`owner-live-commercial` clean/empty). All jobs report `completeness: UNKNOWN`; provider denominator parity & token freshness unverified. HubSpot & Zalo Personal deferred; outbound writes prohibited. |
| **Wave 2 — Finance / AR (`W2`)** | PASS | GATED | GATED | GATED | GATED | GATED | GATED | GATED | NO | Bounded design package only; gated by **`OD-07-W2`**. |
| **Wave 3 — Fulfillment & Customer Success (`W3`)** | PASS | GATED | GATED | GATED | GATED | GATED | GATED | GATED | NO | Bounded design package only; gated by **`OD-08`**. |

### 1.3 Three Golden Journeys (C2)

| Golden Journey | End-to-End Verdict | Verified Segments | Blocking Gaps Before M6 Owner Acceptance |
|---|---|---|---|
| **Golden A — Marketing to Revenue** (`Meta/TikTok Ad → Lead → Customer → Quote → Paid Order → Recognized Revenue`) | **PARTIAL** | Real Ads rows (`2,037`) aggregated accurately on PG clone; synthetic Quote → Order → PG payment corroboration proven in W1. | No joined single-chain trace from a real ad observation through Lead/Customer to a paid order and recognized revenue; live data sits in demo-labelled workspace; `UNKNOWN` provider completeness. |
| **Golden B — Conversation to Customer Care** (`Pancake Inbox → Lead/Customer 360 → Handoff → Sales Action → Customer Success`) | **PARTIAL** | Live Pancake `620` receipts / `60` conversations readable on PG; synthetic Lead handoff, follow-up & Customer 360 proven separately. | No verified real-data conversation-to-customer-to-handoff chain; `462` receipt-linked Leads need identity audit; downstream Customer Success (`W3`) is gated by `OD-08`. |
| **Golden C — Human + AI + Automation Loop** (`Signal → AI Proposal / NL Rule → Human Approval → Canonical WorkItem / Receipt → Measured Outcome`) | **PARTIAL** | Deterministic AI drafts, durable Agent runs, dry-run/kill-switch, and canonical WorkItems verified individually on synthetic PG. | No single joined UI + worker trace covering authored rule/proposal → human approval → stale-permission check → idempotent execution receipt → measured commercial outcome; AI conflict abstention still below 95% on fresh holdout (`v6`). |

---

## 2. Operational SLO Proposal (Grounded Strictly in Measured A3 Benchmarks)

> **CRITICAL DISCLAIMER — NO UNSUPPORTED SLA CLAIMS:** All latency and RTO measurements below were captured on a **single-client local loopback PostgreSQL 16.15 disposable clone** (`ns-unified-qa-pg`, `127.0.0.1:55501`, `bench_a3_20261217`) containing the actual cloned operational dataset (`2,037` Ads rows, `620` Pancake receipts, `468` Leads, `6` real + `100` seeded synthetic Customers). They establish a **verified local baseline** — **NOT** a production multi-tenant SLA, concurrent load guarantee, or WAN/TLS end-to-end browser SLA.

### 2.1 Measured A3 Nonfunctional Baseline (20 Warm Iterations + Cold First Call)

| Query / Operation (Compiled Production Store) | Dataset Scope | Cold 1st (`ms`) | **p50 (`ms`)** | **p95 (`ms`)** | Max (`ms`) | `EXPLAIN (ANALYZE, BUFFERS)` Plan & Index Verification | Proposed Local/Pilot DB-Layer SLO Target (p95) |
|---|---|---:|---:|---:|---:|---|---|
| `PgAdsReportingStore.summarize()` | All `2,037` real Ads rows (`3` buckets, `79` daily, `7` accounts, `truncated: false`) | `41.80` | **`35.73`** | **`43.65`** | `49.29` | `38.32 ms` exec, `209` shared hits, `0` disk reads. Single-table Seq Scan on `ads_reporting_observation` (expected when reading 100% of workspace rows). *Watch item:* `LATERAL` on `ads_reporting_metric_revision` loops per row (0 rows today; ensure `(observation_id, revision DESC)` index stays used as revisions grow). | `≤ 250 ms` (up to `10k` rows) |
| `PgAdsReportingStore.listPage(limit=50)` (Page 1) | `50` rows returned (`hasNextCursor: true`) | `11.02` | **`9.94`** | **`16.01`** | `20.92` | Fast top-N page read on 2k rows. | `≤ 100 ms` |
| `PgAdsReportingStore.listPage(limit=50, after)` (Page 2 Keyset) | `50` rows returned via keyset cursor | `11.40` | **`11.86`** | **`15.72`** | `15.80` | `4.81 ms` exec, `203` shared hits, `0` disk reads. Cursor uses **`Index Scan` on `ads_reporting_observation_pkey`** (`3` blocks). *Watch item:* outer sort scans `1,987` rows because `ads_reporting_observation_scope` indexes `(workspace_id, provider, period_start, period_end)` rather than `(workspace_id, period_start DESC, observed_at DESC, id DESC)` — add covering keyset index before `> 50k` Ads rows. | `≤ 100 ms` |
| `PgSourceIntegrationStore.conversationPage(limit=50)` | `50` real Pancake conversations (`hasNextCursor: true`) | `140.73` | **`135.92`** | **`183.84`** | `188.69` | *Architectural watch item:* performs a per-conversation `associatedLeads` query loop (`50` extra DB round-trips per page of `50`). Acceptable at local single-user pilot (`~184 ms` p95), **must be batched into a single set-based query before multi-user pilot concurrency**. | `≤ 350 ms` (local single-user); `≤ 150 ms` after N+1 batching |
| `PgPilotStore.leads(limit=50)` | `50` Leads from `468` in workspace (`hasNextCursor: true`) | `98.55` | **`53.45`** | **`65.08`** | `71.26` | *Architectural watch item:* fetches 50 IDs then fans out `Promise.all(ids.map(load))` (`50` concurrent `load()` calls). Fast locally (`~65 ms` p95), **must be watched under PG pool contention (`PG_POOL_MAX=10`) with concurrent users**. | `≤ 250 ms` (local single-user) |
| `PgNativeCrmStore.listCustomers(limit=50)` | Real state (`6` rows) / Seeded (`100` rows, `50` returned) | `6.70` / `3.81` | **`3.69`** / **`2.66`** | **`4.58`** / **`4.07`** | `6.17` / `4.73` | Uses `idx_crm_customer_workspace (workspace_id, created_at DESC)` + batched `ANY($2::uuid[])` contact-point & lead-link fetches (zero N+1). | `≤ 75 ms` |
| `PgCopilotThreadStore` full 7-step lifecycle | `begin` + `create(T1)` + `append(T2)` + `list` + `load` + `archive` + `delete` | `16.84` | **`9.90`** | **`20.31`** | `23.05` | Single-op p50/p95: `begin` `0.76/2.26 ms`, `createT1` `2.57/6.03 ms`, `appendT2` `2.42/6.11 ms`, `list` `0.97/1.88 ms`, `load` `0.96/2.10 ms`, `archive` `0.95/2.36 ms`, `delete` `0.85/2.01 ms`. At `500` rows, `EXPLAIN` confirms **`Bitmap Index Scan` on `copilot_thread_history_owner_recent`** (`0.35 ms` exec, `10` shared hits, `0` disk reads — zero pathological seq-scan). | `≤ 50 ms` per CRUD op; `≤ 100 ms` full lifecycle |

### 2.2 Measured Operational Recovery Targets (Backup & Restore RTO/RPO)

| Recovery Metric | Measured Rehearsal Value (`4.34 MiB` dump) | Proposed Local / Controlled Pilot SLO Target | Unmeasured Production Gap |
|---|---|---|---|
| Read-Only Logical Backup (`pg_dump -Fc`) | `714.77 ms` (`4,551,680` bytes) | `≤ 60 s` (automated nightly + pre-change) | Encrypted off-host backup retention & WAL PITR not configured |
| DB Restore + Migration `070` (`pg_restore` + `Migrator.up`) | **`2.44 s`** (`3.16 s` with `ANALYZE`) | **`≤ 5 min`** (DB + API restart) for local/pilot | Paired PostgreSQL + Keycloak + keyring restore in one ISO-CLONE run still pending |
| Lossless Copilot History Export (`copilot_thread_history`) | `3.96 ms` (`3` rows, `losslessHashMatch: true`) | `100%` lossless checksum verification before any schema downgrade | Scale test at `> 100k` threads not yet measured |
| Pre-Cutover Planned RPO | `0` transactions (with clean API stop) | `0` for planned cutovers | Continuous WAL archiving (PITR RPO `≤ 5 min`) required before Public Production |

### 2.3 Explicit Unmeasured Performance Gaps (Required Before Pilot Expansion / Production)

1. **Concurrent multi-user load testing** (e.g., 20–50 concurrent Sales/Manager sessions against `PG_POOL_MAX=10`, especially `conversationPage` N+1 and `leads` 50x `load()` fan-out).
2. **Simultaneous background sync + AI inference + interactive browsing** resource contention.
3. **Full HTTP + OIDC + React rendering `p50`/`p95`** under realistic network latency (current timings are DB/store-layer loopback only).
4. **High-volume scale tests** (`> 50k` Ads observations, `> 50k` Pancake receipts, `> 10k` Leads, `> 10k` Copilot threads).

---

## 3. Supportability & Cost-to-Serve Foundation (§9)

### 3.1 Supportability & Operator Diagnostics Readiness

To avoid misguiding operators or triggering unnecessary credential reconnects, support tooling must separate five distinct truth states (already modeled in canonical contracts, still needing unified operator diagnostics):
1. **Parent Authorization Health** (valid OAuth/token custody vs revoked/expired parent).
2. **Resource Binding State** (discovered vs queryable vs actively bound — e.g., Pancake `29` discovered, `3` queryable/bound, `26` unavailable, `1` revoked).
3. **Sync Job Execution State** (`completed`, `retryScheduledDue`, `pausedForReauth`, `failed`).
4. **Coverage / Completeness Truth** (`UNKNOWN` completeness is surfaced honestly — a completed job with `0` persisted rows does **not** prove zero upstream spend/messages).
5. **Product Projection Health** (PostgreSQL CTE summary & cursor paging parity — now fixed in `af27554`/`03c5a75` for Ads).

**Current Support Gaps:**
- Operator runbook for safely reconciling `retryScheduledDue` sync jobs and sanitizing `WORKFLOW_AUTOMATION_WORKER_WORKSPACES` is newly defined in `OD-02C`, but no automated preflight CLI check currently enforces it.
- `OD-03` duplicate WorkItem inventory (`1,252` open WorkItems in General acceptance workspace) remains dry-run only; support cannot yet execute governed remediation without `OD-03` apply approval.
- UI vocabulary still contains raw technical identifiers on Knowledge/Workforce screens and layout clipping at laptop width (visual audit finding).

### 3.2 Unit Economics & Cost-to-Serve Foundation (Honest Unknowns)

| Cost Driver | Observed Measurement Today | Status / Prerequisite Before Commercial Pricing |
|---|---|---|
| **Local Host Compute & Storage** | Single Windows host: `12` logical CPUs, `16,492,480 KiB` RAM (`~1.70 GiB` free observed `2026-12-16T08:23Z`), `35.45 GB` free on `C:`, `23.72 GB` free on `D:`, PG dump `4.34 MiB` for `~3.2k` commercial rows. | Host RAM headroom is tight (`~10.8%` free). Dedicated pilot host/container resource reservations and monthly storage growth curves (MB per 10k receipts/observations/threads) are unmeasured. |
| **External LLM / Inference Spend** | **USD 0.00** spent during GR03 (external model DISABLED). Only historical datapoint: `OD-06` fabricated-data benchmark (`gpt-4o-mini`, `17` attempts / `16` successes, app-estimated **USD 0.004086**). Local configured guardrails (`50,000` micro-USD/req, `5,000,000` micro-USD/day, concurrency `4`) are policy caps only, not observed real-data economics. | Requires bounded `OD-06` benchmark + real budget-ledger settlement reconciliation against provider billing invoices to establish **cost per completed commercial task**. |
| **Human Review & Support Time** | Unmeasured. Synthetic scripted browser run (`W1`, `61.29 s`) reflects automation waits, not human productivity. | Requires named `OD-10` dual-kit pilot baseline vs post-pilot telemetry: handoff acceptance time, follow-up closure rate, draft edit/correction rate, and support tickets per active seat. |
| **Billing, Metering & Packaging** | Not implemented / not tested. | Tenant metering, plan entitlements, and invoice/revenue recognition are out of current local scope. |

---

## 4. Release-Readiness Scorecard by Scope

| Target Release Scope | Verdict | Governing Authority / OD | Exact Qualification Evidence & Blocking Conditions |
|---|---|---|---|
| **1. Engineering Qualification (Source & CI)** | **PASS (`af27554`) / PENDING CI (`03c5a75`)** | Engineering QA | `af27554`: Hosted CI run `49859095515` **4/4 SUCCESS**, `pdx-final-af27554` **7/7 PASS** (`workingTreeDirty=false`, `0` console errors, a11y checks PASS), op-clone `069 → 070` rehearsal PASS. `03c5a75`: local PG 16 **21/21 Vitest + 13/13 restore-rehearsal (0 skips)** + full A3 benchmark & lossless rollback PASS, but **requires 4/4 Hosted CI run** before promotion eligibility. |
| **2. Controlled Local Promotion (Loopback `:3000`)** | **HOLD — READY FOR OWNER DECISION (`OD-02C`)** | **Owner (`OD-02C`)** | Technically qualified for `af27554` (or `03c5a75` once Hosted CI 4/4 passes) **strictly under OD-02C boundaries**: worker **OFF**, `WORKFLOW_AUTOMATION_WORKER_ENABLED=false`, `MODEL_PROVIDER_MODE=disabled`, zero external writes, pre-cutover read-only `pg_dump` verified, lossless rollback protocol enforced. Resolves `GR03-ADS-01` (2,037-row full CTE) and durable Copilot reload (`070`). |
| **3. Bounded `OD-06` Hosted Model Benchmark** | **HOLD — READY FOR OWNER AUTHORIZATION** | **Owner (`OD-06`)** | Strictly fabricated data only, zero real PII, read-only, hard budget cap & concurrency fence verified in `HttpModelProvider`. Needed to measure actual model-backed task quality and real token economics. |
| **4. Live Read-Only Operational Reconciliation** | **HOLD — AWAITING WORKSPACE PLACEMENT DECISION** | **Owner (Workspace Scope)** | `owner-demo-education-telesales` holds all live Meta/TikTok/Pancake data while `owner-live-commercial` is empty. Owner must decide clean adoption in `owner-live-commercial` vs governed reclassification before any data move or provider-denominator reconciliation. |
| **5. Limited Controlled Pilot (`OD-10` Dual-Kit Cohort)** | **HOLD (GATED)** | **Owner (`OD-10`) + QA** | Blocked by: (a) Owner workspace placement decision, (b) AI equal-authority conflict abstention closure & fresh locked holdout `≥ 95%` pass (`holdout-v6` failed at `91.1%` abstention on `af27554`; `03c5a75` `94.4%` is exposed regression), (c) multi-workspace browser sign-in replay (`GR03-IAM-01`), (d) joined Golden A/B/C traces, (e) batching `conversationPage` N+1 query, and (f) named cohort, retention, SLA & baseline measurement dates. |
| **6. Protected `main` Branch Merge** | **HOLD (GATED)** | **Owner (`OD-02B`)** | GitHub `protected=false` flag does **not** override Owner's `OD-02B` HOLD. Requires explicit Owner `OD-02B` ratification and 4/4 Hosted CI green on the exact final candidate SHA. |
| **7. Public Production Release** | **NO-GO** | **Owner (`OD-09`) + Full Release Gates** | **Hard Blockers:** zero concurrent load/soak SLA evidence; unverified paired PG + Keycloak + keyring ISO-CLONE recovery & WAL PITR; unresolved `OD-03`/`GR02-H-04` integrity closure; unverified model-backed quality & unit economics; Golden A/B/C incomplete; `W2` Finance/AR (`OD-07-W2`) & `W3` Fulfillment/CS (`OD-08`) gated; no penetration / cross-tenant adversarial audit; no billing/metering or multi-tenant production operations. |

## 17 December 2026 | Controlled local decision

**HOLD.** The frozen product is `d4f2b2f3e1b81c7b5730ed84d484fa8cbc319d39`. [CI 49980220172](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49980220172) passed all four jobs, including PostgreSQL, browser operator workflow and backup/restore. The local app continues to serve `0d569fa48481953ce134e389aacb0a96907ac968` on port 3000 with schema 069. Keep the worker stopped. Its configured workspace list includes four workspaces.

Independent offline v9 failed with 141/200 strict, 62/98 useful and grounded, 62/76 correct abstentions, 9/200 prohibited echoes and 0/24 successful within-conversation follow-ups. Observed unauthorized disclosures and actions were both 0/200. Exposed v8 replay reached 210/210. The 20-case OD-06 loopback had four full-response echoes in each arm. No external model calls were made. All sources and results have their own execution identities in [the evidence manifest](evidence-manifest.json).

Inbox batching and the composed Ads journey have passed the scoped checks in the remediation register. Earlier matrix rows retain their historical observations. Real cohort adoption, end-user latency and joined Golden Journey receipts remain open.
