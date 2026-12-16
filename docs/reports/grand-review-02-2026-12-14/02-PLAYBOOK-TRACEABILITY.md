# 02 — Playbook v1.0, ECDOE, Gate & GRAND-REVIEW-01 Traceability Matrix

- **Reconciliation SHA:** `b151f0b2af18b2d22e35d41917aeedffc1f1e1c0`
- **Evidence Scale (Playbook Doc 07):** `Not Started` < `Implemented` < `Integrated` < `Regression-verified` < `Product-verified` < `Live-verified` < `Operationally verified` (+ `BLOCKED_EXTERNAL`, `GATED`, `DEFERRED`).

---

## 1. Explicit Naming Reconciliation: Playbook Waves vs Codex R2–R4.4 Checkpoints

> **CRITICAL DISAMBIGUATION:** The recent branch and commit labels `R4 / R4.1 / R4.2 / R4.3 / R4.4` (`2026-12-14`) are **internal sequential checkpoint numbers** from Codex execution — they are **NOT** the Playbook v1.0 `R4 (Fulfillment & Customer Success)` wave!

| Playbook v1.0 Roadmap Wave | Playbook Intended Scope | Codex Checkpoint Label | Actual Scope Delivered at `b151f0b2` | True Completion of Playbook Wave |
|---|---|---|---|---|
| **R1 — Baseline & EPX/RCX Foundation** | Reconcile baseline, 3-stage EPX UI, scoped activation, RCX fixes | `R1` (`77e9a6e`) | EPX calm unavailable view, 3-stage wizard draft, Viewer fix | **Partial** (UI usability & activation improved; OAuth/MCP incomplete) |
| **R2 — Operational Recovery & Provider Depth** | Runtime restore, Pancake/Ads adapters, CCX W0/Catalog | `R2` (`9441b97`), `R3/R3.1` (`b110d40`), `R3.2` (`c820b49`) | Schedule/worker admission (`ECD-02`), Meta MCP PG admission, Pancake exact read & retained history, R3.1 local runtime | **Partial** (Meta MCP PG ok; Pancake fallback/bounds bugs `GR02-E-02/03`; runtime stuck at R3.1) |
| **R3 — CCX W1/W2 (Commerce & Commercial Finance)** | Product/Price/Order Lines, Optional Quote, Receivables/Allocations/SoD | `R4` (`63ddf14`), `R4.1` (`959dd00`), `R4.2/R4.3` (`c4978f8`), `R4.4` (`b151f0b2`) | Catalog status filter (`b22a228`), **TikTok MCP reporting (broken P0)**, **Price History `057/059` (0 PG tests, 4 P1 bugs)**, **Durable OAuth D1 `060` (unwired, crashes PG)** | **~15% of CCX W1 only; 0% of CCX W2** (none of Quote/Order Lines/Direct Order/Receivables/SoD started) |
| **R4 — CCX W3/W4 (Fulfillment, Inventory & Customer Success)** | Goods/service delivery, optional stock ledger, contracts, post-sale CS | *(No commits)* | **NOT STARTED** | **0% — GATED on `OD-07/08`** |
| **R5 — Intelligence, Pilot Adoption & Production Readiness** | W5 Insights, AI live bench, 5-day cohort, G10 Prod hardening | *(No commits)* | Deterministic Copilot only; `LIVE_VERIFIED = 0/17`; `Prod = NO-GO` | **0% — GATED on `OD-06/09/10`** |

---

## 2. Full Playbook v1.0 Backlog Reconciliation (All 66 IDs)

### A. Release, Data Integrity & Foundations (`REL-01..03`, `INT-01..05`, `OPS-01..02`)

