# North Start — Authoritative Program Checkpoint (`2026-12-19 ICT`)

> **Verdict:** **FINAL ENGINEERING RESIDUALS CLOSED & OWNER QUALIFICATION READY — 92/95 INDEPENDENTLY ACCEPTED (`ENGINEERING_COMPLETE` / `READY_FOR_OWNER`) · 3/95 OWNER-HELD (`BLOCKED_EXTERNAL`) · 0 `FAILED_REWORK` · 0 `BLOCKED_DEPENDENCY` — `workingTreeDirty: false` CLEAN-TREE PROVENANCE · LIVE OWNER UAT AT `http://127.0.0.1:3500/v1/app/` · ALL 17 OWNER GATES STRICTLY `HOLD`**

---

## 1. Exact Verified Identities (Never Substitute Branch HEAD for Executable SHA)

| Field | Exact Verified Value |
|---|---|
| **Active Workspace & Branch** | `D:/AI-for-Enterprise/ns-unified-runtime-closure` · `candidate/unified-runtime-closure` |
| **Pinned Executable Candidate SHA** | **`b722d43e3a03696fd9800fce983fdb64c4da47d3`** |
| **Prior Verified Anchors** | `c3eaa539` (substantive audit) · `2cfca531` (Waves A–D initial exit) |
| **Hosted CI Run (on `b722d43e`)** | [`50455472634`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50455472634) — **4/4 `SUCCESS`** (`React frontend build and contract`, `Focused J02 and typed Ads PostgreSQL acceptance`, `Browser operator workflow`, `product` with **108/108** PG16 suites, >=80% line coverage, `test:backup` across `001..095`, `E2E HTTP smoke`) |
| **Clean-Tree Provenance (`workingTreeDirty: false`)** | Executed from a genuinely clean detached checkout (`CLEAN_WT_PORCELAIN=[]`) of exact SHA `b722d43e3a03696fd9800fce983fdb64c4da47d3`: `Golden Journeys A/B/C` (`10/10` PASS, 10 PNGs), `W10-04` 4-viewport Chromium (`frontendBuildIdentity.buildSha == backendBuildIdentity.buildSha == b722d43e`), `W10-02` `070 -> 095` upgrade/restore (`RPO=0`, `operationalDbTouched=false`), `W10-03` workload benchmark (`warm p95 <= 1s`, webhook `200`, 4 `EXPLAIN ANALYZE`), `W07-06` locked 200-case holdout (`200/200`, SHA-256 `b06cc7455389bb70b2fa846adfef8326a8119f57d279680649612857d4a2a123`), strict offline E5/mMARCO semantic RAG (`hybrid_e5_semantic`, `rerankerUsed=true`, `GROUNDED`) |
| **Owner UAT Acceptance Environment** | **`http://127.0.0.1:3500/v1/app/`** (OIDC 5-Role Picker `http://127.0.0.1:3501`, isolated DB `north_start_owner_uat` `:55501`, exact SHA `b722d43e`, schema `095`, 12/12 primary surface screenshots captured with `0` page errors) |
| **Independent Read-Only QA Reviewers** | `15921991` (W00–W04), `1735805c` (W05–W07), `f20f2155` (W08–W10), `3dcb41d5` & `0a62757c` (Wave A–D audits), `de4754a6` (13/13 fixes PASS), `c9cb3624` (delta PASS), **`95098d2a`** (final 5 residuals + delta re-audit **4/4 PASS** on `b722d43e`) |
| **Protected Operational Baseline** | Commercial Stable `b426fba4e8f5989462d49d9f51e4985c0748d284` (`:3000`, schema `070`), `north_start_op` (`:55460`), AI Lab (`:3100`), protected `main` — **100% UNTOUCHED** |
| **Live Providers / Hosted AI / Production** | `0/30` live streams · `OD-06` hosted AI disabled (`\$0` spend) · zero W2/W3 code · Production **NO-GO** |

---

## 2. Final Engineering Residuals Closed (`2cfca531 -> b722d43e`)

1. **`W07-06` Independent AI Quality Program:** Separated Track A (27 deterministic regressions), Track B (fresh SHA-256-locked 200-case holdout across 8 strata in `w07-06-locked-200-holdout.dataset.ts` + `w07-06-locked-200-holdout.spec.ts`, `200/200` offline production-gate PASS, `55/55` red-team `0%` violations, + 40-case blinded human-review rubric `docs/program/evidence/w07-06-human-review-rubric.md`), and Track C (`OD-06` hosted inference strictly `HOLD`).
2. **Clean-Tree Provenance (`workingTreeDirty: false`):** Reran Golden Journeys A/B/C, `W10-04` 4-viewport Chromium, `W10-02` upgrade rehearsal, and `W10-03` workload benchmark from a genuinely clean detached checkout (`CLEAN_WT_PORCELAIN=[]`), eliminating `docs/program.zip` dirtiness while leaving the Owner artifact untouched.
3. **`W01-08` Immutable Gap-Resolution Provenance Binding:** Implemented `product/src/application/integration/adaptive-gap-resolution.helper.ts`, requiring immutable `missingCanonicalKeys` recorded at proposal creation (`400 GAP_EVIDENCE_REQUIRED` / `IMMUTABLE_GAP_EVIDENCE_MISMATCH`), approved `accountOrResource` + `[partitionStart, partitionEnd]`, an actual completed non-synthetic recovery execution (`409 SYNTHETIC_CONTROL_PLANE_CANNOT_RESOLVE_GAP` / `STALE_RECOVERY_JOB`), and canonical provenance ingested at/after recovery start (`PREEXISTING_RECORD_BEFORE_RECOVERY` rejects pre-existing unrelated records).
4. **`W03/W04` Zero Unjustified Async & CSV Defaults:** Extracted `adaptive-ads-async-scope.ts` and hardened `adaptive-ads-async-reports.ts`, `adaptive-runtime-extensions.service.ts`, `native-export-reconciler.ts`, and `adaptive-ads-native-dispatcher.ts` — enforcing explicit `YYYY-MM-DD` `partitionStart`/`partitionEnd`, valid IANA `accountTimezone`, explicit `reportGrain`/`level`, and native row date/currency without silent `'UTC'`, `'campaign'`, `'USD'`, or `'VND'` fallbacks.
5. **Actual Screenshots + Live Owner UAT Acceptance Environment:** Staged all **10 clean-tree Golden Journey PNGs** (`docs/program/evidence/screenshots-b722d43e/golden/`) + **12 live Owner UAT primary surface PNGs** (`docs/program/evidence/screenshots-b722d43e/uat/`) and launched persistent Owner UAT at `http://127.0.0.1:3500/v1/app/` with 5 verified OIDC roles and `OWNER_UAT_GUIDE.md`.
