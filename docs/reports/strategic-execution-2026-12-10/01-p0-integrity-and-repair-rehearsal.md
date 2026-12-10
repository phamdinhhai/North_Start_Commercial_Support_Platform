# Strategic Execution 2026-12-10 — P0 Integrity & Governed Duplicate Repair Rehearsal Report (`INT-01`, `INT-02`, `INT-04`, `OPS-01`)

**Branch:** `candidate/strategic-epx-rcx-r1` (baseline `2559ffe337771f00790427d8958f9a4b94f68746`)
**Lane:** `L5+L9 (P0-REPAIR-REHEARSAL)`
**Live Operational DB Status (`127.0.0.1:55460 / north_start_op`):** **UNTOUCHED — STRICTLY READ-ONLY DRY-RUN ONLY (`mutationPerformed: false`)**
**Owner Gate:** **OD-03 explicit authorization REQUIRED before executing apply against `north_start_op`**

---

## 1. `INT-01` — Deterministic Read-Only Dry-Run Inventory & Fingerprint (`north_start_op`)

**Script:** `product/scripts/reconcile-duplicate-workitems-dry-run.mjs` (`default_transaction_read_only=on`, `BEGIN TRANSACTION READ ONLY` — zero `INSERT`/`UPDATE`/`DELETE`/DDL).

### Verified Deterministic SHA-256 Fingerprint
- **Algorithm:** `SHA-256` over canonical JSON (`version=1|workspaceId|ruleKey|sorted(retainedByLead)|sorted(workItemId,leadId,status,action)` using bytewise sort)
- **`inventoryFingerprint`:**
  ```
  8099471345a8f3c67a603965b7d5b256d47d51fab37a31d16ad93e4c03f48701
  ```
- **Determinism Proof:** Back-to-back read-only executions against `127.0.0.1:55460 / north_start_op` produced byte-identical `8099471345a8f3c67a603965b7d5b256d47d51fab37a31d16ad93e4c03f48701`.

### Exact Live Read-Only Counts (`acceptance-general-9d39aa63`, Rule `UNASSIGNED_LEAD_ALERT`)

| Metric | Verified Count |
|---|---:|
| Affected Leads in scope | `3` |
| Total matching active `policy-sla` (`UNASSIGNED_LEAD_ALERT`) WorkItems | `1,252` |
| Active `explicit-request` Sales WorkItems in `acceptance-general-9d39aa63` | `3` (`accepted`) |
| Completed `explicit-request` Sales WorkItems in `acceptance-general-9d39aa63` | `3` (`completed`) |
| Total active open WorkItems in `acceptance-general-9d39aa63` (current) | `1,255` (`1,252 + 3`) |
| **Retained canonical WorkItems (1 per Lead)** | **`3`** |
| **Proposed governed cancellations (excess duplicates only)** | **`1,249`** |
| **Excluded legitimate Sales & Education WorkItems (protected)** | **`12`** (`6` General Sales + `6` Education) |
| Migration `056_automation_occurrence_integrity` on `north_start_op` | Applied (`2026-12-10T02:35:18.524Z`); `automation_occurrence_key` column + `idx_pilot_work_item_active_occurrence` present |
| Current `automation_occurrence_key` populated on the `1,252` legacy rows | `0 / 1,252` (`NULL` on all legacy rows; `3` retained rows require backfill) |

### Evidence-Aware Canonical Retention Verification (`INT-01`)
Retention ranking explicitly prioritizes live evidence over blind age (`has_supersedes_child DESC`, `has_non_creation_audit DESC`, `has_non_system_actor DESC`, `has_occurrence_key DESC`, `has_open_governed_action DESC`, `status_rank ASC`, `recorded_at ASC`, `work_item_id ASC`):
- `leadsWithNewerEvidenceOverride`: `0`
- `duplicateCandidatesWithNonCreationAudit`: `0`
- `duplicateCandidatesWithSupersedesChild`: `0`
- `duplicateCandidatesWithHumanActor`: `0`
- `affectedLeadsWithActiveAttentionObligations`: `0`

