# OD-02C — Controlled Local Promotion & Lossless Rollback Packet

**Document Class:** Operational Qualification & Change-Control Packet (OD-02C)  
**Date:** 2026-12-17 UTC (2026-12-17 ICT)  
**Release Scope:** Controlled local loopback promotion (`http://127.0.0.1:3000/v1/app/`, `north_start_op` on `127.0.0.1:55460`)  
**Decision Status:** **HOLD — Awaiting Explicit Owner OD-02C Authorization** (zero operational mutation performed by this packet)  
**Primary Evidence Bundle:** `C:\Users\admin\AppData\Local\NorthStart\GR03\2026-12-16\op-qual-2026-12-17\a3-latency-and-rto-benchmark.json`

---

## 17 December 2026 | Commercial Stable Local Promotion EXECUTED & VERIFIED (`b426fba`)

**PROMOTED & VERIFIED (Local Loopback Only — Public Production remains NO-GO).** Exact executable candidate **`b426fba4e8f5989462d49d9f51e4985c0748d284`** ([CI 50017862845](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50017862845) 4/4 SUCCESS) is now serving **`http://127.0.0.1:3000/v1/app/`** from immutable release `D:\ns-runtime\releases\b426fba4e8f5` (PID `13280`, backend `migrationsManifestSha256: 6309865d9542ea64487e98eaf75d3bb9baa0b2f40f1847dc09d661475b71e347`, frontend `indexHtmlSha256: b49b124ca692afd435b217b2149c8f467d3a4a420c747bbd7b4f4fe4803c82aa`, 78 assets).

- **Pre-Cutover Rehearsal (`b426fba-precutover-rehearsal.json`):** DB-only restore + `070` = `3.35 s`; `b426fba` full-service start → ready = `2.95 s`; `0d569fa` app-only rollback start → ready (retaining populated `070`) = `3.19 s` (`retainedCopilotRows: 1`, `retainedAdsRows: 2037`); `WORKFLOW_AUTOMATION_WORKER_WORKSPACES` cleared; standalone worker launch refused (`CAPABILITY_DISABLED`).
- **Pre-Cutover Verified Backup & Cutover:** Quiesced `0d569fa` (PID `25276`, `0` active DB writers), captured read-only `pre-cutover-069-b426fba.dump` (`4,551,680` bytes, `1,181 ms`, `pg_restore --list` PASS, SHA-256 `dcb1b83b8858ac719683ce5e4db87d54439459223befb78520e122fa5d187c54`), applied migration `070_copilot_thread_history`, started `b426fba4e8f5` (`4.19 s` migrate + start; **`7.76 s` total cutover outage**).
- **Live Post-Cutover Verification (`b426fba-cutover-verification.json`):** Real Keycloak `:8081` OIDC login (`authenticated: true`), `capabilityProfile: "commercial_stable"`, `11/11` Commercial Core routes `200 OK`, `14/14` disabled AI/Automation/Agent/MCP/Sync routes `403 CAPABILITY_DISABLED`, Viewer RBAC (`200`/`403`/`403`), cross-workspace rejected (`400 AMBIGUOUS_AUTHENTICATION`), live Ads UI displaying all `2,037` rows (`UNKNOWN` completeness), live AI Center UI showing truthful disabled banner (`0` page errors). Previous release `0d569fa48481` remains intact at `D:\ns-runtime\releases\0d569fa48481` (note: rollback to `0d569fa` restores prior deterministic AI surfaces with external models disabled and worker OFF; do not treat `0d569fa` as Commercial Stable).

## 17 December 2026 | Earlier Controlled local decision (`d4f2b2f`)

**HOLD.** The frozen product is `d4f2b2f3e1b81c7b5730ed84d484fa8cbc319d39`. [CI 49980220172](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49980220172) passed all four jobs, including PostgreSQL, browser operator workflow and backup/restore. The local app continues to serve `0d569fa48481953ce134e389aacb0a96907ac968` on port 3000 with schema 069. Keep the worker stopped. Its configured workspace list includes four workspaces.

