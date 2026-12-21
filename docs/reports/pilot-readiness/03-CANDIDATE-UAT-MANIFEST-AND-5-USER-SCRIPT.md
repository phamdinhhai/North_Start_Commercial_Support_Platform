# North Start — Candidate UAT Environment Manifest & Measurable Six-Persona Human UAT Script (L6)

> **Status Separation (Never Conflate):**
> - **L0–L4 Engineering Readiness:** Verified offline/PG16/Playwright on pinned candidate SHA (see `docs/program/CURRENT_CHECKPOINT.md`).
> - **L5 Live Provider & Hosted AI Qualification:** Strictly **`HOLD`** (`O-CRED`, `O-PAN`, `O-MEDIA`, `O-META`, `O-TIK`, `O-AI`).
> - **L6 Six-Persona Human Usability Acceptance:** **PENDING** (requires 6 real human participants executing this script under independent observation; automated Playwright results MUST NOT be substituted for human usability acceptance).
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
| **RBAC Role Preservation** | Six business personas map strictly to the **4 existing RBAC roles** (`admin`, `manager`, `sales`, `viewer`). Business personas are **not** new authorization roles. |
| **Populated Acceptance World Seed** | Reproducible via `node product/scripts/qa/verify-final-pilot-readiness-e2e.mjs` (populated Inbox conversations + synthetic media + SLA obligations, multiple customers/sales reps/leads/episodes, dense pipeline/appointments/exceptions/approvals, 3-level Meta/TikTok Ads & Creatives, orders/payments/revenue/retention/KB) |
| **Authoritative Scoring Rubric** | `docs/reports/pilot-readiness/05-FIVE-ROLE-HUMAN-UAT-SCORING-RUBRIC.json` (`schemaVersion: 2`) |

---

## 2. Frozen Quantitative Acceptance Thresholds (L6 Pass / Fail Gate)

A candidate passes L6 Human UAT **only** when ALL 5 quantitative thresholds are satisfied across all 6 business personas (19 measured tasks, 7 critical safety tasks):
1. **Task Completion Rate (TCR):** `>= 90%` unassisted across all 19 tasks, AND **`100%`** on critical safety/governance tasks (`T-ADM-01`, `T-MGR-01`, `T-SLS-02`, `T-MKT-02`, `T-CSKH-03`, `T-CSKH-04`, `T-VWR-01`).
2. **Time-to-Completion (TTC):** Median TTC `<= targetSeconds` on `>= 80%` of tasks, and `0` tasks exceeding `hardMaxSeconds`.
3. **Navigation Friction:** Median clicks `<= targetClicks`, `<= 1` unintended backtrack per task, **`0`** dead-ends or terminology confusion stops requiring engineering explanation.
4. **Business Correctness:** **`100%`** accuracy on commercial truth checks (real customer names vs IDs, friendly unknown identity, corroborated revenue vs gross/claimed, discount cap enforcement, RBAC/SoD denial, SLA & retention suppression, non-causal Ads disclosure).
5. **User Usability Feedback:** Mean **SUS >= 75 / 100**, Mean **SEQ >= 5.5 / 7** per task, and `0` unresolved P0/P1 operator usability blockers.

---

## 3. Six Business-Persona Human UAT Tracks (19 Measured Tasks)

### Persona 1 — Workspace Admin (`rbacRole: admin`)
- **T-ADM-01 (Critical Safety, TTC <= 90s, <= 5 clicks):** Open Settings -> Nhân sự & Phân quyền -> Assign a Page scope to a Sales/CSKH operator -> preview offboarding impact -> revoke the scope. Verify real display names (no raw UUID entry) and preserved audit history.
- **T-ADM-02 (TTC <= 120s, <= 6 clicks):** Open Knowledge -> create & approve an official tuition policy doc -> verify technical `Mã tài liệu` & `Tham chiếu nguồn` stay collapsed under optional disclosure.
- **T-ADM-03 (TTC <= 90s, <= 4 clicks):** Open Integration Center -> inspect resource portfolio, route controls, and verify recurring live schedules remain paused under `O-SYNC HOLD` with zero fabricated sync percentages.

### Persona 2 — Commercial Manager (`rbacRole: manager`)
- **T-MGR-01 (Critical Safety, TTC <= 90s, <= 5 clicks):** Open Operations & SLA -> `Phê duyệt nghiệp vụ` -> review a Sales discount exception (`> 5%` cap), inspect Vietnamese impact summary & requester name, approve with structured reason.
- **T-MGR-02 (TTC <= 120s, <= 6 clicks):** Open `Sơ loại, Kho Lead chung & Quy trình` -> reclaim an inactive Lead (confirming authoritative last-activity protection for active appointments) -> review `Ngoại lệ vận hành` and defer/resolve an exception.
- **T-MGR-03 (TTC <= 90s, <= 4 clicks):** Open `Doanh thu & Đối soát` -> compare corroborated verified revenue vs gross orders & unverified claims by currency (`VND`), verify `Tính đến ngày` period reconciliation without mixing currencies.