| Lead ID | Matching Rows | Retained Canonical WorkItem ID | Proposed Occurrence Key Backfill | Proposed Cancellations | Selection Basis |
|---|---:|---|---|---:|---|
| `8cecb349-5ff6-4fcc-b103-e6a98e5c0a3c` | `489` | `6cd4dc31-593e-51ff-870e-c98fc0db55a3` | `occ:acceptance-general-9d39aa63:UNASSIGNED_LEAD_ALERT:lead:8cecb349-5ff6-4fcc-b103-e6a98e5c0a3c` | `488` | `open_governed_action_then_oldest` |
| `c78c249d-a1cc-484c-a7aa-4c47a577f04e` | `488` | `f2c9d956-a041-5098-ba1d-569d27fc5aea` | `occ:acceptance-general-9d39aa63:UNASSIGNED_LEAD_ALERT:lead:c78c249d-a1cc-484c-a7aa-4c47a577f04e` | `487` | `open_governed_action_then_oldest` |
| `f0860bd6-0ed1-4b44-a72c-c1708c27a020` | `275` | `0bd5feb5-5201-5049-8c0c-4bdfc085f773` | `occ:acceptance-general-9d39aa63:UNASSIGNED_LEAD_ALERT:lead:f0860bd6-0ed1-4b44-a72c-c1708c27a020` | `274` | `open_governed_action_then_oldest` |

---

## 2. `INT-02` — Governed Repair Apply Script & Disposable PostgreSQL 16 Rehearsal

### Artifacts Added & Registered
- **Governed Apply Script:** `product/scripts/reconcile-duplicate-workitems-apply.mjs`
  - **Fail-Closed CLI Guards (Exit Code `2`, 0 DB writes):** Requires ALL THREE of `--confirm-owner-od03`, `--expected-fingerprint <64-hex-sha256>`, and `--workspace <id>`. Missing or malformed arguments abort before connecting to PostgreSQL.
  - **Transactional Safety:** Runs inside a single PostgreSQL transaction with workspace + per-occurrence `pg_advisory_xact_lock`, `SELECT ... FOR UPDATE` on matching rows, Migration `056` index validity verification (`indisvalid AND indisready`), and live SHA-256 fingerprint match check (rolls back with exit code `2` on any drift).
  - **Non-Destructive Invariant Enforcement (I-05):** Transitions duplicates strictly to `status = 'cancelled'`, appends `work_cancelled_governed_reconciliation` + `workflow_automation_action_cancelled` + `work_occurrence_key_backfilled` `audit_record` rows, backfills `automation_occurrence_key` on the `3` retained canonical rows, and asserts `0` physical deletes and `0` fake completions before `COMMIT`.
- **PG16 Integration Test:** `product/src/infra/workflow/duplicate-workitem-reconciliation-pg.integration.spec.ts` (registered in `product/scripts/ci-integration.mjs`, `84 required suites` verified via `--check-registration`).

### Disposable PG16 Rehearsal Execution Evidence
- **Container:** Ephemeral `postgres:16-alpine` on `127.0.0.1:55469` (`ns-rehearsal-pg16-55469`, destroyed immediately after verification; `ns-op-pg-55460` and `:55432` untouched).
- **Command:** `npx vitest run src/infra/workflow/duplicate-workitem-reconciliation-pg.integration.spec.ts --reporter=verbose`
- **Result:** **2 passed / 2 total (0 skipped, 0 failed, `20.83s`)**

