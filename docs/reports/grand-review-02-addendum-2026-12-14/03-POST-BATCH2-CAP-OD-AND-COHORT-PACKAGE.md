# GRAND-REVIEW-02 — Post-Batch-2 Consolidated Operational, Capacity, Promotion & Cohort Packet

- **Date:** 2026-12-14 ICT
- **Authority:** Executed strictly within Owner's conditional authorizations (`OD-CAP-01A/B/C/D`, `OD-02A`, `OD-02C`, `OD-01 + OD-07-W1`, `OD-10`). All HOLDs remain intact (`OD-02B`, `OD-03`, `OD-04`, `OD-06`, `OD-07-W2`, `OD-08`, `OD-09`, `OD-05` scope unchanged, HubSpot deferred, `LIVE_VERIFIED = 0/17`).
- **Baseline Anchors:** `main` `be8000cb` · Playbook v1.0 `2559ffe3` · Frozen GR02 `b151f0b2` · Batch 1 `364c054a` · Batch 2 `c94ef7d8` (`candidate/gr02-remediation-batch2`, CI `#49304418207` 4/4 PASS) · Live Runtime `b110d400` (`56` applied migrations on `north_start_op`, untouched).

---

## 1. `OD-CAP-01A` — Executed Safe Cleanup Log (COMPLETED)

- **Pre-cleanup measurement:** `C:` = **`2.635 GiB` free** · `D:` = **`25.093 GiB` free** · Running Node runtime PIDs `7828` (`product/dist/main.js`) and `9140` (`product/dist/scripts/sync-worker.js`) verified untouched; zero `npm`/`npx` processes active.
- **Exact verified regenerable North Start entries removed (`155` items):**
  - `C:\Users\admin\AppData\Local\npm-cache\_cacache` (`1,203.01 MB`, regenerable via `npm ci`)
  - `C:\Users\admin\AppData\Local\npm-cache\_npx` (`474.58 MB`, regenerable via `npx`)
  - `C:\Users\admin\AppData\Local\npm-cache\_prebuilds` (`48.18 MB`, regenerable via `npm ci`)
  - `C:\Users\admin\AppData\Local\Temp\north-start-r2-restore-20261213` (`110.38 MB`, stopped disposable restore rehearsal temp)
  - `C:\Users\admin\AppData\Local\Temp\ns-tabs-layout-27024-1796813194156` (`11.77 MB`), `ns-tabs-layout-31792-1796992582679` (`10.43 MB`), `ns-j01-ui-9172-1796813194275` (`3.60 MB`), `playwright-transform-cache` (`0.83 MB`), and expired `north-r4133-*` process/send temp dirs on `C:` and `D:\temp`.
- **Safely Skipped (1 active lock — NOT force-killed):** `C:\Users\admin\AppData\Local\Temp\north-start-r2-qa-20261213\r2-pg.log` (in use by a local host `postgres.exe` process).
- **Protected & Untouched:** `DiagOutputDir`, `marcom-*`, `claude`, `.codex`, `.gemini`, Playwright browser binaries, `north_start_op` DB, Keycloak state, and running `product/dist/`.
- **Post-cleanup physical delta:**
  - **`C:` = `4.620 GiB` free (`+1.985 GiB` physical relief)** · **`D:` = `25.095 GiB` free (`+0.002 GiB`)**.
  - Post-cleanup runtime health: `http://127.0.0.1:3000/health` = **`200`**, `http://127.0.0.1:8081/realms/north-start/.well-known/openid-configuration` = **`200`**.
- **Headroom verdict:** Safe for lightweight Git/TS/unit work only; **STILL BELOW** `15–20 GiB` target for heavy local builds, backups, or `OD-02C` promotion. All heavy PG16/Chromium/build workloads remain routed to GitHub Hosted CI until `OD-CAP-01B/C` (or storage expansion) completes.

---

## 2. `OD-CAP-01B` — Itemized Docker Reclaim Review Packet (AWAITING OWNER ID SIGN-OFF)

> **ZERO Docker deletions executed.** **ZERO volumes eligible for deletion.** Logical reclaim estimates overlap and **do NOT release physical `C:` space** until `OD-CAP-01C` VHDX compaction (or disk expansion).

