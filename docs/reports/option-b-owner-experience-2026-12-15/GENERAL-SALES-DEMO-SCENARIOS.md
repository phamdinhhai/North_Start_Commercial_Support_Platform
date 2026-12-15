# General Sales Starter Kit — Demo Scenarios (`owner-demo-general-sales`)

**Workspace ID:** `owner-demo-general-sales`
**Profile:** `general_sales_default` (5 human-readable stages, zero industry level codes, `branchesEnabled: false`)
**Direct Login URL:** `http://127.0.0.1:3000/v1/auth/login?workspace=owner-demo-general-sales`

---

## Scenario GS-01 — Standard B2B Intake -> Quote -> Accepted -> Order -> Corroborated Revenue
- **Seeded Record:** `Nguyễn Minh Tuấn — Công ty TNHH Minh Phát Logistics` (Deal in `won_claimed`, Quote converted to itemized W1 Order `52,000,000 VND`, Payment `SYNTH-VCB-20261215-001` corroborated by Manager).
- **What to Verify:**
  1. In `#/customers`, open Minh Phát Logistics -> inspect contact points, linked Lead, Deal, Converted Quote, and Order.
  2. In `#/intelligence`, confirm `52,000,000 VND` appears under **Verified Revenue (Corroborated)** rather than merely claimed sales.
  3. In `#/products`, check `CRM-CORE-ANNUAL` Price History (`32,000,000 VND` -> `36,000,000 VND`) and verify historical snapshots are immutable.

## Scenario GS-02 — Direct Customer Order Without Fake Lead (OD-01) & Uncorroborated Revenue Truth (I-08)
- **Seeded Record:** `Vũ Thành Công — Công ty TNHH Nội thất Hoàng Nam` (Direct Customer Order `30,000,000 VND` for `AI-COPILOT-ADDON` + `SUPPORT-SLA-GOLD` with `leadId = null`; deposit `15,000,000 VND` recorded as `claimed`).
- **What to Verify:**
  1. Confirm the order exists directly under Customer without fabricating a Lead.
  2. Confirm Revenue Intelligence separates the `15,000,000 VND` claimed deposit (`UNKNOWN` verified status) from corroborated revenue until Manager explicitly corroborates it.

## Scenario GS-03 — Pipeline Delay Tracking & Daily Work Center Follow-Up
- **Seeded Record:** `Lê Quốc Hùng — Công ty TNHH Gia Hưng Retail` (stage `qualified`, `subStatusCategory: delay`, reason `Awaiting internal approval`, Draft Quote ready).
- **What to Verify:**
  1. In `#/pipeline`, verify delay badge and reason display cleanly.
  2. In `#/tasks`, review the overdue priority handoff and active follow-up WorkItems.

## Scenario GS-04 — AI Center Governed Proposal Approval -> Canonical WorkItem Execution (I-03)
- **Seeded Records:** 5 Durable Runs (`AG-06`, `AG-03`, `AG-04`, `AG-09`) + 9 Proposals (`5 pending_review`, `2 approved`, `1 executed`, `1 rejected`).
- **What to Verify:**
  1. Sign in as `owner@northstart.local` (or `demo-manager@northstart.local`), open `#/ai-center`.
  2. Approve 1 `pending_review` follow-up proposal, then click Execute -> confirm a canonical `PilotWorkItem` is created once and linked to the Lead.
  3. Inspect `AG-09 Knowledge Steward` output flagging `[BẢN NHÁP] Chương trình Ưu đãi Gia hạn Q1/2027` in `#/knowledge`.

## Scenario GS-05 — Strict Lead-Scoped Sales Isolation (I-09)
- **Test Accounts:** `demo-sales@northstart.local` vs `owner@northstart.local` / `demo-admin@northstart.local`.
- **What to Verify:**
  1. Sign in as `demo-sales@northstart.local` in an Incognito window.
  2. Confirm `demo-sales` sees their assigned B2B accounts (`Minh Phát`, `Hải Đăng`, `Gia Hưng`, `An Khang`) and can run `AG-06 Sales Daily Brief`.
  3. Confirm `demo-sales` CANNOT view Admin-only account (`Đặng Phương Thảo — Dược phẩm Việt Tiến`) and CANNOT run `AG-03`, `AG-09`, `reviewProposal`, or `automation/evaluate` (`403 FORBIDDEN`).