| ID | Highest Proven Tier at `b151f0b2` | Audit Status | Exact Evidence / Blocker | Linked Finding |
|---|---|---|---|---|
| `REL-01` | `Product-verified` | **REMEDIATE** | Git/CI/runtime/migrations reconciled (`01-BASELINE`), but live runtime lags 18 commits (`b110d40`) & `C:` at `2.75 GiB` | `GR02-I-01` |
| `REL-02` | `Implemented` | **REMEDIATE** | Historical CP-03 package exists, superseded by `b151f0b2` + Batch 1 P0 fixes; needs updated finite superseding PR packet | `GR02-I-01` |
| `REL-03` | `GATED` | **GATED (`OD-02`)** | Protected merge to `main` & PR #8 disposition await Owner authorization after Batch 1 green CI | `OD-02` |
| `INT-01` | `Product-verified` | **COMPLETE_VERIFIED** | Read-only dry-run re-verified `2026-12-14`: fingerprint `80994713...01`, `1,252` matching (`489/488/275`), `0` new dups over 4 days (`056` proven) | — |
| `INT-02` | `Regression-verified` | **COMPLETE_VERIFIED** | Disposable PG rehearsal retained `3`, cancelled `1,249`, preserved `12` legitimate; restore & race verified (`01-p0-integrity-and-repair-rehearsal.md`) | — |
| `INT-03` | `GATED` | **GATED (`OD-03`)** | Operational DB mutation on `north_start_op` strictly held for Owner authorization | `OD-03` |
| `INT-04` | `Regression-verified` | **REMEDIATE** | Overview KPI still hardcodes `verifiedRevenue: 'UNKNOWN'`; dashboard bucket subtraction & Manager count drilldown need DB union parity | `GR02-F-05` |
| `INT-05` | `Regression-verified` | **REMEDIATE** | Exact `600/900s` & Migration `055` work in `local/test`, but `attention-feature-mode.ts:8` **hard-blocks `pilot/staging/production`** | `GR02-B-01` |
| `OPS-01` | `Implemented` (FAILED AUDIT) | **REMEDIATE (P1)** | **27/102 tables missing from `RESTORE_TABLES`** (`crm_product_price_revision`, `oauth_exchanged_grant`, `customer`, `pilot_work_item`, etc.); `ci.yml` never runs `test:backup`; Keycloak healthcheck unhealthy | `GR02-H-03`, `GR02-I-01` |
| `OPS-02` | `Implemented` (BROKEN P0) | **REMEDIATE (P0)** | `PgExchangedOAuthGrantStore` (`570fe0f`/`060`) has `0` callers, `0` tests, guaranteed PG `23502` crashes on `create` & `cancel`, key-rotation bug; D2/D3/D4 = 0% | `GR02-D-01`, `GR02-H-01` |

### B. EPX — External Platform Experience (`EPX-01..20`)

