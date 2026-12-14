# 01 — Baseline, Source Corpus & Runtime Capacity Manifest

- **Audit Timestamp:** `2026-12-14T12:25Z` (`2026-12-14 19:25 ICT`)
- **Frozen Audit Baseline SHA:** `b151f0b2af18b2d22e35d41917aeedffc1f1e1c0`
- **Active Audit/Remediation Worktree:** `D:\AI-for-Enterprise\ns-integrated-candidate`
- **Remediation Branch (Commit 1 = Review Pack, Commit 2 = Safe Phase E Fixes):** `candidate/gr02-remediation-batch1` (branched cleanly off `b151f0b2af18b2d22e35d41917aeedffc1f1e1c0`)
- **Dirty Legacy Main Worktree (UNMODIFIED):** `D:\AI-for-Enterprise\North_Start_Commercial_Support_Platform` (`main` @ `a6babf7`, ahead 1 / behind 924 vs `origin/main`, active unresolved cherry-pick state preserved intact)

---

## 1. Authoritative Git, PR & Hosted CI Ledger

| Reference / Anchor | Branch / PR | Exact SHA | Hosted CI Status | Notes / Disposition |
|---|---|---|---|---|
| **GRAND-REVIEW-01** | Historical discovery | `a857e422fff33b5e224d7e8e7f37c02644dcdc54` | Historical | Preserved; crosswalked in Doc 02 & Doc 10 |
| **Released `origin/main`** | `main` (PR #7 merged) | `be8000cbe14d6802e3ddee111ac5b0d7d8d73b93` | [#48257731104](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48257731104) PASS | Current protected base |
| **Legacy Draft PR #2** | `feat/unified-adaptive-foundation` | `bcbbc095dd029c1aceac8b9e428bfadd05507fe4` | Historical | OPEN / DRAFT, obsolete base; recommend close via `OD-02` |
| **CP-01 / Draft PR #8** | `candidate/controlled-pilot-01` | `3db5fbaa91f4946478e0559c62577d7633010634` | [#48331769524](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48331769524) PASS | **OPEN / DRAFT — HOLD**; contains CP-01 WorkItem dup & 603s SLA bugs; supersede via `OD-02` |
| **CP-02** | `candidate/controlled-pilot-02` | `b194a315469718aeb0a1a691292c4ab516c14fe1` | [#48366220873](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48366220873) PASS | Preserved milestone |
| **Playbook CP-03** | `candidate/controlled-pilot-03` | `2559ffe337771f00790427d8958f9a4b94f68746` | [#48460585830](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48460585830) PASS | Playbook v1.0 reference anchor |
| **Strategic R1** | `candidate/strategic-epx-rcx-r1` | `77e9a6e7645acb247cc9fbb846e28f395da90f36` | [#48497358255](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48497358255) PASS | 4/4 Hosted CI PASS |
| **R2 Recovery Checkpoint** | `checkpoint/r2-operational-20261213` | `734fe6fd46408371896781aed85f234504031bed` | [#49075825264](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49075825264) FAIL | Preserved failure evidence (old Developer Token fixture + strict-mode UNKNOWN selector) |
| **R2 Converged** | `candidate/strategic-r2-operational` | `9441b9707b10bb831bb88f5d0617363c676b6f8a` | [#49086747900](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49086747900) PASS | 4/4 PASS |
| **R3 / R3.1 (LIVE RUNTIME)** | `candidate/strategic-r3-pilot-readiness` | `b110d4007eb9e9750c603900c7a2092cddbb28fc` | [#49102848427](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49102848427) PASS | **Currently deployed on local `:3000` runtime** |
| **R3.2** | Pancake exact transport | `c820b49fa68189ebe08a763662cefc24e95ac532` | [#49134277181](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49134277181) PASS | Exact conversation endpoint (P1 bug `GR02-E-03` found in audit) |
| **R4 / R4.1** | TikTok MCP reporting | `959dd00e56e448b15e56bfd1d5d2ec0466657ef7` | [#49196691884](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49196691884) PASS | Mocked tests masked P0 allowlist bug `GR02-E-01` |
| **R4.2 / R4.3** | CCX Price History (`057`/`059`) | `c4978f83604ad7cc6b0ea05a3c261e19c2be904a` | [#49210560873](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49210560873) PASS | Zero PG behavioral tests (`GR02-F-02/03`) |
| **R4.4 (FROZEN AUDIT HEAD)** | `origin/candidate/strategic-r4-commercial` | **`b151f0b2af18b2d22e35d41917aeedffc1f1e1c0`** | [#49243415476](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49243415476) **4/4 PASS** | Migration `060` (`oauth_exchanged_grant`) unwired + PG crash (`GR02-D-01`) |
| **Donor Reference: MarCom-OS** | `D:\AI-for-Enterprise\MarCom-OS` (`main`) | `a5418ac723d906641adc519f1b7251be5e497d8d` | External repo | Donor provenance audited in `05-marcom-os-absorption-register.md`; zero donor secrets/data imported |

### Isolated / Unmerged Historical Lanes Accounted For
- `fix/ecd-02-scoped-live-activation` (`a93ae097a5bb27908837e7efe00b8636b601faf0`) and `0e6a662`: superseded by integrated scoped activation & admission guards (`29d4fff`, `3e72535`, `67104cc`) in `b151f0b2` ancestry.
- `eb28fb5` (revoke/sync patch on `origin/main`): superseded by `67104cc` / `d5c81a0` / `3e92379` in `b151f0b2`.
- `145` legacy Git worktrees registered under `D:\AI-for-Enterprise\North_Start_Commercial_Support_Platform\.claude\worktrees` (`10.86 GiB` on `D:`) — preserved untouched pending Owner cleanup authorization (`OD-CAP-01`).

---

## 2. Migration Manifest at Frozen SHA `b151f0b2`

- **Total migration files:** `59` `.up.sql` / `.down.sql` pairs (`001` through `057`, **`058` intentionally/accidentally absent**, `059_crm_product_price_history_integrity`, `060_oauth_exchanged_grant_custody`).
- **Total `CREATE TABLE` definitions across migrations:** `102` tables.
- **Applied on operational DB (`north_start_op`):** `56` migrations (`max_version = 056_automation_occurrence_integrity`).
- **Unapplied delta between candidate `b151f0b2` and live `north_start_op`:** `057_crm_product_price_history`, `059_crm_product_price_history_integrity`, `060_oauth_exchanged_grant_custody` (DO NOT apply `060` as-is — crashes PG per `GR02-D-01`!).

---

## 3. Live Operational Runtime Snapshot (Read-Only Verified 2026-12-14)

| Surface | Observed State | Delta / Risk |
|---|---|---|
| **API Process (`127.0.0.1:3000`)** | PID `7828` (`node dist/main.js`), serving `67` frontend assets at `/v1/app/` | Built from **R3.1 `b110d4007eb9e9750c603900c7a2092cddbb28fc`** (`2026-12-13T11:15:56Z`) — **18 commits behind `b151f0b2`** |
| **Sync Worker Process** | PID `9140` (`node dist/scripts/sync-worker.js`), `heartbeatFresh = true`, `lastTickAt = 2026-12-14T12:24:57Z` | Healthy single-worker topology on R3.1 build |
| **Runtime Mode Policies** | `PROVIDER_EXECUTION_MODE = disabled`, `MODEL_PROVIDER_MODE = disabled` | Governance boundaries intact; live provider execution remains OFF |
| **PostgreSQL (`127.0.0.1:55460/north_start_op`)** | Container `ns-op-pg-55460`, **PostgreSQL 16.15 (Alpine musl)**, `datcollate = en_US.utf8`, `datctype = en_US.utf8` (libc, NOT ICU), `56` migrations applied | **P1 Search Gap:** Alpine musl libc collation lacks ICU Vietnamese accent-insensitive semantics; no `unaccent`/`pg_trgm` |
| **Keycloak (`127.0.0.1:8081`)** | Container `ns-op-kc-keycloak-1`, OIDC discovery returns HTTP `200` | Docker healthcheck status = **`unhealthy`** (`Health check exceeded timeout (5s)`) |
| **Operational Workspaces (5)** | `acceptance-general-9d39aa63`, `acceptance-education-9d39aa63`, `ws-pilot-owner`, `cred-int-2f7d216c-...`, `ws-auth-sess-15c11007-...` | `source_connection`: `ws-pilot-owner` has `12` `pancake-synthetic` + `1` `google-ads-reporting` (synthetic/test); `cred-int-...` has `1` `pancake-synthetic` |
| **Duplicate WorkItem Dry-Run (Read-Only)** | `acceptance-general-9d39aa63`: fingerprint **`8099471345a8f3c67a603965b7d5b256d47d51fab37a31d16ad93e4c03f48701`**, `matching = 1,252` (`489 / 488 / 275` across 3 Leads) → retain `3`, propose `1,249` cancellations, `12` legitimate excluded | **Zero new duplicates** over 4 continuous days of worker ticks since `056`; operational repair strictly held for `OD-03` |

---

## 4. Local Host Capacity P0 Inventory (Read-Only Verified 2026-12-14)

> **CRITICAL OPERATIONAL ALERT (`GR02-I-01`):** Drive `C:` is at **`2.75 GiB` free**. No new local worktrees, duplicate `node_modules`, or Docker image pulls may be executed on `C:` until Owner approves `OD-CAP-01`.

| Drive / Path | Measured Size / Free Space | Reclaim / Protection Classification |
|---|---|---|
| **Drive `C:` Free Space** | **`2.75 GiB` free** | **CRITICAL (P0)** — risk of Docker WSL2 / OS failure |
| `C:\Users\admin\AppData\Local\Docker` | **`53.28 GiB`** (`docker system df`: Images `36.36GB` [`24.77GB` reclaimable], Containers `1.341GB` [`1.177GB`], Volumes `10.79GB` [`3.697GB`], Build Cache `5.101GB` [`3.561GB`]) | **PROTECTED VOLUMES:** `ns-op-*`, `postmill-*`, `marcom-*`, `supabase_*_adport`. Reclaim requires explicit `OD-CAP-01` + WSL2 VHDX compaction (VHDX does not auto-shrink on prune) |
| `C:\Users\admin\AppData\Local\ms-playwright` | `4.49 GiB` | Cached browsers (keep only active version if approved) |
| `C:\Users\admin\.codex` | `4.31 GiB` | External agent state — do not touch without Owner consent |
| `C:\Users\admin\AppData\Local\Temp` | `2.69 GiB` | Temp files; this session redirects `$env:TEMP` / `$env:TMP` to `D:\temp` |
| `C:\Users\admin\.gemini` | `2.57 GiB` | Active agent state — protected |
| `C:\Users\admin\AppData\Local\npm-cache` | `1.68 GiB` | Regenerable npm cache (safe under `OD-CAP-01`) |
| **Drive `D:` Free Space** | **`25.10 GiB` free** | Safe for lightweight commits/checks; keep clean |
| `D:\AI-for-Enterprise\North_Start_Commercial_Support_Platform\.claude\worktrees` | **`10.86 GiB`** (`145` registered worktrees) | Legacy agent worktrees — requires explicit Owner archive/prune review (`OD-CAP-01`) |
| `D:\AI-for-Enterprise\ns-integrated-candidate` (`product` + `frontend` `node_modules`) | `0.71 GiB` (`0.49` + `0.22`) | Active build dependencies — keep |

---

## 5. Dated Precedence & Source Authority Ledger

1. **Tier 1 — Normative Canonical Truth (Frozen, Highest Authority):** `docs/canonical/**` (`DOMAIN_INVARIANTS.md` I-01..I-12, `OPEN_DECISIONS.md`, ratified `ADR-008`, `ADR-010`, `ADR-011`, `ADR-012`, `ADR-013`). Cannot be altered without explicit Owner ratification (`OD-01`/`OD-07`).
2. **Tier 2 — Binding Owner Decisions & Directives (Chronological):**
   - Product Design Doctrine (Structured Flexibility, Opinionated Defaults, Progressive Complexity)
   - Wave 8 Batch 2/3 & M1 Release Authorization (`2026-12-08` / `2026-12-09`)
   - Controlled-Pilot-01/02/03 Directives & Distribution/Attention Starter Policy Ratification (`600s/900s`, `2026-12-09`–`2026-12-10`)
   - Master Leader Execution Directive 2.0 (`2026-12-10`) — supersedes `09_LEADER_BOOTSTRAP.md`, prioritizes ECDOE/MCP-first UX
   - **GRAND-REVIEW-02 Directive (`2026-12-14 ICT`)** — authoritative mandate for this audit & rebaseline (no new merge/prod/live/repair authority)
3. **Tier 3 — Proposed Strategic Specification:** `North_Start_Execution_Playbook_v1.0` (`00_READ_FIRST.md` .. `10_SOURCE_REGISTER.md`, `2026-12-10`). Strategic target and gate framework; scope expansions remain proposals until `OD-01/07/08`.
4. **Tier 4 — Historical Snapshots & Execution Registers (Superseded where conflicting with `b151f0b2` source code):**
   - `docs/reports/grand-review-2026-12-08/**` (GRAND-REVIEW-01)
   - `docs/reports/controlled-pilot-02/**`, `docs/reports/controlled-pilot-03/**`
   - `docs/reports/strategic-execution-2026-12-10/00..08` (historical R1–R2 snapshots; reconciled here without overwriting originals)
5. **Tier 5 — Recovered Research Corpus (Reused, Not Redone):**
   - `docs/research/chatbotx-sashi-native-backlog-2026-11-27/`, `docs/research/strategic-capability-research/chatbotx-sashi*`
   - `docs/reports/decision-demand-2026-11-13/research/crm-domain-integration-report.md`
   - `docs/research/pancake-revenue-platform-documentation/`
   - `MarCom-OS` @ `a5418ac723d906641adc519f1b7251be5e497d8d` (contract/code provenance only)
