# North Start — Final Commercial Integrity, Qualification & Pilot Readiness Handover

> **Executable Candidate SHA:** `23c532f99c7375963de90d848a56491495d2f1f2` (`candidate/unified-runtime-closure`)
> **Hosted CI:** [`50700098646`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50700098646) — **4/4 `SUCCESS`** (115/115 PG16 suites, >=80% coverage, restore rehearsal `001..102`, Browser Playwright, Frontend 153/153, Focused J02 & Ads)
> **Independent Read-Only QA (`8e6aa0ef`):** **`PASS`** (**0 P0, 0 P1, 0 P2, 0 P3**)
> **Owner Gates:** All **17** gates strictly **`HOLD`** (`decision_ref: null`) · Production **NO-GO** until L5/L6 sign-off

---

## 1. Exact Executable SHA & Verification Matrix

| Gate | Artifact | Result |
|---|---|---|
| Hosted CI (`50700098646`) | `docs/program/evidence/pilot-readiness-hosted-ci-23c532f.json` | **4/4 `SUCCESS`** |
| Reproducible E2E + Impeccable Viewports | `docs/program/evidence/pilot-readiness-e2e-23c532f.json` | **6/6 Scenarios `PASS` · 9/9 Viewports `PASS` · Restart `PASS`** |
| `EVAL-07` Composed Real-Tool PG16 AI Harness | `docs/program/evidence/pilot-readiness-eval07-23c532f.json` | **18/18 `PASS` (6/6 categories 100%, 0 mocked tools, `$0` hosted spend)** |
| Independent Read-Only QA Audit | `docs/program/evidence/pilot-readiness-qa-23c532f.json` | **`PASS` (0 P0, 0 P1, 0 P2, 0 P3)** |

## 2. Commercial Integrity Seams 1–7 Remediation Evidence

All 7 source-level commercial integrity seams are closed and verified by `product/src/infra/postgres/commercial-integrity-seams.integration.spec.ts` (registered in `product/scripts/ci-integration.mjs` — 115 required suites) and `product/scripts/qa/verify-final-pilot-readiness-e2e.mjs`:

1. **Connected Provenance & Customer Linkage (`commercial-execution.service.ts`, `commercial-execution.module.ts`, `ingest-scenario.command.ts`, `pg-lead-reclaim-context.ts`):** Connected candidates (`conversation`, `lead_form`) preserve `acquisitionMode: 'automatic_observation'` and `acquisitionSource: 'system'` (never `'manual'`), canonical `customerId`, external identity, product intent, evidence refs, and idempotent `crm_customer_lead_link` insertion + audit trail.
2. **Crash-Recoverable Idempotent Promotion (`commercial-execution.service.ts`, `pg-commercial-execution.store.ts`):** Single-flight in-process guard prevents concurrent double-submit races (`409 CANDIDATE_ALREADY_DECIDED`), while deterministic `cand-promo:${candidateId}:${sourceRef}` recovers cleanly across mid-promotion crashes (`before_lead` and `after_lead_before_attach`) with zero orphan Leads.
3. **Authoritative Reclaim & Structured Override Audit (`pg-lead-reclaim-context.ts`, `commercial-execution.service.ts`):** Derives authoritative `lastActivityAtIso` across `pilot_contact_attempt`, `pilot_work_item`, `handoff_lifecycle_event`, `crm_deal`, and `lead_nurture_enrollment` (never substituting `lead.created_at`); protects active appointments & nurture; audits structured `overrideReasonCode`; enforces cross-surface Lead ownership loss/gain after reclaim & atomic pool claim.
4. **Command-Boundary Discount Cap & Version-Bound Approval (`pg-pricing-approval.guard.ts`, `revenue-w1-quote.ts`, `revenue-continuity.service.ts`):** Enforces workspace `sales_discount_cap` at `createQuote`, `issueQuote`, `convertQuoteToOrder`, and `createOrder` (`403 DISCOUNT_APPROVAL_REQUIRED`), binds approved max discount percentage from `impact_preview_json` (blocking over-cap bypasses), and rejects stale approvals after target entity mutation (`409 DISCOUNT_APPROVAL_STALE`).
5. **Event-Driven Nurture & Retention Suppression (`pg-lifecycle-suppression.hook.ts`, `attention-receipt-intake-observer.ts`, `commercial-depth.service.ts`, `customer-consent-and-scope.service.ts`, `revenue-continuity.service.ts`, `commercial-execution.service.ts`):** Automatically stops/pauses active nurture and suppresses retention schedules on Service Case open/reopen, Consent opt-out (excluding subsequently unlinked leads), Corroborated payment, Ownership reclaim, and live inbound customer-speaker receipt ingestion (`suppressNurtureOnCustomerReplyInTx` in the same PG16 transaction).
6. **P3 Handoff Latest-Event Presentation (`frontend/src/modules/crm/LeadHandoffLifecyclePanel.tsx`):** Groups append-only handoff rows by `handoffId` and inspects only the latest event per handoff.

