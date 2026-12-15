# CCX Wave 2 (W2) — Finance, Receivables & Reconciliation Decision Package (`OD-07-W2`)

**Date:** 2026-12-15 ICT
**Governance Status:** **`HOLD` (NOT RATIFIED — ZERO W2 CODE OR MIGRATIONS IMPLEMENTED)**
**Decision Authority:** Product Owner (`OD-07-W2`)

---

## 1. Strategic Context & Non-Expansion Boundary

W1 (`OD-01 + OD-07-W1`) is **LIVE** in Option B (`c19f4bd`): Direct Customer Orders (without fake Leads), Typed Itemized Order Lines with Immutable Price Revisions, Versioned Quotes (`draft -> issued -> accepted -> converted`), Append-Only Payment Claims, and Manager Corroboration (`Won != Order != Payment Evidence != Verified Revenue`).

**W2 addresses the next commercial reality** once teams manage installment plans, tuition schedules, partial payments, and refunds: tracking what is *owed*, *due*, *overdue*, and *allocated* across orders — **strictly WITHOUT expanding North Start into a General Ledger (GL), chart of accounts, tax filing, or full ERP accounting suite**.

---

## 2. Proposed W2 Bounded Scope (If Approved Under `OD-07-W2`)

| Capability | Bounded Commercial Semantics | Explicit Guardrails |
|---|---|---|
| **Payment Schedules / Receivables (`W2-1`)** | Optional installment plan per Order (e.g., 50% deposit + 50% pre-start tuition, or B2B 30/70 milestones) with `dueAt`, `expectedAmountMinor`, `status` (`scheduled`, `due`, `overdue`, `settled`, `waived`). | Pure commercial receivable tracking; NOT accounting revenue recognition. |
| **Payment Allocations (`W2-2`)** | Explicit allocation of corroborated `crm_payment_evidence` entries across 1+ Order installments (partial payment, multi-installment lump sum, refund reversal). | `SUM(allocations) <= corroborated_payment_amount`; immutable append-only ledger (I-05); mixed currencies NEVER summed (I-08). |
| **AR Aging & Reconciliation Cockpit (`W2-3`)** | Read-only aging buckets (`Current`, `1–7d`, `8–30d`, `30d+` overdue), unallocated corroborated cash queue, and structured CSV export for external accounting software (MISA/ERP). | Zero GL journal entries, zero statutory invoicing/e-invoice tax filing, zero autonomous dunning messages (I-03). |
| **Automation & AI Hooks (`W2-4`)** | Advisory overdue-receivable reminders emitted as human-reviewed WorkItems/Proposals (`AG-03` / Automation). | Strictly advisory; no outbound customer payment demand without human approval. |

---

## 3. Risks, Tradeoffs & Owner Decision Options

- **Option W2-A — Approve Bounded W2 (`OD-07-W2` Ratified, No GL/ERP):** Authorize migration `069`+ and vertical slice delivery (`Receivables -> Allocations -> Aging UI + CSV Export`) after Owner UAT of Option B W1.
- **Option W2-B — Keep `OD-07-W2` on HOLD (Default Until Real Demand):** Continue operating on W1 Order + Payment Corroboration while prioritizing Live External Data (`P0-A..E`) and H3 AI/UX polish.

**Recommendation:** Maintain **Option W2-B (`HOLD`)** until Owner validates W1 Quotes/Orders/Corroboration on Option B and confirms real pilot installment/AR demand. Zero W2 code will be written until explicit `OD-07-W2` sign-off.
