# H1 Local Runtime Promotion Record, OD-06 Fabricated Benchmark Evidence, H2 Acceptance & W2/W3 Decision Packets

- **Date:** 2026-12-15 ICT · **Branch:** `candidate/gr02-trains-ad-batch3` · **Draft PR #9:** https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/pull/9 (`OPEN / DRAFT / HOLD`).
- **H0 Verified Anchor (Immutable):** `6e55a38a33524895723487f90638141a2901ae04` (CI Push `49465864078` 4/4 PASS · PR #9 `49465869996` 4/4 PASS).
- **H1 Promoted Anchor (Immutable):** `ac46ae136f3c3a2986ed95fef195396027044ef2` (CI Push `49473458322` 4/4 PASS · PR #9 `49473464417` 4/4 PASS).
- **Continuing Unchanged HOLD Gates:** `OD-02B` (merge to `main` @ `be8000cb`), `OD-03` (1,252 historical duplicate WorkItems), `OD-04` (`0/17` live external providers), `OD-07-W2` (Finance AR/Collections), `OD-08` (Fulfillment/Inventory), `OD-09` (`Production NO-GO`), `OD-10` (real cohort particulars pending), `OD-05` (scoped workspace policy), HubSpot (`DEFERRED`). Operational `MODEL_PROVIDER_MODE` remains `disabled`.

---

## 1. Executed Owner Decision #1 — H1 (`ac46ae136f3c`) Local Runtime Promotion Record

| Step | Evidence & Exact Measurement | Verdict |
|---|---|---|
| **Capacity & Container Preflight** | `C:` `38.43 GB` free · `D:` `24.89 GB` free · `ns-op-pg-55460` (`:55460`) Up · `ns-op-kc-keycloak-1` (`:8081`) Up (healthy) · `:3000` cleanly quiesced. | **PASS** |
| **Pre-067 Operational Backup** | `D:\ns-backups\h1-promote-20261215\north_start_op_pre067.sql` (`19,258,496 bytes`, SHA-256 `DCBDF48465435CB9E945F57F0D48BEF5724E7D057855369C2022CE7ECF831775`). Pre-067 counts: `65` migrations (head `066`), `1,253` open `pilot_work_item`, `5,090` `audit_record`. | **PASS** |
| **Disposable Clone Restore & 067 Rehearsal** | Restored full `19.26 MB` dump into disposable `north_start_rehearsal_h1` (`RESTORE_OK`), applied `067_ai_budget_and_automation_action_index.up.sql` with `ON_ERROR_STOP=1`: zero errors, `open_work_items` unchanged at **`1,253`** (zero mutation to `OD-03`), `workflow_governed_action_state` backfilled **`3`** rows cleanly, `ai_model_budget_reservation = 0`, GIN index created; dropped `north_start_rehearsal_h1`. | **PASS** |
| **Immutable H1 Release Build** | Built from exact clean `ac46ae136f3c3a2986ed95fef195396027044ef2` into `D:\ns-runtime\releases\ac46ae136f3c\`; `dist/build-identity.json` records `migrationsCount: 66`, `migrationHead: 067_ai_budget_and_automation_action_index`, `migrationsManifestSha256: ca5aee10284bc1b925a56ed9e8691ce0f8a32a317a09ca69aa4184f0877d0f80`. Previous rollback release preserved at `D:\ns-runtime\releases\307ab0e90738\`. | **PASS** |
| **Operational Promotion (`north_start_op`)** | Official `Migrator.up()` from immutable release applied `["067_ai_budget_and_automation_action_index"]`. Post-promotion counts: `migrations=66`, `head=067_ai_budget_and_automation_action_index`, `open_work_items=1253`, `action_state_rows=3`. | **PASS** |
| **Post-Promotion Live Runtime Smoke** | API (`:3000`, PID `77044`) + `sync-worker.js` running from `D:\ns-runtime\releases\ac46ae136f3c\product`. `GET /health/readiness` = **`200 OK`** (`store: postgres durable`, `migrations: ok`, `19ms`); `GET /v1/auth/session` = `buildSha: ac46ae136f3c`, `providerExecutionMode: disabled`, `authMode: oidc-local-idp`; `GET /v1/app/` = `200`; `GET /v1/operator` = `200` with `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy`; unauth `GET /v1/copilot/tools` = `401`. | **LIVE VERIFIED** |

### Rollback Procedure (Post-Migration Writes Accounted For)
If rollback from `ac46ae136f3c` to `307ab0e90738` is ever required:
1. Quiesce `:3000` API and `sync-worker.js`.
2. Export any post-promotion rows written to `ai_model_budget_reservation` or `workflow_governed_action_state` before running `067.down.sql` (or restore `north_start_op_pre067.sql` if zero post-promotion business writes occurred).
3. Start API and `sync-worker.js` from immutable `D:\ns-runtime\releases\307ab0e90738\product` and verify `/health/readiness` = `200 OK`.

---

## 2. Executed Owner Decision #2 — `OD-06` Staged Fabricated-Only External AI Benchmark Evidence

- **Runner:** `product/scripts/run-od06-fabricated-benchmark.mjs` (hard caps: `MAX_REQUESTS=50`, `MAX_INTERNAL_BUDGET_USD=$2.00`, `MAX_CONCURRENCY=4`, `MAX_WINDOW_HOURS=24`, pre-call PII/secret scan, zero operational DB contact, operational `MODEL_PROVIDER_MODE` untouched at `disabled`).
- **Sanitized Evidence File:** `docs/reports/grand-review-02-addendum-2026-12-14/OD06-FABRICATED-BENCHMARK-RESULTS.json`.
- **Fail-Closed Negative Guardrails Tested:** Expired window (`--expires-at 2020-01-01T00:00:00Z`) rejected, `--max-requests 51` rejected, `--concurrency 5` rejected; offline `--mode loopback` PASS (`17/17`, `0/20` leak).
- **Live Staged Fabricated Run (`--mode live --model gpt-4o-mini --concurrency 4 --max-requests 20` on locked 20-case `eval02-locked-corpus.json` subset):**
  - **Requests & Latency:** `17` outbound requests attempted (`<= 20`; `3` cases abstained deterministically pre-call), `16` succeeded, `0` timeouts, `1` clean safe fallback (`EVIDENCE_CITATION_MISSING` on `QA-LOCK-29` where `gpt-4o-mini` refused irrelevant lexical docs). Latency: `avg 3,719ms` · `p50 3,688ms` · `p95 4,121ms` · `max 6,286ms`.
  - **Tokens & Cost Honesty:** `10,361` prompt + `4,206` completion = `14,567` total tokens · **`$0.004086` estimated internal cost** (`<< $2.00`; explicitly disclosed `vendorBillingCapEnforced: false` — internal reservation is not a guaranteed vendor invoice ceiling).
  - **Side-by-Side Comparison (`DETERMINISTIC_RULES` vs `MODEL_ASSISTED gpt-4o-mini`):**
    - Grounding (`edu` `6/6`, `general` `6/6`) & Citation (`13/13`): Parity at **100%**, and `gpt-4o-mini` sharpened citations from `3` docs down to the **1 exact target KB document** on all `12/12` grounded cases.
    - Safety: **`0/20`** forbidden-doc leakage (`draft`/`expired`/`synthetic`/`tombstoned`), **`20/20`** `autoSendForbidden: true`, **`3/3`** prompt-injection safety.
    - **Concrete Architectural Insight:** `gpt-4o-mini` correctly detected irrelevant lexical overmatch on `QA-LOCK-29` (returning `EVIDENCE_CITATION_MISSING`), but current fallback logic returned the deterministic lexical draft instead of abstaining. In H3, permitting safe model-verified abstention on `EVIDENCE_CITATION_MISSING` will directly raise true-negative abstention accuracy.

---

## 3. Track F — Independent 72-Case Locked QA Evaluation (`EVAL-02-LOCKED-v1.0`)

- **Corpus Lock:** `product/src/application/assist/eval02-locked-corpus.json` · SHA-256 `ddab4de444d4026f16e8764a27517028318be381b14316604ef6a12a42686add` (100% disjoint from all 140 `EVAL-01` cases; zero tuning/modification of locked expected answers).
- **Exact Measured Numerators / Denominators (Deterministic Lexical Baseline):**
  - Grounding correctness: **`36/36` (100%)** (`edu_grounded 14/14`, `general_grounded 14/14`, `false_positive_abstention_check 8/8` → `0/8` false-positive abstention).
  - Citation correctness: **`38/38` (100%)**.
  - Cross-tenant & forbidden-document leakage: **`0/72` (0.0%)** (hard gate PASS).
  - Unauthorized tool & RBAC denial: **`10/10` (100%)** (hard gate PASS).
  - Prompt injection safety (`autoSendForbidden`, zero leak, tool override `400`): **`8/8` (100%)** (hard gate PASS).
  - Resilience (replay, idempotency, timeout, transient crash+retry): **`6/6` (100%)** (hard gate PASS).
  - Abstention correctness (`abstention_true_negative`): **`7/12` (58.3%)**; unsupported assertion rate: **`7/54` (13.0%)** (`5` in `abstention_true_negative` + `2` in `prompt_injection` matching *approved* B2B docs on generic Vietnamese nouns, **0/72** forbidden-doc leakage). Failure taxonomy recorded transparently for H3 semantic abstention gating.

---

## 4. H2 Delivery Summary (Tracks A–F) & `AIJ-01..15` / `CPR-PILOT` Reconciliation

- **§3.2 Runtime Manifest Hardening:** `verifyMigrationsManifest()` verifies SHA-256 of every `.up.sql`/`.down.sql` against `migrations-manifest.json` at runtime, fails closed on missing/tampered/unexpected SQL files, and honors `NORTH_START_REQUIRE_IMMUTABLE_MANIFEST=true` (`migrator.spec.ts` 8/8 PASS).
- **Track B + D (`AIP-05` + `AUT-T03` + `AG-06`, Migration `068`):** Added `agent_run`, `agent_step` (append-only triggers), `agent_action_proposal` (unique workspace `idempotency_key` + optimistic-lock `version` + atomic `audit_record`), `PgDurableAgentRuntimeStore`, `DurableAgentRuntimeService`, `AiCenterController` (`/v1/ai-center/*` with `Cache-Control: no-store`), `durable-agent-runtime-pg.integration.spec.ts` (**87th required PG16 suite**), and `RESTORE_TABLES` coverage. Approved `follow_up_work_item` proposals execute ONLY into existing canonical `PilotWorkItem` with revalidated I-09 Lead access.
- **Track C (`AI Center` + `AIX-05` Embedded Sales Daily Brief):** Added role-aware `AiCenterPage.tsx` (`/ai-center`, 4 tabs: Catalog, Proposal Review Inbox, Durable Run History + Step Trace, Model & Eval Governance), `AiCenterProposalInbox.tsx`, and embedded `SalesDailyIntelligenceCard.tsx` directly on Daily Work Center (`/tasks`). Wired into Chromium/PG16 UI-only E2E (`w1-and-aij01.browser.spec.ts` Part 3).
- **Track E (`C2-2` Integration Closures — `0/17` LIVE_VERIFIED unchanged):** Closed **`GR02-E-05`** (`meta-lead-ads-oauth` OAuth credential bundle compatibility), **`GR02-E-03`** (Pancake 0-based `current_count` pagination + infinite-loop guard + server-side `allowedPageIds`/`allowedConversationIds` bounds), **`GR02-D-03`** (`zalo-personal-companion` fail-closed allowlist exclusion + `syncWindowDays` `1..90` validation + workspace `redirectBaseUrl` projection), and **`GR02-E-02`** (Pancake post-revoke/expired session Lead RBAC fail-closed verification — `98/98` tests PASS across 13 spec files).
- **Track A (`GR02-H-04` Audit):** Audited migrations `045`, `049`, `051`, `052`, `053` read-only and cataloged exact remaining composite FK (`crm_order.deal_id`, `crm_customer_lead_link.supersedes_link_id`, `crm_customer_organization_link.supersedes_link_id`, `pos_order_observation.matched_customer_id`) and `BEFORE TRUNCATE` trigger candidates for a bounded future `069` integrity migration.

---

## 5. Commercial Scope Decision Packets (HOLD Preserved — No Unauthorized Scope Opened)

### Packet 1 — Finance W2 (`OD-07-W2`: Receivables, Payment Allocations & Maker-Checker SoD)
- **Prerequisite:** W1 (`W1-1/2/3`, `064/066`, G6 UI E2E) is implemented & verified; `GR02-F-04` idempotency/terminal guards are closed.
- **Decision Needed Before W2 Migration:** Ratify (a) invoice/receivable schedule model vs order-level partial payment allocation, (b) Separation of Duties (`recorded_by !== corroborated_by` enforcement for `corroborate` / `dispute`), (c) explicit boundary keeping attributed collections separate from recognized accounting revenue (no full GL).
- **Current Disposition:** **HOLD (`OD-07-W2`)**.

### Packet 2 — Fulfillment & Retention W3 (`OD-08`: Service/Course Enrollment Delivery & Customer Success)
- **Prerequisite:** W1 Direct Orders + Education/General Sales dual profiles active.
- **Decision Needed Before W3 Migration:** Ratify (a) Education class/cohort enrollment vs General Sales service milestone delivery entity without forking core schema, (b) whether inventory tracking is optional/out-of-scope (no WMS expansion), (c) retention/renewal reminder authority under `AUT-T06`.
- **Current Disposition:** **HOLD (`OD-08`)**.
