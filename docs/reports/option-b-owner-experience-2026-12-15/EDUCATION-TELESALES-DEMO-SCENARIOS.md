# Education & Telesales Starter Kit — Demo Scenarios (`owner-demo-education-telesales`)

**Workspace ID:** `owner-demo-education-telesales`
**Profile:** `education_telesales_sashi` (7 stages `C3/L0`–`L8`, optional level codes, Sashi delay/cancel reasons, contextual exit gates `current_level` & `target_course`, `branchesEnabled: true`)
**Campus Branches Seeded:** `HN_CG` (Cơ sở Cầu Giấy — Hà Nội) · `HCM_Q3` (Cơ sở Quận 3 — TP.HCM)
**Direct Login URL:** `http://127.0.0.1:3000/v1/auth/login?workspace=owner-demo-education-telesales`

---

## Scenario EDU-01 — Full Sashi Admissions Funnel (`C3/L0` -> `L8`) & Tuition Revenue Verification
- **Seeded Record:** `Nguyễn Thu Hà — Học viên JLPT N3` (progressed through `L0 -> L1 -> L2 -> L4 -> L6 -> L7 -> L8`, Tuition Quote `9,000,000 VND` after 500k early-bird discount -> Accepted -> Converted Order -> `SYNTH-MB-TUITION-20261215-001` corroborated by Manager).
- **What to Verify:**
  1. In `#/pipeline`, verify `L8 — Hoàn tất nhập học (Chờ đối soát)` displays level code `L8` alongside canonical state separation (`Won != Verified Revenue`).
  2. In `#/intelligence`, verify `9,000,000 VND` tuition is reflected as **Verified Revenue (Corroborated)**.
  3. In `#/products`, inspect `JLPT-N3-EXPRESS` immutable tuition price revision (`8,900,000 VND` -> `9,500,000 VND`).

## Scenario EDU-02 — Sashi Delay Sub-Status ("Chờ hỏi phụ huynh") & Telesales Playbook Grounding
- **Seeded Record:** `Lê Hoàng Anh — Phụ huynh đăng ký cho con lớp N5` (stage `l2_assessment`, `subStatusCategory: delay`, reason `Chờ hỏi phụ huynh`, Draft Tuition Quote created).
- **What to Verify:**
  1. In `#/pipeline`, filter by **Học viên Delay — Hẹn gọi lại** smart view and confirm Hoàng Anh appears with exact Sashi delay reason.
  2. In `#/knowledge`, open approved playbook `Kịch bản Telesales xử lý trạng thái Delay "Chờ hỏi phụ huynh"` to verify SOP grounding.

## Scenario EDU-03 — Walk-In Direct Tuition Enrollment (No Lead Needed) & Uncorroborated Cash Deposit
- **Seeded Record:** `Vũ Đức Mạnh — Học viên Doanh nghiệp (Combo 2 khóa)` (Direct Customer Order `16,000,000 VND` for `JLPT-N3-EXPRESS` + `KAIWA-N4-PRO`, cash deposit `3,000,000 VND` in `claimed` state).
- **What to Verify:**
  1. Confirm direct enrollment order operates without creating a synthetic Lead (OD-01).
  2. Confirm `3,000,000 VND` cash receipt stays uncorroborated (`UNKNOWN` for Verified Revenue) until Manager corroborates it against accounting receipt.

## Scenario EDU-04 — AI Center Admissions Daily Brief & Manager Ops Oversight
- **Seeded Records:** 4 Durable Runs (`AG-06`, `AG-03`, `AG-04`, `AG-09`) + 8 Proposals (`4 pending_review`, `2 approved`, `1 executed`, `1 rejected`).
- **What to Verify:**
  1. In `#/ai-center`, inspect executed proposal `55b14a82-b9c2-4a7f-8981-7796ce884643` linked to canonical `PilotWorkItem` `9906f89e-80da-5bd6-8afe-3e56fa1e1adf`.
  2. Review `AG-09 Knowledge Steward` highlighting `[BẢN NHÁP] Lịch Khai giảng Dự kiến Quý 1/2027 — HN & HCM`.

## Scenario EDU-05 — Telesales Rep (`demo-sales`) I-09 Isolation vs Manager/Admin Governance
- **What to Verify:**
  1. Sign in as `demo-sales@northstart.local` in `owner-demo-education-telesales`.
  2. Confirm Telesales rep accesses assigned students (`Nguyễn Thu Hà`, `Trần Minh Quân`, `Lê Hoàng Anh`, `Phạm Khánh Linh`) cleanly, while Admin-owned scholarship student (`Đặng Ngọc Mai`) returns `403 FORBIDDEN`.
  3. Confirm Telesales rep cannot approve Knowledge Base docs, corroborate tuition payments, or approve AI proposals.
