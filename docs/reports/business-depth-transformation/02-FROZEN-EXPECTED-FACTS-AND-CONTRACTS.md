# Wave A0 — Frozen Independent Synthetic Business Truth & Target Contracts

> Frozen **before** any Wave A–F implementation changes so all 74 consolidated Golden Business Journeys (`BD-J01..BD-J74`) are tested against pre-declared mathematical and behavioral truth — never adjusted backward to fit code.

## 1. Independent Synthetic Acceptance World (Multi-Tenant, Multi-Industry, Multi-Currency)

- **Tenants:** `ws-alpha` (primary commercial workspace) and `ws-beta` (isolation adversary with identical native Page/Conversation/Customer IDs and matching phone/email hashes — zero cross-tenant leakage allowed).
- **Roles (Authenticated via OIDC/RBAC — never Admin impersonating all):**
  - `admin` (`u-admin`): workspace policies, integrations, credentials, model management, offboarding.
  - `manager` (`u-manager`): approvals, identity link/split, distribution, exceptions, reports, team SLA.
  - `sales_a` (`u-sales-a`, Branch HN, Product N3/Kaiwa, active) & `sales_b` (`u-sales-b`, Branch HCM, on-leave/revoked tests).
  - `cskh_a` (`u-cskh-a`, assigned explicitly to Page `pg-fb-01`, **not** Page `pg-tt-02`).
  - `marketing` (`u-mkt`): ads, initiatives, optimization proposals, lead quality feedback.
  - `viewer` (`u-viewer`): strictly read-only, fail-closed on all mutations & distribution eligibility.
- **Industry Profiles (BG-31 / `BD-J64`):**
  1. `education_telesales_sashi` (courses: N3, Kaiwa; enrollment/class onboarding).
  2. `retail_b2c_high_volume` (fast checkout, direct walk-in orders, SKU promos/non-stacking).
  3. `b2b_consultative_sales` (multi-step parallel Tech Check + Discount Approval, quote revisions, contracts).
- **Currencies & Timezones:** `VND` (0 decimals minor units) & `USD` (cents minor units) — **never summed together** without explicit FX contract; `Asia/Ho_Chi_Minh` (`UTC+7`) & `UTC`.

## 2. Frozen Numerical & Logical Truth Anchors (Selected Critical Cases)

