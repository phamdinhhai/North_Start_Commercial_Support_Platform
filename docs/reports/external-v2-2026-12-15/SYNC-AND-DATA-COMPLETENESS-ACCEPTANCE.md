# Sync & Data Completeness Acceptance Report

**Date:** 2026-12-15 ICT

## 1. Engineering Verification Evidence (Candidate Worktree)

| Verification Suite | Scope | Command | Result |
|---|---|---|---|
| Backend TypeScript | Strict `tsc --noEmit` across `product/` | `cd product && npm run typecheck` | **PASS (0 errors)** |
| Backend Full Unit Suite | All unit & integration-harness specs (including 42 integration/MCP suites + new `external-v2-account-first.spec.ts` + expanded `governed-mcp-read.spec.ts`) | `cd product && npm test` | **PASS — 345 passed files / 2,516 passed tests (0 failures; 84 PG-only specs run in PG CI job)** |
| Backend Production Build | `nest build && write-build-identity.mjs` | `cd product && npm run build` | **PASS (exit 0)** |
| Frontend TypeScript | Strict `tsc --noEmit` across `frontend/` | `cd frontend && npx tsc --noEmit` | **PASS (0 errors)** |
| Frontend Contract & Line-Limit Suite | All 114 contract, a11y, secret-safety, and <500-line / <360-line assertions | `cd frontend && npm test` | **PASS — 114/114 tests (0 failures)** |
| Frontend Production Bundle | Vite production bundle | `cd frontend && npm run build` | **PASS (built in 1.26s)** |
| Migration `069` Isolated PG Rehearsal | Fresh PG DB `001..069` up + table inspection + `069.down.sql` rollback | Isolated DB `north_start_ext_v2_mig069_test` on `:55460` | Verified directly in command log (`MIG069_VERIFY`) |

## 2. Data Completeness & Parity Fixes Verified (§13, §18, §24)

1. **Removed Hardcoded `LIMIT 100` Readback Cap:** `product/src/infra/integration/pg-live-ads-reporting.adapter.ts` now uses configurable bounded pagination (`limit` default 500, max 2000, plus `offset`).
2. **Increased Pagination Horizon (`MAX_PAGES = 20`):** `meta-ads-mcp-report.ts` and `tiktok-ads-mcp-report.ts` now paginate up to 20 pages instead of stopping at 4.
3. **Zero-Spend & Truthful `null` Metrics:** Campaigns with `spend = 0` are retained; missing metrics remain `null` (never coerced to `0`), verified by `external-v2-account-first.spec.ts`.
4. **Recurring Worker Authority Parity (§13):** `UniversalRemoteMcpService.syncConnection` executes internal resource check under `'sync'` grant without requiring nested `'discover'` capability.
5. **Token Refresh Concurrency & Expiry Safety (§9–§10):** `ProviderTokenRefreshService` coalesces concurrent refresh calls per `(workspaceId, connectionId)`, atomically rotates credentials via `broker.rotate`, keeps broker envelope non-expiring when a `refreshToken` is present, and classifies `invalid_grant` as `REAUTHORIZATION_REQUIRED`.
6. **Hosted CI Verification:** Exact pushed commit SHA and 4/4 Hosted CI workflow run URLs are recorded in the final handover and `EXTERNAL-V2-LIVE-VERIFICATION-REGISTER.md`.
