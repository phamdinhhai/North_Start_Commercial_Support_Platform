# Product Reality Audit — North Start Commercial Support Platform

**Updated:** 2026-12-07 (Reconciled from initial Wave 0 baseline `4e7ba38` to verified candidate `9bdbcfe`)
**Audited branch:** `candidate/integrated-ads-j02-j01`
**Verified HEAD:** `9bdbcfe7fd52fa90543359af8db4c0673b31bd81`
**Hosted CI:** Run [`47815480419`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/47815480419) — **SUCCESS (4/4 jobs, 67/67 PG suites, 0 skips)**

## 1. Executive Reality Assessment

All P0 authentication shell, session durability, Integration Center catalog, live data foundation, credential custody, and durable sync job defects identified in the initial `4e7ba38` audit have been **resolved and verified** in `9bdbcfe`:

- **Real Local Runtime Active (Gate A — PASS):** `http://127.0.0.1:3000/v1/app/` serves the exact compiled `9bdbcfe` backend + React bundle over isolated PostgreSQL 16 (`:55460/north_start_op`, 42 migrations) and self-hosted Keycloak `26.1.4` (`:8081`). Verified `6/6` in real Chromium.
- **Live Data Foundation & Credential Custody Closed (Gate D — PASS):** Legitimate live read-only Pancake source authority (`pancake-page-api` / `authorized_live_api`, migration `041`) is strictly isolated from `synthetic_fixture`; `PgCredentialBroker` (`040`/`041`) supports multi-key `CredentialKeyring` rotation and historical ciphertext decryption with zero silent downgrade to in-memory storage.
- **Durable Synchronization & Health Separation Closed (Gate C — PASS Synthetic PG16):** `integration_sync_job` (`042`) provides DB-backed idempotency (`409 IDEMPOTENCY_CONFLICT`), worker lease fencing, crash recovery, wall-clock poll deduplication, Inbox readback, and UI job history (`ConnectionJobsPanel.tsx`). Historical `DEGRADED`/`BLOCKED` stream health no longer suppresses new retries.
- **Executable Multi-Auth Registry & Pancake Remote MCP Wired (Gate B — PASS):** `GET /v1/integrations/catalog` validates `syncExecutable` and `blockerClass` at composition time; `ConnectWizard` supports live Step 2 credential entry for both `pancake-page-token-api` (with `baseUrl` hidden in live mode) and `pancake-remote-mcp` while keeping `liveVerified: false` honest and clearing secrets on submit/cancel/close.

## 2. Defect Closure & Remaining Gaps

| Area | Finding | Severity | Status on `9bdbcfe` | Evidence / Notes |
|---|---|---|---|---|
| Auth | `GET /v1/app/` expired cookie returned raw `401 SESSION_EXPIRED` | P0 | **CLOSED** (`08c98bc`) | Live Chromium 6/6 + CI `47815480419` |
| Auth | `LoginPage` opened new tab + manual confirmation | P0 | **CLOSED** (`08c98bc`) | Same-tab OIDC PKCE + `sanitizeReturnTo` verified |
| Auth | `/v1/auth/callback` hardcoded `/v1/operator` | P0 | **CLOSED** (`08c98bc`) | Safe same-origin `/v1/app/` redirect verified |
| Auth | Sessions stored in in-memory `Map` | P0 | **CLOSED** (`db456b6`) | `039_browser_sessions` AES-256-GCM durable store |
| Auth | Local runtime used fixture IdP only | P0 | **CLOSED** (`2227fb2`, `40e229b`) | Self-hosted Keycloak `26.1.4` on `:8081` verified |
| Custody | Silent `storeMode='memory'` fallback & single-key only | P0 | **CLOSED** (`59fdf4e`, `9bdbcfe`) | Fail-closed `createCredentialBroker` + `CredentialKeyring` (`041`) |
| Live Data | Pancake sync hardcoded `pancake-synthetic` / `synthetic_fixture` | P0 | **CLOSED** (`59fdf4e`, `ec9b431`) | `pancake-page-api` + `authorized_live_api` + `liveSourceMode` |
| Sync | Process-local idempotency, fabricated `syncJobId`, `DEGRADED` blocking retry, wall-clock `RECEIPT_COLLISION` | P0 | **CLOSED** (`3853086`, `9bdbcfe`) | `042_integration_sync_jobs` + Gate C 9/9 PASS |
| Integration UI | Static `ProviderCatalog`, no Connect Wizard, live Step 2 blocked | P0 | **CLOSED** (`bad0877`, `20ed84a`, `9bdbcfe`) | Server-authoritative catalog + Live ConnectWizard verified 6/6 |
| Runtime Identity | Product UI / CLI did not verify build SHA parity | P1 | **CLOSED** (`2227fb2`, `bd75844`) | `SettingsPage` + `npm run runtime:verify` (`matchesHead=true`) |
| External Platform | `0/7` providers authorized & verified with real live credentials | P0 (Gate E) | **OPEN (External Blocker)** | Awaits Owner-provisioned Pancake token / external apps |
| Auth / Ops | Local logout does not trigger RP-initiated Keycloak SSO logout | P1 (Gate F) | **OPEN** | Local BFF session revoked + `401` enforced; IdP SSO logout pending |
| Ops / Sync | Recurring sync worker is `on-demand-only`; `restore-rehearsal.mjs` does not yet explicitly hash `040`/`041`/`042` tables | P1 (Gate F) | **OPEN** | Durable job & credential persistence verified in PG16 suites |
| UX / Perf | Slow-network LCP 4.15–4.90s & WCAG AA audit | P1 | **OPEN** | Scheduled for UX optimization wave |