Independent offline v9 failed with 141/200 strict, 62/98 useful and grounded, 62/76 correct abstentions, 9/200 prohibited echoes and 0/24 successful within-conversation follow-ups. Observed unauthorized disclosures and actions were both 0/200. Exposed v8 replay reached 210/210. The 20-case OD-06 loopback had four full-response echoes in each arm. No external model calls were made. All sources and results have their own execution identities in [the evidence manifest](evidence-manifest.json).

## Prior qualification records

## 1. Running Runtime vs. Candidate Build Reconciliation

The operational baseline is `0d569fa48481953ce134e389aacb0a96907ac968`. CI run `49961486117` passed all four jobs on `f7cdefec79519e5304a9ebd102b8f7c8eb452e2d`. Its migration-manifest SHA-256 is `b3b28c8bc7bbcc65dc4d717d961f60ef946fb3eec1c059a73b0fba5fed3d6204` and frontend index SHA-256 is `a757637e5c57a5a0ebec280de9e075c7322ba1c6d8bff8b7828056fbbcba3c00`. Production code and frontend trees match the subsequent governance commit `78a953150c827d3677e8cd915fdee67bfa50f2ba`.

**OD-02C remains HOLD.** The fresh v8 safety and abstention gates failed on that exact product. A deterministic-only preview still runs the failing code. A scoped profile requires evidence that every affected entry point is disabled server-side, or a qualified successor with fresh acceptance. Request explicit Owner authorization after completing the applicable gates. The measured 2.44 s covers only database restore and migration. The rollback hash comparison covers three seeded history rows in a disposable clone.

### Historical rehearsal identities

| Dimension | Running `LIVE-OP` Baseline (Frozen) | Hosted-CI-Green Candidate (`af27554`) | Latest Integrated Source HEAD (`03c5a75`) |
|---|---|---|---|
| **Git Commit SHA** | `0d569fa48481953ce134e389aacb0a96907ac968` | `af275541c7bf84e4d5f4a7a404ca7d714ca654a6` | `03c5a758a9284fee67eada21e66acee718fa981d` |
| **Branch / Authority** | Local immutable release directory | `origin/candidate/gr03-pdx-integrated` | `candidate/gr03-pdx-integrated` (`af275541 → 03c5a75`, +8 commits) |
| **Listener & PID** | `http://127.0.0.1:3000/v1/app/`, PID `25276` (started `2026-12-16T13:27:25.710Z`) | Not promoted | Not promoted |
| **PostgreSQL Target** | `127.0.0.1:55460/north_start_op` (PostgreSQL `16.15`) | Rehearsed on disposable PG `16.15` clone | Rehearsed on disposable PG `16.15` clone (`bench_a3_20261217`) |
| **Applied Migrations** | `68` (`058` historically absent), head `069_external_v2_account_first_connections` | `69`, head `070_copilot_thread_history` (`+1` additive table + index) | `69`, head `070_copilot_thread_history` (`+1` additive table + index) |
| **Migrations Manifest SHA-256** | `386fd51c8034302601a4ec9cfbe26fac0b819c82d2461ccacc308ea9435bf531` | `fa35eb64d362d242de41e5d3b3bedf58d94d20d82df64cf7b93d4956769156b7` | `ef9ac728bc71b8477d4c3bef24e2a43f940e58fba3647e5ce7fa5fa71541ded0` |
| **Frontend Entry HTML SHA-256** | `430e722038d35e53c3d82b6e81457b05e2da8f0d92fe9e72a92dabe01a9e4bb0` (`72` assets) | `af0b5013bc00b10a9de0c76927a2a3a13106526177b63ee03d058a6f931f2559` | `1ce220ab01f59eaf84fb9ddae8decf1dc487aec38b00c34a9fda5b798833bcda` (`79` assets) |
| **Background Sync Worker** | **OFF** (restored runtime `worker: "off"`) | Must remain **OFF** at cutover | Must remain **OFF** at cutover |
| **External Model Provider** | **DISABLED** (`modelMode: "disabled_process_override"`) | Must remain **DISABLED** (`MODEL_PROVIDER_MODE=disabled`) | Must remain **DISABLED** (`MODEL_PROVIDER_MODE=disabled`) |
| **Hosted CI Status** | Historical PR #9 runs green (`49742450218` / `49742443436`) | **4/4 SUCCESS** (GitHub Actions run `49859095515`) | **NOT YET RUN** after post-`af27554` repairs (`058e98e..03c5a75`) |
| **Local PG 16 Integration (`55501`)** | N/A (frozen baseline) | Verified in Hosted CI `49859095515` + op-clone rehearsal | **PASS — 0 skips** (`21/21` Vitest PG specs in `3.35s` + `13/13` restore-rehearsal in `10.32s`) |

