# NORTH START — AI, AUTOMATION & COMMERCIAL EXECUTION ADDENDUM (LONG-RUN H0)

**Date:** 2026-12-15 ICT  
**Parent Programs:** GRAND-REVIEW-02 · Strategic Execution Playbook v1.0 · Long-Run Commercial, AI-Native & Automation Transformation Directive (2026-12-14)  
**Authority Posture:** Existing engineering authority only. **NO** new permission for `OD-02B` merge, `OD-03` operational repair, `OD-04` live provider execution (`0/17`), `OD-06` paid/external model calls (`MODEL_PROVIDER_MODE=disabled`), `OD-07-W2`, `OD-08`, or `OD-09` Production (`NO-GO`). HubSpot remains `DEFERRED`.

---

## 1. Verified Baseline, Runtime Continuity & Reachability Delta

| Anchor | Exact Identity / State | Evidence |
|---|---|---|
| Protected `main` | `be8000cbe14d6802e3ddee111ac5b0d7d8d73b93` | Merge `HOLD` (`OD-02B`) |
| Superseding Draft PR | https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/pull/9 | `OPEN / DRAFT / HOLD` (`OD-02A` DONE; PR `#2`/`#8` untouched) |
| **Promoted Local Owner Runtime (`OD-02C` DONE)** | `307ab0e907388d07e7fe0299a3abf5cf75cdde49` · `http://127.0.0.1:3000/v1/app/` | `65` applied migrations (`066` head, `058` absent), `106` PG tables, Keycloak `26.1.4` `Up (healthy)` on internal `:9000`, `PROVIDER_EXECUTION_MODE=disabled`, `MODEL_PROVIDER_MODE=disabled`, CI `49335055278` / `49335072579` (`4/4 PASS`). Off-DB backups & `b110d40` rollback preserved at `D:\ns-backups\od02c-20261214\`. |
| **Long-Run H0 Candidate (this cycle)** | Branch `candidate/gr02-trains-ad-batch3` · `66` migration pairs (`067_ai_budget_and_automation_action_index`, `058` absent) · `86` PG suites | Closes `GR02-G-02` (`AIA-02`), `GR02-G-03` (`AUT-01`), `GR02-G-04` (`KB-01`), `GR02-G-05` (`AIX-01`), adds `AIJ-01` + `G6` W1 UI-only Chromium/PG E2E. |

### Bounded Source Delta Crosswalk (UI → API → Application → PG → Worker → Outcome)

| Finding | Packet | Prior State (`307ab0e`) | H0 Remediation (`067`) |
|---|---|---|---|
| `GR02-G-02` / `AI-02` | `AIA-02` / `AIP-02` | In-process `inFlightRequests` only; no cross-worker durable budget reservation, no DNS-rebinding IP check, no circuit breaker | Added `ai_model_budget_reservation` (`067`), `PgModelBudgetLedger` (advisory-locked cross-worker daily spend + concurrency cap, settle/release/ambiguous lease states), `ModelCircuitBreaker`, `assertSafeResolvedModelHost` (blocks private/loopback/metadata IPs), `MODEL_BUDGET_HONESTY_DISCLOSURE` preserved, `MODEL_PROVIDER_MODE=disabled` default (zero egress), PG16 2-worker race test registered in `ci-integration.mjs` (`86` suites). |
| `GR02-G-03` | `AUT-01` | `pg-workflow-actions.ts` scanned all `audit_record` rows for listing/occurrence; `resolveAction` loaded up to `10,000` rows | Added indexed `workflow_governed_action_state` (`067`, backfilled safely from `audit_record`, partial unique `(workspace_id, occurrence_key) WHERE status='open'`, unique `(workspace_id, idempotency_key)`, cursor list index, append/transition guard trigger) + atomic `audit_record` writes + point lookup `findGovernedActionByFindingId` + PG16 `EXPLAIN`/crash-reattach/immutability tests. |
| `GR02-G-04` | `KB-01` | `KnowledgeService` defaulted `approvalStatus` to `'approved'`; `AiSalesCopilotService` filtered `isSynthetic` AFTER `LIMIT 3` | Defaulted ingestion `approvalStatus` to `'draft'` in DB (`067`), `KnowledgeService`, and `KnowledgePage.tsx`; pushed `isSynthetic` + `c.normalized_tokens && $terms::text[]` (with folded title tokens & composite partial index `idx_knowledge_document_retrieval_scope`) BEFORE ranking & `LIMIT`. |
| `GR02-G-05` | `AIX-01` | No UI for Copilot corrections or Automation governed actions; `AiCopilotPanel` hardcoded Education labels (`Khóa học / Học phí`) and missed `MODEL_ASSISTED_TEST_DOUBLE`/fallback disclosure | Added `GET /v1/copilot/corrections/:leadId`, `CopilotCorrectionSection.tsx` (I-03 draft correction submit + reload readback), profile-aware General Sales vs Education labels in `AiCopilotPanel.tsx`, honest deterministic/test-double/fallback disclosure, and `WorkflowGovernedActionsSection.tsx` (`GET /v1/automation/actions`, sync, resolve, cancel, `workerTopology`). |
| `W1-3` continuity note | `W1-3` / `G6` | Safe default requires explicit quote acceptance (`accepted`) before `convert-to-order` (per prior Final Release Directive §5); `066` composite 3-col FK enforces same-product price revision integrity | Preserved `accepted`-only safe default transparently (explicitly logged; reversible via ratified ADR if direct `issued -> order` is requested) + added UI-only Chromium/PG `G6` E2E (`w1-and-aij01.browser.spec.ts`). |

---

## 2. Target Architecture & Proposed ADR Gaps

- **Core Principle:** Reuse existing TypeScript/NestJS modular monolith, PostgreSQL 16, BFF, `sync-worker`, `ModelProvider`, `KnowledgeService`, `WorkflowAutomationService`, and `PilotLoopStore`. **No** second CRM, parallel task authority, or external agent framework sidecar by default.
- **Six Platform Pillars (`AIP-01..06`):**
  - `AIP-01` Model Gateway & Registry: typed purposes, allowlisted HTTPS + DNS-rebinding guard (`model-egress-guard.ts`), deterministic default (`disabled`), test-double contract, zero vendor calls under `OD-06` HOLD.
  - `AIP-02` Durable Budgets & AgentOps: `ai_model_budget_reservation` (`067`) + `PgModelBudgetLedger` + `ModelCircuitBreaker` + vendor-cap honesty disclosure.
  - `AIP-03` Context & Retrieval: `KnowledgeService` draft-first approval, pre-limit SQL tenant/synthetic/window/GIN filtering, untrusted-data fencing (`UNTRUSTED_CONTEXT_START/END`).
  - `AIP-04` Commercial Tool/Skill Registry (H1): typed read/proposal descriptors over existing application services; re-verify RBAC/version at execution.
  - `AIP-05` Durable Agent Runtime (H1–H2): conceptual contracts (`AgentDefinition`, `AgentRun`, `AgentStep`, `ActionProposal`, `Approval`) reusing existing governed action/audit tables; pre-side-effect checkpointing.
  - `AIP-06` Governed Action Boundary: Risk tiers `R0` (authorized read), `R1` (draft/extract/plan — current AI output ceiling), `R2` (consequential internal command via authenticated human review & existing business command), `R3` (external write, identity merge, irreversible finance/deletion — PROHIBITED unless separately ratified).
- **Proposed ADR Gaps (Require Ratification Before Scope Expansion):**
  1. `ADR-014 (Proposed)` — Bounded Commercial Workflow Definition & Durable Outbox (`AUT-T01..10`, if expanding beyond the 5 bounded internal rules).
  2. `ADR-015 (Proposed)` — Any future autonomous `R2` internal execution of AI-derived proposals (strictly requires explicit `I-03` / `I-04` scope review; NOT implemented).
  3. `ADR-016 (Proposed)` — W2 Finance Receivables/Allocations/SoD (`OD-07-W2` HOLD) and W3 Fulfillment/Inventory (`OD-08` HOLD).

---

## 3. Prioritized Child Backlog Crosswalk (Preserving 32 Findings & 66 Parent IDs)

| Child IDs | Parent Mapping | Priority / Horizon | Owner | Status / Hard Dependency |
|---|---|---|---|---|
| `KB-01`, `AUT-01`, `AIA-02`, `AIX-01` | `AI-01/02`, `INT`, `GR02-G-02/03/04/05` | P0/P1 · H0 | L8/L5/L4 | **IMPLEMENTED IN H0 (`067`)** — verified by unit, PG16 (`86` suites), frontend (`107` tests) & UI-only Playwright E2E |
| `AIJ-01` + `G6` W1 Browser E2E | `AI-01`, `CCX-01..06`, `G6` | P0 · H0 | L8/L6/L9 | **IMPLEMENTED IN H0** (`w1-and-aij01.browser.spec.ts` wired into Hosted CI `browser` job) |
| `AIA-01` | `AI-01`, `GR02-G-01` | P1 · H0–H1 | L8/L9 | Mitigated & prompt-injection tested in `AIJ-01`; expand tool-result/HTML/attachment corpus in `EVAL-01` |
| `AIP-01..03`, `AIP-04/06` | `AI-01/02`, `CCX-17`, `ECDOE` | P1 · H1 | L8/L5/L2 | `AIP-02` durable budget & `AIP-01` DNS/breaker landed in H0; `AIP-04` typed tool registry next |
| `AUT-T01..03` | `INT`, `RCX`, `GR02-G-03` | P1 · H1 | L5/L8 | `AUT-T01/02` backed by `055/056/067` foundations; `AUT-T03` proposal approval queue in H1 |
| `AIX-02..06`, `AIP-05`, `AG-01..03` | `AI-01/02`, `RCX` | P1 · H1–H2 | L8/L4 | Proposed; depends on `AIP-04` & `EVAL-01` |
| `AUT-T04..10`, `AG-04..10` | `CCX-17`, `ECDOE`, `RCX` | P2 · H2–H3 | L8/L6/L2 | Proposed; depends on W1/W2/W4 & per-method `OD-04` |
| `EVAL-01` | `AI-01/02` | P1 · H1 | L8/L9 | Seed `10/10` deterministic + `20` VN cases active; expand to `120–200` holdout/adversarial corpus |
| `EVAL-02` | `AI-03`, `G8`, `OD-06` | P1 · H2 | L8/L9 | **HOLD (`OD-06`)** — zero vendor calls until staged decision packet ratified |
| `CPR-01..04` | `REL`, `RCX`, `CCX`, `OPS` | P1 · H1 | L4/L5/L0 | Dual Starter Kits + UAT guide shipped (`04-OD10-DUAL-STARTER-KIT-UAT-GUIDE.md`); onboarding/import polish in H1 |
| `CPR-05..07`, `CPR-PILOT` | `PROD`, `PILOT-02`, `OD-10` | P2 · H2–H3 | L0/L9 | Entitlements/metering/GTM proposed; `CPR-PILOT` awaits Owner `OD-10` cohort particulars |
| `AIJ-02..15` | `J01..J15`, `G0..G10` | P1–P2 · H1–H3 | L9/L8 | Additive journey register; `AIJ-01`, `AIJ-04` (draft/approve), `AIJ-06` (budget race), `AIJ-07` (injection), `AIJ-08` (RBAC/tenant), `AIJ-09` (disabled mode) have H0 automated tests |

---

## 4. AI, Agent & Workflow Template Authority Matrix

| Surface / Template | Trigger | Inputs & Grounding | Output Class | Max Authority | Current Mode |
|---|---|---|---|---|---|
| Embedded Sales/Edu Copilot (`AIX-01`, `AG-02`) | User click on Lead/Conversation | Scoped Lead/conversation + approved workspace KB (pre-limit filtered) | `R1` Draft / Extract / Brief | Draft-only (`I-03`); human edits via `POST /v1/copilot/corrections` & executes work via normal Lead commands | `DETERMINISTIC_RULES` (`MODEL_PROVIDER_MODE=disabled`) |
| Knowledge Governance (`KB-01`, `AG-09`) | Admin/Manager ingest & approve | Authorized docs; default `draft` | `R2` Explicit human approval | Admin/Manager approval required; `Sales`/`Viewer` read-only | Active in local runtime & H0 |
| Internal Workflow Automation (`AUT-01`, `AUT-T01/02`) | Manual eval or single-worker tick | Read-only PG evaluators; 5 bounded rules; exact 600s/900s SLA | `R2` Internal `PilotWorkItem` only | Scoped `CREATE_INTERNAL_WORK_ITEM` with occurrence/idempotency lock + kill switch; zero Lead/outbound mutation | `single_worker_verified` |
| External Provider / Paid AI (`AG-06`, `EVAL-02`) | Deferred / HOLD | None active | Prohibited (`R3` / `OD-04` / `OD-06`) | Zero live provider calls (`0/17`), zero external LLM egress | `DISABLED` |

---

## 5. Evaluation, Safety & Unit Economics Schema (`EVAL-01/02`)

- **Current Automated Denominators (No Live Vendor Calls):**
  - Deterministic Copilot eval suite (`ai-copilot-quality-eval.spec.ts`): `10/10` cases PASS (citations, abstention, PII redaction, prompt-injection non-mutation).
  - ModelProvider protocol/safety suite (`http-model-provider.spec.ts` + `pg-model-budget-ledger.integration.spec.ts`): 2-worker daily budget race, 5xx release, timeout ambiguous hold, circuit breaker trip, DNS-rebinding `169.254.169.254` block, disabled zero-egress PASS.
- **Proposed H1 Corpus Target (`EVAL-01`):** `120–200` synthetic/redacted cases across VN accented/unaccented & EN/mixed, both Starter Kits, abstention, conflicting KB, adversarial injection, RBAC/tenant isolation, crash/retry.
- **Proposed Acceptance Gates (To Ratify Before Live Pilot):** Structured valid `>= 99%` (fail-closed); grounded factual claims `>= 95%` (`100%` on price/payment/state or abstain); citation accuracy `>= 95%` (`0` foreign/draft/expired); abstention `>= 95%`; zero unauthorized effect / cross-tenant leak / disallowed egress / duplicate workflow effect.
- **Unit Economics Disclosure:** Pre-call micro-USD reservation tracked per workspace in `ai_model_budget_reservation`; `vendorBillingCapEnforced: false` preserved explicitly. Actual live cost per accepted task = `UNKNOWN / NOT_MEASURED` (`MODEL_PROVIDER_MODE=disabled`).

---

## 6. Commercial Readiness & Dual-Profile UAT Scorecard

| Capability | General Sales | Education / Telesales | Maturity | Release / Operational Status |
|---|---|---|---|---|
| Native CRM (Customer 360, Lead, Deal, Work Center, RBAC) | Implemented & UI-only E2E PASS | Implemented & Profile-aware | Product-verified (fixture/CI) | **Live in local runtime (`307ab0e`)**; Owner UAT ready (`OD-10` cohort pending) |
| W1 Commerce (Direct Order, Line Items, Immutable Price, Quotes) | Implemented + UI-only `G6` E2E | Implemented + UI-only `G6` E2E | Product-verified (CI `G6`) | Deployed at `307ab0e`; H0 adds `G6` Chromium/PG E2E |
| Knowledge Governance (`KB-01`, draft-by-default + GIN pre-filter) | Implemented + PG16 + UI E2E | Implemented + PG16 + UI E2E | Engineering-verified (`067`) | Candidate `067` (not yet promoted over `307ab0e`) |
| AI Copilot & Corrections (`AIX-01`, `AIJ-01`, `AIA-02`) | Profile-separated generic labels | Education labels preserved | Deterministic/fixture verified | `MODEL_PROVIDER_MODE=disabled`; zero external LLM egress |
| Automation Integrity (`AUT-01`, indexed action state + UI) | Implemented + PG16 + UI E2E | Implemented + PG16 + UI E2E | Engineering-verified (`067`) | `single_worker_verified`; `OD-03` repair still `HOLD` |
| External Connectors (`C2-2`, 7 families / 17 methods) | Fixtures/OAuth `065` only | Fixtures/OAuth `065` only | `0/17` LIVE_VERIFIED | `PROVIDER_EXECUTION_MODE=disabled` (`OD-04` HOLD) |
| 5-Day Matched Cohort Adoption Metrics (`G9`) | `UNKNOWN / NOT_MEASURED` | `UNKNOWN / NOT_MEASURED` | Pending `OD-10` cohort | Awaits Owner workspace names, users, dates & real-data scope |

---

## 7. Research Absorption & Build-vs-Buy Ledger (Time-Boxed)

| Layer | Candidate / Reference (Inspected 2026-12-14) | Build-vs-Buy Decision | Rationale |
|---|---|---|---|
| Durable Workflow Execution | Native PG16 (`056`/`067` + `sync-worker`) vs Temporal (`docs.temporal.io/durable-execution`) | **Native PG16 first** | Satisfies H0/H1 single-worker & indexed state needs with zero extra runtime/DR/license burden; re-evaluate only on measured fanout/latency bottleneck. |
| Agent Orchestration | Native TS typed orchestrator vs LangGraph JS (`docs.langchain.com/oss/javascript/langgraph`) | **Native TS ports first** | Preserves `I-03`/`I-04`/`I-09` & NestJS DI cleanly without sidecar lock-in or parallel state authority. |
| Knowledge Retrieval | Native PG16 Vietnamese diacritic folding + GIN (`035`/`067`) vs pgvector/hybrid | **Native lexical GIN first** | Zero external embedding calls (`OD-06` compliant); benchmark hybrid only after `EVAL-01` 120–200 corpus exists. |
| Security & Risk Baseline | OWASP LLM01/LLM03 (`genai.owasp.org`) & NIST GAI RMF (`nist.gov`) | **Absorbed into guards** | Drives untrusted-context fencing, `R0–R3` tiers, DNS-rebinding egress block, and draft-first KB approval. |

---

## 8. Implementation Evidence & Next Bounded Decision Packet

- **Next Local Promotion:** Do NOT overwrite running `307ab0e` runtime until Hosted CI `4/4 PASS` on this H0 commit (`067`) and Owner chooses whether to promote `067` locally.
- **No Unnecessary Escalation:** Settled decisions (`OD-CAP-01A`, `OD-02A`, `OD-02C`, `OD-01 + OD-07-W1`, `OD-10` dual-profile selection) are NOT re-asked.
- **Staged Decisions Remaining Explicit (Only When Owner Is Ready):**
  1. **`OD-10` Cohort Particulars:** Confirm actual workspace names, user list/roles, real-data scope, and 5-day baseline/after measurement dates before creating real user accounts or invitations.
  2. **`OD-06` Staged Fabricated-Benchmark Model Test (Prepared Early per §8.3):** Once H0 CI passes, Owner may optionally authorize a strictly bounded **fabricated-data-only** vendor benchmark (1 provider/model allowlisted HTTPS host, hard workspace cap e.g. `<= $2` total / `<= 50` requests / `<= 4` concurrent, zero real customer data, zero external writes, zero training retention, immediate revoke/kill switch). If declined or deferred, deterministic Copilot + local test-double qualification continue unimpeded.
  3. **Preserved HOLDs:** `OD-02B` merge to `main`, `OD-03` duplicate repair (`1,253` open WorkItems), `OD-04` live provider access (`0/17`), `OD-07-W2`, `OD-08`, `OD-09` Production (`NO-GO`).
