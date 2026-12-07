# Runtime Identity — North Start Commercial Support Platform

**Updated:** 2026-12-07 (Reconciled to verified candidate `9bdbcfe` and live runtime)

## 1. Git & Build Identity

| Field | Value |
|---|---|
| Active integration candidate worktree | `D:/AI-for-Enterprise/ns-integrated-candidate` |
| Active branch | `candidate/integrated-ads-j02-j01` |
| Verified executable HEAD | `9bdbcfe7fd52fa90543359af8db4c0673b31bd81` (`9bdbcfe`) |
| Preserved milestone baseline | `4695b375fe77ffdea0720284be94f6ec1ee736cc` (Hosted CI `47804759559` SUCCESS) |
| Remote `origin/candidate/integrated-ads-j02-j01` | `9bdbcfe7fd52fa90543359af8db4c0673b31bd81` |
| Hosted CI verified run | Run [`47815480419`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/47815480419) — **SUCCESS (4/4 jobs, 67/67 PG suites, 0 skips)** |
| Database migrations present | `001_domain` through `042_integration_sync_jobs` (**42 migrations**) |
| Protected `main` worktree (`D:/AI-for-Enterprise/North_Start_Commercial_Support_Platform`) | `a6babf7` (untouched; contains pre-existing dirty/untracked files) |
| Canonical worktree (`D:/AI-for-Enterprise/ns-ep-1202`) | `integration/product-rebaseline-20261203` @ `1414fe4` (untouched; dirty TikTok spec preserved) |

## 2. Verified Live Local Runtime (`npm run runtime:verify`)

| Dimension | Verified Value |
|---|---|
| Product Entry Point | `http://127.0.0.1:3000/v1/app/` (`HTTP 200`, mounted directly in `product/src/main.ts` via `registerFrontendApp`) |
| Readiness Endpoint | `http://127.0.0.1:3000/health/readiness` (`HTTP 200`) |
| Backend Artifact Identity | `dist/build-identity.json` (`buildSha=9bdbcfe7fd52fa90543359af8db4c0673b31bd81`, `matchesHead=true`, `source=build-artifact`) |
| Frontend Artifact Identity | `frontend/dist/index.html` (Vite production build, `base=/v1/app/`) |
| Isolated PostgreSQL 16 | `postgres://127.0.0.1:55460/north_start_op` (`ns-op-pg-55460`, 42 migrations applied) — shared `:55432` and `north_start_ci` explicitly refused |
| Self-Hosted OIDC IdP | Keycloak `26.1.4` (`ns-op-kc-keycloak-1`, `http://127.0.0.1:8081/realms/north-start`, OIDC discovery `200`) |
| Runtime Policy | `deployment=development`, `store=postgres`, `providerExecutionMode=live`, `dataClassification=real`, `sourceIntegration=true` |
| Credential & Session Custody | `postgres-aes-256-gcm` (`connector_credential` `040`/`041`, `browser_session` `039`) |
| Worker Readiness | `on-demand-only` (durable PostgreSQL job leasing via `integration_sync_job` `042`; standalone recurring scheduler daemon not yet active) |

## 3. Runtime Identity Exposure in Product

Safe read-only runtime identity is exposed without secrets via:
- `GET /v1/health` and `GET /health/readiness`
- `GET /v1/auth/session` (`runtime.buildSha`, `buildSource`, `builtAt`, `deploymentMode`, `authMode`, `providerExecutionMode`, `dataClassification`, `sourceIntegration`, `Cache-Control: no-store`)
- `SettingsPage` (`/#/settings`) under **"Thông tin hệ thống & Phiên bản"**
- `npm run runtime:status` and `npm run runtime:verify` (`product/scripts/runtime-ctl.mjs`)