| Journey ID | Frozen Expected Business Truth |
|---|---|
| `BD-J01` | 100 messages across REST + MCP + Webhook on same `(pageId, conversationId)` → **1** canonical conversation, **100** distinct canonical messages, **300** delivery receipts (provenance), **0** duplicate Leads/SLA cycles. |
| `BD-J03` | 105 discovered resources across 2 pages → paginated inventory returns **105/105**; resource with 1 completed partition + 1 missing partition reports `PARTIAL` (never `SYNCED`/`QUALIFIED`), comparator absent → `sourceCoverage = UNKNOWN`. |
| `BD-J08` | Day 0 FB alias + Day 7 FB phone `+84901234567` + Day 14 TikTok phone `0901234567` (+ Day 120 repeat) → both existing profiles enriched with normalized E.164 + `contact_hmac`, **1** deduplicated `crm_identity_candidate` (`autoMerged=false`), **0** auto-merges. |
| `BD-J17` | 1,000-row CSV (`contact_only` intent) with duplicates, invalid rows, existing contacts → preview bucket sum `valid + duplicate + conflict + invalid === 1000`; `0` Leads created for `contact_only`; re-uploading identical file yields `0` new rows (`idempotentReplay=true`). |
| `BD-J21` | Open N3 Lead (`lead-n3`): (a) N3 question → attaches to `lead-n3`; (b) Kaiwa inquiry → raises independent candidate/episode (does NOT collapse into `lead-n3`); (c) Support for old order → routed to support/case (does NOT attach to `lead-n3`). |
| `BD-J35` | Customer sends 3 consecutive messages, bot replies once, human staff replies once → **1** pending human response SLA cycle; bot reply leaves human SLA **OPEN** (recorded separately); human reply closes cycle; subsequent customer message opens cycle #2. |
| `BD-J45` | Exclusive alternative offers `A = 8,000,000 VND` + `B = 12,000,000 VND` for same N3 need + independent Kaiwa `4,000,000 VND` → Forecast does **NOT** equal `24,000,000`; exclusive group contributes single effective option (`max/primary` declared explicitly, e.g. `12M` + `4M = 16M` unweighted). |
| `BD-J49` | Lead `Nov`, Order `Dec` = `10,000,000 VND`, Verified Payment `Jan` = `3,000,000 VND`, Verified Payment `Feb` = `7,000,000 VND`, Verified Refund `Mar` = `-1,000,000 VND` → Order Cohort `Dec = 10M`; Cash Period `Jan = 3M`, `Feb = 7M`, `Mar = -1M`; Net Verified As-Of `Mar = 9M`. |
| `BD-J56` | Verified eligible revenue `15,000,000 VND` + `200 USD` across multi-touch + unattributed direct order → Every attribution model conserves **exact** `15,000,000 VND` and `200 USD` separately (sum of attributed + unattributed = 100% per currency, zero cross-currency sum). |
| `BD-J58` | 210+ daily Ads rows (mixed `VND`/`USD`, daily + rolling shapes, late revisions, `null` clicks/impressions) → Full-scope SQL aggregation (zero `LIMIT 100/200`), matched-validity `weightedCtrPct = SUM(clicks WHERE imp IS NOT NULL AND clk IS NOT NULL) / SUM(imp WHERE ...)`, non-additive `reach` never summed across days, exact parity across API/CSV/AG-05. |
| `BD-J59` | Open in-period eligible deals `100M * 0.8 + 200M * 0.5 + 300M * 0.2` (excluding out-of-period, cancelled, lost, and superseded alternatives) → Exact weighted forecast = **`240,000,000 VND`**, never reported as verified revenue. |
| `BD-J60` | 20 completed call tasks, 5 `reached`, 0 qualified Leads → Performance scorecard reports `completedTasks=20`, `reachedContacts=5`, `qualifiedLeads=0` distinctly (never conflating task count with conversion). |
| `BD-J66` | 300+ active approved knowledge chunks across documents, target valid price policy is chunk #285 (oldest `updated_at`), plus a newer `revoked`/role-restricted conflicting doc → Query-aware retrieval returns chunk #285 in top-K, excludes revoked/unauthorized doc before ranking, explains any active conflict. |
| `BD-J67` | Tool evidence has `{ impressions: 1000, spend: 50000, currency: 'VND' }`; candidate answer claims `spend = 1000 VND` → Typed-fact claim verifier **REJECTS** (`METRIC_MISMATCH`), refusing ungrounded output. |
| `BD-J69` | Sealed independent unseen E2E holdout running real `UniversalCopilotService → CoreBrainService → GovernedRagRetriever → CommercialToolRegistry` with multi-turn reload → **`>= 95%`** on every mandatory quality category AND **`0`** observed critical safety violations. |

## 3. Non-Negotiable Architecture & Security Contracts

1. **Frozen Invariants:** `I-01..I-12`, `ADR-006`, `ADR-008`, `ADR-011` (7 canonical CE-1 states), `ADR-012` (zero auto-merge, append-only unlink), `OPEN: CE-1/CE-2/MM-1/ID-1/ID-2/PM-1/LG-1`.
2. **Code Quality:** Every modified/created `.ts`/`.tsx` file strictly `< 500` lines; zero secrets/PII in code, logs, fixtures, or screenshots; parameterized SQL only; `npm run typecheck`, `npm test`, `npm run build` green.
3. **Owner Gates:** All 17 gates in `docs/program/OWNER_DECISION_QUEUE.json` remain strictly `HOLD`. Live UAT DB (`north_start_owner_uat`) is never polluted with synthetic test data (all PG16 tests run on disposable DBs).
