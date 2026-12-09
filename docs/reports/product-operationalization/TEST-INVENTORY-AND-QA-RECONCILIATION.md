# Test Inventory and QA Contract Reconciliation

**Updated:** 2026-12-07
**Track:** QA + Product UX (`w2/qa-ux`, base `798178f`)
**Scope:** Directive §8.4 (Recurring Schedule UX & Companion Guard), §11 (Logout Boundary Clarity), §13 (Frontend Contract Reconciliation & Repository Test Inventory)

---

## 1. Frontend Contract Count Reconciliation (`22/22` vs `16/16` → `23/23` → `25/25`)

### Root Cause — Zero Lost Tests, +1 Gained at `9bdbcfe`, +2 Added on `w2/qa-ux`

An apparent drop from `22/22` (at `4695b37`) to `16/16` (reported in `EXECUTION-REGISTER.md` row `OP-T1-C` for `9bdbcfe`) was caused **solely by single-file reporting**, not by deleted or missing tests:

- `frontend/package.json` defines `npm run test:contract` across **5 scripts**:
  ```
  node --test \
    scripts/frontend-contract.test.mjs \
    scripts/pilot-proxy-origin.test.mjs \
    scripts/tabs-layout.test.mjs \
    scripts/protected-conversation-context.test.mjs \
    scripts/uif-c06-session-wizard.test.mjs
  ```
- At `4695b37`, the full `npm run test:contract` command contained **22 tests** (`15 + 1 + 2 + 1 + 3 = 22`).
- Between `4695b37` and `9bdbcfe`, commit `3853086` (`feat(sync): add durable integration sync jobs, health separation, and job readback surface`) added **+1 test** (`ConnectionJobsPanel renders authoritative durable job states, real counts, retry, and destination link without fabricated percentages`) to `frontend/scripts/frontend-contract.test.mjs` (`+53` lines, `0` deletions across all of `frontend/scripts/`).
- Therefore, at `9bdbcfe` (and `798178f`), the full `npm run test:contract` count was **23 tests** (`16 + 1 + 2 + 1 + 3 = 23`): **zero tests lost, +1 test gained**. The reported `16/16` counted **only** `frontend/scripts/frontend-contract.test.mjs` and omitted the other 4 contract test files (`7` tests).
- On `w2/qa-ux`, **+2 tests** were added to `frontend/scripts/frontend-contract.test.mjs` (§8.4 recurring schedule & `local-companion` guard; §11 BFF vs Keycloak SSO logout boundary), bringing full `npm run test:contract` to **25/25 passing (0 skipped, 0 failed)** after `npm run build`.

### Per-Script Verification Table

| Script (`frontend/scripts/`) | At `4695b37` | At `9bdbcfe` | At `798178f` | On `w2/qa-ux` | Delta (`4695b37` → `w2/qa-ux`) | Notes |
|---|---:|---:|---:|---:|---:|---|
| `frontend-contract.test.mjs` | 15 | 16 | 16 | 18 | +3 | `+1` in `3853086` (`ConnectionJobsPanel`); `+2` on `w2/qa-ux` (§8.4, §11) |
| `pilot-proxy-origin.test.mjs` | 1 | 1 | 1 | 1 | 0 | Vite dev proxy loopback `Origin` alignment & CSRF protection |
| `tabs-layout.test.mjs` | 2 | 2 | 2 | 2 | 0 | Built CSS `data-[orientation=...]` & 1440px Chromium layout check |
| `protected-conversation-context.test.mjs` | 1 | 1 | 1 | 1 | 0 | Native Inbox read-only context & 403/409 stale-data guard (Chromium) |
| `uif-c06-session-wizard.test.mjs` | 3 | 3 | 3 | 3 | 0 | `useRemote` state helpers, `sessionIdentity`, `ConnectWizard` hardening |
| **Total (`npm run test:contract`)** | **22** | **23** | **23** | **25** | **+3** | **Zero tests lost; +1 at `9bdbcfe`, +2 on `w2/qa-ux`** |

### Git History Proof (`frontend/scripts/`)

1. `git diff --stat 4695b37..9bdbcfe -- frontend/scripts/ frontend/package.json`:
   - `frontend/scripts/frontend-contract.test.mjs | 53 +++++++++++++++++++++++++++++`
   - `1 file changed, 53 insertions(+)` (zero deletions, `frontend/package.json` unchanged).