The preceding table retains the identities used in the earlier rehearsal. Current candidate selection follows the OD-02C decision at the start of this packet.

### Migration `069 → 070` Delta Analysis

Migration `070_copilot_thread_history` (`product/migrations/070_copilot_thread_history.up.sql`) is strictly **additive** and zero-rewrite on existing tables:
- Creates table `copilot_thread_history (id UUID PRIMARY KEY, membership_id UUID NOT NULL REFERENCES memberships(id), created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, archived BOOLEAN NOT NULL DEFAULT FALSE, head_turn INTEGER NOT NULL CHECK (head_turn > 0), content JSONB NOT NULL)`.
- Creates covering composite index `copilot_thread_history_owner_recent ON copilot_thread_history (membership_id, updated_at DESC, id DESC)`.
- Acquires a brief `SHARE ROW EXCLUSIVE` lock on `memberships` to add the foreign-key constraint; on the real cloned operational database, the entire `Migrator.up()` execution took **`178.91 ms`**.
- **Backward compatibility with `0d569fa48481`:** Baseline `0d569fa48481` does not query `copilot_thread_history` and tolerates the additive table safely if the API binary is rolled back while retaining migration `070`.

---

## 2. CRITICAL Pre-Cutover Security & Execution Boundary Finding

### Critical Finding: `WORKFLOW_AUTOMATION_WORKER_WORKSPACES` Scope Exposure

Inspection of the local operational runtime configuration and worker entrypoint (`product/src/scripts/sync-worker.ts`) identified a high-severity operational hazard that **must be actively gated before cutover**:

1. **Four-Workspace Worker Scope Includes Live Data:** The local environment variable `WORKFLOW_AUTOMATION_WORKER_WORKSPACES` enumerates **4 workspaces, including the live-data workspace (`owner-demo-education-telesales`)**, which holds 2,037 real Ads observations, 620 Pancake receipts, 468 Leads, and active encrypted credentials for Meta, TikTok, and Pancake.
2. **Pending Due Sync Retry Job:** Read-only operational inspection (`runtime-restoration-readonly-2026-12-16.json`) confirms `owner-demo-education-telesales` has `1` sync job in state `retryScheduledDue` (`completed: 17, retryScheduled: 1, retryScheduledDue: 1, activeRecurringSchedules: 0`).
3. **Blast Radius If Worker Starts Unchecked:** Starting the standalone worker (`dist/scripts/sync-worker.js`) without verifying disabled flags would:
   - Immediately claim the `retryScheduledDue` sync job and initiate live provider reads against external APIs.
   - If `WORKFLOW_AUTOMATION_WORKER_ENABLED=true`, evaluate scheduled workflow automation rules against all 4 workspaces in `WORKFLOW_AUTOMATION_WORKER_WORKSPACES` — including `owner-demo-education-telesales` — without Owner authorization for live automated rule execution.

### Server-Enforced Disabled Boundaries (Code-Verified)

The application enforces fail-closed runtime boundaries at the server layer when configured properly:

