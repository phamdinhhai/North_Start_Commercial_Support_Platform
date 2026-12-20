# North Start (LosaCRM) — Isolated Candidate UAT Environment Manifest & Five-User Usability Script

> **Candidate Branch:** `candidate/unified-runtime-closure` · **Schema Head:** `102_wave_de_commerce_service_initiatives_forecast` (84 migration pairs)
> **Protected Baselines (100% Untouched):** Commercial Stable `:3000` (`b426fba`, schema `070`), `north_start_op` (`:55460`), AI Lab (`:3100`), protected `main`, and live Owner UAT DB `north_start_owner_uat` (`:55501`, 36,982 Pancake receipts).

---

## 1. Isolated Candidate UAT Environment Manifest

| Parameter | Exact Configuration |
|---|---|
| **Reproducible Runner** | `product/scripts/qa/verify-final-pilot-readiness-e2e.mjs` (committed inside authoritative repo) |
| **Application Origin** | Ephemeral isolated loopback `http://127.0.0.1:3598/v1/app/` (never collides with `:3000`, `:3100`, or `:3500`) |
| **Auth / Identity Provider** | Local OIDC Fixture IdP (`http://127.0.0.1:3597`, `AUTH_MODE=oidc`, `AUTH_DEV_UNSIGNED_TOKENS=false`, `DEMO_WORKSPACES=false`) |
| **PostgreSQL Database** | Isolated disposable DB `ns_candidate_uat_pilot` on `ns-unified-qa-pg:55501` (full Migrations `001..102`) |
| **Safety Flags (Fail-Closed)** | `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false`, `MODEL_PROVIDER_MODE=deterministic`, hosted LLM disabled (`\$0` spend), external sends & recurring provider sync disabled (`17/17 Owner Gates HOLD`) |
| **Populated Acceptance World** | 2+ imported & connected Customers, duplicate identity candidate, Qualification Candidate promoted with `automatic_observation`/`system` provenance, 2 mutually exclusive Deals (`8M` vs `12M VND`), Pricing Policy (`5%` sales cap), Manager Approval (SoD + live `crm_order` target), Issued/Accepted Quote → Converted Order → Corroborated `9.000.000 VND` Payment, Service Case (replied → resolved → reopened), Onboarding Plan + Auto-Suppressed Retention Schedule, Consent Opt-Out Ledger, Marketing Initiative + Manual Experiment, Operational Exception, Bounded Workflow DAG, Resource Scope + Offboarding Preview |
| **Viewport Verification Matrix** | Desktop `1920×1080`, `1440×900`, `1280×800`, and Mobile `390×844` — `0px` horizontal overflow, `0` page errors, `0` HTTP 5xx, `0` background `403`s for restricted roles |

---

## 2. Five-User Role-Based UAT Script (L6 — Separate Owner Execution)

> **Participants:** 5 real business operators (15–20 minutes each, think-aloud protocol, zero developer intervention except recording observations).

### User 1 — Sales Representative A (`sales` — Primary Daily Operator)
- **Tasks:**
  1. Open `/leads` and `/inbox`, locate an assigned Lead promoted from a connected conversation, and log a `zalo_personal` contact attempt with `manual_declared` evidence.
  2. Open `/customers` → Customer 360 → check official pricing via `DeterministicPricingWidget` (`new_buyer` / `vip`) with a discount exceeding the 5% cap → verify the system explains approval is required (and rejects unauthorized bypass).
  3. Enroll the Lead in Nurture on `/leads/:id/show`, then record a customer reply and verify Nurture stops immediately without sending external messages.
- **Expected Outcomes:** Task completion `<= 5 min` without asking for UUIDs or calling HTTP; clear Vietnamese status labels; zero confusing engineering codes.

### User 2 — Sales Representative B (`sales` — Peer Isolation & Pool Claim)
- **Tasks:**
  1. Verify User 1's private Lead/Candidate/Retention records are NOT visible or editable (`403` / hidden cleanly without broken screens).
  2. Open `/operations` → Lead Pool, claim a reclaimed Lead from the shared pool, and verify immediate access on `/leads/:id/show` and `/pipeline` (with `0` background `403` errors).
- **Expected Outcomes:** Atomic single-winner claim succeeds cleanly; peer records strictly isolated (`I-09`).

### User 3 — CSKH / Post-Sale Onboarding Specialist (`sales` / operator scope)
- **Tasks:**
  1. Open Customer 360 → **Hỗ trợ sau bán**: open a support case, log first response, resolve, and reopen after a failed fix.
  2. Switch to **Triển khai & Tái mua**: create an onboarding plan, accept handoff, complete step 1, and schedule a retention check-in → confirm the prominent Vietnamese auto-suppression banner warns that sales push is paused due to the open support case.
  3. Switch to **Quyền riêng tư**: record a marketing opt-out and verify effective status immediately updates to blocked.
- **Expected Outcomes:** Support cases never create fake sales Leads; retention auto-suppression is immediately visible and understandable.

### User 4 — Sales & Marketing Manager (`manager` — Supervisor & Approvals)
- **Tasks:**
  1. Open `/operations` → **Phê duyệt nghiệp vụ**: review a discount exception submitted by User 1, inspect impact preview, and approve (verify User 1 cannot self-approve).
  2. Open `/pipeline` → expand **Dự báo doanh thu có trọng số theo tiền tệ** → verify mutually exclusive `8M`/`12M` deals collapse to `12M VND` without double-counting.
  3. Open `/intelligence` → verify **Đối chiếu doanh thu theo tháng tạo đơn & thực thu** displays exact corroborated `9.000.000 VND` separately from unverified claims.
  4. Open `/ads` → create a cross-platform Marketing Initiative and log a manual Optimization Experiment (confirming zero external platform mutation).
- **Expected Outcomes:** Clear decision context, truthful numbers across Pipeline/Revenue/Ads, zero silent data fabrication.

### User 5 — Workspace Administrator (`admin` — Governance, Identity & Offboarding)
- **Tasks:**
  1. Open `/customers` → expand Identity Review → compare a duplicate-phone candidate and manually confirm a non-merging relationship link (`I-06`).
  2. Open `/operations` → **Ngoại lệ vận hành** and **Quy trình phối hợp đa bước**: resolve an exception and complete parallel workflow steps (`finance_check` + `ops_check`).
  3. Open `/settings` → **Nhân sự**: assign a Page scope to User 1, then run **Xem trước tác động bàn giao khi nhân sự nghỉ việc** and verify open items vs preserved historic won records.
  4. Verify read-only `viewer` account navigating `/pipeline` and `/customers` sees clean permission boundaries with `0` console/403 errors.
- **Expected Outcomes:** Full governance control without developer scripts or raw database access.

---

## 3. Measurable UAT Completion & Sign-Off Criteria

| Criterion | Pass Threshold |
|---|---|
| **Critical Task Completion Rate** | `>= 90%` across all 5 role scripts without facilitator rescue |
| **Unresolved P0 / P1 Usability Defects** | `0` P0, `0` P1 (visual clipping, broken navigation, misleading data, or role leakage) |
| **Engineering Leakage Check** | `0` unexplained internal tracking codes (`BG-xx`, raw DB enums) blocking comprehension |
| **Trust & Commercial Honesty** | All 5 users correctly distinguish Verified Cash Revenue vs Claimed Payment vs Weighted Forecast and confirm AI remains draft-only |
| **Owner Sign-Off** | Recorded independently by Owner in `OWNER_DECISION_QUEUE.json` prior to `O-PROMOTE` / `O-PILOT` |