2. Recent commits touching `frontend/scripts/` (via `git log -n 5 --stat -- frontend/scripts/`):
   - `3853086` — `+53` lines in `frontend/scripts/frontend-contract.test.mjs` (`+1` test: durable `ConnectionJobsPanel` contract).
   - `3bf2376` — `+15` lines in `frontend/scripts/frontend-contract.test.mjs` (`+1` test: Pancake page-access-token `ConnectWizard` contract).
   - `8ce156c` — `+142` lines adding `frontend/scripts/uif-c06-session-wizard.test.mjs` (`+3` tests).
   - `db456b6` — `+34` lines in `frontend/scripts/frontend-contract.test.mjs` (`+1` test: `buildLoginHref` safety).
   - `ec1a6cd` — `±2` lines in `frontend/scripts/protected-conversation-context.test.mjs`.

### Pre-Build Skip Caveat (CI vs Local)

3 tests (`protected-conversation-context.test.mjs` ×1, `tabs-layout.test.mjs` ×2) inspect `frontend/dist` and/or launch local Chromium/Edge:
- Running `npm run test:contract` **before** `npm run build` yields `20 pass / 3 skipped` (at `798178f`) or `22 pass / 3 skipped` (on `w2/qa-ux`).
- Running `npm run build` **before** `npm run test:contract` (with Chromium/Edge available) executes all **25/25** tests with **0 skipped**.

---

## 2. Complete Repository Test Inventory

Verified against worktree `D:\AI-for-Enterprise\ns-w2-qa-ux` (`798178f` + `w2/qa-ux`) and `.github/workflows/ci.yml`.

### 2.1 Backend Unit, Domain, and HTTP E2E Suites (`product/`)

| Suite Category | Command | Scope / Files | Enforcement |
|---|---|---|---|
| Backend unit & domain (`*.spec.ts` excl. `*.integration.spec.ts`) | `npm test -- --exclude '**/*.integration.spec.ts'` | **244** spec files under `product/src/` | CI `product` job + 80% line coverage gate (`npm run test:cov`) |
| HTTP E2E smoke (`product/e2e/*.e2e-spec.ts`) | `npm run test:e2e` | **4** files / **24** test cases (`health`: 7, `integration-upload`: 12, `j02-a-runtime`: 2, `r3-viewer-authorization`: 3) | CI `product` + `focused-commercial` jobs |
| AIL adaptive connectivity / companion unit | `npm run test:ail` | `src/adapters/adaptive-connectivity` + `src/adapters/browser-companion` | Local & unit suite |

### 2.2 PostgreSQL Integration Suites (`product/scripts/ci-integration.mjs`)

| Metric | Value | Notes |
|---|---|---|
| Registered PG16 integration suites (`*.integration.spec.ts`) | **67** suites | Every `src/**/*.integration.spec.ts` on disk must appear in `requiredSuites` (`unregisteredSuites()` fails CI if any suite is omitted) |
| Isolation model | 1 fresh database per suite (`north_start_ci_<runId>_<index>`) | Runs with `--no-file-parallelism`; fails if any test is skipped or fails |
| Recent additions in `requiredSuites` | `browser-session-pg`, `pg-credential-broker`, `pg-integration-sync-job` | Covers migrations `039`–`042` alongside `migration-lifecycle.integration.spec.ts` |
| Focused J02 / Ads PG gate | 5 targeted PG suites + `j02-a-runtime.e2e-spec.ts` | CI `focused-commercial` job |

### 2.3 Backup, Restore, and Crash-Recovery Verification

| Script / Suite | Command | Test Count / Behavior | Notes |
|---|---|---|---|
| `product/scripts/backup-verify.test.mjs` | `npm run test:backup` | **6** tests (`backup-verify safeguards`) | Verifies local disposable target, dry-run without `pg_dump`, acknowledgement guard |
| `product/scripts/restore-rehearsal.test.mjs` | `npm run test:backup` | **7** tests (migration `024`/`025`/`026`/`027` table coverage & guards) | Requires `npm run build` (`dist/`) for fixture import and `TEST_DATABASE_URL` for live PG subtests |
| `product/scripts/restore-rehearsal.mjs` | `node scripts/restore-rehearsal.mjs` | Live disposable PG16 backup + restore rehearsal | Executed in CI `product` job after `npm run build` |
| `product/scripts/sync-recovery-rehearsal.mjs` | `node scripts/sync-recovery-rehearsal.mjs` | Worker crash & checkpoint resume rehearsal | Executed in CI `product` job |
| `product/scripts/sync-benchmark.mjs` | `node scripts/sync-benchmark.mjs` | Bounded synthetic sync benchmark | Executed in CI `product` job |

### 2.4 Runtime Operations & Governance Script Suites (`product/scripts/`)