| Boundary | Required Pre-Cutover Setting | Server-Enforced Code Proof | Failure Mode |
|---|---|---|---|
| **Standalone Sync / Automation Worker** | Process **NOT STARTED** (`worker: off`) | Standalone entrypoint (`product/src/scripts/sync-worker.ts`) is separate from HTTP API (`main.js`); HTTP API does not boot the polling loop. | No recurring sync ticks or scheduled rule ticks can run while worker process is stopped. |
| **Workflow Automation Evaluation** | `WORKFLOW_AUTOMATION_WORKER_ENABLED=false` (and clear/audit `WORKFLOW_AUTOMATION_WORKER_WORKSPACES`) | `sync-worker.ts:79-85`: `const automationEnabled = process.env.WORKFLOW_AUTOMATION_WORKER_ENABLED === 'true';` — strict equality check; any other value forces `automationWorkspaces = []` and `workflowAutomation = null`. | Fail-closed: scheduled automation tick cannot execute even if workspace list is populated. |
| **External LLM / Model Provider** | `MODEL_PROVIDER_MODE=disabled` | `http-model-provider.ts:463-469`: `createConfiguredModelProvider` defaults empty/`disabled` to `DISABLED_MODEL_PROVIDER` and throws `400 PROVIDER_UNAVAILABLE` on any unrecognized mode. | Fail-closed: zero external HTTP LLM calls, zero PII egress, USD 0.00 spend. |
| **External Provider Writes** | Zero outbound write flags enabled | Platform invariants **I-03** (AI draft-only), **I-10/I-11** (CRM/connector anti-corruption), and **I-12** (raw immutable). Outbound provider write capabilities remain unimplemented/prohibited. | Fail-closed: connectors are read-only acquisition; no autonomous provider mutation. |
| **Immutable Migration Manifest** | `NORTH_START_REQUIRE_IMMUTABLE_MANIFEST=true` | `migrator.ts:47-98,123-138`: verifies every `.up.sql` and `.down.sql` SHA-256 against `dist/migrations-manifest.json` and rejects extra or altered files. | Fail-closed: process refuses to migrate if build artifacts or SQL files are tampered with. |
| **Copilot Membership & Role Fence** | Built-in (`PgCopilotThreadStore`) | `pg-copilot-thread.store.ts:5-9,48-65`: locks active `memberships` + `platform_user` (`FOR SHARE OF m, u`) and enforces `ownerRole` + 30-day retention on every read/write/archive/delete (`403` on revoked/changed grant). | Fail-closed: stale sessions or revoked memberships cannot read or append Copilot history. |

### Pre-Cutover Environment Verification Checklist (Secret-Free)

Before launching the candidate release, the operator MUST verify each gate using boolean/non-secret checks (never dump raw `.env` contents or tokens to logs/terminals):

- [ ] Confirm standalone worker process is **stopped** (`0` running `sync-worker` processes; stale `worker-state.json` absent or `status: "stopped"`).
- [ ] Confirm `WORKFLOW_AUTOMATION_WORKER_ENABLED` is explicitly `false` (or unset) and flag `WORKFLOW_AUTOMATION_WORKER_WORKSPACES` for cleanup before any future worker enablement.
- [ ] Confirm `MODEL_PROVIDER_MODE` is explicitly `disabled` (zero external LLM execution).
- [ ] Confirm `NORTH_START_REQUIRE_IMMUTABLE_MANIFEST=true` and `dist/migrations-manifest.json` SHA-256 matches the exact approved release SHA.
- [ ] Confirm zero external write flags are configured and `PROVIDER_EXECUTION_MODE` is not invoked for live writes.
- [ ] Confirm `north_start_op` (`127.0.0.1:55460`) pre-cutover read-only backup (`pg_dump -Fc`) is completed, non-empty, and SHA-256 recorded.
- [ ] Confirm `C:` and `D:` free disk headroom exceeds `5 GB` each and host free RAM is verified before release build/restart.

---

## 3. Measured Operational Qualification Evidence (PG 16 + A3 Rehearsal)

### 3.1 PostgreSQL 16 Integration Qualification (0 Skips)

Executed on `2026-12-17` against live disposable PostgreSQL `16.15` (`ns-unified-qa-pg`, `127.0.0.1:55501/north_start_ci`) with `TEST_DATABASE_URL` populated:

| Suite | File / Command | Passed | Failed | Skipped | Duration |
|---|---|---:|---:|---:|---:|
| Copilot Durable History PG | `src/infra/assist/pg-copilot-thread.store.integration.spec.ts` | 4 | 0 | 0 | `609 ms` |
| Ads Sync PG | `src/infra/sync/pg-ads-sync.integration.spec.ts` | 7 | 0 | 0 | `1,802 ms` |
| Workflow Automation PG | `src/infra/automation/pg-workflow-automation.store.integration.spec.ts` | 1 | 0 | 0 | `609 ms` |
| Ads Reporting CTE/Keyset PG | `src/infra/postgres/ads-reporting.integration.spec.ts` | 9 | 0 | 0 | `771 ms` |
| **Vitest PG16 Subtotal** | **4 files** | **21** | **0** | **0** | **`3.35 s`** |
| Backup/Restore Contract (`GR02-H-03`) | `node --test scripts/restore-rehearsal.test.mjs` (4 suites, incl. `070`) | **13** | **0** | **0** | **`10.32 s`** |

