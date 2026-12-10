# CONTROLLED-PILOT-03 §5 — Non-Destructive Historical Duplicate WorkItem Reconciliation Dry-Run Report

**Mode:** `DRY_RUN_READ_ONLY` (`default_transaction_read_only=on`, `BEGIN TRANSACTION READ ONLY` — **ZERO** `DELETE`, `UPDATE`, or `INSERT` statements executed)
**Executed At (UTC):** `2026-12-10T02:15:36.697Z`
**Target Database:** `127.0.0.1:55460 / north_start_op` (PostgreSQL 16 local operational runtime; credentials omitted)
**Verification Script:** `product/scripts/reconcile-duplicate-workitems-dry-run.mjs`
**Target Workspace:** `acceptance-general-9d39aa63` (`Acceptance Only - General Sales 9d39aa63`)
**Target Rule:** `UNASSIGNED_LEAD_ALERT` (`origin = 'policy-sla'`, `status IN ('open', 'proposed', 'accepted')`)

> [!CAUTION]
> **EXECUTION AUTHORIZATION NOTICE (MANDATORY)**
> This report is a **non-destructive read-only dry-run**. **Zero rows were modified or deleted** in `north_start_op`.
> Actual governed cancellation (append-audited cancellation + superseding audit evidence per Invariant **I-05**, never hard `DELETE`) **REQUIRES SEPARATE EXPLICIT OWNER AUTHORIZATION** before execution.

---

## 1. Executive Summary & Exact Counts

| Metric | Exact Verified Count |
|---|---|
| Affected workspaces in scope | `1` (`acceptance-general-9d39aa63`) |
| Affected Leads in scope | `3` |
| Total matching active `policy-sla` (`UNASSIGNED_LEAD_ALERT`) WorkItems | `1,252` |
| **Retained canonical WorkItems (1 oldest per Lead, `recorded_at ASC, id ASC`)** | **`3`** |
| **Proposed governed cancellations (excess duplicates only)** | **`1,249`** |
| Downstream `pilot_work_item.supersedes_work_id` references (all matching) | `0` |
| Downstream `pilot_work_item.supersedes_work_id` references (duplicate candidates) | `0` |
| Downstream `audit_record` entity references (`automation_work_item_created` on duplicate candidates) | `1,249` (out of `1,252` total matching) |
| Downstream `audit_record` governed action references (`workflow_automation_action_created` on duplicate candidates) | `1,249` (out of `1,252` total matching) |
| **Excluded legitimate Sales & Education WorkItems (untouched)** | **`12`** (`6` General Sales + `6` Education) |

---

## 2. Per-Lead Retention & Proposed Governed-Cancellation Plan

Retention rule: retain the **earliest recorded** WorkItem (`ORDER BY recorded_at ASC, id ASC`) per Lead as the single canonical active obligation (`1` per Lead); propose **governed cancellation** (append-audited, reversible, zero `DELETE`) for the remaining `count - 1` duplicate rows.

| Lead ID | Display Name | Lead Status | Owner | Matching `policy-sla` Rows | Retained Canonical WorkItem ID (1 per Lead) | Proposed Governed Cancellations | First Recorded (UTC) | Last Recorded (UTC) |
|---|---|---|---|---:|---|---:|---|---|
| `8cecb349-5ff6-4fcc-b103-e6a98e5c0a3c` | `CP01 Automation Verification Lead` | `New` | `NULL` (unassigned) | `489` | `6cd4dc31-593e-51ff-870e-c98fc0db55a3` | `488` | `2026-12-09T13:17:10.997Z` | `2026-12-09T17:28:15.654Z` |
| `c78c249d-a1cc-484c-a7aa-4c47a577f04e` | `CP01 Automation Verification Lead` | `New` | `NULL` (unassigned) | `488` | `f2c9d956-a041-5098-ba1d-569d27fc5aea` | `487` | `2026-12-09T13:17:46.527Z` | `2026-12-09T17:28:16.059Z` |
| `f0860bd6-0ed1-4b44-a72c-c1708c27a020` | `CP01 Automation Verification Lead` | `New` | `NULL` (unassigned) | `275` | `0bd5feb5-5201-5049-8c0c-4bdfc085f773` | `274` | `2026-12-09T15:05:11.545Z` | `2026-12-09T17:28:16.498Z` |
| **Total** | — | — | — | **`1,252`** | **`3` retained** | **`1,249` proposed** | — | — |

---

## 3. Downstream References Audit

| Reference Surface | All Matching (`1,252`) | Duplicate Candidates (`1,249`) | Impact Assessment |
|---|---:|---:|---|
| `pilot_work_item.supersedes_work_id` | `0` | `0` | No active or historical rescheduling/supersession chain references any duplicate row. |
| `audit_record` (`entity_type = 'commercial-event'`, `event_type = 'automation_work_item_created'`, `entity_id = work_item.id`) | `1,252` | `1,249` | Append-only history (**I-05**). Must NEVER be deleted or overwritten; governed cancellation will append superseding cancellation events. |
| `audit_record` (`entity_type = 'workflow-automation-action'`, `event_type = 'workflow_automation_action_created'`, `new_value->>'workItemId'`) | `1,252` | `1,249` | Each duplicate WorkItem has a paired `open` governed action audit entry (`0` resolved/cancelled). Upon Owner authorization, each cancelled duplicate WorkItem should have its paired governed action transitioned to `cancelled` via `workflow_automation_action_cancelled` (append-only) referencing the retained canonical WorkItem ID. |

---

