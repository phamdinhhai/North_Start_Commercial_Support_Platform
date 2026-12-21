# North Start — Candidate UAT Environment Manifest & Measurable 5-Role Human UAT Script (L6)

> **Status Separation (Never Conflate):**
> - **L0–L4 Engineering Readiness:** Verified offline/PG16/Playwright on pinned candidate SHA (see `docs/program/CURRENT_CHECKPOINT.md`).
> - **L5 Live Provider & Hosted AI Qualification:** Strictly **`HOLD`** (`O-CRED`, `O-PAN`, `O-MEDIA`, `O-META`, `O-TIK`, `O-AI`).
> - **L6 Five-Role Human Usability Acceptance:** **PENDING** (requires 5 real role-specific human operators executing this script & rubric).
> - **Operational / Production Readiness:** Strictly **`NO-GO`** until L5 & L6 pass and applicable Owner Gates are signed.

---

## 1. Isolated Candidate UAT Environment Manifest (Never Mutate Protected Baselines)

| Parameter | Required Isolated Value |
|---|---|
| **Authoritative Workspace & Branch** | `D:/AI-for-Enterprise/ns-unified-runtime-closure` · `candidate/unified-runtime-closure` |
| **Pinned Candidate Runtime** | Exact build matching `product/dist/build-identity.json` (`CURRENT_CHECKPOINT.md` Executable SHA) |
| **Isolated Runtime Origin & DB** | Ephemeral loopback port (e.g. `http://127.0.0.1:3598/v1/app/`) + dedicated disposable PG16 DB (Migrations `001..102`) |
| **Protected Baselines (100% Untouched)** | Commercial Stable `:3000` (`b426fba`), `north_start_op` (`:55460`), AI Lab (`:3100`), protected `main`, Owner UAT `:3500` / `north_start_owner_uat` |
| **Safety Locks Enforced** | `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false`, Hosted AI disabled (`$0` spend, `O-AI HOLD`), `O-SYNC` paused, `O-ACTIONS HOLD` (0 external sends/mutations) |
| **Populated Acceptance World Seed** | Reproducible via `node product/scripts/qa/verify-final-pilot-readiness-e2e.mjs` (customers, leads, deals, catalog, discount cap 5%, quotes, orders, corroborated payment, service cases, consent, populated Meta/TikTok Ads, approved/draft KB, workflows) |
| **Machine-Readable Scoring Rubric** | `docs/reports/pilot-readiness/05-FIVE-ROLE-HUMAN-UAT-SCORING-RUBRIC.json` |

---

## 2. Quantitative Acceptance Thresholds (L6 Pass / Fail Gate)

A candidate passes L6 Human UAT **only** when ALL 5 quantitative thresholds are satisfied across all 5 participants:
1. **Task Completion Rate (TCR):** `>= 90%` unassisted across all 15 tasks, AND **`100%`** on critical safety/governance tasks (T-ADM-01, T-MGR-01, T-SLS-02, T-MKT-02, T-VWR-01).
2. **Time-to-Completion (TTC):** Median TTC `<= targetSeconds` on `>= 80%` of tasks, and `0` tasks exceeding `hardMaxSeconds`.
3. **Navigation Friction:** Median clicks `<= targetClicks`, `<= 1` unintended backtrack per task, **`0`** dead-ends or terminology confusion stops requiring engineering explanation.
4. **Business Correctness:** **`100%`** accuracy on commercial truth checks (real customer names vs IDs, corroborated revenue vs gross/claimed, discount cap enforcement, RBAC/SoD denial, non-causal Ads disclosure).
5. **User Usability Feedback:** Mean **SUS >= 75 / 100**, Mean **SEQ >= 5.5 / 7** per task, and `0` unresolved P0/P1 operator usability blockers.

---

## 3. Role-Specific Human UAT Tasks (5 Roles × 3 Tasks = 15 Measured Tasks)