### 3.2 Measured Backup, Restore RTO & Lossless Rollback Rehearsal

Executed on `2026-12-17T02:14:40Z` using a fresh strictly read-only `pg_dump -Fc` (`PGOPTIONS='-c default_transaction_read_only=on'`) from `ns-op-pg-55460/north_start_op` restored into disposable `bench_a3_20261217` on `ns-unified-qa-pg:55501` (subsequently dropped and verified absent):

| Rehearsal Step | Measured Value | Verification Artifact / Proof |
|---|---|---|
| Read-only `pg_dump -Fc` (`north_start_op`) | **`714.77 ms`**, `4,551,680` bytes (~4.34 MiB) | `op-qual-2026-12-17\op-backup.dump`, SHA-256 `49af34eb658da6c54c9be43a5e3e1973f0ec4e3614577910659f35775cbf7d37` |
| `pg_restore --no-owner --no-privileges --exit-on-error` | **`2,261.89 ms`** | Restored `68` migrations, head `069_external_v2_account_first_connections` |
| Manifest SHA-256 verify + `Migrator.up()` (`069 → 070`) | **`178.91 ms`** | Verified `69` migrations, applied `070_copilot_thread_history` |
| Post-restore `ANALYZE` | **`721.65 ms`** | Planner statistics refreshed across all restored tables |
| **Measured DB Rehearsal RTO (Restore + `070`)** | **`2,440.80 ms` (`2.44 s`)** | `3,162.45 ms` (`3.16 s`) including full-DB `ANALYZE` |
| **Operational RPO (Pre-Cutover Freeze Window)** | **`0` transactions** | Achieved when API PID `25276` is stopped cleanly before final pre-cutover `pg_dump` |
| **Operational RPO (Post-Cutover Live Writes)** | **Non-zero if naive dump restore used** | **PROHIBITED** without exporting/reconciling post-cutover rows (see §4) |
| `070.down.sql` Fail-Closed Guard (3 seeded threads) | **BLOCKED (PASS)** | Raised exact exception: `Copilot history exists: retain migration 070 and reconcile before downgrade`; `3/3` rows + head `070` preserved |
| Audited Lossless Export (`copilot_thread_history` → JSON + SQL) | **`3.96 ms`** (`3/3` rows) | JSON SHA-256 `d74dcdef2b8322442f1e1eb8e166d7b15f2455842895f555dc8ec14ce850802f`; SQL SHA-256 `8302f3294916c8e6c6aa0c06cb41ee26c6e5692b1a1e29a2a1c2ffae8ed957b8` |
| Authorized Downgrade `070 → 069` (after verified export) | **`11.37 ms`** | Returned cleanly to `68` migrations, head `069_external_v2_account_first_connections` |
| Forward Re-Apply `070` + SQL Re-Import | **`162.93 ms`** (`3/3` rows) | `losslessHashMatch: true` (before & after canonical SHA-256 `5af6ecca91646b02a7c6c8848b1c27ede374980500a150243551f3c66b89088b`) |

> **Note on Full End-to-End Cutover RTO:** Database restore + migration `070` + `ANALYZE` is **`3.16 s`** at the current 4.34 MiB dump size. Including graceful API stop, binary pointer switch, NestJS bootstrap, and `/health/readiness` verification, total local service restart RTO is bounded under **30 seconds** (excluding Keycloak container restore, which remains a separate operational exercise).

---

## 4. Lossless Rollback & Forward-Repair Strategy

### Core Rule: Zero Silent Data Loss

**NEVER** silently clear, truncate, or drop `copilot_thread_history` (or overwrite `north_start_op` with a pre-cutover dump after post-cutover writes have occurred). Migration `070_copilot_thread_history.down.sql` enforces this at the database layer via an `ACCESS EXCLUSIVE` lock and fails closed if even 1 row exists.