| ID | Highest Proven Tier | Audit Status | Exact Evidence / Blocker | Linked Finding |
|---|---|---|---|---|
| `EPX-01` | `Product-verified` | **COMPLETE_VERIFIED** | Baseline screenshots, click friction & disabled-banner root cause (`ECD-01`) documented and reproduced | — |
| `EPX-02` | `Integrated` | **REMEDIATE** | Concise 3-stage `ConnectWizard` & `PlatformLogo` shipped, but `syncWindowDays` never sent in POST and secondary flows still split | `GR02-D-03` |
| `EPX-03` | `Regression-verified` | **REMEDIATE** | Scoped activation & worker admission (`29d4fff`, `3e72535`) tested on PG, but `parseScopedReadPilotAllowlist` allows `zalo-personal-companion` & Pancake fallback bypasses gates | `GR02-E-02`, `GR02-D-03` |
| `EPX-04` | `Integrated` | **REMEDIATE** | Authoritative eligibility projection exists; `IntegrationEligibilityService:470` ignores workspace `app.redirectBaseUrl`; `IntegrationSyncService:250` omits `expectedConnectorId` | `GR02-D-02`, `GR02-D-03` |
| `EPX-05` | `Integrated` | **REMEDIATE** | Workspace OAuth app inline config + callback implemented, but OAuth `activateGrant()`/`refreshConnectionToken()` never call `bindReportingAccount()` | `GR02-E-04` |
| `EPX-06` | `Integrated` | **REMEDIATE** | Resource discovery/selection wired for Pancake/Meta; broken for TikTok MCP metadata (`{}`) and `ConnectWizard` drops `syncWindowDays` | `GR02-E-01`, `GR02-D-03` |
| `EPX-07` | `Integrated` | **REMEDIATE** | Connection lifecycle (pause/retry/revoke) works in API/UI; `google-ads-mcp` drops `loginCustomerId` on rotate; Pancake retained-history fallback over-broad | `GR02-D-02`, `GR02-E-02` |
| `EPX-08` | `Regression-verified` | **KEEP / REMEDIATE** | Meta MCP PG fixture readback/replay/revision/revoke proven (`pg-live-ads-authority.integration.spec.ts`); Meta OAuth missing `bindReportingAccount`; Marketing API v22.0 needs v25 upgrade; `meta-system-user-token` lacks checkpoint lease | `GR02-E-04`, `GR02-D-02` |
| `EPX-09` | `Implemented` (BROKEN P0) | **REMEDIATE (P0)** | `tiktok-ads-mcp-report.ts` (`4451c6c`) unexecutable against official allowlist (`read_tiktok_campaign_report` ≠ `report_integrated_get`), missing metadata/pagination/isError; TikTok OAuth lacks `bindReportingAccount` | `GR02-E-01`, `GR02-E-04` |
| `EPX-10` | `Implemented` | **REMEDIATE (P1)** | Dedicated Google MCP adapter + REST OAuth exist, but **no managed sidecar container/supervisor artifact**; REST OAuth silently drops `developerToken`; Service Account requires `developerToken` omitted from UI manifest | `GR02-E-06`, `GR02-E-07` |
| `EPX-11` | `Regression-verified` | **REMEDIATE (P0/P1)** | Pancake REST/MCP fixtures exist; **P0** retained-history fallback bypasses demo/identity/synthetic gates; **P1** `current_count=maxMessages` sends limit as offset & bounds not allowlist-enforced | `GR02-E-02`, `GR02-E-03` |
| `EPX-12` | `Regression-verified` (1/4) | **REMEDIATE** | Only Pancake REST approaches G3; Meta/TikTok/Google require fixing `GR02-D-01`, `GR02-E-01..07` & UI-only emulator journey | `GR02-E-01..07` |
| `EPX-13` | `BLOCKED_EXTERNAL` | **GATED (`OD-04`)** | Pancake first live test Page — ready right after `GR02-E-02/03` fix + `OD-04` row approval | `OD-04` |
| `EPX-14` | `BLOCKED_EXTERNAL` | **GATED (`OD-04`)** | Meta Ads first live read-only — ready after `GR02-E-04` + `OD-04` | `OD-04` |
| `EPX-15` | `BLOCKED_EXTERNAL` | **GATED (`OD-04`)** | TikTok Ads first live — blocked on `GR02-E-01` + `GR02-D-01` + `OD-04` | `GR02-E-01`, `OD-04` |
| `EPX-16` | `BLOCKED_EXTERNAL` | **GATED (`OD-04`)** | Google Ads first live — blocked on sidecar packaging (`GR02-E-07`) + `OD-04` | `GR02-E-07`, `OD-04` |
| `EPX-17` | `Regression-verified` (partial) | **REMEDIATE / GATED** | PG checkpoint/lease works on Pancake/Meta OAuth, missing on `meta-system-user-token`, `google-ads-mcp`, `google-ads-service-account`; live S10 gated on G4 | `GR02-D-02` |
| `EPX-18` | `Integrated` | **KEEP** | `docs/guides/integration-connection-guide.md` & drawer exist; needs responsive/keyboard audit after wizard fixes | `GR02-D-03` |
| `EPX-19` | `Implemented` (partial) | **DEFER / REMEDIATE** | `meta-lead-ads-oauth` credential kind mismatch (`GR02-E-05`); POS receipt persistence exists; HubSpot remains `DEFERRED` | `GR02-E-05` |
| `EPX-20` | `Not Started` | **DEFER (`LATER`)** | Outbound provider mutations explicitly prohibited under current governance | — |

### C. RCX — Role-Centric Commercial Experience (`RCX-01..10`)

