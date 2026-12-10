# CCX Wave 0 — Research Recovery, As-Is Commercial Domain Audit, Finite Domain RFC & Owner Decision Packet (`CCX-01`, `CCX-02`)

**Document ID:** `04-ccx-domain-rfc.md`
**Lane:** `L6 + L7` (`CCX-W0-RFC`)
**Date:** `2026-12-10`
**Repository:** `D:\AI-for-Enterprise\ns-integrated-candidate`
**Branch:** `candidate/strategic-epx-rcx-r1`
**Verified Baseline SHA:** `2559ffe337771f00790427d8958f9a4b94f68746`
**Governance Posture:** Read-only audit & domain RFC. **No code, migration, or `docs/canonical/**` file was modified.** Recommendations in this RFC are **not** approvals; canonical/semantic changes require explicit Owner ratification (`OD-01`, `OD-07`, `OD-08`).

---

## Executive Summary

At baseline `2559ffe3`, North Start already possesses a solid, test-backed **Native CRM & Revenue Continuity foundation** (migrations `045`, `049`, `051`, `052`, `053`) enforcing `I-01..I-12`, `ADR-008`, and `ADR-010..013`. However, a full schema-to-UI reachability audit proves that commercial operations stop sharply at **Lead-bound gross-amount orders**:

1. **Product Catalog is API-only for authoring:** `POST /v1/crm/catalog` exists in backend (`native-crm.controller.ts`), but **zero UI components call it**. The catalog is buried inside a collapsed `<DisclosureSection>` at the bottom of `EducationPipelinePage.tsx` with only a `Seed Education Catalog` button and a dead-end message claiming users can configure it in Settings.
2. **Verified Contract-Drift Bug on Deal-to-Product Link:** `CreateDealDialog.tsx` L91 sends `{ catalogItemId }`, whereas `validateCreateDealBody` (`native-crm-entities.validation.ts` L143) reads `obj.productId`. Selecting a product in UI never persists `crm_deal.product_id`.
3. **Orders are trapped inside `LeadDetail` with hard schema & governance gaps:**
   - `crm_order.lead_id` is `NOT NULL` (preventing direct customer orders without fabricating a fake Lead).
   - `crm_order.deal_id` and `crm_order.customer_id` have **no FK constraints** and **no service-level workspace validation**.
   - `crm_order.order_status` conflates commitment (`draft`, `confirmed`, `cancelled`) with payment position (`partially_paid`, `paid`, `refunded`), and `createOrder` hardcodes `'confirmed'` (making `'draft'` unreachable).
   - Orders store only a single `gross_amount_minor` — **zero order lines, price lists, quotes, receivables, payment schedules, allocations, fulfillment, contracts, or inventory exist anywhere in `product/` or `frontend/`**.
   - `POST /v1/revenue/orders` and `POST /v1/revenue/orders/:orderId/payments` lack idempotency keys; `corroboratePaymentEvidence` lacks Separation of Duties (an `admin`/`manager` can self-corroborate a payment they recorded); `disputed` has DB support but **no HTTP endpoint** and is misrendered as `Claimed` in `LeadOrderCard.tsx`.
   - `LeadOrdersPanel.tsx` hardcodes Vietnamese Education copy (`"Đơn ghi danh khóa học"`, `"Tổng học phí (VND)"`), hardcodes `currency: 'VND'`, and omits `dealId`/`customerId` on submission.
4. **Metric & Access Drift:**
   - `computeOrderRevenueSummary` implements ADR-008 (`verifiedRevenueMinor = corroboratedPaymentMinor - corroboratedRefundMinor`, i.e., **verified net collections**), yet `LeadOrderCard.tsx` and `RevenueIntelligencePage.tsx` label it `"Doanh thu đã xác minh"` without distinguishing cash collection from statutory accounting revenue.
   - `navigation.ts` L64/L80 exposes `/intelligence` to `viewer`, while `RevenueContinuityService.getRevenueIntelligence` enforces `['admin', 'manager']` (403 dead-end).
   - `GET /v1/crm/pos-orders` permits `sales` to read **all** workspace `pos_order_observation` rows without Lead/Customer scoping (`I-09` gap), and `CustomerDirectoryPage.tsx` renders POS observations as a flat workspace dump for managers only.

This RFC defines the **recovered research baseline**, the **as-is reachability matrix**, the **finite target conceptual model**, the **exact split between immediate Class A additive work and Owner-gated Class B semantic changes**, the **Wave 1 minimal vertical slice (`057`)**, and the **Owner Decision Packets (`OD-01`, `OD-07`, `OD-08`)**.

---

## 1. Recovered Research & Reuse / Disposition Matrix (`CCX-01`)

> Rule: **Recover existing research; do not repeat it.** Every path below was physically checked at `2559ffe3` (and sibling worktrees where absent from `ns-integrated-candidate`).

### 1.1 Path Existence & Provenance Audit at `2559ffe3`