### Strategy Hierarchy (In Order of Preference)

1. **Tier 1 — Forward-Repair (Preferred Default for Post-Cutover Defects):**
   - Keep `north_start_op` at migration head `070_copilot_thread_history` (`69` migrations).
   - Preserve all post-cutover CRM, Lead, Audit, and `copilot_thread_history` records intact.
   - Apply a targeted hotfix commit, pass CI, and promote forward.
2. **Tier 2 — App-Only Binary Switchback (Keep Schema at `070`):**
   - If the new release exhibits a runtime regression shortly after cutover and immediate rollback to `0d569fa48481` is required, stop the candidate process and restart the preserved immutable `0d569fa48481` release directory **without downgrading schema `070`**.
   - Because `070` is strictly additive (`copilot_thread_history` is unused by `0d569fa48481`), zero operational data or Copilot history is lost, and any post-cutover threads remain durably stored for the next forward release.
   - Verify `0d569fa48481` startup does not reject unknown applied migration `070` on a disposable clone before exercising Tier 2 in an emergency; if the older binary enforces strict manifest head equality, use Tier 3.
3. **Tier 3 — Audited Export + Authorized Schema Downgrade (`070 → 069`) + Binary Switchback:**
   - **Mandatory precondition:** Export every row in `copilot_thread_history` to both canonical JSON and idempotent SQL (`ON CONFLICT (id) DO NOTHING`) outside the database, record row count + canonical SHA-256 + artifact SHA-256s, and verify export readability.
   - Only after Owner/operator verifies the lossless export checksums: explicitly drain `copilot_thread_history` inside an audited maintenance window, execute `Migrator.down(1)` (`070 → 069`, verified `11.37 ms`), and restart `0d569fa48481`.
   - Retain the exported SQL/JSON artifact under access-controlled storage so the next forward promotion re-imports all preserved threads (`losslessHashMatch: true`).
4. **Tier 4 — Full Pre-Cutover `pg_restore` (Last Resort — Catastrophic Corruption Only):**
   - Permitted **only** if zero post-cutover writes occurred (e.g., cutover failed during startup before serving traffic) **or** if all intervening post-cutover rows across all tables have been explicitly exported and reconciled. Restoring a pre-cutover dump over live post-cutover writes causes data loss (RPO > 0) and requires explicit Owner authorization.

---

## 5. Cutover Edge Cases, Race Conditions & Stop Conditions

### Cutover Race, Partial Startup, Stale Session & Worker Lease Controls

| Risk Vector | Mitigation & Operational Control |
|---|---|
| **Cutover Race / Dual-Writer Startup** | Stop running API PID `25276` cleanly (`SIGTERM`) and confirm port `3000` is unbound before taking the final pre-cutover `pg_dump` and starting the candidate release. `Migrator.up()` wraps every migration in `pg_advisory_xact_lock(hashtext(version))` + in-lock re-check (`migrator.ts:204-212`), preventing partial DDL even if two processes race. |
| **Partial Startup / Corrupt Artifact** | Set `NORTH_START_REQUIRE_IMMUTABLE_MANIFEST=true`. Any missing or altered `.sql` file fails closed before DB mutation. Retain the entire `0d569fa48481` immutable release directory untouched on disk until post-promotion verification succeeds. Gate cutover completion on `GET /health` (`200`) and `GET /health/readiness` (`200`). |
| **Stale Browser Sessions & Role Changes** | `browser_session` and `browser_login_transaction` live in PostgreSQL (`north_start_op`), surviving API restarts cleanly. `PgCopilotThreadStore` re-checks active `memberships` and `platform_user` (`FOR SHARE OF m, u`) on every operation; any revoked user or role change fails closed with `403`. After cutover, hard-refresh (`Ctrl+Shift+R`) to ensure the browser loads the new hashed frontend bundle (`index.html` SHA-256) rather than stale cached JS. |
| **Worker Lease & Stray Background Execution** | Confirm `0` running `sync-worker` processes before and after cutover. Do **not** start `sync-worker` during OD-02C promotion. If a future Owner decision authorizes starting the worker, first sanitize `WORKFLOW_AUTOMATION_WORKER_WORKSPACES` and review the `1` `retryScheduledDue` sync job; expired leases recover deterministically via `RecurringSyncWorkerService.runTick` (`recoveredLeases`). |

