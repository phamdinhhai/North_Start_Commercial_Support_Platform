# North Start — Business Depth & Intelligence Transformation Checkpoint

> **Wave Status:** **Wave A0 COMPLETE** (`2026-12-20 ICT`) — Baseline verified, 21 Grand Review findings & 35 Business Gap work packages audited against exact executable source, crosswalked to `docs/program/TASK_REGISTER.json`, frozen expected business facts established. Advancing directly to **Wave A (Data, Identity, Intake, Ownership, Privacy)** and **Wave F (Shared AI Core Brain, Grounding, Full-Corpus RAG, E2E Eval)** in parallel.

## 1. Exact Authoritative Baseline Identities

| Field | Verified Value |
|---|---|
| **Authoritative Workspace** | `D:/AI-for-Enterprise/ns-unified-runtime-closure` |
| **Authoritative Candidate Branch** | `candidate/unified-runtime-closure` (`origin/candidate/unified-runtime-closure`) |
| **Baseline Executable SHA** | `dce7b00028406d0abf1e3e7baf7f853d6471bf91` |
| **Baseline Governance HEAD** | `fb45830711c6e6993aa7117778fc1901e2df0257` (zero diff in `product/` or `frontend/` vs `dce7b00`) |
| **Hosted CI Proof (Baseline)** | Run `50592374027` — 4/4 `SUCCESS` (`product`, `Browser operator workflow`, `React frontend build and contract`, `Focused J02 and typed Ads PostgreSQL acceptance`) |
| **Schema / Migrations (Baseline)** | 80 migration pairs (160 files), head `098_conversation_head_read_model` |
| **Master Register (Baseline)** | `95` tasks (`41 ENGINEERING_COMPLETE`, `51 READY_FOR_OWNER`, `3 BLOCKED_EXTERNAL`), `todo.py check` **PASS** |
| **Protected Operational Baselines** | Commercial Stable `:3000` (`b426fba`, schema `070`), `north_start_op` (`:55460`), AI Lab (`:3100`), protected `main` — **100% UNTOUCHED** |
| **Live Owner Gates (17 Total)** | **ALL 17 STRICTLY `HOLD`** (`O-CRED`, `O-PAN`, `O-META`, `O-TIK`, `O-MEDIA`, `O-EXTRA`, `O-SYNC`, `O-REPAIR`, `O-AI`, `O-ACTIONS`, `O-FIN`, `O-FUL`, `O-CLEANUP`, `O-MAIN`, `O-PROMOTE`, `O-PILOT`, `O-PROD`) |
| **Live Authority State** | `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false`, 3 Pancake 15m schedules paused, `$0` hosted AI spend, zero unsolicited external writes |

## 2. Wave A0 Audit Verdict Summary

Four independent specialist source auditors inspected every code anchor cited in `GRAND-REVIEW-BASELINE.md` and `07-RESEARCH-AND-REFERENCES.md` against `dce7b00`:

