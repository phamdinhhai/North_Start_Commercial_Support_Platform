# PDX Owner Walkthrough & Evidence Guide

**Date:** 2026-12-16 ICT  
**Scope Classification:** Engineering & Visual UX Remediation Candidate (**Synthetic Fixture Evidence Only — Not Live Runtime Promotion Authorization**)

## 1. Exact Artifact & Runtime Identities
- **PDX Candidate Branch:** `candidate/pdx-ui-excellence` (isolated worktree `D:\AI-for-Enterprise\ns-pdx-workstream`)
- **Base Commit:** `96cb66f449a6fe3acdc929ad5f588bf58e3069ce` (`candidate/gr03-commercial-review`, untouched in Codex's worktree `D:\AI-for-Enterprise\ns-integrated-candidate`)
- **Last Promoted Immutable Local Runtime (`:3000`):** `D:\ns-runtime\releases\0d569fa48481\` (`0d569fa48481953ce134e389aacb0a96907ac968`, untouched; currently stopped following host restart)
- **Protected `main`:** Untouched (`HOLD` preserved)

## 2. How to Inspect Visual Evidence Locally (Zero Setup)
Open the portable HTML visual index in any browser (all paths are relative):
- `docs/reports/pdx-2026-12-16/PDX-VISION-EVIDENCE/visual-index.html`
- **WebM Walkthrough Video:** `docs/reports/pdx-2026-12-16/PDX-VISION-EVIDENCE/videos/pdx-after-walkthrough.webm`
- **Playwright Trace:** `docs/reports/pdx-2026-12-16/PDX-VISION-EVIDENCE/traces/pdx-after-journey.zip`

## 3. Verified Owner & Operator Routes on PDX Candidate
1. **`#/` (or `#/home`) — Dashboard & Daily Work Center (`W01`):** Review 4 KPI cards, 7d/30d/all selector, pure-SVG Lead Trend chart, priority exceptions, grounded `AI Executive Brief`, and today's canonical WorkItems table.
2. **`#/leads` — Lead Data Grid (`W02`):** Filter by Smart Views, source, or stage; toggle columns via `Cột hiển thị`; switch between `Compact` and `Thoải mái`; select multiple Leads to create audited distribution proposals.
3. **`#/inbox` — 3-Pane Omnichannel Inbox (`W03`):** Search/filter synced conversations on left, read synced messages & use inline AI draft suggestions + non-outbound internal notes in center, inspect Customer 360 & linked Leads on right.
4. **`#/customers` — Customer 360 & W1 Commerce (`W04`):** Open spacious `Đơn hàng & Báo giá` dialog without right-edge cramping.
5. **`#/ai-center` (or `#/ai`) & Top-Bar `Trợ lý AI` (`W05`):**
   - Click `Trợ lý AI` from any page to open the non-blocking resizable side panel showing current page context (`Ngữ cảnh: Marketing`, etc.), ask a question, reload the page, and verify conversation turns survive reload.
   - Open `AI Workspace` (`#/ai-center`) for searchable threads, structured comparison artifact tables, grounded citations, and one-click switching to `Quản trị AI` (Agent Catalog, Proposals, Durable Runs, Model Governance).
6. **`#/ads` (or `#/marketing`) — Marketing Intelligence (`W06`):** Inspect full-scope KPI strip, daily trend chart, `Độ phủ dữ liệu` panel with embedded `AI phân tích`, and formatted campaign table with CSV export.
7. **`#/integrations` — Account & Data Source Hub (`W07`):** Inspect connected parent accounts with bound/discovered `SyncProgressBar`, plus the full Account-First 3-stage wizard intact.
8. **`#/knowledge` — Knowledge Workspace (`W08`):** Browse collections on left, read approved document & switch `Nội dung | Phiên bản | Nguồn | Lịch sử duyệt` tabs on right, or click `+ Thêm tài liệu` to verify zero laptop-width clipping.
9. **`#/operations` (or `#/automation`) — Intelligent Automation Studio (`W09`):** Inspect visual `Luồng xử lý` diagram alongside `Xem trước tác động` (`0 — dry-run`), run Dry-Run, or toggle Kill-Switch.

## 4. Explicit Governance Exclusions & Remaining Constraints
- **NOT Authorized by This Workstream:** Protected `main` merge, promotion to `:3000`, live external provider mutations, live paid LLM inference (`OD-06`), outbound customer messaging, or operational PostgreSQL (`north_start_op`) mutations.
- **Backend Dependency Note:** While `DurableAdsReporting.tsx` now natively consumes full-scope server `summary` + `dailySeries` + `coverage` when returned by `/v1/ads/reporting` (and cleanly discloses loaded-scope fallback otherwise), full live-provider server aggregation on real PostgreSQL remains coupled to Codex's `GR03` backend remediation lane.
- **Accessibility Follow-Up:** Keyboard focus, `aria-label`, `role="progressbar"`, `role="status"`, and `390×844` mobile layout were verified; automated `axe-core` WCAG 2.1 AA audit and 200% browser zoom verification are recommended next when merging `candidate/pdx-ui-excellence` with `candidate/gr03-commercial-review`.
