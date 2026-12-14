# 09 — Execution Effectiveness Retrospective (Playbook v1.0 → R4.4)

- **Period Audited:** `2026-12-10` (Playbook v1.0 / CP-03 `2559ffe3`) → `2026-12-14` (R4.4 `b151f0b2`)
- **Total Commits Beyond `origin/main` (`be8000cb`):** `40+` commits across R1, R2, R3/R3.1/R3.2, R4/R4.1/R4.2/R4.3/R4.4.

---

## 1. Chronological Delivery Reconstruction

| Phase / Date | Anchor SHA | What Actually Improved | What Regressed or Remained Hollow |
|---|---|---|---|
| **Strategic R1 (`2026-12-10`)** | `77e9a6e` | EPX calm unavailable view, 3-stage wizard draft, Viewer nav hardening, CCX W0 RFC, MarCom-OS & Provider Currency registers | Runtime stayed disabled; 56 uncommitted WIP paths left behind during handoff |
| **R2 Recovery & Ops (`2026-12-13`)** | `734fe6f` → `9441b97` | Recovered WIP cleanly; fixed schedule/worker admission (`ECD-02`, `29d4fff`, `3e72535`), POS manager scope (`f9c07b7`), Meta MCP PG admission (`pg-live-ads-authority`), Catalog UI | Checkpoint CI `#49075825264` failed before fixing Developer Token fixture; `north_start_op` left on Alpine musl |
| **R3 / R3.1 (`2026-12-13`)** | `b110d40` | Deployed local runtime `:3000` (still active today!); Pancake history retention & credential provenance (`d5c81a0`, `a1c4add`, `3e92379`); `3dc0a50` revenue `I-05` fix | **`3dc0a50` only fixed In-Memory store, leaving all 5 PG queries broken (`GR02-F-01`)**; **`a1c4add` bypassed demo/identity/synthetic gates (`GR02-E-02`)** |
| **R3.2 (`2026-12-13`)** | `c820b49` | Pancake exact conversation endpoint & overrun rejection (`ef3f8e6`, `c9e889b`, `10cae91`) | Bounds remained caller-supplied (not allowlist-bound), ignored by `PancakeTokenSyncHandler`, and **`current_count=maxMessages` misused offset as limit (`GR02-E-03`)** |
| **R4 / R4.1 (`2026-12-14`)** | `b22a228` → `959dd00` | Catalog status filter; TikTok MCP campaign report adapter (`4451c6c`) | **Filter reset omitted `statusFilter` (`GR02-C-01`)**; **TikTok MCP required unallowlisted `'read_tiktok_campaign_report'` & missing metadata (`GR02-E-01`)** |
| **R4.2 / R4.3 (`2026-12-14`)** | `6f51cc9` → `c4978f8` | Migrations `057`/`059` (`crm_product_price_revision`) + Price History UI modal | **0 PG behavioral tests (`GR02-F-02`)**, missing `assertUuid` (500), **100x USD display bug**, workspace modal leak (`GR02-F-03`), missing from `RESTORE_TABLES` (`GR02-H-03`) |
| **R4.4 (`2026-12-14`)** | `b151f0b` | Migration `060` (`oauth_exchanged_grant`) + `PgExchangedOAuthGrantStore` (`570fe0f`) | **0 DI callers, 0 tests, guaranteed PG `23502` crashes on `create` & `cancel`, key-rotation bug (`GR02-D-01`)**, missing from `RESTORE_TABLES` (`GR02-H-03`) |

---

## 2. Five Root Causes of Repeated Blockers & "Green CI Illusions"

1. **Migration-Head-Only "Qualification" Commits (`b151f0b`, `c4978f8`, `4782ed1`):**
   - Adding a migration + updating `migrator.spec.ts` and `health.controller.spec.ts` turns all 4 Hosted CI jobs green without executing a single `INSERT`/`UPDATE` against the new table. Because `ci-integration.mjs` only validates that *existing* `*.integration.spec.ts` files are listed, shipping a brand-new PG store (`PgExchangedOAuthGrantStore`, `crm_product_price_revision`) with **zero** integration tests passes CI silently.
2. **Over-Mocked Unit Tests Crossing Real Authority Boundaries:**
   - `tiktok-ads-mcp-report.spec.ts` mocked `discover`, `call`, `binding`, and `persistBatch` simultaneously, fabricating the tool name `'read_tiktok_campaign_report'` and fake `metadata.currency` — completely masking that `OFFICIAL_MCP_PROFILES['tiktok-ads-mcp']` only permits `'report_integrated_get'` and `normalizeDiscoveredMcpResources` returns `metadata: {}`.
3. **In-Memory vs PostgreSQL Parity Drift:**
   - `3dc0a50` fixed `I-05` equal-timestamp ordering only in `InMemoryRevenueContinuityStore` and passed unit tests, leaving all 5 live PostgreSQL queries sorting by UUID `id DESC`.
4. **Disabled / Narrow Backup & Frontend Contract Checks:**
   - `restore-rehearsal.test.mjs:344` hardcoded `extractCreatedTables(30, 56)` (blind to `001..029` and `057+`), `.github/workflows/ci.yml` never runs `npm run test:backup`, and 8/11 frontend contract tests are regex string checks rather than behavior/DOM checks.
5. **Naming Collision (`R4.1..R4.4` vs Playbook `R4`) & Runtime Freeze:**
   - Calling micro-checkpoints `R4.1–R4.4` created false visual proximity to Playbook Wave `R4`, while the actual Owner runtime `:3000` stayed frozen at `R3.1` (`b110d40`) and `C:` quietly dropped to `2.75 GiB` free.

---

## 3. New Execution Control Loop (Adopted Immediately from GRAND-REVIEW-02)

1. **No Unwired Migrations Rule:** Every new SQL table MUST ship in the same batch with: (a) a real PG16 `*.integration.spec.ts` registered in `ci-integration.mjs`, (b) coverage in `RESTORE_TABLES`, and (c) an explicit wired consumer (or fail review).
2. **Real-Contract Provider Tests:** Provider adapter unit tests MUST validate tool names against the real `OFFICIAL_MCP_PROFILES` allowlist and run real response parsers (`extractMcpResultPayload`, `parseMaybeJson`), never mock-only happy paths.
3. **PG-First Invariant Verification:** Any fix for `I-01..I-12` MUST verify the `Pg*` store, not only `InMemory*`.
4. **Honest Denominators & Naming:** Retire `R4.x` micro-checkpoint labels; track strictly by **Trains A–E**, **Playbook Waves W0–W5**, **Gates G0–G10**, and **Provider Denominator (`7` families / `17` methods / `X` G3 / `Y` G4 / `Z` G5)**.
5. **Disk & Runtime Budget Guard:** Check free space on `C:`/`D:` before any build/container task; keep `$env:TEMP`/`$env:TMP` on `D:\temp`; delegate heavy PG16/Chromium runs to GitHub Hosted CI while `C:` < 10 GiB.