### Mandatory Stop / Abort Conditions

Abort cutover immediately and hold at `0d569fa48481` if **any** of the following occur:
1. Pre-cutover read-only `pg_dump -Fc` fails, produces `< 1 MB` or `0` bytes, or fails `pg_restore --list` integrity check.
2. `dist/migrations-manifest.json` SHA-256 or candidate Git commit SHA does not match the exact Owner-approved release identity.
3. Unexpected migration count (must be `68` pre-cutover, `69` post-cutover) or unexpected migration head (must be `069` pre-cutover, `070` post-cutover).
4. Any `sync-worker` process is detected running, `WORKFLOW_AUTOMATION_WORKER_ENABLED` is `true`, or `MODEL_PROVIDER_MODE` is not `disabled`.
5. `GET /health/readiness` does not return HTTP `200` with database & migrations ready within `30 s` of candidate start.
6. Any cross-workspace record visibility, unexpected `500` on `/v1/ads/reporting` or `/v1/source-integrations/conversations`, or Viewer RBAC bypass is observed during post-promotion verification.

---

## 6. Post-Promotion "Owner Start Here" Verification Steps

Execute these strictly read-only / non-destructive verification checks immediately after Owner-authorized OD-02C cutover on `http://127.0.0.1:3000/v1/app/`:

1. **Runtime & Build Identity Check:**
   - Verify `GET http://127.0.0.1:3000/health` and `GET http://127.0.0.1:3000/health/readiness` return HTTP `200` with `migrationsCount: 69` and head `070_copilot_thread_history`.
   - Confirm API process is listening on `127.0.0.1:3000`, `worker` remains **OFF**, and external model mode remains **DISABLED** (`MODEL_PROVIDER_MODE=disabled`).
2. **OIDC Sign-In & Workspace Scope Check:**
   - Sign in via local OIDC (`:8081`, realm `north-start`) into an authorized workspace; confirm session loads cleanly without raw JSON errors and hard-refresh serves the new frontend bundle.
3. **Marketing Intelligence (`/ads`) Full-Scope CTE Verification:**
   - Open `/ads` in the workspace holding live Ads rows (`owner-demo-education-telesales`, read-only inspection only).
   - Confirm summary reflects all **`2,037` rows** (`38` Meta + `1,999` TikTok, `scope: full`, zero silent 100-row truncation), normalized `VND` currency buckets, explicit `UNKNOWN` completeness disclosure, and working keyset "Load more" pagination beyond row 50/100.
4. **Omnichannel Inbox (`/inbox`) Projection Check:**
   - Open `/inbox` and confirm the first `50` conversations load cleanly with continuation cursor intact and `UNKNOWN` completeness / `UNVERIFIED` markers preserved.
5. **Commercial Stable Disabled AI & Migration `070` Preservation Check (DO NOT Invoke Copilot):**
   - Verify `GET /v1/auth/session` reports `capabilityProfile: "commercial_stable"` and `capabilities.aiCopilot === false`.
   - Verify AI / Copilot / Automation / Agent / Gateway / MCP / Live-Sync routes fail closed server-side with HTTP `403 { "code": "CAPABILITY_DISABLED" }`.
   - Verify UI renders disabled states truthfully in Navigation, `/ai-center`, and `UniversalCopilotDrawer` without attempting live Copilot execution.
   - Verify PostgreSQL table `copilot_thread_history` (migration `070`) is present and preserves any stored history without invoking Copilot endpoints.
6. **RBAC Negative Boundary Spot-Check:**
   - As a scoped `Viewer`, confirm `/ads` read succeeds (`200`) while restricted customer/AI/connector-eligibility mutations remain denied (`403`).
7. **Evidence Log Closure:**
   - Record promoted build SHA, timestamp, pre-cutover dump SHA-256, and pass/fail of steps 1–6 in the OD-02C promotion sign-off record. Do **not** trigger live external syncs, do **not** enable the worker, and do **not** move live operational data between workspaces without a separate Owner decision.
