# CCX Wave 3 (W3) — Service/Goods Fulfillment, Contracts & Customer Success Decision Package (`OD-08`)

**Date:** 2026-12-15 ICT
**Governance Status:** **`HOLD` (NOT RATIFIED — ZERO W3 CODE OR MIGRATIONS IMPLEMENTED)**
**Decision Authority:** Product Owner (`OD-08`)

---

## 1. Strategic Context & Non-Expansion Boundary

Once an Order is confirmed and payment is corroborated, both target Starter Kits have post-sale delivery milestones that drive retention and repeat purchases:
- **General Sales / B2B:** Implementation onboarding phases, SLA milestones, annual subscription renewal windows.
- **Education & Telesales:** Class enrollment confirmation, cohort/session assignment, attendance/completion risk, course upgrade / re-enrollment (`N5 -> N4 -> N3`).

**Strict Anti-Bloat Boundary:** W3 must remain a **Commercial Fulfillment & Customer Success** layer — **NO Warehouse Management System (WMS), NO manufacturing BOM, NO LMS course-player, and NO full ERP inventory accounting**.

---

## 2. Proposed W3 Bounded Scope (If Approved Under `OD-08`)

| Capability | Bounded Commercial Semantics | Explicit Guardrails |
|---|---|---|
| **Fulfillment / Delivery Milestones (`W3-1`)** | Lightweight per-Order delivery tracker (`pending -> scheduled -> in_progress -> delivered -> closed`) with optional service milestones (onboarding kickoff, class placement) or physical shipment reference tracking. | No WMS bin/lot/serial management; optional simple SKU stock counter only if separately opted in. |
| **Commercial Contracts & Renewal Windows (`W3-2`)** | Start/end term metadata linked to Customer + Order (`active`, `expiring_soon`, `renewed`, `churned`) feeding repeat-episode creation (`POST /v1/crm/customers/:id/repeat-episode`). | Preserves `Customer != Lead != Order` (I-01); renewals create fresh commercial episodes without overwriting historical orders. |
| **Customer Success & Care Health (`W3-3`)** | Care queue for post-sale onboarding check-ins, renewal alerts (`30d/60d` pre-expiry), and retention playbooks feeding `AG-04 Customer Intelligence` and `AG-03 Manager Ops`. | Strictly I-03 draft-only AI; zero autonomous renewal messaging or automatic churn cancellation. |

---

## 3. Dependency & Owner Decision Options

- **Dependency:** W3 should only begin **after** Owner confirms real pilot demand in General Sales and/or Education/Telesales and ideally after W1 UAT (and W2 if installment gating affects enrollment delivery).
- **Option W3-A — Approve Bounded W3 (`OD-08` Ratified):** Authorize RFC + bounded vertical slice (`Fulfillment Milestones -> Renewal Tracking -> Care Queue`).
- **Option W3-B — Keep `OD-08` on HOLD (Recommended Now):** Focus immediate capacity on Option B Owner UAT, first authorized Live Read-Only External Data (`P0-A` Pancake Chat -> `P0-E`), and H3 UX/AI hardening.

**Recommendation:** Maintain **Option W3-B (`HOLD`)** pending live pilot demand signal. Zero W3 code will be written without explicit `OD-08` authorization.