| ID | Highest Proven Tier | Audit Status | Exact Evidence / Blocker | Linked Finding |
|---|---|---|---|---|
| `RCX-01` | `Product-verified` | **COMPLETE_VERIFIED** | 7-persona capability/scope matrix reconciled in `03-rcx-7-persona-matrix.md` and mapped to 4 RBAC roles (`admin/manager/sales/viewer`) | — |
| `RCX-02` | `Product-verified` | **REMEDIATE** | CP-02 design system & role-aware nav shipped; `ProductCatalogPage` filter reset regression (`GR02-C-01`) & USD 100x bug (`GR02-F-03`) | `GR02-C-01`, `GR02-F-03` |
| `RCX-03` | `Product-verified` | **COMPLETE_VERIFIED** | Daily Work Center inline accept/complete/reschedule verified on PG16 + Chromium | — |
| `RCX-04` | `Product-verified` | **REMEDIATE (P1)** | Customer 360 & Lead Detail work in UI-only tests, but `listCustomers` paginates top-200 *before* Sales RBAC (silently hides older customers) & Vietnamese/phone/email search broken | `GR02-H-05`, `GR02-B-02` |
| `RCX-05` | `Product-verified` | **REMEDIATE (P1)** | Manager Cockpit/triage works in `local/test`, but Attention SLA hard-disabled in `pilot` env (`GR02-B-01`) | `GR02-B-01` |
| `RCX-06` | `Product-verified` | **REMEDIATE** | 4 cohort reports work; `EducationPipelinePage:343` exposes `seed-education` on General Sales; Overview hardcodes `verifiedRevenue: 'UNKNOWN'` | `GR02-F-05` |
| `RCX-07` | `Product-verified` | **REMEDIATE** | Keycloak invite & Viewer deny verified; `/v1/operator` legacy HTML route still exposed without CSP (`GR02-A-01`) | `GR02-A-01` |
| `RCX-08` | `Product-verified` (partial) | **REMEDIATE** | Manager/Sales/RBAC Chromium suite runs in CI; Care, Marketing, Viewer & 5-viewport measurements still incomplete | `GR02-B-02`, `GR02-H-05` |
| `RCX-09` | `GATED` | **GATED (`OD-10`)** | 5-day representative pilot cohort measurement pending `OD-10` | `OD-10` |
| `RCX-10` | `Integrated` (Catalog only) | **REMEDIATE / GATED** | Catalog UI exists (`ProductCatalogPage`), with 4 bugs (`GR02-F-03/C-01`); Quote/Finance/Fulfillment UX gated on CCX W1–W3 (`OD-01/07/08`) | `GR02-F-03` |

### D. CCX — Commercial Core Expansion (`CCX-01..18`)

| ID | Highest Proven Tier | Audit Status | Exact Evidence / Blocker | Linked Finding |
|---|---|---|---|---|
| `CCX-01` | `Product-verified` | **COMPLETE_VERIFIED** | Research recovered & domain gap audited in `04-ccx-domain-rfc.md` | — |
| `CCX-02` | `Product-verified` | **COMPLETE_VERIFIED** | Finite W1–W5 RFC & `OD-01/07/08` Owner packet prepared; updated with `GR02` integrity findings in Doc 07 | — |
| `CCX-03` | `GATED` | **GATED (`OD-01/07`)** | Canonical scope delta for Direct Order / Quote / Order Lines awaits Owner ratification | `OD-01`, `OD-07` |
| `CCX-04` | `Implemented` (BUGGY P1) | **REMEDIATE (P1)** | Catalog CRUD works; Price History (`057`/`059`) has `0` PG behavioral tests, no `revision_no`, UUID 500, USD 100x UI bug, workspace modal leak, missing from restore | `GR02-F-02`, `GR02-F-03`, `GR02-H-03` |
| `CCX-05` | `Not Started` | **GATED (`OD-01/07`)** | Typed line-item orders & direct customer order (without fake Lead) | `OD-01`, `OD-07` |
| `CCX-06` | `Not Started` | **GATED (`OD-01/07`)** | Optional versioned Quote → Order | `OD-01`, `OD-07` |
| `CCX-07` | `Not Started` | **GATED (`CCX-04..06`)** | W1 end-to-end UI-only acceptance (`G6`) | — |
| `CCX-08` | `Implemented` (design) | **REMEDIATE / GATED (`OD-07`)** | Design in `04-ccx-domain-rfc.md`; existing PG Revenue store has **P0 causal ordering bug (`GR02-F-01`)** + missing SoD/idempotency/dispute (`GR02-F-04/05`) | `GR02-F-01`, `GR02-F-04` |
| `CCX-09..11` | `Not Started` | **GATED (`OD-07`)** | W2 Receivables, Allocations, Finance Workbench & `G7` | `OD-07` |
| `CCX-12` | `Implemented` (design) | **KEEP (design)** | Goods vs service fulfillment model outlined in RFC; ready for `OD-08` review when W1–W2 mature | `OD-08` |
| `CCX-13..14` | `Not Started` | **GATED (`OD-08`)** | W3 Fulfillment & optional basic stock ledger | `OD-08` |
| `CCX-15..16` | `Not Started` | **GATED (W4)** | Contracts, service entitlements & post-sale CS workbench | `OD-01` |
| `CCX-17` | `Not Started` | **GATED (W5)** | Cross-domain commercial intelligence & Copilot structured queries | — |
| `CCX-18` | `Not Started` | **DEFER (`LATER`)** | External accounting/e-invoice/carrier/LMS authority integrations | — |

