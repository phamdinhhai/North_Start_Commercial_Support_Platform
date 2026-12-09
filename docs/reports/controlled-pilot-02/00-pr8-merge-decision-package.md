# PR #8 Merge Decision Package — CONTROLLED-PILOT-01 Reference (`3db5fba`)

**Status:** `OPEN / DRAFT — HOLD` (awaits explicit Owner merge authorization)  
**Branch:** `candidate/controlled-pilot-01` → `main`  
**PR URL:** https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/pull/8  
**Current `main` SHA:** `be8000cbe14d6802e3ddee111ac5b0d7d8d73b93` ([Post-merge CI #48257731104](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48257731104) — 4/4 PASS)  
**Frozen PR #8 Head SHA:** `3db5fbaa91f4946478e0559c62577d7633010634`

## 1. Hosted CI & Automated Verification Evidence

- **`pull_request` CI:** [Run #48331769524](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48331769524) — **4/4 PASS**
  - `Browser operator workflow` (6m52s): PASS (includes mandatory UI-only Native CRM Manager+Sales+RBAC zero-API-fallback journey)
  - `product` (10m39s): PASS (328 unit files, 82 registered PG16 integration suites including `pg-runtime-restart-sync.integration.spec.ts` & `pg-workspace-integration-app-config.integration.spec.ts`, `>=80%` line coverage, Disposable PG16 Backup & Restore rehearsal across 54 migrations, Fabricated worker crash/resume at page 3, E2E HTTP 5 files / 35 tests)
  - `Focused J02 and typed Ads PostgreSQL acceptance` (1m25s): PASS
  - `React frontend build and contract` (41s): PASS (60/60 contract tests, vendor chunks & artifact verification)
- **`push` CI:** [Run #48331753483](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48331753483) — **4/4 PASS**
- **Connector Parity:** `verify-connector-live-readiness.mjs` **17/17 PASS** (authentic inline SVG brand logos, 5 official MCP profiles, zero `.env` edit required for workspace OAuth apps).

## 2. Release Qualification Checklist

| Check | Result | Evidence |
|---|---|---|
| Exact Git identity | PASS | `3db5fbaa91f4946478e0559c62577d7633010634` cleanly ahead of `be8000c` |
| Migration 054 forward & restore compatibility | PASS | `054_workspace_integration_app_config` applied on live `:55460/north_start_op` (101 tables preserved) & verified in CI restore rehearsal |
| Credential & OAuth app custody | PASS | `postgres-aes-256-gcm`, write-only secrets, workspace isolation (`pg-workspace-integration-app-config.integration.spec.ts`) |
| Workspace eligibility gates | PASS | `DISTRIBUTION_ALLOWED_WORKSPACES` & `ATTENTION_ALLOWED_WORKSPACES` fail-closed (`acceptance-general-9d39aa63` active; `acceptance-education-9d39aa63` returns `404`) |
| Provider execution & LLM safety | PASS | `PROVIDER_EXECUTION_MODE=disabled`, `MODEL_PROVIDER_MODE=disabled`, `LIVE_VERIFIED = 0/17`, `HubSpot = DEFERRED`, `Production = NO-GO` |
| MCP transport security | PASS | Triple-Gate read-only allowlist, SSRF validation, no arbitrary command execution |
| File size & architecture checks | PASS | `test:architecture` 10/10 PASS; 0 source `.ts`/`.tsx`/`.sql` files `>=500` lines added/modified vs `origin/main` |

## 3. Confirmed Residual Findings (Tracked in Successor `candidate/controlled-pilot-02`, Not Expanding PR #8)

1. **Exact 600s Attention Warning Persistence (§22):** `attention_sla_policy_revision` & `POST /v1/attention/policy` persist integer `breach_warning_ratio_percent` (`67%` -> `603s` on `900s` target), whereas domain `resolveBreachWarningElapsedSeconds` supports exact `600s`. Fixed in `candidate/controlled-pilot-02` via Migration `055`.
2. **Product Experience Overhaul (Parts II–VII of CP-02):** Role-aware grouped navigation, Daily Work Center, unified Commercial Workspace, Customer 360 jargon cleanup, Pipeline horizontal overflow & catalog separation, Integration Center business-first flow & read-only callback URL. Implemented cleanly on `candidate/controlled-pilot-02` without expanding PR #8.
3. **Live Provider & External LLM Activation:** Remain separate Owner authorizations (`0/17` live verified; `MODEL_PROVIDER_MODE=disabled`; speculative `gpt-6-luna` removed in CP-02).

## 4. Merge Disposition

PR #8 is **engineering-qualified as the finite CONTROLLED-PILOT-01 baseline** and remains **DRAFT / HOLD** pending explicit Owner approval to mark Ready and merge to `main`. Successor Product Experience & 600s SLA work proceeds independently on `candidate/controlled-pilot-02`.