| Rehearsal Check | Before Repair | After Repair | Verdict |
|---|---:|---:|---|
| Active open WorkItems in General workspace | `1,255` | **`6`** (`3` retained alerts + `3` active Sales) | PASS |
| Matching active `UNASSIGNED_LEAD_ALERT` WorkItems | `1,252` | **`3`** | PASS |
| Cancelled duplicate WorkItems (`status = 'cancelled'`) | `0` | **`1,249`** | PASS |
| Completed WorkItems (`status = 'completed'`) | `3` | **`3`** (`0` fake completions) | PASS |
| Total `pilot_work_item` rows in workspace | `1,258` | **`1,258`** (`0` physical deletes) | PASS |
| Excluded legitimate Sales + Education WorkItems | `12` | **`12`** (all IDs/statuses untouched) | PASS |
| Retained canonical rows with `automation_occurrence_key` | `0` | **`3`** | PASS |
| Append-only `audit_record` (`work_cancelled_governed_reconciliation`) | `0` | **`1,249`** | PASS |
| Append-only `audit_record` (`workflow_automation_action_cancelled`) | `0` | **`1,249`** | PASS |
| Append-only `audit_record` (`work_occurrence_key_backfilled`) | `0` | **`3`** | PASS |
| Open governed actions via `WorkflowAutomationService.listActions` | `1,252` | **`3`** | PASS |
| Missing `--confirm-owner-od03` / wrong fingerprint / stale replay | Exit `2` | `0` mutations | PASS |
| Repeated scheduler ticks (+0s, +60s) post-repair | — | `actionsCreated: 0`, active stays **`6`** | PASS |
| Concurrent duplicate active `INSERT` on same occurrence key | — | Rejected (`23505`, `idx_pilot_work_item_active_occurrence`), active stays **`6`** | PASS |
| Evidence-aware retention (newer duplicate with non-creation audit) | — | Retained newer row (`retainedIsOldest: false`) | PASS |

### Backup, Restore & Rollback Verification (`OPS-01`)
1. **Logical Backup & Restore Verification on Disposable PG16:**
   - `pg_dump -Fc` produced a clean custom-format archive (`1,021,851` bytes, exit `0`).
   - `pg_restore --no-owner --no-acl` into fresh database `north_start_rehearsal_restore` exited `0`.
   - Post-restore SQL verification confirmed exact row parity: `total=1258`, `active=6`, `cancelled=1249`, `completed=3`, `keyed=3`, and `idx_pilot_work_item_active_occurrence` intact.
2. **Rollback Strategy (Two-Tier Reversibility):**
   - **Primary (Point-in-Time Restore):** Restore pre-repair `pg_dump -Fc` snapshot taken immediately before OD-03 apply (see §4 checklist).
   - **Secondary (Audited Compensating Rollback):** Because zero rows are deleted and every cancelled WorkItem records `previous_value` + `inventoryFingerprint` in `audit_record`, exact pre-repair status transitions remain fully auditable and reversible without data loss (I-05).

---

## 3. `INT-04` — Truthful Dashboard & SLA Count Audit

Audited `product/src/infra/dashboard/pg-dashboard-summary.reader.ts`, `frontend/src/modules/dashboard/Overview.tsx`, and `frontend/src/modules/dashboard/ManagerOperationalCockpit.tsx` against live `north_start_op` state (`acceptance-general-9d39aa63`):

### Findings on Live `north_start_op` State
1. **`1,255` Open WorkItems vs `3` Actionable Cockpit Exceptions:**
   - `workOpen = 1,255` (`1,252` open `policy-sla` alerts with `due_at IS NULL` + `3` accepted Sales WorkItems), while `workOverdue = 0`, `workDueToday = 0`, `workPendingAcceptance = 0`, and `managerCockpit` shows `unassignedLeads = 3`, `overdueWork = 0`, `pendingAcceptances = 0`.
   - **Defect found in `Overview.tsx`:** `workHint` rendered a dangling `"Hôm nay: 0 · Quá hạn: 0 · Chờ nhận: 0 · Tổng trong kỳ (30 ngày)"` without a number (because `workTotalInWindow` is not returned by `/v1/dashboard/summary`) and gave zero explanation of the `1,255` unscheduled/system alert items vs `0` scheduled/overdue tasks.
   - **Fix applied:** `Overview.tsx` now explicitly calculates and surfaces `Không hạn / cảnh báo mở: <N>` alongside `Hôm nay / Quá hạn / Chờ nhận`, and `ManagerOperationalCockpit.tsx` clarifies that `Cần xử lý ngay` counts immediate actionable exceptions separately from unscheduled/open alert backlog above.