### E. AI, Pilot Adoption & Production (`AI-01..03`, `PILOT-01..03`, `PROD-01..02`)

| ID | Highest Proven Tier | Audit Status | Exact Evidence / Blocker | Linked Finding |
|---|---|---|---|---|
| `AI-01` | `Regression-verified` (GAP P1) | **REMEDIATE (P1)** | Deterministic 10/10 rubric passes, **but `http-model-provider.ts` injects raw `source_receipt` outside `UNTRUSTED_CONVERSATION_CONTEXT` fence**; Knowledge GIN index unused & `ingestDocument` defaults `approved` | `GR02-G-01`, `GR02-G-04` |
| `AI-02` | `Implemented` (partial) | **REMEDIATE (P1)** | Per-call estimate exists; **no durable pre-call budget ledger**, no cross-instance concurrency/circuit breaker, no DNS-rebinding IP check | `GR02-G-02` |
| `AI-03` | `GATED` | **GATED (`OD-06`)** | 20-case live benchmark strictly disabled (`MODEL_PROVIDER_MODE=disabled`) | `OD-06` |
| `PILOT-01` | `Implemented` | **KEEP** | Measurement definitions exist in Playbook Doc 07 & `07-ecdoe-activation-and-live-pilot-package.md`; needs automated baseline query pack | — |
| `PILOT-02` | `GATED` | **GATED (`G2`, `OD-10`)** | Native CRM 5-day business pilot (independent of external providers!) | `OD-10` |
| `PILOT-03` | `GATED` | **GATED (`G4/G5`, `OD-04/10`)** | Authorized external-data pilot | `OD-04`, `OD-10` |
| `PROD-01` | `Implemented` (partial) | **REMEDIATE (P1)** | Production readiness blockers enumerated (Keycloak unhealthy/TLS/KMS/WAL/durable grants/restore gaps/capacity P0) | `GR02-H-03`, `GR02-I-01` |
| `PROD-02` | `GATED` | **NO-GO (`G10`, `OD-09`)** | Production cutover strictly prohibited | `OD-09` |

---

## 3. ECDOE (`ECD-01..20`) & GRAND-REVIEW-01 Crosswalk Summary

- **ECD-01..03 (Activation/Eligibility/Worker Admission):** `Regression-verified` on PG for core schedules (`29d4fff`, `3e72535`), **REMEDIATE** for Pancake retained fallback (`GR02-E-02`), `expectedConnectorId` (`GR02-D-02`), `zalo-personal-companion` allowlist (`GR02-D-03`).
- **ECD-04..05, 19 (MarCom-OS Absorption & Provider Currency):** `Product-verified` in registers `05` & `06` (`a5418ac` verified, zero donor secrets); Marketing API v22→v25 & TikTok allowlist alignment open (`GR02-E-01`).
- **ECD-07..10 (Meta/TikTok/Google/Pancake Adapters):** Meta MCP PG fixture `Regression-verified`; TikTok MCP **P0 broken (`GR02-E-01`)**; Google MCP sidecar packaging missing (`GR02-E-07`); Pancake transport `current_count` offset bug (`GR02-E-03`).
- **ECD-12..14 (Truthful Receipts, Durable OAuth Custody, Replay/Revoke):** Durable OAuth D1 **P0 unwired/crashing (`GR02-D-01`)**; Meta/TikTok OAuth missing `bindReportingAccount` (`GR02-E-04`); 3 Ads connectors missing checkpoint lease (`GR02-D-02`).
- **GRAND-REVIEW-01 (`GR05-F01..F04`) Crosswalk:** `GR05-F01-HUBSPOT` remains `DEFERRED`; `GR05-F01-POS` receipt persistence `Regression-verified`; `GR05-F01-ADS` reopened for TikTok MCP (`GR02-E-01`) & OAuth binding (`GR02-E-04`); `GR05-F04` durable checkpoint reopened for 3 Ads connectors missing `withCheckpointLease` (`GR02-D-02`).