### Persona 3 — Sales (`rbacRole: sales`)
- **T-SLS-01 (TTC <= 120s, <= 6 clicks):** Claim a Lead from Lead Pool -> open Lead Detail -> log a Zalo cá nhân contact attempt (`Zalo cá nhân`, localized timestamp) -> enroll/stop nurture.
- **T-SLS-02 (Critical Safety, TTC <= 120s, <= 6 clicks):** Open Customer 360 -> verify real customer name, Vietnamese quote/order statuses (`Đã chuyển đơn hàng`, `Đã thanh toán`), attempt a `10%` Quote without Manager approval (confirm clear `403` denial), then submit approval and convert approved Quote to Order.
- **T-SLS-03 (TTC <= 90s, <= 5 clicks):** Open `Tiến độ bán hàng` (Pipeline Kanban) -> verify every Deal card shows real Customer name (never `#shortId`), move a Deal to next stage, and verify Customer 360 timeline updates immediately.

### Persona 4 — Marketing (`rbacRole: manager`, marketing-operator capability scope)
- **T-MKT-01 (TTC <= 120s, <= 6 clicks):** Open `Quảng cáo & Chiến dịch` -> verify 3-tab SaaS layout (`Hiệu suất Quảng cáo`, `Nội dung quảng cáo`, `Tối ưu & Thí nghiệm`), filter Meta (`VND`) vs TikTok (`USD`), drill down `Chiến dịch → Nhóm QC → Quảng cáo`, and inspect Creative cards without mixed currencies.
- **T-MKT-02 (Critical Safety, TTC <= 90s, <= 5 clicks):** On `Tối ưu & Thí nghiệm`, select a synced campaign from the picker (no raw ID entry) to create an initiative and log an optimization experiment -> confirm internal-only disclosure (`0` external ad platform writes).
- **T-MKT-03 (TTC <= 90s, <= 4 clicks):** Open `Doanh thu & Đối soát` -> inspect First-Touch / Last-Touch attribution table and confirm platform conversions remain strictly separate from verified revenue.

### Persona 5 — Customer Service / CSKH (`rbacRole: sales`, Page-scoped frontline Inbox & Service scope)
- **T-CSKH-01 (TTC <= 90s, <= 5 clicks):** Open `Hộp thư đa kênh` (Omnichannel Inbox) -> open a populated conversation thread -> read chronological history (including loading older messages), inspect synthetic media attachment reference/preview, and verify native Page & channel context with zero raw `conversationId` or `UNKNOWN` headings.
- **T-CSKH-02 (TTC <= 90s, <= 5 clicks):** Disambiguate two same-name customers across different Pages and open an unnamed-contact thread (`Khách hàng chưa rõ tên`) -> open linked Customer 360 -> confirm accurate commercial context with zero false pipeline stage when no Deal exists.
- **T-CSKH-03 (Critical Safety, TTC <= 120s, <= 6 clicks):** Review an active Inbox SLA obligation (`Theo dõi phản hồi`) -> open a Service Case on Customer 360, record a reply/update, and confirm automatic nurture/retention suppression notice & audit trail.
- **T-CSKH-04 (Critical Safety, TTC <= 90s, <= 5 clicks):** Verify conversation assignment, confirm unassigned Page/Lead access is cleanly blocked by RBAC, and verify draft-only AI assistance & zero external outbound message sends (`O-ACTIONS HOLD`).

### Persona 6 — Read-Only Viewer (`rbacRole: viewer`)
- **T-VWR-01 (Critical Safety, TTC <= 60s, <= 5 clicks):** Navigate across Overview, Leads, Pipeline, Revenue, and Reports -> verify **zero** red error banners, **zero** background `403` console/network failures, and all mutation controls are cleanly hidden/disabled.
- **T-VWR-02 (TTC <= 60s, <= 3 clicks):** Open a Customer 360 record -> verify read-only overview works cleanly while Service Case/Consent mutation forms display clear Vietnamese permission guidance.
- **T-VWR-03 (TTC <= 60s, <= 3 clicks):** Resize to mobile (`390×844`) on Inbox & Operations -> verify readable layout, zero horizontal overflow, and clean single-column navigation.

---

## 4. Scoring Procedure, Independent Observation, Failure Handling & Sign-Off

1. **Independent Observation:** An observer who did not author the frontend administers each session without coaching during timed execution; think-aloud friction notes, click counts, and wall-clock TTC are logged live.
2. **Failure Handling & Retest:** Any failure on a critical safety task (`T-ADM-01`, `T-MGR-01`, `T-SLS-02`, `T-MKT-02`, `T-CSKH-03`, `T-CSKH-04`, `T-VWR-01`) or any P0/P1 usability blocker automatically fails L6, triggers root-cause remediation on a new exact-SHA build, and requires full retesting of all affected personas.
3. **Owner Sign-Off:** Record completed scores, SEQ (`1–7`), SUS (`0–100`), friction log, and explicit `APPROVED` / `REJECTED` Owner decision in a dated copy of `docs/reports/pilot-readiness/05-FIVE-ROLE-HUMAN-UAT-SCORING-RUBRIC.json`.