2. **`Chưa bật SLA` vs `Đã bật SLA · 0 nghĩa vụ`:**
   - On `north_start_op`, `ATTENTION_ENABLED=true` and `attention_sla_policy` has active revision `2`, while `attention_obligation` has `0` rows (no external conversation channels connected yet).
   - **Defect found in `Overview.tsx` / `ManagerOperationalCockpit.tsx`:** When SLA was enabled with `0` obligations, `Overview.tsx` displayed `Theo dõi SLA: 0` with `Quá hạn SLA: 0` (conflating "no conversation obligations tracked yet" with "compliant active obligations"), and the footer hardcoded `"Nguồn dữ liệu ngoài chưa kết nối hoặc chưa đầy đủ"` even when `activeConnections > 0`.
   - **Fix applied:**
     - `Overview.tsx` distinguishes `Đã bật SLA · 0 nghĩa vụ (chưa có hội thoại nguồn ngoài)` / `Đã bật SLA · 0 nghĩa vụ phản hồi đang mở` when enabled with `0` rows vs `Chưa bật theo dõi SLA (khác với trạng thái đã bật nhưng có 0 nghĩa vụ)` when `attentionAvailable === false`, and dynamically reflects `activeConnections` in the footer.
     - `ManagerOperationalCockpit.tsx` renders `Đã bật · 0 nghĩa vụ` on SLA tiles when enabled with `0` items, clearly distinct from the `Chưa bật theo dõi SLA` chip when `value === null`.
   - **Verification:** Frontend `tsc --noEmit` passed cleanly (`Overview.tsx`: `401` lines, `ManagerOperationalCockpit.tsx`: `406` lines; both `< 500`).

---

## 4. OD-03 Production Execution Gate Checklist (Ready for Owner Sign-Off)

Execute against `127.0.0.1:55460 / north_start_op` **ONLY AFTER** explicit Owner sign-off on **OD-03**:

1. [ ] **Owner Authorization Recorded:** Explicit Owner approval referencing dry-run fingerprint `8099471345a8f3c67a603965b7d5b256d47d51fab37a31d16ad93e4c03f48701` (`1,252 -> retain 3, cancel 1,249, exclude 12`).
2. [ ] **Pre-Repair Backup Captured:** Take verified `pg_dump -Fc` snapshot of `north_start_op` (`ns-op-pg-55460`) and verify non-empty dump + `pg_restore --list` before any write.
3. [ ] **Fresh Pre-Flight Dry-Run:** Re-run `node product/scripts/reconcile-duplicate-workitems-dry-run.mjs --workspace acceptance-general-9d39aa63 --json` and confirm `inventoryFingerprint` still equals `8099471345a8f3c67a603965b7d5b256d47d51fab37a31d16ad93e4c03f48701`.
4. [ ] **Execute Governed Apply:**
   ```bash
   node product/scripts/reconcile-duplicate-workitems-apply.mjs \
     --confirm-owner-od03 \
     --workspace acceptance-general-9d39aa63 \
     --expected-fingerprint 8099471345a8f3c67a603965b7d5b256d47d51fab37a31d16ad93e4c03f48701 \
     --json
   ```
5. [ ] **Post-Apply Verification:** Confirm JSON output shows `before.workspaceActiveOpenWorkItems: 1255`, `after.workspaceActiveOpenWorkItems: 6`, `cancelledWorkItemCount: 1249`, `cancelledGovernedActionCount: 1249`, `backfilledOccurrenceKeys.length: 3`, `indexVerification.duplicateActiveOccurrenceKeys: 0`, `0` deletes, `0` fake completions, and `12` excluded legitimate records untouched.
6. [ ] **Post-Apply Dry-Run & UI Spot-Check:** Re-run read-only dry-run (confirm `matching=3`, `proposedCancellations=0`, `excludedLegitimate=12`) and verify Overview KPI reflects `6` open WorkItems (`3` retained alerts + `3` active Sales WorkItems).