## 4. Excluded Legitimate Sales & Education Records (Protected — Untouched)

All **12** non-duplicate `explicit-request` WorkItems across General Sales and Education acceptance workspaces are explicitly excluded from the reconciliation scope:

### Summary by Workspace, Origin & Status

| Workspace | Origin | Status | Row Count | Distinct Leads |
|---|---|---|---:|---:|
| `acceptance-education-9d39aa63` | `explicit-request` | `accepted` | `3` | `3` |
| `acceptance-education-9d39aa63` | `explicit-request` | `completed` | `2` | `2` |
| `acceptance-education-9d39aa63` | `explicit-request` | `open` | `1` | `1` |
| `acceptance-general-9d39aa63` | `explicit-request` | `accepted` | `3` | `3` |
| `acceptance-general-9d39aa63` | `explicit-request` | `completed` | `3` | `3` |
| **Total Excluded** | — | — | **`12`** | **`6`** |

### Excluded Record Inventory

| Workspace | WorkItem ID | Lead ID | Display Name | Origin | Status | Recorded At (UTC) |
|---|---|---|---|---|---|---|
| `acceptance-education-9d39aa63` | `99625189-23cc-46ad-a687-2a503501c609` | `5ce21ab2-0e0b-47b0-baac-513179e22db0` | `Pilot Hoc Vien N3` | `explicit-request` | `accepted` | `2026-12-09T05:37:12.683Z` |
| `acceptance-education-9d39aa63` | `55cfde94-62fa-44d8-8793-cefa49bbc4e1` | `5ce21ab2-0e0b-47b0-baac-513179e22db0` | `Pilot Hoc Vien N3` | `explicit-request` | `open` | `2026-12-09T05:37:15.942Z` |
| `acceptance-education-9d39aa63` | `eb5e6b4b-1f14-4912-9fa3-3354ef8a2cb6` | `9b4a3b1e-1fe1-45b1-80fb-4ddfb16bf8c4` | `Edu Lead 20261209070836` | `explicit-request` | `accepted` | `2026-12-09T07:08:53.858Z` |
| `acceptance-education-9d39aa63` | `41375b6d-9691-4736-9474-ce0e3d3f938b` | `9b4a3b1e-1fe1-45b1-80fb-4ddfb16bf8c4` | `Edu Lead 20261209070836` | `explicit-request` | `completed` | `2026-12-09T07:08:57.419Z` |
| `acceptance-education-9d39aa63` | `bb020bdb-de91-4d58-8c99-2b7501930b0e` | `d723a74b-3404-4597-b4b5-544a5e53c898` | `Edu Lead 20261209071505` | `explicit-request` | `accepted` | `2026-12-09T07:15:21.029Z` |
| `acceptance-education-9d39aa63` | `40357bb5-4ebe-4e79-b19b-0c29e3d57722` | `d723a74b-3404-4597-b4b5-544a5e53c898` | `Edu Lead 20261209071505` | `explicit-request` | `completed` | `2026-12-09T07:15:23.813Z` |
| `acceptance-general-9d39aa63` | `ea98d720-5cfa-4837-91ed-61e93b9878cf` | `0a911bd9-31fd-47b1-8a6e-269836c9d47f` | `Le Hoang Nam` | `explicit-request` | `accepted` | `2026-12-09T05:37:37.940Z` |
| `acceptance-general-9d39aa63` | `ba83ef20-d3eb-4876-82ee-3d8d0156fac8` | `0a911bd9-31fd-47b1-8a6e-269836c9d47f` | `Le Hoang Nam` | `explicit-request` | `completed` | `2026-12-09T05:37:41.015Z` |
| `acceptance-general-9d39aa63` | `fa01eb2e-56ab-432f-87c4-7078612fd381` | `da9cae60-8289-461f-8e87-eef4935baf05` | `General Lead 20261209070836` | `explicit-request` | `accepted` | `2026-12-09T07:08:43.023Z` |
| `acceptance-general-9d39aa63` | `06c2c209-e5d5-4888-8394-1c49c7f5e727` | `da9cae60-8289-461f-8e87-eef4935baf05` | `General Lead 20261209070836` | `explicit-request` | `completed` | `2026-12-09T07:08:45.562Z` |
| `acceptance-general-9d39aa63` | `bb04b013-20bc-41a4-bad7-ad84a9ebfb1c` | `016b7d8a-3be3-4606-8ff1-5dbc529ba92b` | `General Lead 20261209071505` | `explicit-request` | `accepted` | `2026-12-09T07:15:10.116Z` |
| `acceptance-general-9d39aa63` | `d90f0db1-903c-4783-a8cb-27f5c8ca96a9` | `016b7d8a-3be3-4606-8ff1-5dbc529ba92b` | `General Lead 20261209071505` | `explicit-request` | `completed` | `2026-12-09T07:15:12.615Z` |

---

## 5. Governance & Next Steps

1. **No database mutations performed** during this dry-run (`mutationPerformed: false`).
2. **Prevention shipped in Migration `056` (§4):** Typed `automation_occurrence_key` + partial unique index `idx_pilot_work_item_active_occurrence` + unbounded `findOpenGovernedActionByOccurrenceKey` prevent any recurrence of rolling-window or >50-action duplication.
3. **Separate Owner authorization required:** Before applying Migration `056` and executing governed cancellation of the `1,249` duplicate rows in `north_start_op` (and backfilling `automation_occurrence_key` on the `3` retained canonical rows), obtain explicit Owner approval referencing this dry-run inventory.