### 2.1 Explicit KEEP List (Protected — DO NOT REMOVE)
- **Active North Start Operational:** `3448988b7076` (`ns-op-pg-55460`, `postgres:16-alpine`), `193c09d8ea0a` (`ns-op-kc-keycloak-1`, `quay.io/keycloak/keycloak:26.1.4`), plus all named/anonymous volumes and bind mounts.
- **Other Active/Protected Projects:** `postmill-*` (`5d28cc129a3e`, `c5cdd06f55ab`, `92ad5fd0fdec`, `97ea9e423eeb`), `marcom-*` (`b0ed2e3076b1`, `706db8bc834a`, `be06afdc3ef2`, `a125952b90a9`, `97b6a688b57e`, `07070c476c2b`, `cfeaa214bf13`, `34424fac7596`), `supabase_*_adport` (9 containers + their current images `studio:2026.10.19`, `storage-api:v1.84.19`, `realtime:v2.147.1`, `gotrue:v2.197.0`, `postgres:17.11.0.006`, `kong:2.8.1`, `postgrest:v16.5`, `mailpit:v1.31.3`, `postgres-meta:v0.100.0`), `losa247-production-fb-collector:latest` (`47fbd7cd6c5b`), `edura-cskh-*` / `cskh_*` / `zalo-crm-*` containers & images.

### 2.2 Candidate Items for Specific Owner ID Approval
| Group | Exact ID | Name / Repo:Tag | Logical Size | Provenance / Recoverability | Action Proposed |
|---|---|---|---|---|---|
| **North Start Exited Test PG** | `b7ca1ac56508` | `north-star-r4164-77c19840-pg` (`postgres:16-alpine`) | `20.5 kB` | Exited 9d ago; ephemeral R4164 test container; verify no unique volume before `docker rm` | `docker rm b7ca1ac56508` |
| **North Start Exited Legacy PG** | `cf8da3db48e5` | `north-star-pg` (`postgres:16-alpine`) | `16.4 kB` | Exited 6d ago; inspect mounts/data first; keep if holds legacy data | Confirm keep vs `docker rm` |
| **Superseded Supabase Images (unreferenced)** | `528ec49c3c32`, `28424184c9f6`, `2036b42317d4` | `supabase/storage-api:v1.70.3`, `v1.69.0`, `v1.68.10` | `~4.14 GB` (shared layers) | Replaced by active `v1.84.19`; public registry re-pullable | `docker rmi <exact IDs>` |
| **Superseded Supabase Realtime/Meta/Logflare (unreferenced)** | `3211f8ebd59e`, `446e4db4b088`, `d50129a429b4`, `a82f96c8845c`, `3c6ffc414c2c`, `6ef6296e5129` | `realtime:v2.129.3/v2.124.4/v2.124.2`, `logflare:1.50.15/1.50.1`, `postgres-meta:v0.96.8` | `~4.07 GB` (shared layers) | Unreferenced by any container; public registry re-pullable | `docker rmi <exact IDs>` |
| **Old Research / PoC Images (unreferenced)** | `1abfe202a623`, `b760a97fa6c1`, `d2b76bcdd0a7`, `3aacff4130e6` | `chatbotx-research-javascript-executor:latest` (`838 MB`), `agency-worker:poc` (`1.27 GB`), `agency-api:poc` (`1.27 GB`), `devcontainers/base:bookworm` (`1.27 GB`) | `~4.65 GB` | Zero containers referencing; confirm whether Owner still needs `agency-*:poc` | `docker rmi <approved IDs>` |
| **Exited Devcontainer** | `7f04c4e27787` | `sleepy_rosalind` (`vsc-blankapp-main-...`) | `924 MB` RW (`3.77 GB` virtual) | Exited 2 months ago; confirm non-needed before removal | `docker rm 7f04c4e27787` |
| **Docker Build Cache** | `134` entries (`3.561 GB` reclaimable) | Local Docker BuildKit cache | `~3.56 GB` logical | 100% regenerable from Dockerfiles; run `docker builder prune --filter "until=168h"` ONLY after Owner sign-off | Confirm filter window |

---

## 3. `OD-CAP-01C` — Offline Docker/WSL VHDX Maintenance Transaction Plan (AWAITING OWNER WINDOW)

