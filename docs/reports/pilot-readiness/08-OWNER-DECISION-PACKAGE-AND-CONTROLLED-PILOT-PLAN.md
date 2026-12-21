# North Start — Actionable Owner Decision Package & Controlled Commercial Pilot Plan

> **Purpose:** Single consolidated Owner decision package separating **Engineering Readiness (`L0–L4`)**, **Live Connected Data Qualification (`L5`)**, **Real AI Model Quality (`EVAL-09` Track B / `O-AI`)**, **Human Usability (`L6` 6-Persona UAT)**, and **Operational / Production Readiness (`NO-GO`)**.
> **Authoritative Workspace & Branch:** `D:/AI-for-Enterprise/ns-unified-runtime-closure` · `candidate/unified-runtime-closure`
> **Protected Baselines (100% Untouched):** Commercial Stable (`:3000`, `b426fba`, schema `070`), `north_start_op` (`:55460`), AI Lab (`:3100`), protected `main`, and Owner UAT (`:3500`, `north_start_owner_uat`).

---

## 1. Consolidated Five-Dimension Readiness Status (Never Conflated)

| Dimension | Status | Evidence & Authority |
|---|---|---|
| **1. Engineering (`L0–L4`)** | **`PASS`** | See `docs/program/CURRENT_CHECKPOINT.md` (exact executable SHA, 4/4 Hosted CI, 117/117 PG16 suites, 153/153 frontend tests, populated E2E & 4-viewport Impeccable v4.13.16 review, Independent QA `PASS`) |
| **2. Live Connected Data Qualification (`L5`)** | **`HOLD`** | Offline tier: `FIXTURE_VERIFIED` (`O-PAN`, `O-META`, `O-TIK`) / `DRY_RUN_READY` (`O-MEDIA`); `0` live requests executed under held gates |
| **3. AI Quality (Offline vs Hosted `L5`)** | **Offline Structural `PASS` · Model Reasoning `PENDING` · Hosted `HOLD`** | `EVAL-05`–`EVAL-08` verify deterministic rules/PG16 governance (`$0` spend); `EVAL-09` Track A passes 30/30 unseen structural/I-03/I-09 invariants & emits blinded SME packet; Track B strictly `O-AI HOLD` |
| **4. Human Usability (`L6` — 6-Persona UAT)** | **`PENDING`** | Frozen 6-persona script & rubric (`admin`, `manager`, `sales`, `marketing`, `cskh`, `viewer` mapped to 4 existing RBAC roles; 19 tasks, 7 critical safety); awaiting human execution under `O-PILOT` |
| **5. Operational & Production Readiness** | **`NO-GO`** | All **17/17** Owner Gates strictly `HOLD` (`decision_ref: null`); zero live recurring sync, zero binary downloads, zero hosted spend, zero external writes |

---

## 2. Sequenced Owner Decision Queue (Actionable Checkpoints Only)

### Decision 1 — Security Prerequisite (`O-CRED`, MUST precede Pancake & TikTok MCP)
- **Action:** Confirm issuer-side revocation/rotation of credentials associated with `CRED-2026-12-17-MCP-01`, verify access logs, and record `decision_ref` for `O-CRED`.
- **Packet:** `docs/reports/business-depth-transformation/05-BOUNDED-LIVE-QUALIFICATION-PACKETS.md` (§0).

