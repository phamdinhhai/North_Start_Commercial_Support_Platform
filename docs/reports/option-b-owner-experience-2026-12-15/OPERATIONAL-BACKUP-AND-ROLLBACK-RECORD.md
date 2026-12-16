# Operational Backup & Rollback Record — Option B Promotion (`c19f4bd` / Migration `068`)

**Date:** 2026-12-15 ICT
**Database Target:** `postgres://127.0.0.1:55460/north_start_op` (container `ns-op-pg-55460`)

---

## 1. Verified Backup Inventory

| Backup Artifact | Path | Size (Bytes) | SHA-256 | Schema State |
|---|---|---|---|---|
| **Pre-068 Option B Backup (Primary)** | `D:\ns-backups\option-b-promote-20261215\north_start_op_pre068.sql` | `9,932,980` | `7CF6BF90196A9AA68A6F1832B4B73A4CBD131B8E27351D27E81162BD24CAFE0A` | `66` migrations, head `067_ai_budget_and_automation_action_index` |
| **Pre-067 H1 Backup (Historical)** | `D:\ns-backups\h1-promote-20261215\north_start_op_pre067.sql` | Preserved | `DCBDF48465435CB9E945F57F0D48BEF5724E7D057855369C2022CE7ECF831775` | `65` migrations, head `066_w1_quote_and_revision_integrity` |

- **Format Safety:** Created via `docker exec ns-op-pg-55460 pg_dump --clean --if-exists --no-owner --no-privileges -f /tmp/...` + `docker cp` (UTF-8 without BOM).
- **Restore Rehearsal Result:** Restored into isolated database `north_start_rehearsal_optb` with `psql -v ON_ERROR_STOP=1` -> **PASS (zero errors)**; migration `068` applied cleanly -> **PASS**; PG16 Durable Agent Runtime safety suite -> **7/7 PASS**; rehearsal DB dropped cleanly.

---

## 2. Preserved Immutable Rollback Artifacts

| Rollback Target | Release Root | Exact SHA | Migration Head |
|---|---|---|---|
| **Active Option B Runtime** | `D:\ns-runtime\releases\c19f4bdd95d0\` | `c19f4bdd95d0daf13db84374a3425e15808587c7` | `068` (`67` migrations) |
| **Immediate H1 Rollback Target** | `D:\ns-runtime\releases\ac46ae136f3c\` | `ac46ae136f3c3a2986ed95fef195396027044ef2` | `067` (`66` migrations) |
| **Historical H0 Rollback Target** | `D:\ns-runtime\releases\307ab0e90738\` | `307ab0e907388d07e7fe0299a3abf5cf75cdde49` | `066` (`65` migrations) |

---

## 3. Rollback Procedure & Post-Migration Write Reconciliation (§4.5)

Migration `068_h2_durable_agent_runtime_and_proposals` is **strictly additive**: it adds 3 new tables (`agent_run`, `agent_step`, `agent_action_proposal`) and an append-only trigger on `agent_step`, without modifying any pre-068 table schema.

### Scenario A — Emergency Code Rollback Without Destroying Post-068 Business Data (Recommended if Real Writes Occurred)
1. Stop Option B API (`PID 3412`) and sync-worker (`PID 13820`).
2. Take an **immediate safety snapshot** of `north_start_op` BEFORE any schema action:
   `docker exec ns-op-pg-55460 pg_dump -U north_start -d north_start_op --clean --if-exists --no-owner --no-privileges -f /tmp/north_start_op_pre_rollback.sql`
3. Export any post-068 rows created in `agent_run`, `agent_step`, `agent_action_proposal` (plus any executed WorkItems linked via `agent_action_proposal.executed_entity_id`) into a dated reconciliation archive before dropping `068` tables.
4. Apply the tested down migration (`068_h2_durable_agent_runtime_and_proposals.down.sql`) and remove the `068` entry from `schema_migrations` ONLY after confirming no active business data loss.
5. Start `D:\ns-runtime\releases\ac46ae136f3c\` API + sync-worker and verify `GET http://127.0.0.1:3000/health/readiness` returns `200 OK` (`migrations: ok`, `66` migrations).

### Scenario B — Full Point-in-Time Restore to Pre-068 Backup (Zero Real Business Writes Since Promotion)
1. Stop Option B API and sync-worker daemons.
2. Verify SHA-256 of `D:\ns-backups\option-b-promote-20261215\north_start_op_pre068.sql` equals `7CF6BF90196A9AA68A6F1832B4B73A4CBD131B8E27351D27E81162BD24CAFE0A`.
3. Copy the backup into `ns-op-pg-55460` and restore with `psql -v ON_ERROR_STOP=1 -U north_start -d north_start_op -f /tmp/north_start_op_pre068.sql`.
4. Start H1 immutable release `D:\ns-runtime\releases\ac46ae136f3c\` (`main.js` + `sync-worker.js`).
5. Confirm `GET /health/readiness` = `200 OK` and `GET /v1/auth/session` reports `buildSha=ac46ae136f3c`.
   *(Note: Scenario B discards synthetic demo workspaces `owner-demo-general-sales` and `owner-demo-education-telesales` created post-068 while preserving `ws-pilot-owner` and all pre-068 data identically.)*