- **WSL2 Backend & Exact VHDX Location:** Distro `docker-desktop` (WSL2); primary virtual disk `C:\Users\admin\AppData\Local\Docker\wsl\disk\docker_data.vhdx` (**`53.07 GiB`**); secondary `C:\Users\admin\AppData\Local\Docker\wsl\main\ext4.vhdx` (`0.16 GiB`).
- **Preferred Option if Available:** Owner expands `C:` volume directly (zero Docker downtime, zero VHDX compaction risk).
- **If Compaction Chosen — Required Maintenance Window & Sequence:**
  1. **Owner confirms:** exact start/end window (`~30–45 min` downtime) and cross-project pause approval for active containers (`ns-op-pg-55460`, `ns-op-kc-keycloak-1`, `postmill-postgres`, `postmill-redis`).
  2. **Independent Off-`C:` Backups (on `D:` or external drive with `>=15 GiB` free):** encrypted `pg_dump -Fc` of `north_start_op` + Keycloak persistent volume/realm export + `postmill-postgres` dump (if approved), SHA-256 checksums, and verified isolated restore rehearsal before shutdown. **Abort immediately if any backup or restore verification fails.**
  3. **Clean Shutdown:** Stop `product/dist/main.js` & `sync-worker.js`, stop running containers cleanly, quit Docker Desktop, run `wsl --shutdown`, confirm zero open handles to `docker_data.vhdx`.
  4. **Supported Offline Compaction:** Run `Optimize-VHD -Path C:\Users\admin\AppData\Local\Docker\wsl\disk\docker_data.vhdx -Mode Full` (or `diskpart` `compact vdisk` if Hyper-V module unavailable — verify tool availability prior to shutdown; NEVER delete/recreate VHDX or compact while mounted).
  5. **Restart & Verify:** Start Docker Desktop, verify all 4 running containers + DB invariants + Keycloak OIDC + original Owner runtime `:3000/health`, and record exact physical `C:`/`D:` delta.

---

## 4. `OD-CAP-01D` — Per-Worktree Audit Summary (AWAITING OWNER PATH REVIEW)

- **Total registered worktrees (`git worktree list`):** **`145`** (`115 CLEAN` · **`30 DIRTY` PROTECTED** · `0 missing`).
- **Protected Top-Level Worktrees (KEEP):**
  - `D:/AI-for-Enterprise/North_Start_Commercial_Support_Platform` (`main @ a6babf76`, `DIRTY(20)` — **NEVER TOUCH**)
  - `D:/AI-for-Enterprise/ns-integrated-candidate` (`candidate/gr02-trains-ad-batch3`, active integration workspace — **KEEP**)
  - All `29` other `DIRTY` worktrees (including `north-star-subagent-*`, `ns-r415-owner-acceptance`, `ns-r4163-native-commercial-continuity`, `ns-ext-oauth-refresh`, `ns-r4131-qa`, etc.) — **KEEP** until individual WIP disposition.
- **Clean Archive/Removal Candidates for Owner Per-Path Review (`D:` staging relief only — NOT `C:` relief):**
  - **7 CLEAN top-level legacy worktrees:** `ns-controlled-pilot-release-20261209` (`ecac7f82`), `ns-ecd02-fix` (`a93ae097`), `ns-ext-tk-ops` (`7e606ac4`), `ns-external-tiktok-20261201` (`d5f61ad0`), `ns-r4163-execution` (`59c8ca3b`), `ns-r4164-slice2-manager-triage` (`7e5b3129`), `ns-research-chatbotx-sashi-phase2` (`7285586d`).
  - **Clean `.claude/worktrees/agent-*` subset (~108 of 114 subdirs, `~10.86 GiB` total on `D:`):** Require per-path ignored-file & remote-reachability verification + tarball archive checksum on independent storage before non-force `git worktree remove`.

---

## 5. `OD-02C` — Controlled Local Operational Promotion Go/No-Go Packet

- **Current Verdict:** **`BLOCKED_ON_CAPACITY_AND_WINDOW`** (engineering readiness advancing cleanly; promotion MUST wait for `C:` headroom `>= 15–20 GiB` + Owner-confirmed maintenance window + quiesced backup/restore rehearsal).
- **Read-Only `north_start_op` Preflight (Verified `2026-12-14 22:07 ICT`):**
  - PostgreSQL **`16.15`** (Alpine musl, `x86_64`), database `north_start_op`, `datcollate = en_US.utf8`, `datctype = en_US.utf8`, extensions `pgcrypto 1.3`, `plpgsql 1.0`.
  - Applied migrations: **`56`** (max version **`056_automation_occurrence_integrity`**); `101` public tables.
  - Existing workspaces (5): `ws-pilot-owner` (*North Start Pilot Workspace*), `acceptance-general-9d39aa63`, `acceptance-education-9d39aa63`, `ws-auth-sess-15c11007-...`, `cred-int-2f7d216c-...`.
  - Row counts: `crm_customer = 6`, `crm_deal = 10`, `crm_product_catalog = 4`, `crm_order = 0`, `attribution_record = 0`, `pilot_work_item` open in `acceptance-general-9d39aa63 = 1,252` (`OD-03` held — untouched).
  - Running processes: PID `7828` (`product/dist/main.js`) & PID `9140` (`product/dist/scripts/sync-worker.js`) serving `:3000/health` (`200`) and `:3000/v1/app/` (`200`).