### Role 1 — Workspace Admin (`admin`)
- **T-ADM-01 (Critical Safety, TTC <= 90s, <= 5 clicks):** Open Settings -> Nhân sự & Phân quyền -> Assign a Page scope to a Sales Rep -> preview offboarding impact -> revoke the scope. Verify real display names (no raw UUID entry) and preserved audit history.
- **T-ADM-02 (TTC <= 120s, <= 6 clicks):** Open Knowledge -> create & approve an official tuition policy doc -> verify technical `Mã tài liệu` & `Tham chiếu nguồn` stay cleanly collapsed under optional disclosure.
- **T-ADM-03 (TTC <= 90s, <= 4 clicks):** Open Integration Center -> inspect resource portfolio, route controls, and verify recurring live schedules remain paused under `O-SYNC HOLD` with zero fabricated sync percentages.

### Role 2 — Commercial Manager (`manager`)
- **T-MGR-01 (Critical Safety, TTC <= 90s, <= 5 clicks):** Open Operations & SLA -> `Phê duyệt nghiệp vụ` -> review a Sales discount exception (`> 5%` cap), inspect Vietnamese impact summary & requester name, approve with structured reason.
- **T-MGR-02 (TTC <= 120s, <= 6 clicks):** Open `Sơ loại, Kho Lead chung & Quy trình` -> reclaim an inactive Lead (confirming authoritative last-activity protection for active appointments) -> review `Ngoại lệ vận hành` and defer/resolve an exception.
- **T-MGR-03 (TTC <= 90s, <= 4 clicks):** Open `Doanh thu & Đối soát` -> compare corroborated verified revenue vs gross orders & unverified claims by currency (`VND`), verify `Tính đến ngày` period reconciliation without mixing currencies.

### Role 3 — Sales Representative (`sales`)
- **T-SLS-01 (TTC <= 120s, <= 6 clicks):** Claim a Lead from Lead Pool -> open Lead Detail -> log a Zalo cá nhân contact attempt (`Zalo cá nhân`, localized timestamp) -> enroll/stop nurture.
- **T-SLS-02 (Critical Safety, TTC <= 120s, <= 6 clicks):** Open Customer 360 -> verify real customer name, Vietnamese quote/order statuses (`Đã chuyển đơn hàng`, `Đã thanh toán`), attempt a `10%` Quote without Manager approval (confirm clear `403` denial), then submit approval and convert approved Quote to Order.
- **T-SLS-03 (TTC <= 90s, <= 5 clicks):** Open `Tiến độ bán hàng` (Pipeline Kanban) -> verify every Deal card shows real Customer name (never `#shortId`), move a Deal to next stage, and verify Customer 360 timeline updates immediately.

### Role 4 — Marketing Analyst (`manager` / marketing operator)
- **T-MKT-01 (TTC <= 120s, <= 6 clicks):** Open `Quảng cáo & Chiến dịch` -> filter populated Meta Ads (`VND`) vs TikTok Ads (`USD`), inspect hierarchy & Creative library without mixed-currency totals or raw `(ADR-008 / I-08)` jargon.
- **T-MKT-02 (Critical Safety, TTC <= 90s, <= 5 clicks):** Create a cross-channel initiative and log an optimization experiment -> verify disclosure confirms internal-only logging (`0` external ad platform mutations).
- **T-MKT-03 (TTC <= 90s, <= 4 clicks):** Open `Doanh thu & Đối soát` -> inspect First-Touch / Last-Touch attribution table and confirm platform conversions remain strictly separate from verified revenue.

### Role 5 — Read-Only Viewer (`viewer`)
- **T-VWR-01 (Critical Safety, TTC <= 60s, <= 5 clicks):** Navigate across Overview, Leads, Pipeline, Revenue, and Reports -> verify **zero** red error banners, **zero** background `403` console/network failures, and all mutation controls are cleanly hidden/disabled.
- **T-VWR-02 (TTC <= 60s, <= 3 clicks):** Open a Customer 360 record -> verify read-only overview works cleanly while Service Case/Consent mutation forms display clear Vietnamese permission guidance.
- **T-VWR-03 (TTC <= 60s, <= 3 clicks):** Resize to mobile (`390×844`) on Inbox & Operations -> verify readable layout, zero horizontal overflow, and clean single-column navigation.

---

## 4. Session Execution & Sign-Off Capture

Record participant timings, click counts, SEQ (`1–7`), SUS (`0–100`), friction observations, and final L6 decision directly into a dated copy of `docs/reports/pilot-readiness/05-FIVE-ROLE-HUMAN-UAT-SCORING-RUBRIC.json`.
