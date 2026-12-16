# CONTROLLED-PILOT-02 — UX Acceptance, Operational Count Reconciliation & Continuation Checkpoint

**Date:** 2026-12-10
**Branch:** `candidate/controlled-pilot-02` (branched from frozen PR #8 baseline `3db5fbaa91f4946478e0559c62577d7633010634`)
**Governance Boundaries Preserved:** Production `NO-GO` · Live Providers `0/17` · External LLM `disabled` · HubSpot `DEFERRED` · PR #8 `DRAFT / HOLD`

## 1. Operational Count Reconciliation (§19) & P0 Automation Deduplication Fix (§24)

Direct SQL reconciliation against `127.0.0.1:55460/north_start_op` revealed the exact root cause behind `9 Leads` vs `433 / 499 / 1,252 WorkItems` on `acceptance-general-9d39aa63`:

- `acceptance-education-9d39aa63`: `5` Leads, `6` WorkItems (`3` accepted, `2` completed, `1` open — clean).
- `acceptance-general-9d39aa63`: `9` Leads, `6` regular Sales WorkItems (`3` accepted, `3` completed), plus **1,252 `open` WorkItems** concentrated on 3 unassigned Leads (`8cecb349`, `c78c249d`, `f0860bd6`) under rule `UNASSIGNED_LEAD_ALERT`.
- **Root Cause:** `WorkflowAutomationService.runScheduledEvaluationTick` rotated `windowBucket` every minute while `PilotWorkItemExecutor.createOrGetWorkItem` deduplicated only by `deriveDeterministicWorkItemId(idempotencyKey)` and `materializeOverdueFollowUpActions` did not short-circuit when an unresolved `open` action already existed for `(ruleKey, leadId)`. Every worker minute therefore created 3 new duplicate `open` WorkItems.
- **Fix Applied & Verified:**
  - `product/src/application/automation/pilot-work-item-executor.ts`: Reuses any active unresolved (`open`/`proposed`/`accepted`) `policy-sla` WorkItem matching `[ruleKey]` on the same Lead across rolling window buckets.
  - `product/src/application/automation/workflow-action-orchestrator.ts`: Replays existing `open` governed actions per `(ruleKey, leadId)` before spawning duplicate work.
  - Unit regression test added (`pilot-work-item-executor.spec.ts`, `14/14` automation tests PASS).
  - Live verification on `north_start_op` after worker restart on CP-02: `open` count stayed frozen at **`1,252`** across repeated worker ticks (**`0` new duplicates created**). Existing historical rows were intentionally preserved per §19 (`Do not delete historical test records or business data without authorization`).

## 2. Exact 600-Second Attention SLA Persistence Verification (§22)

- Applied Migration **`055_attention_exact_warning_seconds`** (`55` total migrations) after verified `pg_dump` backup (`935,957 bytes` at `product/.runtime-local/backup-20261210-cp02/north_start_op_pre055.dump`).
- Upgraded `acceptance-general-9d39aa63` via `POST /v1/attention/policy` (`201 Created`):
  - Revision `1`: legacy `first_response_target_seconds = 900`, `breach_warning_ratio_percent = 67` (`breach_warning_elapsed_seconds = NULL`).
  - Revision `2`: `first_response_target_seconds = 900`, **`breach_warning_elapsed_seconds = 600`** (exact 10-minute warning, 15-minute breach), `workspace_working_time`, `Asia/Ho_Chi_Minh`, Mon–Sat `08:30–18:00`, `freeze_snapshot`, `reject_unknown`, `lifecycle_only`, `nextResponseMode = none`.
- Verified `acceptance-education-9d39aa63` remains strictly isolated (`404 ATTENTION_DISABLED`, `404 DISTRIBUTION_DISABLED`).

## 3. Before-and-After Measurable UX & Responsive Acceptance (§49, §50)

Measured directly on live `http://127.0.0.1:3000/v1/app/` (`product/.runtime-local/acceptance-cp02/cp02-live-acceptance.json`):

| Metric / Criterion | Before (CP-01 `3db5fba`) | After (CP-02 live runtime) |
|---|---|---|
| Unauthorized Viewer navigation links | `6` dead-end links (including `/reports`, `/operations`, `/tasks`) | **`0`** (`navHrefs`: only 6 authorized routes; direct `/reports` still protected with recovery CTA) |
| Unauthorized Sales navigation links | `3` restricted links (`/reports`, `/integrations`, `/ads`) | **`0`** (`unauthorizedNavHidden: true`) |
| Daily WorkItem completion flow (`/tasks`) | Giant cards, raw `completed`/`accepted`, full-page redirect required | **Compact table (`Bảng vận hành`)**, Vietnamese `StatusChip`, **inline `Tiếp nhận`/`Hoàn thành`/`Dời lịch`** |
| Page-level horizontal overflow across **5 viewports × 4 routes (20 checks)** (`1440×900`, `1366×768`, `1024×768`, `768×900`, `390×844`) | Pipeline Forecast pill overflowed horizontally | **`0px` overflow across all 20/20 viewport-route checks** |
| Raw technical jargon (`I-01..12`, `ADR-*`, `CE-1`, `UNKNOWN`) in ordinary Sales Customer 360 & Lead Workspace | Present across headings, banners & badges | **`0` matches** (`customer360JargonMatches: []`, `leadWorkspaceJargonMatches: []`, `overviewRawUnknown: false`) |
| Raw 36-char UUID visible above fold (Pipeline, Lead Workspace, Settings) | Visible in all 3 surfaces | **`0` visible above fold** (`pipelineRawUuidVisible: false`, `leadWorkspaceRawUuidVisible: false`, `settingsRawUuidVisible: false`) |
| Integration Center HubSpot & Callback URL safety | HubSpot in primary grid; editable redirect base URL in drawer | **HubSpot collapsed in optional section** (`hubSpotCollapsedOutOfPrimary: true`); **zero editable redirect URL** (`hasEditableRedirect: false`) |
| Authorized workspace name in header & `/v1/auth/session` | Generic `Admin`/`Manager`/`Sales`, no workspace name | `workspaceName: "General Sales (Standard 5-Stage)"` + Account Identity Menu |
| Runtime page errors across all tested personas | — | **`0` uncaught `pageerror` events** |

## 4. Owner Decisions & Next Prioritized Work (§56, §58)

1. **PR #8 Merge Authorization:** PR #8 (`candidate/controlled-pilot-01` @ `3db5fba`) remains `DRAFT / HOLD` pending Owner authorization.
2. **CP-02 Successor Review:** `candidate/controlled-pilot-02` delivers the Product Experience Transformation, exact `600s` SLA persistence (Migration `055`), P0 automation deduplication, and real-HTTP process-restart sync evidence.
3. **Optional Historical Cleanup (Requires Explicit Owner Authorization):** Decide whether to archive/purge the 1,249 pre-fix duplicate `open` test WorkItems on `acceptance-general-9d39aa63` created prior to the CP-02 deduplication patch.
4. **First Live Provider (`0/17` → `1/17`) & External LLM (`disabled`):** Remain independently gated on Owner credential entry (via UI) and budget-cap sign-off.