- **Keycloak `26.1.4` Root Cause & Verified Fix:**
  - Live probe inside `ns-op-kc-keycloak-1` confirmed `GET /health/ready HTTP/1.1` on internal port **`127.0.0.1:9000`** with `Connection: close` returns **`HTTP/1.1 200 OK {"status":"UP","checks":[]}`** immediately.
  - `product/infra/keycloak/docker-compose.local.yml` updated in source (keeping port `9000` strictly internal, NOT exposed to host); apply via container recreate during agreed `OD-02C` window while preserving realm `north-start`, users, clients, keys, and issuer `http://127.0.0.1:8081/realms/north-start`.
- **Promotion Safety Policy:**
  - Keep `PROVIDER_EXECUTION_MODE=disabled` and `MODEL_PROVIDER_MODE=disabled`.
  - Stage exact artifact + retain `b110d40` rollback artifact; never run blind down migrations (`057` down drops history); rehearse pending migrations (`057..065`, absent `058` preserved) on an isolated restored copy of `north_start_op` before touching the live DB.

---

## 6. `OD-10` — Native CRM Pilot Cohort & 5-Business-Day Measurement Plan (AWAITING OWNER CONFIRMATION)

> **Zero accounts created, zero real customer data imported.** Native CRM pilot (`G9`) runs independently of external live providers (`OD-04`) and does NOT require `OD-03` repair if run in a clean named cohort workspace.

### Owner Confirmation Form (Single Focused Decision)
1. **Clean Named Cohort Workspace(s):** e.g. `pilot-sales-2026q4` (General Sales Starter Kit) and/or `pilot-edu-2026q4` (Education/Telesales Starter Kit) — *do NOT reuse synthetic `acceptance-*` workspaces silently*.
2. **Named Participants & Exact Roles (via Keycloak invitations, zero shared accounts):**
   - `admin` (1 workspace administrator)
   - `manager` (1–2 sales/care managers)
   - `sales` (2–4 sales operators)
   - `viewer` (optional 1 observer/exec)
3. **Authorized Data Scope & Minimization:** Real operational intake vs controlled real-team trial subset; PII retention window & offboarding cleanup owner.
4. **Matched 5-Business-Day Window:** Baseline 5 business days (existing process metrics or Day 1–5 baseline) vs North Start 5 business days under identical operating calendar & workflow definitions.
5. **Policy Scope Check (`OD-05`):** Confirm whether default SLA/Distribution remains off in the new cohort workspace or requires a separate scoped `OD-05` authorization for the named cohort workspace.

### Measurement Metrics (Honest `UNKNOWN` for Missing — Never Substitute Zero)
- Lead intake-to-accept latency (`p50`/`p90`), first human response time (`p50`/`p90`), overdue/escalation rate, daily work completion rate, Vietnamese/phone search success rate, Manager→Sales handoff completeness, Direct/Lead Order + Payment Evidence corroboration reconciliation, task time-on-task, and structured per-role user feedback.

---

## 7. `OD-01 + OD-07-W1` — Ratified CCX W1 Scope Decision Delta (Recorded)

- **Ratified Scope (Additive, Backward-Compatible, Zero Frozen Invariant Violation):**
  - **`W1-1` Direct Customer Order:** Real `crm_customer` may purchase directly (`lead_id IS NULL, customer_id IS NOT NULL`, `CHECK (lead_id IS NOT NULL OR customer_id IS NOT NULL)`) without creating a fake `lead` (`I-01` preserved). Corroboration on a lead-less direct order records honest `attribution_record` (`lead_id = NULL, status = 'unknown', unknown_reason = 'DIRECT_CUSTOMER_ORDER_NO_LEAD'`, `I-08` preserved). Legacy lead-linked gross orders (`order_model = 'legacy_gross'`) remain 100% unchanged and readable.
  - **`W1-2` Typed Line-Item Order & Immutable Price Snapshots:** Server-derived exact integer minor-unit math from workspace `crm_product_catalog` + `crm_product_price_revision`; atomic order + `crm_order_line_item` persistence with DB immutability trigger (`UPDATE`/`DELETE`/`TRUNCATE` blocked); subsequent catalog edits or deactivations never alter historical orders.
  - **`W1-3` Optional Versioned Quote:** Optional `crm_quote` + immutable `crm_quote_line_item` (`draft` → `issued` → `accepted` → `converted` / `superseded` / `cancelled`) with idempotent quote-to-order conversion copying immutable quote price snapshots.
  - **`GR02-F-04` Compatible Idempotency:** Optional `Idempotency-Key` + SHA-256 request fingerprint on order creation and payment recording; same payload replays deterministically, mismatched payload rejects `409 IDEMPOTENCY_CONFLICT`.
- **Explicitly Excluded (Remaining HOLD):** W2 receivables / payment allocation conservation / Finance SoD policy changes (`OD-07-W2`), W3 fulfillment / stock ledger (`OD-08`), statutory accounting revenue recognition (`ADR-008` preserved).