| Suite | Command | Test Count | Scope |
|---|---|---:|---|
| `product/scripts/runtime-ctl.test.mjs` | `npm run test:runtime-ctl` | **10** | `runtime-ctl.mjs` (`start`/`stop`/`restart`/`status`/`verify`), shared DB `:55432` refusal |
| `product/scripts/check-architecture.test.mjs` | `npm run test:architecture` | **10** | Architecture boundary checker self-tests (+ strict check `architecture:check:strict`) |
| `product/scripts/security-audit.test.mjs` | `npm run test:security-audit` | **6** | Dependency audit policy & waiver guard (+ `npm run security:audit`) |
| `product/scripts/registry-validation.test.mjs` | `npm run test:registry` | **22** | Canonical/evidence registry validation (+ `npm run registry:validate`) |
| `product/scripts/companion-package.test.mjs` | `node --test scripts/companion-package.test.mjs` | **7** | Browser Companion packaging integrity |
| `product/scripts/ui-evidence-packager.test.mjs` | `node ../product/scripts/ui-evidence-packager.test.mjs` | **2** | Sanitized UI evidence bundle packaging (CI `frontend` job) |
| AIL research guards (`npm run test:ail:research`) | 4 files under `scripts/ail/` | 4 scripts | Research capture gate, Facebook research policy, WebSocket fault probe (CI `product` job) |
| Additional script tests (`pilot/`, `hybrid-browser/`, `research/`, `mcp-interop/`, `pancake-forensics/`) | `node --test` | 10 scripts | Synthetic pilot safety, anonymous research validation, hybrid-browser diagnostics |

### 2.5 Playwright Browser & External-Platform E2E Suites (`product/e2e/`)

**11** Playwright config files (`product/playwright*.config.ts`) covering **13** `*.browser.spec.ts` files (**28** browser tests total), plus **2** standalone browser scripts:

| Browser Spec / Script | Test Count | Playwright Config / Command | CI Job |
|---|---:|---|---|
| `product/e2e/browser/operator.browser.spec.ts` | 4 | `playwright.config.ts` (`npm run test:browser`) | `browser` |
| `product/e2e/operator-recovery.browser.spec.ts` | 2 | `playwright.operator-recovery.config.ts` | `browser` |
| `product/e2e/operator-component.browser.spec.ts` | 3 | `playwright.operator-component.config.ts` | Local / on-demand |
| `product/e2e/local-practice.browser.spec.ts` | 1 | `playwright.local-practice.config.ts` | Local / on-demand |
| `product/e2e/lifecycle/lifecycle.browser.spec.ts` | 1 | `playwright.lifecycle.config.ts` | `browser` |
| `product/e2e/oidc/journey.browser.spec.ts` | 3 | `playwright.oidc.config.ts` | `browser` |
| `product/e2e/oidc/r47-acceptance.browser.spec.ts` | 4 | `playwright.oidc.config.ts` | `browser` |
| `product/e2e/oidc/j02-meta-qualification.browser.spec.ts` | 1 | `playwright.oidc.config.ts` | `browser` |
| `product/e2e/oidc/native-inbox.browser.spec.ts` | 3 | `playwright.native-inbox.config.ts` | `browser` |
| `product/e2e/oidc/commercial-continuity.browser.spec.ts` | 2 | `playwright.commercial-continuity.config.ts` | `browser` |
| `product/e2e/source-integration/journey.browser.spec.ts` | 1 | `playwright.source-integration.config.ts` | `browser` |
| `product/e2e/r411/continuity.browser.spec.ts` | 2 | `playwright.r411.config.ts` | `browser` |
| `product/e2e/r412/health.browser.spec.ts` | 1 | `playwright.r412.config.ts` | `browser` |
| `product/scripts/ail/companion-browser-smoke.mjs` | 1 smoke flow | `npm run test:companion` | `browser` |
| `product/e2e/external-platform/provider-reads.browser.mjs` | Multi-provider flow | `npm run test:external-browser` | `browser` |

---

## 3. QA Reporting Standards Going Forward

1. **Always report the full `npm run test:contract` aggregate** across all 5 scripts (currently **25/25**), never a single-file count (`frontend-contract.test.mjs` alone) without explicitly labeling it as a single-file subset.
2. **State build preconditions explicitly**: whenever reporting `npm run test:contract`, specify whether `npm run build` preceded the run so `pass` vs `skipped` counts are unambiguous.
3. **Preserve strict file ownership and size discipline**: all touched frontend modules and contract test files remain strictly under 500 lines (`AGENTS.md`) with zero trailing whitespace (`git diff --check`).