| Research Corpus / Anchor (`10_SOURCE_REGISTER.md` §D) | Path Checked | Presence at `2559ffe3` | Exact Verified Files / Scope |
|---|---|---|---|
| Native Capability Backlog & Reclassification | `docs/research/chatbotx-sashi-native-backlog-2026-11-27/` | **EXISTS in candidate repo** | `README.md`, `01-research-to-product-traceability.md`, `02-native-capability-backlog.md`, `03-legal-provenance-and-guardrails.md`, `03-native-crm-reclassification-2026-12-08.md`, `04-validation-questions-and-gate-checklist.md` |
| Strategic Capability Research (Phase 1 & 2) | `docs/research/strategic-capability-research/` | **MISSING at `2559ffe3`** *(exists in sibling worktrees `D:\AI-for-Enterprise\ns-research-chatbotx-sashi\` and `...\ns-research-chatbotx-sashi-phase2\`)* | Recovered key commerce deep study: `.../chatbotx-sashi-phase2/02-sashi/deep-studies/commerce-fulfillment-operations.md`, `commercial-reporting.md`, `commercial-status-permission-model.md`, `sales-commercial-workspace.md`, `work-commitment-lifecycle.md` |
| R4.16 Native OSS Absorption | `docs/reports/r4.16-native-oss-absorption/` | **EXISTS in candidate repo** | `final-report.md`, `canonical-schema-and-absorption-matrix.md`, `absorption-catalog.md`, `atomic-crm-disposition.md`, `chatwoot-disposition.md`, `ads-studio-disposition.md`, `source-provenance-and-license.md`, `upstream-schema-safety-review.md` |
| Decision-Demand Research (W2a–W2d & RFCs) | `docs/reports/decision-demand-2026-11-13/` | **EXISTS in candidate repo** | `execution-summary.md`, `research/crm-domain-integration-report.md`, `research/ads-data-manager-report.md`, `research/omnichannel-oss-report.md`, `research/vietnam-ecosystem-legitimacy-report.md`, `research/wp4-p1-02-shortlist-source-matrix.md`, `rfcs/{CE-1,CE-2,ID-1,ID-2,LG-1,MM-1,RFC-PM1-IAM-CAPABILITY-MATRIX}.md` |
| Grand Review 2026-12-08 | `docs/reports/grand-review-2026-12-08/` | **EXISTS in candidate repo** | `00-04-13-15-17-19-executive-review-and-roadmap.md`, `02-06-knowledge-research-and-absorption-matrix.md`, `03-07-08-11-reachability-architecture-and-flexibility.md`, `05-09-10-12-16-20-domain-ux-ops-qa-and-decisions.md`, `14-consolidated-findings-register.md`, `18-reconciled-implementation-backlog.md`, `owner-policy-ratification-package.md` |
| Canonical Normative Core | `docs/canonical/` | **EXISTS (FROZEN)** | `DOMAIN_INVARIANTS.md` (`I-01..I-12`), `OPEN_DECISIONS.md` (all 7 original rows superseded by `ADR-005..008`, `ADR-010..013`), `DOMAIN_MODEL.md`, `COMMERCIAL_EVENT_MODEL.md`, `IDENTITY_MODEL.md`, `MEASUREMENT_MODEL.md`, `TRUST_AND_EVIDENCE.md`, `INTEGRATION_PRINCIPLES.md` |
| Accepted ADRs | `docs/implementation-plan/decisions/` *(Note: `docs/architecture/adrs/` does not exist; `docs/architecture/ADR-012-identity-convergence-gr02-f08.md` also exists)* | **EXISTS in candidate repo** | `ADR-008-mm1-attribution-model.md`, `ADR-010-operational-scope-and-dual-mode-native-crm.md` (+ 2026-12-08 Native CRM First Addendum), `ADR-011-ce1-commercial-state-and-configurable-pipelines.md`, `ADR-012-id1-identity-association-and-reversible-linking.md`, `ADR-013-id2-external-crm-dual-mode-field-authority.md` |

### 1.2 Scope-Deferred (Re-evaluable under CCX) vs Permanently Rejected (Immutable Red Lines)

| Item / Research Lineage | Prior Disposition | Why Originally Deferred / Rejected | CCX Disposition | Governing Constraint |
|---|---|---|---|---|
| **Product/SKU catalog, pricing, variants, bundles** (Sashi commerce study, Base Commerce, MISA AMIS) | Deferred (LVP / M1–M3 focused on Lead/Deal) | LVP scope bound (`ADR-007` §1 -> `ADR-010`); only minimal course catalog seeded in `045`. | **REVISIT -> CCX W1** (clean-room native over `crm_product_catalog`) | Preserve `I-05` price history & `I-09` cost/margin RBAC; zero donor code copy. |
| **Quotes, Order Lines, Direct Customer Orders** (1CRM quote-to-collection, Base Commerce, MISA) | Deferred (LVP / `049` gross-only) | `049` shipped minimal Lead-bound gross order to prove ADR-008 corroboration loop. | **REVISIT -> CCX W1** (`OD-01`/`OD-07` for direct orders) | Never fabricate Leads for direct orders (`I-01`/`I-07`/`I-12`); keep legacy gross orders intact. |
| **Receivables, Installment Schedules, Multi-Order Payment Allocations** (1CRM thu-chi, Education tuition installments) | Deferred (Post-LVP) | Beyond M4 minimum corroboration loop; only single-order `crm_payment_evidence` built. | **REVISIT -> CCX W2** (gated by `OD-07`) | Preserve ADR-008 formula & cash-collection vs accounting-revenue boundary. |
| **Goods & Service Fulfillment, Availability Projection, Optional Native Basic Inventory** (`commerce-fulfillment-operations.md`, Base Inventory, MISA Kho) | Deferred (`NCB-SASHI-04`, LVP scope) | Explicitly noted as *"distinct proposed concepts only; unknowns on reservation/oversell/partial/release/COD"*. | **REVISIT -> CCX W3** (gated by `OD-08`; Basic Inventory demand-led only) | Per-SKU/warehouse authority; zero speculative writes to connected POS/WMS; teacher/course capacity ≠ physical stock. |
| **Contracts & Amendments, Post-Sale Support Cases, Entitlements & Renewals** (Base Contract/Success, MISA) | Deferred (Post-LVP) | LVP ended at `Won` + repeat-episode Deal (`052`). | **REVISIT -> CCX W4** (`OD-01`) | Do not build legal document editor or LMS; reuse `WorkItem` + Customer 360. |
| **Contact-centric `Customer = Lead` collapse & permissive `member-scope.ts`** (`NCB-REJ-01`) | **PERMANENTLY REJECTED** | Violates `I-01`, `I-02`, `I-07`, `I-09`. | **KEEP REJECTED FOREVER** | Frozen invariants `I-01`, `I-07`, `I-09`. |
| **Phone-keyed auto-merge (`merge_contacts`) & auto-ownership assignment** (`NCB-REJ-02`, Atomic CRM `02_functions.sql`) | **PERMANENTLY REJECTED** | Violates `I-06`, `ADR-012`, `DIST-POL-04` (breaks Education guardian shared phones). | **KEEP REJECTED FOREVER** | Frozen invariant `I-06`, `ADR-012`. |
| **Visual chatbot/workflow DSL (`@xyflow`), arbitrary JS execution, Redis/BullMQ sprawl** (`NCB-REJ-03`) | **PERMANENTLY REJECTED** | Violates `NORTH_STAR.md` §36, `ARCHITECTURE_CONSTITUTION.md`. | **KEEP REJECTED FOREVER** | Bounded SQL/internal rules only. |
| **Treating `Won`, `Order`, `POS Observation`, `Shipment`, or `COD` as Verified Revenue / Statutory Accounting** (`NCB-REJ-04`, `ADR-008`) | **PERMANENTLY REJECTED** | Violates `ADR-005`, `ADR-008`, `I-08`, `I-12`. | **KEEP REJECTED FOREVER** | Corroborated payment minus corroborated refund only; statutory GL/tax/e-invoice stays external. |
| **AGPL / Anti-Compete / Proprietary / Unofficial Scraping Code Reuse** (`frappe/crm`, `erxes`, `OneChat`, `ERPNext`, `Twenty` server, `ZaloCRM`, `zca-js`, ChatbotX `0/11`, Sashi UI/private APIs, `Nango` ELv2, `n8n` Sustainable Use) | **PERMANENTLY REJECTED** | Legal/license & provider ToS violations (`03-legal-provenance-and-guardrails.md`, `ADR-013` Part C). | **KEEP REJECTED FOREVER** | Clean-room behavioral design only; zero donor code embedding. |
| **Unapproved Outbound Messaging / External Financial Execution / Autonomous AI Mutation** (`NCB-PROV-03`, `I-03`) | **BLOCKED / REJECTED** | `ADR-007` §3 deny-all catalog; `I-03` AI draft-only. | **KEEP BLOCKED** | Separate per-capability ADR + high-risk `admin` SoD + consent + kill switch required. |

---

## 2. As-Is Commercial Domain Reachability Matrix at `2559ffe3`

> Evidence tiers follow `07_ACCEPTANCE_AND_GOVERNANCE.md` §1 (`Implemented` | `Integrated` | `Regression-verified` | `Product-verified` | `Not Implemented`).

### 2.1 End-to-End Capability Matrix (Schema × Domain × API × UI × Roles × Verified Gaps)

| Capability | Schema / Migration (`product/migrations/`) | Domain & Service (`product/src/`) | HTTP API (`product/src/api/`) | UI Entry (`frontend/src/`) | Current Role Access | Verified Status & Exact Gaps at `2559ffe3` |
|---|---|---|---|---|---|---|
| **Product / Course Catalog** | `045`: `crm_product_catalog` (`id`, `workspace_id`, `code` UNIQUE, `name`, `category` DEFAULT `'course'`, `price_minor >= 0`, `currency` DEFAULT `'VND'`, `duration_label`, `active`, `created_by`, `created_at`, `updated_at`) | `crm.types.ts` (`CrmProductCatalogItem`), `native-crm.service.ts` (`listCatalog`, `upsertCatalogItem`, `seedEducationCatalog`), `pg-native-crm.store.ts` (upserts by `code` in-place; appends `audit_record`) | `GET /v1/crm/catalog`; `POST /v1/crm/catalog`; `POST /v1/crm/catalog/seed-education` (`native-crm.controller.ts` L127–147) | **Embedded read-only** in `<DisclosureSection>` at bottom of `EducationPipelinePage.tsx` L329–365 (`GET /v1/crm/catalog` + `seed-education` button); read-only dropdown in `CreateDealDialog.tsx` & `RepeatEpisodeDialog.tsx`. **NO standalone `/products` page.** | Read: all auth. Write/Seed: `admin`, `manager`. | **API-ONLY WRITE (`POST /v1/crm/catalog` 100% UNREACHABLE in UI).** No `product_type` (goods/service/course/bundle), `unit`, `description`, `price_list`, or structured `price_revision` table. Empty state in `EducationPipelinePage.tsx` L361 falsely tells user *"thiết lập trong Cài đặt"* (dead-end). |
| **Deal → Product Link** | `045`: `crm_deal.product_id UUID NULL` FK `(workspace_id, product_id) -> crm_product_catalog` | `native-crm.service.ts` L396–400 validates `productId` in workspace; `native-crm-entities.validation.ts` L143 reads `obj.productId` | `POST /v1/crm/deals` | `CreateDealDialog.tsx` L91 sends `{ catalogItemId }` instead of `{ productId }`! | `admin`, `manager`, `sales` | **BROKEN UI-TO-API CONTRACT:** Selecting a product in `CreateDealDialog` pre-fills title/value locally, but `crm_deal.product_id` is **always persisted as `NULL`**. Single optional product per Deal only. |
| **Orders (`crm_order`)** | `049`: `crm_order` (`lead_id UUID NOT NULL` FK `lead(id, workspace_id) ON DELETE CASCADE`, `deal_id UUID NULL` **NO FK**, `customer_id UUID NULL` **NO FK**, `external_order_ref`, `source_system`, `order_status` combined enum, `gross_amount_minor >= 0`, `currency`, `notes`, `created_by`, `created_at`, `updated_at`) | `revenue.types.ts` (`CrmOrder`), `revenue-continuity.service.ts` (`listOrders`, `createOrder`), `pg-revenue-continuity.store.ts` (hardcodes `order_status = 'confirmed'`) | `GET /v1/revenue/orders?leadId=` (only `leadId` query allowed); `POST /v1/revenue/orders` (`revenue-continuity.controller.ts` L80–104) | **ONLY inside `LeadDetail.tsx` L181** via `<LeadOrdersPanel leadId={id} />`. **NO `/orders` page, NO Orders view on `CustomerDirectoryPage.tsx`, NO link from Pipeline.** | `listOrders`: all auth (`sales`/`viewer` N+1 filtered by `leadId`). `createOrder`: `admin`, `manager`, `sales` (Lead-scoped). | **INTEGRATED (LEAD-LOCKED & EDUCATION-HARDCODED).** 9 verified gaps: (1) `lead_id NOT NULL` blocks direct customer orders; (2) `deal_id`/`customer_id` have zero DB FK and zero service validation (cross-workspace reference hazard); (3) combined `order_status` mixes commitment + payment; (4) `draft` unreachable, no `cancel`/`amend`/`getOrder` endpoint; (5) gross-amount only, no order lines; (6) no idempotency key; (7) no pagination + N+1 RBAC query; (8) `LeadOrdersPanel.tsx` hardcodes Education wording (`"Đơn ghi danh khóa học"`, `"Tổng học phí"`) & `VND`; (9) UI never passes `dealId`/`customerId`. |
| **Payment & Refund Evidence** | `049`: `crm_payment_evidence` (single table; **no `crm_refund_evidence` table** — `entry_kind IN ('payment','refund')`, `order_id NOT NULL` composite FK to `crm_order`, `amount_minor > 0`, `verification_status IN ('claimed','corroborated','disputed')`, `version`, immutable core fields trigger; UPDATE allowed ONLY `claimed -> corroborated|disputed`) | `revenue-calculator.ts` (`computeOrderRevenueSummary`, `deriveOrderStatusFromCorroboratedPayments`), `revenue-continuity.service.ts` (`recordPaymentEvidence`, `corroboratePaymentEvidence`) | `POST /v1/revenue/orders/:orderId/payments`; `POST /v1/revenue/payments/:paymentId/corroborate` (`revenue-continuity.controller.ts` L106–128) | `LeadOrdersPanel.tsx` & `LeadOrderCard.tsx` (inside `LeadDetail.tsx` only) | Record (`payment` & `refund`): `admin`, `manager`, `sales` (Lead-scoped). Corroborate: `admin`, `manager`. | **INTEGRATED WITH GOVERNANCE GAPS.** (1) **Zero SoD:** `admin`/`manager` can self-corroborate a payment they recorded; (2) **No `dispute` HTTP endpoint/service** despite DB constraint & trigger; (3) `LeadOrderCard.tsx` L190–198 renders `disputed` as `Claimed`; (4) No idempotency / duplicate `evidence_ref` detection; (5) `sales` can record claimed `refund` exceeding order/paid balance or on `cancelled` orders; (6) Single `order_id` FK prevents allocating one bank receipt across multiple orders/installments; (7) `deriveOrderStatusFromCorroboratedPayments` overwrites `cancelled` orders if a late payment is corroborated. |
| **Verified Revenue & Attribution (`ADR-008`)** | `049`: `attribution_record` (**not** `crm_attribution_snapshot`; `lead_id UUID NOT NULL` FK `lead`, `order_id NOT NULL` FK `crm_order`, `model_version = 'adr008-v1'`, `corroborated_revenue_minor`, `status IN ('attributed','unknown')`, immutable trigger) | `revenue-calculator.ts` L57: `verifiedRevenueMinor = corroboratedPaymentMinor - corroboratedRefundMinor`; `pg-revenue-continuity.intelligence.ts` (`queryRevenueIntelligence`, currency-safe, `mixedCurrencySummed: false`) | `GET /v1/revenue/intelligence?window=7d\|30d\|all` (`revenue-continuity.controller.ts` L130–146) | `RevenueIntelligencePage.tsx` (`/intelligence`) + `LeadOrderCard.tsx` | Backend: `admin`, `manager` ONLY (`revenue-continuity.service.ts` L185). **UI Nav (`navigation.ts` L64/L80) shows `/intelligence` to `viewer` -> 403 error!** | **INTEGRATED.** Formula enforces ADR-008 accurately, but: (1) UI labels `verifiedRevenueMinor` as *"Doanh thu đã xác minh (Verified Revenue)"* without clarifying it is **verified net collections** (cash collected minus refunds), not statutory accrual accounting revenue; (2) `attribution_record.lead_id NOT NULL` blocks direct-order attribution snapshots; (3) `viewer` hits 403 via sidebar link. |
| **Pancake POS Order Observations** | `053`: `pos_order_observation` (`(workspace_id, connection_id, shop_id, external_order_id)` UNIQUE, `payment_status IN ('UNVERIFIED_*')`, `matched_customer_id UUID NULL` **NO FK**, `line_items JSONB`, `verified_revenue_mutated = FALSE` CHECK) | `pg-pos-order-observation.store.ts` (`upsertOrder`, `listOrders`, `getOrder`) | `GET /v1/crm/pos-orders` (`pos-order-context.controller.ts` L90–119) | `PosOrdersContextPanel.tsx` rendered on `RevenueIntelligencePage.tsx` L333 and `CustomerDirectoryPage.tsx` L352 (inside `{canManageLinks && ...}`) | Backend: `admin`, `manager`, `sales` (**NO `viewer`**). **BUG: `sales` receives ALL workspace POS orders (no `I-09` scoping)!** | **INTEGRATED (READ-ONLY OBSERVATION).** Safely isolated from Verified Revenue (`verified_revenue_mutated = FALSE`) and Leads/SLA. Gaps: `sales` unscoped read violates `I-09`; `CustomerDirectoryPage` shows flat workspace dump rather than per-customer filtered POS orders; no governed "admit POS observation into native Order" path yet. |
| **Customer 360 & Identity Graph** | `045`: `crm_customer`, `crm_contact_point`, `crm_customer_lead_link`; `051`: `crm_organization`, `crm_customer_organization_link`, `crm_identity_candidate`, `crm_identity_link_record`, `crm_identity_unlink_record` | `native-crm.service.ts` (`getCustomer`, `listCustomers`), `pg-identity-downstream.ts` (already checks `crm_order` on `customer_id`, `lead_id`, `deal_id`!) | `GET/POST /v1/crm/customers`, `GET /v1/crm/customers/:id`, `POST /v1/crm/customers/:id/repeat-episode` | `CustomerDirectoryPage.tsx` (`/customers`) | `admin`, `manager`, `sales` (scoped). `viewer` = 403. | **INTEGRATED.** `CrmCustomerDetail` returns contacts, linked leads, and deals — **ZERO orders, payments, receivables, or per-customer POS observations**. Positive finding: `pg-identity-downstream.ts` L91–97 already guards identity unlinks against `crm_order.customer_id`! |
| **Quotes / Order Lines / Price Lists / Receivables / Schedules / Allocations / Fulfillment / Inventory / Contracts / Support Cases** | **NONE** (verified via full-repo search across `product/migrations/001..056`, `product/src/`, `frontend/src/`) | **NONE** (only 2 FAQ test fixtures mention the word `"installment"`) | **NONE** | **NONE** | N/A | **NOT IMPLEMENTED (0% exists).** Clean slate to design cleanly over existing `crm_product_catalog`, `crm_customer`, `crm_deal`, `crm_order`, `crm_payment_evidence`, and `pilot_work_item`. |

### 2.2 Infrastructure Coupling Verified for Future Migrations
- **`PostgresReadinessProbe` (`product/src/infra/postgres/postgres-readiness.probe.ts` L6–8):** dynamically loads all migrations via `loadMigrations()` — any new `057_*.up.sql` is automatically enforced at readiness check.
- **Restore Rehearsal (`product/scripts/restore-rehearsal.mjs` L26–62):** maintains an explicit `RESTORE_TABLES` array covering `001..056`. Every new table added in migration `057+` **MUST** be appended to `RESTORE_TABLES` and seeded/verified in restore rehearsal (Gate `G1`).

---

## 3. Target Conceptual Model & Independent Lifecycles (`CCX-02`)

North Start expands on **ONE shared canonical domain** (`ADR-010`) — **never** a second CRM or disconnected Commerce database. Existing tables (`crm_customer`, `crm_organization`, `lead`, `crm_deal`, `crm_product_catalog`, `crm_order`, `crm_payment_evidence`, `attribution_record`, `pos_order_observation`, `pilot_work_item`, `audit_record`) remain the backbone.

### 3.1 Conceptual Aggregate Map & Cardinalities

```mermaid
flowchart LR
  Cust["Customer / Organization\n(ADR-012 Identity Core)"]
  Lead["Lead (Acquisition Episode)\n(I-01 / I-07 / CE-1)"]
  Deal["Deal (Pipeline Opportunity)\n(045 / 052)"]
  Prod["Product / Service Offering\n+ Price List / Revision\n(045 -> 057+)"]
  Quote["Quotation + Quote Version\n+ Quote Lines (Optional)"]
  Contract["Contract + Amendment\n(Optional B2B/Service)"]
  Order["Commercial Order\n+ Order Lines (049 -> 057+)"]
  POS["External POS Observation\n(053 Read-Only Boundary)"]
  Rec["Receivable / Installment\nSchedule (W2)"]
  Pay["Payment / Refund Evidence\n+ Allocations (049 -> W2)"]
  Attr["Attribution Record\n(ADR-008 Append-Only)"]
  Ful["Fulfillment / Delivery OR\nService Entitlement (W3)"]
  Inv["Availability Projection /\nOpt-in Basic Stock Ledger (W3)"]
  CS["Support Case / Renewal Signal\n+ WorkItem (W4)"]

  Cust -- "0..N (manual audited)" --> Lead
  Cust -- "0..N (direct OR via Lead)" --> Order
  Lead -- "0..N" --> Deal
  Lead -. "0..N (optional on Order)" .-> Order
  Deal -. "0..N" .-> Quote
  Deal -. "0..N" .-> Order
  Prod -- "snapshot on create" --> Quote
  Prod -- "snapshot on create" --> Order
  Quote -. "0..1 accepted version" .-> Order
  Contract -. "0..N orders/milestones" .-> Order
  POS -. "explicit admission only" .-> Order
  Order -- "1..N (W2)" --> Rec
  Order -- "0..N (W1 legacy / W2 alloc)" --> Pay
  Rec <-- "M:N Allocation (W2)" --> Pay
  Order -- "0..N snapshots" --> Attr
  Order -- "0..N commitments" --> Ful
  Ful -. "goods authority only" .-> Inv
  Cust -- "0..N" --> CS
  Order -. "context" .-> CS
  CS -. "creates new episode" .-> Lead
```

### 3.2 Canonical Cardinality & Separation Rules (Non-Negotiable Invariants)

| # | Invariant | Operational Rule |
|---|---|---|
| **CCX-I-01** | **Zero Fake Leads / Deals for Direct Orders** | A `Customer` may place a direct `Order` (`lead_id = NULL`, `deal_id = NULL`) without fabricating a synthetic `Lead` or `Deal` (`I-01`, `I-07`, `I-12`). Orders from POS observations (`pos_order_observation`) never fabricate Leads or Attention SLA. Attribution for direct orders explicitly records `status = 'unknown'`, `unknown_reason = 'DIRECT_ORDER_NO_LEAD'`. |
| **CCX-I-02** | **Single Commercial Authority (Zero Duplicate Commerce Store)** | Native CRM and Commercial Operations share `crm_customer`, `crm_product_catalog`, `crm_order`, `crm_payment_evidence`, and `audit_record`. External POS/CRM orders remain in separate observation tables (`pos_order_observation`, `ADR-013`) until explicitly admitted by policy/human action. |
| **CCX-I-03** | **Snapshot Immutability on Commercial Terms** | Editing a Product's name, SKU metadata, or Price List creates a new revision and affects **future selections only** — never rewriting unit price, discount, currency, or line totals on an accepted Quote, confirmed Order, or historical Contract (`I-05`). |
| **CCX-I-04** | **Server-Authoritative Exact Minor-Unit Money Arithmetic** | All totals (line subtotal, line discount, order discount, non-statutory tax/fee, grand total, receivable due, allocation conservation, refund cap) are computed server-side in integer minor units (or explicit scale for fractional quantities) with single currency per order. Mixed currencies are **never** summed (`ADR-008`, `I-08`). |
| **CCX-I-05** | **Cash Collection ≠ Statutory Accounting Revenue** | ADR-008 `verifiedRevenueMinor` (`corroborated payments − corroborated refunds`) is **Verified Net Collections**, NOT statutory accrual/recognized accounting revenue. Advance tuition/annual subscription cash is never claimed as recognized monthly GL revenue or tax-compliant invoicing. |
| **CCX-I-06** | **Independent Lifecycle Dimensions (Zero Implicit Cross-Mutation)** | Six lifecycles evolve independently with explicit governed rules — closing/cancelling one **never silently rewrites** another (see §3.3). |
| **CCX-I-07** | **Goods Stock ≠ Service Capacity** | Physical inventory (`stock_movement`, `warehouse`, `reservation`) applies **only** to `goods` SKUs under ratified native authority (`OD-08`). Courses, classes, consulting hours, and teacher slots use `service_entitlement` / `capacity_allocation` — never fake stock movements. |
| **CCX-I-08** | **Evidence, Idempotency & Segregation of Duties** | Committed Orders, Payments, Refunds, and Stock Movements are never `DELETE`d; corrections are append-only (`I-05`). Mutation commands enforce workspace-scoped idempotency keys. Finance verification, refund approval, and sensitive adjustments enforce SoD (`OD-07`). |
| **CCX-I-09** | **AI Draft-Only & Structured Grounding (`I-03`)** | AI Copilot retrieves permitted structured product/price/availability/order context + approved same-workspace KB, cites exact source/revision, abstains when unknown, and **never** creates orders, overrides prices, verifies payments, or mutates stock. |

### 3.3 Independent Lifecycle Dimensions

| Dimension | Owned By | Allowed States | Governing Rule |
|---|---|---|---|
| **1. Lead `CommercialState`** | `lead` (`ADR-011`) | `New`, `Accepted`, `Contacting`, `FollowUp`, `Won`, `Lost`, `Unknown` | Frozen 7-state machine. Creating/confirming/paying an Order **never** auto-transitions `Lead.status` (returns guided suggestion only). |
| **2. Deal Pipeline Stage** | `crm_deal` (`ADR-011`) | Workspace-configured stages + `active`/`delay`/`cancel` | Operational forecast view only; forecast ≠ booked order ≠ collected cash. |
| **3. Order Commitment** | `crm_order.commitment_status` | `draft` -> `confirmed` -> `closed` \| `cancelled` (plus governed `amended` revision history) | Decoupled from payment & fulfillment. Cancelling an order does **not** delete payments; it flags unallocated/refundable balance for Finance review and releases unfulfilled reservations. |
| **4. Payment Position** | Derived from `crm_payment_evidence` + W2 allocations | `unpaid` \| `partially_paid` \| `paid` \| `overpaid` \| `refunded` \| `disputed` | Strictly derived from **corroborated** allocations/entries (claimed payments shown separately as `claimedPendingMinor`, never upgrading payment position). |
| **5. Evidence / Reconciliation** | `crm_payment_evidence.verification_status` | `claimed` -> `corroborated` \| `disputed` (+ W2 governed dispute resolution / reversal) | POS/chat import lands as `claimed` or `UNVERIFIED_*_OBSERVATION` — never auto-corroborated. |
| **6. Fulfillment Status** | `crm_fulfillment` (W3) | `not_started` \| `reserved` \| `partially_fulfilled` \| `fulfilled` \| `returned` \| `cancelled` | Goods delivery vs Service enrollment/onboarding tracked independently; never fabricated to close an order. |

---

## 4. Exact Classification of Changes (Additive vs Canonical/Owner-Gated vs Non-Goal)

| Classification | Authority Required | Exact Changes Included |
|---|---|---|
| **Class A — Existing-Scope Additive** | **Can start immediately** inside existing `ADR-005..013` authority (normal engineering PR + `G0`/`G1` checks; zero canonical document changes) | 1. **Catalog UI & Enrichment:** Standalone Product/Service Catalog page (`/products`) wired to `GET/POST /v1/crm/catalog`; additive columns on `crm_product_catalog` (`product_type`, `unit_label`, `description`, `tax_code_label`, `version`) + append-only `crm_product_price_revision` audit table.<br>2. **Contract & Security Bug Fixes at `2559ffe3`:** Fix `CreateDealDialog.tsx` (`catalogItemId` -> `productId`); fix `navigation.ts` `/intelligence` visibility for `viewer`; scope `GET /v1/crm/pos-orders` for `sales` (`I-09`) + per-customer filter on `CustomerDirectoryPage`; fix `LeadOrderCard.tsx` `disputed` status badge; add `POST /v1/revenue/payments/:id/dispute` endpoint; make `LeadOrdersPanel.tsx` profile-aware (remove hardcoded Education wording & VND lock) and pass `dealId`/`customerId`.<br>3. **Order Integrity Hardening:** Add composite same-workspace FKs on `crm_order.(workspace_id, customer_id)` and `(workspace_id, deal_id)` (validating existing rows first); add `idempotency_key` (`UNIQUE (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL`) on `crm_order` & `crm_payment_evidence`; add `GET /v1/revenue/orders/:orderId`, pagination (`limit`, `cursor`), and `?customerId=` filter.<br>4. **Additive Itemized Order Lines & Optional Quotes (Lead-linked):** Add `crm_order_line` (for itemized orders, preserving legacy gross-only orders with `line_mode = 'legacy_gross_only'`); add optional `crm_quote`, `crm_quote_version`, `crm_quote_line` as non-mutating commercial proposal artifacts.<br>5. **UI Metric Clarity (Non-Breaking):** Update UI labels/tooltips on `LeadOrderCard` and `RevenueIntelligencePage` to clarify `"Thực thu đã đối soát (Verified Net Collections — ADR-008)"` while keeping JSON key `verifiedRevenueMinor` and exact formula unchanged. |
| **Class B — Canonical / Semantic Changes** | **Requires explicit Owner Decision (`OD-01`, `OD-07`, `OD-08`)** + formal ADR/canonical amendment before enabling in production/default | 1. **`OD-01` (Product Scope Expansion):** Formalize strategic scope ratification expanding `ADR-010` / `NORTH_STAR.md` §36 boundary to include Native Commerce (Products/Pricing/Quotes/Orders), Commercial Finance (Receivables/Installments/Allocations), Fulfillment (Goods/Service), Optional Basic Inventory, and Customer Success — while keeping full GL/tax/statutory accounting, WMS, MRP, and ERP excluded.<br>2. **`OD-07` (Direct Orders, Lifecycle Decomposition, Finance SoD & Metric Vocabulary):**<br>   - Relax `crm_order.lead_id NOT NULL` -> `NULLABLE` (requiring `CHECK (lead_id IS NOT NULL OR customer_id IS NOT NULL)`) and allow `attribution_record.lead_id NULL` (`unknown_reason = 'DIRECT_ORDER_NO_LEAD'`) so direct customer orders exist without fake Leads.<br>   - Decompose `crm_order.order_status` into `commitment_status` + derived `payment_status` (preserving read-only legacy `orderStatus` projection for backward compatibility).<br>   - Ratify **Finance Separation of Duties (SoD)** rules: recorder ≠ corroborator (`actorId !== recordedBy`), refund/discount/adjustment approval thresholds, and explicit small-team compensating control policy (e.g., 1-admin workspace dual-confirmation + audit flag) without inventing an unratified 5th base role unless Owner chooses to extend `ADR-006`.<br>   - Ratify versioned metric vocabulary (`verifiedNetCollectionsMinor` alias alongside preserved `verifiedRevenueMinor`), minor-unit/decimal quantity precision, and non-statutory tax/discount policy.<br>3. **`OD-08` (Fulfillment & Inventory Authority):**<br>   - Approve W3 Goods vs Service Fulfillment boundaries and read-only external Availability Projection.<br>   - Gate **Optional Native Basic Inventory** (append-only `stock_movement`, transactional balance, reservation expiry, negative-stock prohibition, per-SKU/warehouse authority, zero multi-master writes) behind concrete pilot demand & source-authority sign-off. |
| **Class C — Deferred / Permanent Non-Goals** | **Out of Scope (`NEVER` in CCX)** | Full General Ledger (GL), double-entry statutory accounting, Vietnam VAT/TT200/TT133 statutory tax calculation & e-invoice issuance engine (integrate external accounting/e-invoice in W5+ via `CCX-18`); full WMS (bin optimization, wave picking, serial/lot manufacturing); MRP/procurement ERP; LMS/classroom grading; direct payment gateway settlement/bank transfer execution (`NCB-PROV-03`); autonomous AI order/price/payment mutation (`I-03`); AGPL/proprietary code embedding (`NCB-REJ-01..04`). |

---

## 5. Wave 1 (Product-to-Order) Minimal Vertical Slice Contract (`CCX-03..07`, Gate `G6`)

Wave 1 delivers one clean, end-to-end commercial loop:
**Native Product/Service Create → Effective Price Selection → Optional Quote (or Direct Quick Order) → Itemized Order Lines → Existing Payment Evidence & Corroboration → Customer 360 & Manager Readback.**

### 5.1 Proposed Migration `057_ccx_w1_catalog_quote_order_lines.up.sql` (Schema Sketch)

> **Execution Guard:** Block 1–4 below are **Class A Additive** (safe to implement behind feature/contract readiness). **Block 5 (`ALTER crm_order.lead_id DROP NOT NULL` & `attribution_record.lead_id DROP NOT NULL`) is gated by `OD-07`** — if `OD-07` is not yet signed, Block 5 stays isolated in a separate migration (`058`) so W1 additive catalog/quote/order-line work is never blocked and legacy flows never break.

```sql
-- ============================================================================
-- 057_ccx_w1_catalog_quote_order_lines (PROPOSED SKETCH — DO NOT APPLY YET)
-- ============================================================================

-- [BLOCK 1 — Class A Additive] Enrich crm_product_catalog + append-only price revisions
ALTER TABLE crm_product_catalog
  ADD COLUMN IF NOT EXISTS product_type TEXT NOT NULL DEFAULT 'service'
    CHECK (product_type IN ('goods', 'service', 'course', 'digital', 'subscription', 'bundle')),
  ADD COLUMN IF NOT EXISTS unit_label TEXT NOT NULL DEFAULT 'unit'
    CHECK (length(unit_label) BETWEEN 1 AND 32 AND unit_label !~ '[[:cntrl:]]'),
  ADD COLUMN IF NOT EXISTS description TEXT NULL
    CHECK (description IS NULL OR length(description) <= 2000),
  ADD COLUMN IF NOT EXISTS cost_minor BIGINT NULL
    CHECK (cost_minor IS NULL OR cost_minor >= 0),
  ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1 CHECK (version >= 1);

CREATE TABLE crm_product_price_revision (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  product_id     UUID NOT NULL,
  price_list_key TEXT NOT NULL DEFAULT 'standard'
    CHECK (length(price_list_key) BETWEEN 1 AND 64 AND price_list_key !~ '[[:cntrl:]]'),
  revision       INT NOT NULL CHECK (revision >= 1),
  price_minor    BIGINT NOT NULL CHECK (price_minor >= 0),
  currency       TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_to   TIMESTAMPTZ NULL,
  reason         TEXT NULL CHECK (reason IS NULL OR length(reason) <= 500),
  created_by     TEXT NOT NULL CHECK (length(created_by) BETWEEN 1 AND 128 AND created_by !~ '[[:cntrl:]]'),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, product_id) REFERENCES crm_product_catalog(workspace_id, id) ON DELETE CASCADE,
  UNIQUE (workspace_id, product_id, price_list_key, revision),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
-- Trigger: enforce append-only (UPDATE/DELETE/TRUNCATE prohibited per I-05)

-- [BLOCK 2 — Class A Additive] Optional Versioned Quotation (non-mutating to CE-1)
CREATE TABLE crm_quote (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id             TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  quote_number             TEXT NOT NULL CHECK (length(quote_number) BETWEEN 1 AND 64 AND quote_number !~ '[[:cntrl:]]'),
  customer_id              UUID NULL,
  lead_id                  UUID NULL,
  deal_id                  UUID NULL,
  status                   TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_approval', 'issued', 'accepted', 'declined', 'expired', 'superseded')),
  active_version           INT NOT NULL DEFAULT 1 CHECK (active_version >= 1),
  currency                 TEXT NOT NULL DEFAULT 'VND' CHECK (currency ~ '^[A-Z]{3}$'),
  subtotal_minor           BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  discount_total_minor     BIGINT NOT NULL DEFAULT 0 CHECK (discount_total_minor >= 0),
  tax_fee_minor            BIGINT NOT NULL DEFAULT 0 CHECK (tax_fee_minor >= 0),
  grand_total_minor        BIGINT NOT NULL DEFAULT 0 CHECK (grand_total_minor >= 0),
  valid_until              TIMESTAMPTZ NULL,
  accepted_evidence_ref    TEXT NULL CHECK (accepted_evidence_ref IS NULL OR length(accepted_evidence_ref) BETWEEN 1 AND 256),
  accepted_at              TIMESTAMPTZ NULL,
  idempotency_key          TEXT NULL CHECK (idempotency_key IS NULL OR length(idempotency_key) BETWEEN 1 AND 128),
  created_by               TEXT NOT NULL CHECK (length(created_by) BETWEEN 1 AND 128),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, quote_number),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES crm_customer(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (lead_id, workspace_id) REFERENCES lead(id, workspace_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, deal_id) REFERENCES crm_deal(workspace_id, id) ON DELETE SET NULL,
  CHECK (customer_id IS NOT NULL OR lead_id IS NOT NULL)
);

CREATE TABLE crm_quote_line (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id           TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  quote_id               UUID NOT NULL,
  quote_version          INT NOT NULL CHECK (quote_version >= 1),
  line_no                INT NOT NULL CHECK (line_no >= 1),
  product_id             UUID NULL,
  price_revision_id      UUID NULL,
  product_code_snapshot  TEXT NOT NULL,
  product_name_snapshot  TEXT NOT NULL,
  product_type_snapshot  TEXT NOT NULL,
  unit_label_snapshot    TEXT NOT NULL,
  quantity_millis        BIGINT NOT NULL CHECK (quantity_millis > 0), -- 1000 = 1.000 unit (exact int arithmetic)
  unit_price_minor       BIGINT NOT NULL CHECK (unit_price_minor >= 0),
  line_discount_minor    BIGINT NOT NULL DEFAULT 0 CHECK (line_discount_minor >= 0),
  line_total_minor       BIGINT NOT NULL CHECK (line_total_minor >= 0),
  FOREIGN KEY (workspace_id, quote_id) REFERENCES crm_quote(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, product_id) REFERENCES crm_product_catalog(workspace_id, id) ON DELETE SET NULL,
  UNIQUE (workspace_id, quote_id, quote_version, line_no)
);

-- [BLOCK 3 — Class A Additive] Harden crm_order + add itemized order lines & legacy compatibility
ALTER TABLE crm_order
  ADD COLUMN IF NOT EXISTS quote_id UUID NULL,
  ADD COLUMN IF NOT EXISTS quote_version INT NULL,
  ADD COLUMN IF NOT EXISTS line_mode TEXT NOT NULL DEFAULT 'legacy_gross_only'
    CHECK (line_mode IN ('legacy_gross_only', 'itemized')),
  ADD COLUMN IF NOT EXISTS commitment_status TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (commitment_status IN ('draft', 'confirmed', 'cancelled', 'closed')),
  ADD COLUMN IF NOT EXISTS subtotal_minor BIGINT NULL CHECK (subtotal_minor IS NULL OR subtotal_minor >= 0),
  ADD COLUMN IF NOT EXISTS discount_total_minor BIGINT NOT NULL DEFAULT 0 CHECK (discount_total_minor >= 0),
  ADD COLUMN IF NOT EXISTS tax_fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (tax_fee_minor >= 0),
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NULL
    CHECK (idempotency_key IS NULL OR (length(idempotency_key) BETWEEN 1 AND 128 AND idempotency_key !~ '[[:cntrl:]]')),
  ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1 CHECK (version >= 1);

-- Same-workspace FK enforcement (closing verified 049 cross-workspace gap):
-- ADD FOREIGN KEY (workspace_id, customer_id) REFERENCES crm_customer(workspace_id, id) ON DELETE RESTRICT;
-- ADD FOREIGN KEY (workspace_id, deal_id) REFERENCES crm_deal(workspace_id, id) ON DELETE SET NULL;
-- ADD FOREIGN KEY (workspace_id, quote_id) REFERENCES crm_quote(workspace_id, id) ON DELETE SET NULL;
-- CREATE UNIQUE INDEX idx_crm_order_idempotency ON crm_order (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
-- CREATE INDEX idx_crm_order_workspace_customer ON crm_order (workspace_id, customer_id, created_at DESC) WHERE customer_id IS NOT NULL;

CREATE TABLE crm_order_line (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id           TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  order_id               UUID NOT NULL,
  line_no                INT NOT NULL CHECK (line_no >= 1),
  product_id             UUID NULL,
  price_revision_id      UUID NULL,
  product_code_snapshot  TEXT NOT NULL,
  product_name_snapshot  TEXT NOT NULL,
  product_type_snapshot  TEXT NOT NULL,
  unit_label_snapshot    TEXT NOT NULL,
  quantity_millis        BIGINT NOT NULL CHECK (quantity_millis > 0),
  unit_price_minor       BIGINT NOT NULL CHECK (unit_price_minor >= 0),
  line_discount_minor    BIGINT NOT NULL DEFAULT 0 CHECK (line_discount_minor >= 0),
  line_total_minor       BIGINT NOT NULL CHECK (line_total_minor >= 0),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, order_id) REFERENCES crm_order(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, product_id) REFERENCES crm_product_catalog(workspace_id, id) ON DELETE SET NULL,
  UNIQUE (workspace_id, order_id, line_no)
);

-- [BLOCK 4 — Class A Additive] Payment evidence idempotency
ALTER TABLE crm_payment_evidence
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NULL
    CHECK (idempotency_key IS NULL OR (length(idempotency_key) BETWEEN 1 AND 128 AND idempotency_key !~ '[[:cntrl:]]'));
-- CREATE UNIQUE INDEX idx_crm_payment_idempotency ON crm_payment_evidence (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- [BLOCK 5 — GATED BY OD-07 (separate migration 058 if OD-07 pending)]
-- ALTER TABLE crm_order ALTER COLUMN lead_id DROP NOT NULL;
-- ALTER TABLE crm_order ADD CONSTRAINT chk_crm_order_party_or_lead CHECK (lead_id IS NOT NULL OR customer_id IS NOT NULL);
-- ALTER TABLE attribution_record ALTER COLUMN lead_id DROP NOT NULL;
```

**Mandatory Restore & Rollback Requirements (Gate `G1`):**
- Add `crm_product_price_revision`, `crm_quote`, `crm_quote_line`, `crm_order_line` to `RESTORE_TABLES` in `product/scripts/restore-rehearsal.mjs`.
- Provide matching `.down.sql` dropping new tables/columns cleanly; pre-flight check before adding `crm_order` FKs verifies zero orphan `customer_id`/`deal_id` rows exist in target databases.

### 5.2 Legacy Compatibility & Server Calculation Contract

1. **Legacy `049` Gross-Only Orders:** Existing rows receive `line_mode = 'legacy_gross_only'` and `commitment_status = CASE WHEN order_status = 'cancelled' THEN 'cancelled' WHEN order_status = 'draft' THEN 'draft' ELSE 'confirmed' END`. **Zero synthetic line items are invented.** UI clearly badges them `"Đơn tổng (dữ liệu trước phân dòng / Legacy)"`. Existing payment recording, corroboration, and ADR-008 attribution queries remain 100% compatible.
2. **Server-Authoritative Totals (`itemized` mode):**
   - Client sends `lines: [{ productId, priceListKey?, quantity, lineDiscountMinor? }]`, optional `orderDiscountMinor`, optional `taxFeeMinor` (explicitly labeled non-statutory), and optional `idempotencyKey` (or `Idempotency-Key` header). **Client-supplied `unitPriceMinor` or `grossAmountMinor` is rejected or ignored for catalog lines** (explicit price override requires `admin`/`manager` + `overrideReason` + audit).
   - Server resolves effective `crm_product_price_revision` (failing closed with `AMBIGUOUS_OR_MISSING_PRICE` if currency mismatches or price is missing), computes `lineGross = Math.round((unitPriceMinor * quantityMillis) / 1000)` using half-even / deterministic integer rounding, validates `lineDiscountMinor <= lineGross`, sums `subtotalMinor`, validates `orderDiscountMinor <= subtotalMinor - sum(lineDiscounts)`, and stores `gross_amount_minor = subtotalMinor - discountTotalMinor + taxFeeMinor` so existing ADR-008 calculators (`computeCurrencyTotals`, `deriveOrderStatusFromCorroboratedPayments`) continue working seamlessly without breaking changes.
3. **Idempotency:** Repeating `POST /v1/revenue/orders` or `POST /v1/revenue/orders/:id/payments` with the same `(workspaceId, idempotencyKey)` and identical payload returns the original record (`200`/`201` idempotent replay); reusing the same key with a different payload fails closed with `409 IDEMPOTENCY_PAYLOAD_MISMATCH`.
4. **Discount Authority Guard:** Discounts exceeding workspace-configured `salesMaxDiscountPct` (default `0%` unless configured by `admin`) fail closed with `403 DISCOUNT_APPROVAL_REQUIRED` for `sales`, requiring `manager`/`admin` approval.

### 5.3 Profile Defaults (Shared Engine, Zero Code Forks)

| Setting / UX Dimension | `general_sales_default` (Default) | `education_telesales_sashi` / `education_training` |
|---|---|---|
| **Catalog Labels** | `"Sản phẩm & Dịch vụ"` (`goods`, `service`, `subscription`, `bundle`) | `"Khóa học & Chương trình đào tạo"` (`course`, `service`, `bundle`, optional `goods` for textbooks) |
| **Order Labels** | `"Đơn hàng"` / `"Tạo đơn hàng"` / `"Tổng giá trị đơn"` | `"Đơn ghi danh / Đơn hàng"` / `"Học phí & Dịch vụ"` |
| **Default Flow** | Customer (or Lead/Deal) → Product → Quick Order (Quote optional) → Payment Evidence → Care | Lead → Consultation Deal → Course selection → Enrollment Order → Deposit/Installment Evidence → Class Onboarding |
| **Hidden / Optional Complexity** | Quotes optional; Inventory & Contracts hidden by default | Physical Inventory hidden unless `goods` SKU enabled; deep LMS out of scope |

### 5.4 Wave 1 UI Surfaces & Role Permissions

| Surface / Route | Roles (`ADR-006`) | Core W1 Capabilities |
|---|---|---|
| **`/products` (New Standalone Workspace)** | Read: `admin`, `manager`, `sales`, `viewer`. Create/Edit/Archive/Price Revision: `admin`, `manager`. Cost/Margin fields: `admin`, `manager` only (masked/omitted for `sales`/`viewer`). | Table/search/filter by `product_type` & `active`, create/edit drawer wired to `POST /v1/crm/catalog`, price revision history tab, CSV preview/commit import (admin/manager), starter seed action contextual to active profile. Removes Pipeline disclosure dead-end. |
| **`/orders` (New Standalone Workspace)** | `admin`/`manager`: workspace scope. `sales`: scoped to assigned Leads + own/assigned Customers (`I-09`). `viewer`: assigned read-only. | Paginated order list with commitment/payment/evidence chips, quick create order (Customer + optional Lead/Deal/Quote + multi-line product picker + live server-verified totals), order detail drawer with lines, payment evidence list, dispute/corroborate actions, and legacy badge for `049` orders. |
| **Upgraded `LeadOrdersPanel` & `CustomerDirectoryPage`** | Same scoped RBAC as above | Profile-neutral copy; links directly to `/orders`; Customer 360 cards display linked Orders & payment summaries + per-customer filtered POS observations (no workspace dump for `sales`). |
| **Optional Quote Drawer / Tab (on Deal & `/orders`)** | Create/Issue: `admin`, `manager`, `sales` (discount-gated). Approve override: `admin`, `manager`. | Create versioned Quote -> printable/downloadable preview -> Record acceptance evidence -> 1-click Convert to Order (preserving immutable line snapshot). Zero external auto-send/e-sign. |

### 5.5 Wave 1 Mandatory Negative & Security Tests (Gate `G6`)

1. **Direct Order Without Fake Lead (once `OD-07` ratified):** `POST /v1/revenue/orders` with `{ customerId, lines }` and `leadId: null` succeeds; verifies `lead` row count unchanged (`0` fake leads created); corroboration creates `attribution_record` with `status = 'unknown'`, `unknown_reason = 'DIRECT_ORDER_NO_LEAD'`.
2. **Multi-Line Snapshot Immutability:** Create 2-line order (`Prod A × 2`, `Prod B × 1`), then update `Prod A` price in catalog; assert existing order's `crm_order_line.unit_price_minor` and `gross_amount_minor` remain unchanged while a new order uses the new price revision.
3. **Double-Submit Idempotency:** Concurrent/sequential duplicate `POST /v1/revenue/orders` and `POST /v1/revenue/orders/:id/payments` with same `Idempotency-Key` create exactly **1** row; mismatched payload returns `409`.
4. **Unauthorized Discount / Price Override:** `sales` submitting client-tampered `unitPriceMinor` or discount > threshold returns `403 DISCOUNT_APPROVAL_REQUIRED`; `viewer` mutation returns `403`.
5. **Cross-Workspace Isolation (`I-09`):** Workspace A actor referencing Workspace B's `productId`, `customerId`, `dealId`, `quoteId`, or `orderId` fails closed (`404`/`403`) at both service and DB composite-FK boundary.
6. **Legacy `049` Compatibility:** Pre-existing gross-amount-only order reads back with `lineMode: 'legacy_gross_only'`, `lines: []`, and completes payment recording + corroboration + Revenue Intelligence totals identically.
7. **SoD & POS Scoping:** Same `manager`/`admin` recording and attempting to self-corroborate fails closed per `OD-07` policy; `sales` calling `GET /v1/crm/pos-orders` receives zero foreign-customer POS observations.

---

## 6. Wave 2–5 Roadmap Summary

| Wave | Scope & Backlog IDs | Key Entities / Capabilities | Mandatory Gate |
|---|---|---|---|
| **Wave 2: Commercial Finance** | `CCX-08..11` | `crm_receivable_installment` (payment schedule & due aging), `crm_payment_allocation` (M:N receipt-to-order/installment conservation), `dispute`/reversal/credit-adjustment workflows, Finance Workbench UI (`/finance`), SoD enforcement, overdue/unallocated/overpayment queues, versioned financial reports (`OD-07`). | `OD-07`, `G7` |
| **Wave 3: Fulfillment & Inventory** | `CCX-12..14` | Shared fulfillment commitment pattern split into **Goods Delivery** (`crm_fulfillment` + lines, partial shipment, return, exception) vs **Service Capacity / Entitlement** (course enrollment/session onboarding, milestone evidence — never modeled as physical stock). Read-only external Availability Projection first; **Optional Native Basic Inventory** (`crm_warehouse`, append-only `crm_stock_movement`, transactional balance, reservation/release) ONLY after demand & per-SKU authority sign-off. | `OD-08`, `G7` |
| **Wave 4: Contracts & Customer Success** | `CCX-15..16` | Optional versioned `crm_contract` & amendments (term, milestones, attachments, renewal date — not legal authoring), `crm_support_case` (linked to Customer/Order/Product/Entitlement + `WorkItem`), explicit separation of expected post-sale care vs unclosed pre-sale exceptions, transparent rule-based Customer Health with explicit data coverage, renewal/repeat-purchase triggers creating new commercial episodes. | `OD-01`, `G7` |
| **Wave 5: Cross-Domain Intelligence & Specialized Integrations** | `CCX-17..18` | Multi-dimensional Product/Channel/Branch intelligence with **non-double-counted Lead denominators** on multi-product orders; deterministic AI Copilot structured grounding over Product/Price/Availability/Order + Approved KB (`I-03`); specialized external integration strategy (accounting/e-invoice, carriers, payment gateways, LMS as external authorities — never full ERP/GL). | `G7`, `G8` (if LLM), per-connector ADR |

---

## 7. Owner Decision Packet (`OD-01`, `OD-07`, `OD-08`)

> Per `07_ACCEPTANCE_AND_GOVERNANCE.md` §5, these are **recommendations, not approvals**. Each packet requires explicit Owner sign-off before executing scope-changing or canonical DDL/policy mutations.

---

### Decision Packet `OD-01` — Strategic Product Scope Expansion (Commercial Core Expansion)

- **Exact Proposed Action & Scope:** Formally ratify expanding North Start's active product scope (`ADR-010` / `NORTH_STAR.md` §36 boundary via a future governed canonical amendment package) from **Native CRM Core + Lead-bound Order/Payment Evidence** to **AI-Native CRM & Commercial Operations Platform** covering:
  1. Native Product/Service Catalog & Pricing (`W1`)
  2. Optional Quotes & Itemized Orders including direct customer orders (`W1`)
  3. Commercial Finance — receivables, installments, allocations, refunds/disputes (`W2`)
  4. Goods & Service Fulfillment + availability projection + optional demand-led Basic Inventory (`W3`)
  5. Optional Contracts & Customer Success / Renewals (`W4`)
  - **Explicitly keeping OUT of scope:** Full GL/statutory accounting, statutory tax/e-invoice calculation, full WMS, MRP/manufacturing, LMS, and autonomous external financial execution.
- **Why Needed Now:** `ADR-010` (2026-12-08) authorized Native CRM Core to stop shadow spreadsheets during Sales handoff, yet `NORTH_STAR.md` §36 still frames ERP/POS/commerce broadly as non-goals. Without explicit `OD-01` ratification, teams cannot draw a crisp governance line between *commercial operations* (in-scope) and *full ERP/accounting* (out-of-scope).
- **Options:**
  - **Option A (Recommended):** Ratify finite Commercial Operations scope (`W1–W5` boundaries above) on ONE shared canonical domain, keeping statutory accounting/WMS/ERP permanently external.
  - **Option B (Status Quo — Lead-only overlay):** Keep `crm_order` as a Lead-only gross-amount receipt attached to `LeadDetail`. Avoids scope expansion, but leaves SMBs unable to manage products, multi-line orders, installments, or post-sale care natively.
  - **Option C (Full ERP/Accounting suite):** Build GL, statutory e-invoice, and WMS natively. Rejected — violates `NORTH_STAR.md` §36, explodes compliance liability, and stalls core commercial adoption.
- **Tradeoffs:** Option A adds 4–6 bounded commercial aggregates over Waves 1–4, increasing migration/QA surface, in exchange for making North Start a complete daily SMB revenue operating system without duplicating CRM identity or taking on accounting/WMS liability.
- **Evidence & Residual Risk:** Verified in §2 that zero quote/line/receivable/fulfillment tables exist today (`2559ffe3`). Residual risk: scope creep into accounting/WMS — mitigated by hard wave gates (`G6`, `G7`) and explicit `OD-07`/`OD-08` sub-gates.
- **Rollback / Stop Conditions:** Stop any wave if it requires statutory tax/GL posting, breaks `I-01..I-12`, or introduces a parallel Customer/Lead store. Additive modules can be feature-disabled per workspace profile without data loss.
- **Explicit Approval Required:**
  > *"Approve `OD-01` Option A: Authorize drafting the canonical scope amendment to `ADR-010` / `NORTH_STAR.md` §36 for bounded Commercial Operations (`W1–W5` Products, Quotes, Itemized Orders, Commercial Finance, Goods/Service Fulfillment, Optional Basic Inventory, Customer Success), while keeping full GL/statutory accounting, WMS, MRP, and LMS permanently excluded."*

---

### Decision Packet `OD-07` — Direct Orders, Lifecycle Decomposition, Finance SoD & Metric Semantics

- **Exact Proposed Action & Scope:** Authorize four specific commercial-domain and financial-governance decisions before executing Migration `058` / Wave 2:
  1. **Direct Customer Orders (`crm_order.lead_id` nullable):** Permit `crm_order.lead_id = NULL` when `customer_id IS NOT NULL` (`CHECK (lead_id IS NOT NULL OR customer_id IS NOT NULL)`), and allow `attribution_record.lead_id = NULL` with `status = 'unknown'`, `unknown_reason = 'DIRECT_ORDER_NO_LEAD'`. **Zero fake Leads created.**
  2. **Order Lifecycle Decomposition:** Split `crm_order.order_status` into independent `commitment_status` (`draft | confirmed | cancelled | closed`) + derived `payment_status` (`unpaid | partially_paid | paid | overpaid | refunded | disputed`), retaining a backward-compatible read projection of legacy `orderStatus`.
  3. **Finance Permissions & Separation of Duties (SoD):**
     - Retain the 4 base `ADR-006` roles for W1 (`admin`, `manager`, `sales`, `viewer`) — **do not invent an unratified 5th role yet**.
     - Enforce **Actor SoD** on payment/refund corroboration: `corroboratePaymentEvidence` rejects when `actorId === payment.recordedBy` (`403 SELF_CORROBORATION_FORBIDDEN`), **except** under an explicit workspace-level `solo_operator_compensating_control` opt-in (for 1-admin SMBs) which requires a second confirmation reason, bank-statement `evidenceRef`, and flags the audit record `sodCompensatingControl: true`.
     - Restrict `sales` from recording `refund` entries directly (or require `manager`/`admin` approval for refunds, discounts above workspace threshold, and credit adjustments).
     - Decide whether W2 introduces a dedicated `finance` capability/role extension to `ADR-006` or continues using scoped `manager`/`admin` + granular capability flags.
  4. **ADR-008 Metric Vocabulary & Precision:** Preserve exact ADR-008 formula (`verifiedRevenueMinor = corroborated payments − corroborated refunds`) and JSON field for backward compatibility; adopt clearer UI/report wording (**"Thực thu đã đối soát / Verified Net Collections"**) + add versioned metric fields in W2 (`bookedOrderMinor`, `receivableDueMinor`, `outstandingReceivableMinor`, `unallocatedReceiptsMinor`, `verifiedNetCollectionsMinor`); enforce integer minor units for money and `quantity_millis` (3-decimal fixed-point integer) for quantities; explicitly disclaim non-statutory tax/fee fields.
- **Why Needed Now:** `049`'s `lead_id NOT NULL`, combined `order_status`, missing SoD check (`revenue-continuity.service.ts` L162), and ambiguous `"Verified Revenue"` UI copy directly block W1 direct orders and W2 receivables/allocations.
- **Options:**
  - **Option A (Recommended):** Approve all 4 points above; keep 4 base roles in W1 + add granular `finance_approver` capability flag (not a 5th role) in W2; enforce strict SoD with auditable solo-SMB opt-in.
  - **Option B (Strict 5th `finance` Role immediately):** Amend `ADR-006` now to add a 5th base role `finance` across Keycloak/IdP, IAM, membership, and all controllers before W1. Higher upfront IAM churn before pilot feedback.
  - **Option C (Defer direct orders & SoD):** Keep `lead_id NOT NULL` and allow self-corroboration. Forces fake Leads for walk-in/repeat direct purchases and leaves an audit/fraud control gap.
- **Tradeoffs:** Option A unblocks W1/W2 cleanly with minimal IAM disruption while closing the real SoD and fake-Lead risks; solo-SMB compensating control prevents locking out 1-person pilot workspaces while keeping exceptions 100% visible in audit.
- **Evidence & Residual Risk:** Verified in `049_revenue_orders_payments_attribution.up.sql` L16/L23/L123 and `revenue-continuity.service.ts` L114–179. Residual risk: existing analytics queries assuming `order.leadId` is non-null (e.g., `pg-revenue-continuity.intelligence.ts` L413 `distinctOrderLeadIds.add(order.leadId)`) — mitigated by updating funnel leakage query to guard `if (order.leadId)` and surfacing direct-order count separately.
- **Rollback / Stop Conditions:** Keep `lead_id DROP NOT NULL` in isolated migration `058` so W1 catalog/quote/itemized-order work (`057`) can roll back independently. If any test detects mixed-currency summation or silent ADR-008 formula drift, stop merge immediately.
- **Explicit Approval Required:**
  > *"Approve `OD-07` Option A: Authorize nullable `crm_order.lead_id` / `attribution_record.lead_id` for direct customer orders (zero fake Leads), independent order commitment vs payment lifecycles, Actor SoD with auditable solo-SMB compensating control (granular `finance_approver` capability in W2 without adding a 5th base role in W1), and clarified 'Verified Net Collections' UI vocabulary preserving the ADR-008 formula."*

---

### Decision Packet `OD-08` — Fulfillment Boundaries & Optional Native Basic Inventory Policy

- **Exact Proposed Action & Scope:** Establish the two-stage authority boundary for Wave 3 (`CCX-12..14`):
  1. **Stage 1 (Default in W3):** Implement **Goods Fulfillment** (delivery commitments, partial shipment, return/exception evidence) and **Service Fulfillment / Entitlement** (course enrollment, onboarding milestones, session capacity — strictly separate from stock) plus **Read-Only External Availability Projection** (authoritative source, timestamp, warehouse/branch, `available`/`on_hand`/`reserved`/`stale`/`unknown`; zero speculative writes back to connected POS/WMS).
  2. **Stage 2 (Demand-Led Opt-In Only — Gated):** **Optional Native Basic Inventory** (`crm_warehouse`, append-only `crm_stock_movement`, transactional balance, reservation & expiry release, physical count reconciliation, `negative_stock = FORBIDDEN` by default) is implemented and activated **only when** a real pilot workspace with physical goods declares per-SKU/warehouse native authority. Native and external POS/WMS may **never** concurrently hold write authority over the same `(sku, warehouse)` balance without an explicit freeze-and-reconcile cutover protocol.
- **Why Needed Now:** Prevents W3 from drifting into an unratified ERP/WMS build while giving design clarity for `product_type` (`goods` vs `service`/`course`) in W1 (`057`) and ensuring Education/Services workspaces are never forced through warehouse concepts.
- **Options:**
  - **Option A (Recommended):** Two-stage policy — Stage 1 Fulfillment + Read-Only Availability Projection first; Stage 2 Native Basic Inventory strictly demand-led with per-SKU/warehouse single-authority lock and zero multi-master writes.
  - **Option B (Build Native Inventory immediately in W1/W2):** Delays W1/W2 delivery and builds unused warehouse ledgers for Education/Service workspaces.
  - **Option C (Never build any native stock ledger):** Forces future Social Commerce / Retail SMBs without a separate WMS to keep stock in shadow spreadsheets.
- **Tradeoffs:** Option A delivers immediate operational value for both Goods and Services while deferring stock-ledger complexity (reservation expiry, negative stock, unit conversions, stocktake adjustments) until backed by real pilot requirements.
- **Evidence & Residual Risk:** Recovered from `commerce-fulfillment-operations.md` (Sashi Phase 2 study) and `053` `pos_order_observation`. Residual risk: overselling if availability projection is stale — mitigated by surfacing explicit `asOf` freshness timestamp and `STALE`/`UNKNOWN` badges to Sales (`I-08`).
- **Rollback / Stop Conditions:** Stage 2 tables remain strictly additive and workspace-disabled unless explicitly opted in. Stop immediately if any design proposes multi-master concurrent stock writes or models service/teacher capacity as inventory stock.
- **Explicit Approval Required:**
  > *"Approve `OD-08` Option A: Authorize W3 Goods vs Service Fulfillment and Read-Only Availability Projection first, and gate Optional Native Basic Inventory behind real pilot demand, per-SKU/warehouse single-authority enforcement, append-only stock movement ledger, and zero multi-master writes."*

---

## 8. Immediate Next Steps After Wave 0

1. **Zero-Wait Class A Prep (While `OD-01`/`OD-07`/`OD-08` await Owner signature):**
   - Fix verified `2559ffe3` bugs (`CreateDealDialog` `catalogItemId -> productId`, `navigation.ts` `viewer` `/intelligence` 403, `GET /v1/crm/pos-orders` `sales` `I-09` scoping, `LeadOrderCard` `disputed` state, `LeadOrdersPanel` profile-neutral wording).
   - Build standalone `/products` UI over existing `GET/POST /v1/crm/catalog` and draft additive `057` migration + compatibility tests (`CCX-03`, `CCX-04`).
2. **Upon Owner Ratification of `OD-01` & `OD-07`:**
   - Apply governed canonical scope amendment package (`ADR-010` / `NORTH_STAR.md` §36), ship `058` direct-order relaxation + SoD guard + `/orders` vertical slice (`CCX-05..07`, Gate `G6`), and proceed to Wave 2 Commercial Finance design (`CCX-08`).
3. **Upon Owner Ratification of `OD-08`:**
   - Finalize W3 Fulfillment & Availability RFC (`CCX-12`) ahead of implementation (`CCX-13..14`).