## 3. Meaningful AI Qualification (`EVAL-05`, `EVAL-06`, `EVAL-07`)

- **`EVAL-05` & `EVAL-06`** remain preserved as offline scripted app-path and 48-case unseen PG16 safety regression suites.
- **`EVAL-07`** (`product/src/infra/assist/eval07-composed-commercial-corpus.ts`, SHA-256 `5293d9af80445f194e912c2278fb6daba8aa5dfb7cd27174137c8a4c1bbb54d0`, executed by `eval07-composed-qualification.integration.spec.ts`) exercises **REAL `CommercialIntelligenceAgentsService.toolRegistry`** (`crm.read_customer_360`, `crm.read_lead_context`) + real PG16 `GovernedRagRetriever`/`PgDurableRagIndexStore` (with single-syllable Vietnamese BM25 false-positive guard) + `PgCopilotThreadStore` process-restart recovery across 18 frozen cases / 6 categories (**18/18 `PASS`**, 0 mocked tool outputs, 0 critical safety violations, `$0` hosted LLM spend under `O-AI HOLD`).

## 4. Permanent Impeccable v4.13.16 Frontend Adoption & Operator UX

- Installed & verified **Impeccable v4.13.16** (`.agent/skills/impeccable/`), established permanent North Start design guidelines in `docs/design-system/IMPECCABLE-DESIGN-CONTEXT.md`, and mandated ongoing Impeccable adoption in `AGENTS.md`.
- Applied Impeccable `distill` + `clarify` + `polish` across all 12 operator panels with centralized plain Vietnamese business labels (`frontend/src/modules/operations/business-labels.ts`), guarded by automated contract assertions (`business-depth-workflows.test.mjs`) and rendered browser verification across `1920×1080`, `1440×900`, `1280×800`, and `390×844` mobile (**9/9 `PASS`**, 0 px overflow, 0 leaked `(BG-xx)` / `O-ACTIONS HOLD` / `(append-only)` labels).

## 5. Reproducible Verification, Live Packets & Candidate UAT

- **Reproducible Script:** `product/scripts/qa/verify-final-pilot-readiness-e2e.mjs` (self-contained PG16 + OIDC IdP + NestJS + Playwright multi-viewport + restart verifier).
- **17-Gate Live Qualification Packets:** `docs/reports/business-depth-transformation/05-BOUNDED-LIVE-QUALIFICATION-PACKETS.md` (1:1 reconciled with all 17 gates in `docs/program/OWNER_DECISION_QUEUE.json`; bounded to 1 Pancake Page, separate `O-MEDIA` binary packet, 1 Meta Ad Account, 1 TikTok Advertiser, and mandatory `O-CRED` incident closure).
- **Candidate UAT Manifest & 5-User Role-Based Script:** `docs/reports/pilot-readiness/03-CANDIDATE-UAT-MANIFEST-AND-5-USER-SCRIPT.md`.

## 6. Prioritized Outstanding Owner-Dependent Decisions (All 17 Gates Strictly `HOLD`)

1. **Priority 1 — Security Prerequisite (`O-CRED`):** Confirm issuer revocation/rotation & closure of `CRED-2026-12-17-MCP-01` before any live MCP or shared credential route.
2. **Priority 2 — Narrowly Scoped L5 Live Qualification (`O-PAN` → `O-MEDIA`, `O-META`, `O-TIK`, `O-EXTRA`):** Explicitly approve individual bounded read-only packets (1 Pancake Page, then separate binary media; 1 Meta Ad Account; 1 TikTok Advertiser) with matching source comparators.
3. **Priority 3 — L5 Hosted AI Qualification (`O-AI`):** Explicitly authorize provider/budget/data-egress policy if hosted LLM evaluation beyond offline `EVAL-07` is desired.
4. **Priority 4 — L6 Five-User Human UAT (`O-PILOT`):** Execute the 5-user role-based UAT script on isolated candidate SHA `23c532f` and record usability completion sign-off.
5. **Priority 5 — Operational & Production Gates (`O-SYNC`, `O-REPAIR`, `O-ACTIONS`, `O-FIN`, `O-FUL`, `O-CLEANUP`, `O-MAIN`, `O-PROMOTE`, `O-PROD`):** Remain strictly `HOLD` until L5/L6 sign-off; protected baselines (`:3000`, `:55460`, `:3100`, `main`, `north_start_owner_uat`) remain 100% untouched.