| Audit Area | Findings Audited | Confirmed Source Defects / Gaps | Key Newly Uncovered Defects Beyond Desk Review |
|---|---:|---:|---|
| **Wave A (Data, Identity, Intake, Ownership, Privacy)** | `GR-D01..03`, `GR-Q03`, `BG-01..03, 29, 30` | 7/7 confirmed | Broken CSV UI↔API request/DTO contract (`CsvLeadImportCard.tsx` sends `csvText`, `native-crm-csv.ts` demands `rows[]` → HTTP 400); Pancake attachment `:att:${idx}` RBAC mismatch in `pg-media-asset.store.ts:269`; `pg-pancake-canonical-customer-projector.ts:119` early return drops late contacts; `listConnections()` hardcodes `LIMIT 100` |
| **Wave F (AI Brain, Grounding, RAG, Eval, Agents, NL)** | `GR-A01..07`, `GR-M01`, `BG-32..34` | 8/8 confirmed | `LocalPythonSemanticBridge.embedPassages` truncates `.slice(0, 50)` silently dropping dense retrieval whenever >50 chunks lack embeddings; `CORE_BRAIN_ALLOWED_TOOL_IDS` references 2 unregistered tools (`ads.read_campaign_summary`, `inbox.read_conversation_summary`) |
| **Wave B & C (Qual, Handoff, Dist, SLA, Workflow, Approval)** | `GR-D04..06`, `BG-04..15, 31` | 15/15 audited | `attention-receipt-intake-observer.ts:104-121` lacks historical backfill cutoff guard; `DistributionProposalController` omits HTTP routes for existing `reevaluateProposal`/`expireDueProposals`; `work-mutation-policy.ts:30-38` blocks managers from reassigning departed sales reps' leads |
| **Wave D & E (Deals, Pricing, Commerce, Revenue, Analytics)** | `GR-B01..02`, `GR-M02..03`, `BG-16..28` | 13/13 audited | `pg-revenue-continuity.intelligence.ts` lacks `is_synthetic` isolation and risks double-counting rolling + daily ads rows; `PipelineForecastAndBulkBar.tsx` + `crm-governance.policy.ts` sum mixed currencies & include cancelled deals; `pg-ads-creative-intelligence.reader.ts` stamps workspace-global lead counts onto every individual creative |

## 3. Execution Sequence & Planned Migration Graph

- **Migration `099` (Wave A):** Route-independent conversation projection + `conversation_assignment`, protected `contact_hmac` + ADR-012 candidate dedup/link convergence, idempotent `crm_import_batch` / `crm_import_batch_row`, `workspace_resource_assignment`, `crm_customer_consent_preference`, `media_asset_record` unique active index.
- **Migration `100` (Wave F):** `knowledge_document`/`knowledge_revision` ACL columns (`allowed_roles`, `exclude_from_ai_retrieval`) + `knowledge_chunk_index` (full-corpus `tsvector` + persisted embeddings).
- **Migration `101` (Waves B & C):** `commercial_qualification_candidate`, `handoff_lifecycle_event`, `distribution_proposal` acceptance transitions, `lead_assignment_history`, `lead_reclaim_state`, `lead_nurture_enrollment`, `pilot_contact_attempt`/`pilot_work_item` extensions, `attention_obligation` kinds/pause/backfill guard, `workflow_template_version`/`workflow_instance`/`workflow_step_execution`, `business_approval_request`, `operational_exception`, `crm_workspace_config_draft`.
- **Migration `102` (Waves D & E):** `crm_deal` (`owner_user_id`, `expected_close_date`, `forecast_category`, `alternative_group_id`), `crm_pricing_policy`, `crm_product_relation`, `crm_quote` (`option_group_id`, `option_label`), `crm_onboarding_plan`/`step`, `crm_service_case`, `crm_retention_schedule`, `marketing_initiative`, `crm_lead_extension` UTM/first-touch columns, `crm_forecast_snapshot`, `optimization_experiment`.

## 4. Next Ready Waves
1. **Wave A (`BG-01, 02, 03, 29, 30`)** + **Wave F Track F1–F2 (`GR-A01..A03, GR-M01`)** — executing next in coordinated parallel tracks under single integration owner.
2. **Wave B (`BG-04..12`)** & **Wave C (`BG-13..15, 31`)** + **Wave F Track F3 (`GR-A05..A07`)**.
3. **Wave D (`BG-16..23`)** & **Wave E (`BG-24..28`)** + **Wave F Track F4 (`GR-A04` Fresh Sealed E2E Holdout)**.
4. **Wave G (`BG-35`)** — Full 74-journey acceptance (`BD-J01..J74`), role-authenticated composed browser journeys, disposable PG16 upgrade/restore (`070 → latest`), 37k/1M + staff-role parity benchmark, Hosted CI 4/4 `SUCCESS`, Independent Read-Only QA (`8e6aa0ef`), and Consolidated Owner Handover Dossier.
