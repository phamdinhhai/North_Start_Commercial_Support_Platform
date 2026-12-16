# 07 — CCX Commercial Core Domain, Financial Integrity & Wave Gap Audit

- **Audit SHA:** `b151f0b2af18b2d22e35d41917aeedffc1f1e1c0`
- **Canonical Reference:** `ADR-008` (Revenue Continuity), `I-01` (Customer != Lead), `I-05` (Append-Audited, Reversible), `I-08` (UNKNOWN Visible), `04-ccx-domain-rfc.md`

---

## 1. CCX Wave 0–5 Present-State Gap Assessment

| CCX Wave | Scope | Status at `b151f0b2` | Governance Gate |
|---|---|---|---|
| **W0 — Audit & RFC** | Research recovery, domain gap analysis, Owner RFC | **COMPLETE** (`04-ccx-domain-rfc.md` + updated here) | Engineering authority |
| **W1 — Catalog, Price History, Order Lines, Optional Quote** | Catalog CRUD + `057/059` price history implemented (~15% of W1); **Order Lines, Direct Customer Order (without fake Lead), Optional Versioned Quote = 0%** | **PARTIAL (BUGGY)** | Catalog/Price fixes = engineering; Direct Order/Quote/Lines = **`OD-01/07`** |
| **W2 — Commercial Finance** | Payment schedules, receivables, partial allocations, conservation, adjustments, Finance SoD | **0% (Existing PG revenue has P0/P1 defects)** | **`OD-07`** |
| **W3 — Fulfillment & Optional Basic Stock** | Goods/service delivery handoffs, optional stock ledger/reservations (no full WMS) | **0%** | **`OD-08`** |
| **W4 — Contracts & Post-Sale CS** | Commercial contracts, entitlements, renewals, care workbench | **0%** | **`OD-01`** |
| **W5 — Commercial Intelligence** | Product/source/order/collection/retention analytics + Copilot structured queries | **0%** | Dependent on W1–W4 |

---

## 2. P0 & P1 Financial / Domain Integrity Findings (Adversarial Audit)

### Finding 1 — `GR02-F-01` [P0]: Revenue Attribution `I-05` Fix (`3dc0a50`) Only Fixed In-Memory Store; PostgreSQL Still Non-Causal
- **Evidence:** Commit `3dc0a50` (`fix(revenue): preserve attribution append order on equal timestamps`) modified **only** `product/src/infra/revenue/in-memory-revenue-continuity.store.ts`.
- **PostgreSQL Reality:** Five live SQL queries still sort by `ORDER BY computed_at DESC, id DESC`:
  - `product/src/infra/revenue/pg-revenue-continuity.store.ts`: lines `86`, `136`, `273`, `459`
  - `product/src/infra/revenue/pg-revenue-continuity.intelligence.ts`: line `219`
- **Impact:** `attribution_record` (`049_revenue_orders_payments_attribution.up.sql`) has no monotonic `revision_seq` column. When a payment corroboration and a refund/correction occur within the same timestamp tick, PostgreSQL tiebreaks by random UUID `id DESC`, silently reverting or corrupting latest attributed revenue — direct violation of `I-05` append-order causality.
- **Remediation (Batch 2):** Additive migration adding `revision_seq BIGINT GENERATED ALWAYS AS IDENTITY` on `attribution_record`, updating all 5 PG queries to `ORDER BY computed_at DESC, revision_seq DESC`, with real PG16 equal-timestamp payment+refund integration test.

### Finding 2 — `GR02-F-02` [P1] & `GR02-F-03` [P1]: CCX Price History (`057`/`059`, R4.2–R4.3) Untested & 4 Confirmed Bugs
- **Zero Behavioral PG Tests (`GR02-F-02`):** Commit `c4978f8` (`test(ccx): qualify append-only price history integrity`) only bumped migration assertions in `migrator.spec.ts` and `health.controller.spec.ts`. There is **zero** PostgreSQL integration test exercising `crm_product_price_revision` creation, update, append-only trigger rejection, or rollback. Furthermore:
  - `crm_product_price_revision` has no monotonic `revision_no` (same equal-timestamp tiebreak weakness).
  - `crm_product_price_revision` is **missing from `RESTORE_TABLES`** (`GR02-H-03`).
  - `seedEducationCatalog` skips creating opening price revision rows (`GR02-F-05`).
- **4 Direct Code Bugs (`GR02-F-03` — Fixed in Phase E Batch 1):**
  1. `product/src/application/native-crm/native-crm.service.ts:146–152`: `listProductPriceHistory` omits `assertUuid(productId, 'productId')` → invalid ID crashes PG with HTTP `500` (`22P02 invalid_text_representation`) instead of HTTP `400`.
  2. `frontend/src/modules/crm/ProductCatalogPage.tsx:414`: displays raw `priceMinor` instead of `formatMoneyMinor` → **100x display error** for 2-decimal currencies (`USD`, `EUR`, etc.).
  3. `frontend/src/modules/crm/ProductCatalogPage.tsx:64–70`: fails to clear `history`/`historyName` on workspace `generation` change → **cross-workspace modal leakage** on workspace switch.
  4. `frontend/src/modules/crm/ProductCatalogPage.tsx:183–191`: lacks request generation fencing & `encodeURIComponent(item.id)`.

### Finding 3 — `GR02-F-04` [P1]: Revenue Governance Gaps (Zero Actor SoD & Zero Idempotency Key)
- **No Actor Separation of Duties:** `product/src/application/revenue/revenue-continuity.service.ts:162–179` allows the same actor who recorded a payment claim to corroborate it immediately without role/actor SoD check.
- **No Financial Idempotency Key:** `049_revenue_orders_payments_attribution.up.sql` has no `idempotency_key` column/unique constraint on `crm_order` or `crm_payment_evidence` — double-click or retry creates duplicate financial records.

### Finding 4 — `GR02-F-05` [P2]: Revenue Lifecycle & Residual Hardcoding
- No `POST /v1/revenue/payments/:id/dispute` endpoint despite dispute status semantics.
- `deriveOrderStatusFromCorroboratedPayments` overwrites `cancelled` orders if a late payment corroboration arrives.
- Overview KPI hardcodes `verifiedRevenue: 'UNKNOWN'`.
- `LeadOrdersPanel.tsx:167` & `CreateDealDialog.tsx:88` hardcode `'VND'`; `EducationPipelinePage.tsx:343` exposes `seed-education` on General Sales workspaces.

---

## 3. Recommended CCX Vertical Slices Post-`OD-01/07/08`

1. **Pre-Decision (Safe Engineering — Batch 1 & Batch 2):** Fix `GR02-F-03` (Batch 1), add `crm_product_price_revision` to `RESTORE_TABLES` (Batch 1), fix `GR02-F-01` PG attribution `revision_seq` + `GR02-F-02` PG integration test + `GR02-F-04` `idempotency_key` & SoD guard (Batch 2).
2. **W1 Slice (Post `OD-01` + `OD-07`):** Additive `crm_order_line` + optional `crm_quote` / `crm_quote_line` + Direct Customer Order (`customer_id` required, `lead_id` optional — zero fake Lead per `I-01`) + backward-compatible gross legacy orders.
3. **W2 Slice (Post `OD-07`):** `crm_receivable`, `crm_payment_allocation` (conservation invariant: sum of allocations <= corroborated payment minor units), aging buckets, Finance Workbench with mandatory SoD & refund/dispute ledger.
4. **W3–W4 Slices (Demand-led post `OD-08`):** Goods/service fulfillment commitments first; native basic stock ledger ONLY if validated real customer demand exists (never full WMS/GL).
