# Option B Local Runtime Promotion Record — Exact SHA `c19f4bdd95d0daf13db84374a3425e15808587c7`

**Date:** 2026-12-15 ICT
**Authority:** Owner Execution Decision (`OPTION B PROMOTION, LIVE EXTERNAL PLATFORM ENABLEMENT & COMPREHENSIVE OWNER PRODUCT EXPERIENCE`)
**Promotion Result:** **COMPLETED & LIVE-VERIFIED** on `http://127.0.0.1:3000/v1/app/`

---

## 1. Exact Release Identity & Hosted CI Verification

| Field | Verified Value |
|---|---|
| **Target Release SHA (Approved & Promoted)** | `c19f4bdd95d0daf13db84374a3425e15808587c7` |
| **Candidate Branch** | `candidate/gr02-trains-ad-batch3` |
| **Superseding Draft PR #9** | https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/pull/9 (`OPEN / DRAFT / HOLD` preserved) |
| **Protected `main`** | `be8000cbe14d6802e3ddee111ac5b0d7d8d73b93` (untouched; merge HOLD preserved) |
| **Hosted CI (Push — 4/4 PASS)** | https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49519491529 |
| **Hosted CI (Pull Request — 4/4 PASS)** | https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49519501781 |
| **Immutable Release Bundle Path** | `D:\ns-runtime\releases\c19f4bdd95d0\` |
| **Previous Rollback Release (H1 — Preserved)** | `D:\ns-runtime\releases\ac46ae136f3c\` (`ac46ae136f3c3a2986ed95fef195396027044ef2`) |
| **Historical Rollback Release (H0 — Preserved)** | `D:\ns-runtime\releases\307ab0e90738\` (`307ab0e907388d07e7fe0299a3abf5cf75cdde49`) |

---

## 2. Preflight, Backup, Rehearsal & Safety Gates (§4.1–§4.4)

1. **Disk Capacity Preflight:** `C:` `37.84 GiB` free · `D:` `24.81 GiB` free (**PASS**).
2. **Pristine Pre-068 Operational Backup (Zero BOM):**
   - File: `D:\ns-backups\option-b-promote-20261215\north_start_op_pre068.sql`
   - Size: `9,932,980` bytes
   - SHA-256: `7CF6BF90196A9AA68A6F1832B4B73A4CBD131B8E27351D27E81162BD24CAFE0A`
   - Created at: `2026-12-15T11:53:35.9028684Z`
3. **Isolated Clone Restore & Migration `068` Rehearsal (`north_start_rehearsal_optb`):**
   - Restored `north_start_op_pre068.sql` cleanly with `psql -v ON_ERROR_STOP=1` (zero errors).
   - Applied additive migration `068_h2_durable_agent_runtime_and_proposals` (`66` -> `67` migrations; absent `058` untouched).
   - Verified post-migration counts on clone: `migs=67`, `head=068_h2_durable_agent_runtime_and_proposals`, `open_wi=1253`, `cust=6`, `agent_run=0`, `agent_step=0`, `agent_action_proposal=0`.
   - Executed PostgreSQL 16 Durable Agent Runtime safety gate (`durable-agent-runtime-pg.integration.spec.ts` + `durable-agent-runtime.service.spec.ts`): **7/7 PASS** (proving append-only `agent_step` trigger, `UNIQUE (workspace_id, idempotency_key)` proposal idempotency, optimistic lock `version` conflict protection, and deterministic UUIDv5 crash-safe `executeProposalAsWorkItem`).
   - Rehearsal database cleanly dropped after verification.
4. **Durable Agent Runtime §4.3 Audit Finding (Transparent H3 Residual):**
   - `agent_action_proposal` enforces idempotency (`UNIQUE (workspace_id, idempotency_key)`), optimistic locking (`version`), atomic `audit_record`, deterministic UUIDv5 WorkItem creation (`deriveProposalWorkItemId`), and execution-time `requirePilotLeadAccess` (protects against Lead reassignment).
   - **Honest H3 Residual:** `executeProposalAsWorkItem` does not yet read `workflow_automation_workspace_state.kill_switch_active` (only `WorkflowAutomationService` checks the automation kill-switch). This is **non-blocking for Option B** because proposal execution is strictly human-triggered after explicit Manager approval + I-09 RBAC (never autonomous). Logged in `H3-EXECUTION-REGISTER-AND-OD10-READINESS.md` for H3 hardening.

---

## 3. Operational Cutover & Post-Cutover Live Verification

1. **Database Cutover (`127.0.0.1:55460/north_start_op`):**
   - Applied `068_h2_durable_agent_runtime_and_proposals` cleanly (`67` applied migrations, head `068_h2_durable_agent_runtime_and_proposals`).
   - Existing `acceptance-general-9d39aa63` historical open WorkItems preserved completely untouched (`OD-03` HOLD honored).
   - Updated `D:\ns-runtime\releases\c19f4bdd95d0\product\.runtime-local\runtime.env` with unique ADR-009 per-workspace HMAC digest keys (`CONTENT_DIGEST_KEYS_JSON`) for the two new synthetic demo workspaces while preserving the existing `ws-pilot-owner` key untouched.
2. **Immutable Artifact Integrity & Running Daemons:**
   - API `build-identity.json`: `buildSha=c19f4bdd95d0daf13db84374a3425e15808587c7`, `migrationsCount=67`, `migrationsManifestSha256=9493583d40a833595615440c6d959b96853b8db0a9e66b601dc54349e4f1b2d`
   - Frontend `build-identity.json`: `buildSha=c19f4bdd95d0daf13db84374a3425e15808587c7`, `indexHtmlSha256=d3cabf8c6d9c4e0a221bb3891471b1af5c190e87938c772f50b2e952b9ca5e25`, `assetCount=69`
   - Live API Daemon: `PID 3412` (`node dist/main.js` from `D:\ns-runtime\releases\c19f4bdd95d0\product`)
   - Live Sync-Worker Daemon: `PID 13820` (`node dist/scripts/sync-worker.js` from `D:\ns-runtime\releases\c19f4bdd95d0\product`)
3. **Post-Cutover HTTP Probes:**
   - `GET http://127.0.0.1:3000/health/readiness` -> **`200 OK`** (`store: postgres durable`, `database: ok 1ms`, `migrations: ok`)
   - `GET http://127.0.0.1:3000/v1/app/` -> **`200 OK`**, live `index.html` SHA-256 = **`d3cabf8c6d9c4e0a221bb3891471b1af5c190e87938c772f50b2e952b9ca5e25`** (exact bit-for-bit match)
   - `GET http://127.0.0.1:3000/v1/auth/session` -> `runtime.buildSha=c19f4bdd95d0`, `providerExecutionMode=disabled`, `authMode=oidc-local-idp`
   - `GET http://127.0.0.1:3000/v1/auth/login` -> **`302 Found`** -> Keycloak `http://127.0.0.1:8081/realms/north-start` (PKCE S256)
   - `GET /v1/integrations/eligibility` (Admin) -> **`200 OK`**, `17` connectors, `requiresWorkspaceOAuthApp` verified, zero outbound provider calls
   - `GET /v1/integrations/app-configs` (Admin) -> **`200 OK`**, `4` OAuth families (`meta`, `google-ads`, `tiktok`, `zalo-oa`) with `callbackLocalhostPolicy` + Vietnamese `callbackLocalhostNoticeVi`
4. **Governance Posture Preserved:**
   - `PROVIDER_EXECUTION_MODE=disabled` · `MODEL_PROVIDER_MODE=disabled` · Authorized Live Providers: **`0/17`** · Public Production: **`NO-GO`** · HubSpot: **`DEFERRED`** · Zalo Personal: **`POLICY_RESTRICTED`** · `OD-03`/`OD-07-W2`/`OD-08`/`OD-10` cohort: **HOLD**.