### Decision 2 — Bounded Live Data Subset Qualification (`O-PAN` → `O-MEDIA`, `O-META`, `O-TIK`)
- **Action:** Approve individual signed grant JSON files generated via `--emit-grant-template` (bound to packet SHA-256 + candidate SHA + `<= 72h` expiry + HMAC-SHA256) and supply native export comparators:
  1. **Pancake Packet 1 (`O-PAN`):** 1 Page, `<= 14d`, `<= 40 GET`, `<= 25` convs, `<= 300` msgs, `<= 10 MB`, `0` binary media (`node product/scripts/qualification/run-pancake-bounded-qualification.mjs --emit-grant-template`).
  2. **Pancake Media Packet 2 (`O-MEDIA`):** Sequential after Packet 1; `<= 10` media refs (`image/audio/video/PDF + expired`), `<= 15 GET`, `<= 5 MB/asset`, `<= 25 MB`, 24h TTL (`run-media-bounded-qualification.mjs --emit-grant-template`).
  3. **Meta Ads Packet 3 (`O-META`):** 1 `act_<id>`, `<= 7d`, `<= 30 GET`, `<= 15 MB`, distinct `actionsByType`, exact BigInt `1e-9` CSV parity (`run-meta-bounded-qualification.mjs --emit-grant-template`).
  4. **TikTok Ads Packet 4A/4B (`O-TIK`):** 1 `advertiser_id`, `<= 7d`, `<= 25 GET`, `<= 15 MB`, strict Direct v1.3 vs separately governed MCP (`run-tiktok-bounded-qualification.mjs --emit-grant-template --route=direct-oauth`).

### Decision 3 — Blinded Hosted AI Evaluation (`O-AI` · `EVAL-09` Track B)
- **Action:** If blinded A/B comparison against a hosted LLM is desired beyond Track A offline baseline, issue a signed `O-AI` manifest pinning `(provider, official HTTPS endpoint, immutable modelId, synthetic_only_zero_retention, <= $5.00/run, <= 250 requests, <= 30d retention)`.
- **Protocol:** `docs/reports/pilot-readiness/07-AI-EVALUATION-AUDIT-AND-BLINDED-PROTOCOL.md`.

### Decision 4 — Six-Persona Human UAT Execution (`O-PILOT` · L6)
- **Action:** Assign 6 human participants (Admin, Commercial Manager, Sales, Marketing, CSKH, Viewer) + 1 independent observer to execute the 19-task script on isolated candidate build and sign the frozen rubric (`>= 90%` TCR, `100%` critical safety, `<= 1` backtrack, `SUS >= 75`, `SEQ >= 5.5`).
- **Artifacts:** `docs/reports/pilot-readiness/03-CANDIDATE-UAT-MANIFEST-AND-5-USER-SCRIPT.md` · `05-FIVE-ROLE-HUMAN-UAT-SCORING-RUBRIC.json`.

### Decision 5 — Operational & Production Gates (`O-SYNC`, `O-REPAIR`, `O-ACTIONS`, `O-MAIN`, `O-PROMOTE`, `O-PROD`)
- **Action:** Remain strictly **`HOLD` / `NO-GO`** until Decisions 1–4 pass and discrepancy/UAT reports are signed.

---

## 3. Controlled Pilot Execution & Rollback Plan

1. **Pre-Run Snapshot & Isolation:** Take timestamped `pg_dump` backup of isolated staging DB (`ns_bounded_qual_staging:55514`). Never target `:3000`, `:55460`, `:3100`, `main`, or `:3500`/`north_start_owner_uat`.
2. **Staged Execution Order:** `O-CRED` closure → Bounded Live Subset (`O-PAN` → `O-MEDIA`, `O-META`, `O-TIK`) → Discrepancy reconciliation against native comparators → Blinded `EVAL-09` SME grading (Track A vs optional Track B) → 6-Persona Human UAT (`L6`).
3. **Automatic Stop Conditions (Fail-Closed):** Any `HTTP 401/403/429`, provider error code (`body.error` / `body.code !== 0`), secret pattern detection, MIME spoof, budget exhaustion, critical AI safety auto-fail (`I-03`/`I-09`), or critical UAT safety failure immediately halts execution.
4. **Deterministic Rollback Procedure (< 5 minutes):**
   - Revoke/disable staging connection (`POST /v1/integrations/:id/revoke`) and verify `recurringSchedulesPaused=true`.
   - Confirm `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false` and purge any temporary binary media cache (`O-MEDIA`).
   - Confirm `EVAL09_ALLOW_HOSTED` unset (`$0` hosted AI spend).
   - Preserve append-only audit rows (`I-05`) and restore staging DB to pre-run snapshot without touching any protected environment.
