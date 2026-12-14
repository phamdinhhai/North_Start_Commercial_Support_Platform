# 06 — RCX Role-Centric Experience, UI/UX & Business Journey Audit

- **Audit SHA:** `b151f0b2af18b2d22e35d41917aeedffc1f1e1c0`
- **Role Architecture:** 7 Business Personas mapped onto 4 authoritative RBAC roles (`admin`, `manager`, `sales`, `viewer`) across both `General Sales` and `Education/Telesales` Starter Kits.

---

## 1. 7-Persona Reality & Journey Matrix (`J-RCX-01..08`)

| Journey / Persona | RBAC Role | Verified Path at `b151f0b2` | Confirmed UX / Functional / Data-Scope Defects |
|---|---|---|---|
| **J-RCX-01 Owner / CEO** | `admin` / `manager` | Overview KPIs, 4 Cohort Reports, Funnel & Order readback | `verifiedRevenue` hardcoded `'UNKNOWN'` on Overview (`GR02-F-05`); 1,249 historical duplicate WorkItems distort acceptance workspace metrics pending `OD-03`; 0/17 live Ads data. |
| **J-RCX-02 Manager** | `manager` | Manager Cockpit, Distribution Proposal, Triage, SLA monitoring (Chromium UI-only PASS in CI) | **P1 `GR02-B-01`:** `attention-feature-mode.ts:8` disables Attention SLA in `pilot/staging/production` (`!['local', 'test'].includes(...)`), breaking the exact `600/900s` policy on any non-local pilot host! |
| **J-RCX-03 Sales** | `sales` | Daily Work Center inline accept/complete/reschedule, LeadDetail, Customer 360, Deal & Order creation (Chromium UI-only PASS in CI) | **P1 `GR02-H-05`:** `NativeCrmService.listCustomers` fetches top 200 workspace customers *before* filtering by Sales RBAC — silently hides older assigned customers! **P1 `GR02-B-02`:** Customer search ignores phone/email & fails Vietnamese accent-insensitive queries. **P1 `GR02-F-03`:** Price History USD 100x bug + hidden from `sales` (`ProductCatalogPage:332`) despite read permission. `CreateDealDialog:88` & `LeadOrdersPanel:167` hardcode `VND`. |
| **J-RCX-04 Marketing** | `viewer` (or scoped `manager`) | Ads Workspace (`/ads`) & Reports readback | Currently relies on `viewer` role with read-only Ads surface; 0/17 live Ads providers; no acquisition-to-sales live funnel proof yet. |
| **J-RCX-05 Customer Care** | `sales` / `manager` | Inbox + Customer 360 + repeat/renewal episodes | Reuses Sales surfaces; lacks dedicated post-sale care queue separated from pre-sale Lead ownership; Pancake live Inbox at `0` live + P0 fallback guard bug (`GR02-E-02`). |
| **J-RCX-06 Administrator** | `admin` | Keycloak invite, workspace switcher, Starter Kits, Custom Fields, Pipelines, Integrations | Works on General & Education profiles. **P1 `GR02-F-03`:** `ProductCatalogPage` leaks price-history modal state across workspace switches (`generation`) & displays raw `priceMinor` (100x USD). **P2 `GR02-C-01`:** `"Xóa bộ lọc"` forgets `setStatusFilter('all')`. **P2 `GR02-F-05`:** `EducationPipelinePage:343` shows `seed-education` on General Sales. |
| **J-RCX-07 Viewer** | `viewer` | Read-only nav, Overview (without revenue action card), Reports, Ads | Denied mutations & unauthorized routes in negative tests. Still needs direct-URL Playwright coverage across all 14 routes + real Keycloak viewer session check. |
| **J-RCX-08 Cross-Role Handoffs** | Multi-role | Manager → Sales handoff verified UI-only on PG16 + Chromium | Sales → Finance (SoD payment verification) not enforceable yet (`GR02-F-04`); Sales → Care post-sale handoff still unverified end-to-end. |

---

## 2. Specific High-Impact UX & Vietnamese Localization Findings

1. **Vietnamese & Contact Search Broken (`GR02-B-02` [P1]):**
   - `frontend/src/modules/crm/CustomerDirectoryPage.tsx:185` displays placeholder `"Tìm theo tên, SĐT, email…"`, creating an explicit promise to Sales operators.
   - `product/src/infra/native-crm/pg-native-crm-customers.ts:167` only filters by `display_name` (omitting `crm_customer_contact_point` phone/email join).
   - Operational DB `north_start_op` runs PostgreSQL 16.15 Alpine musl with `en_US.utf8` libc collation (not ICU) and zero `unaccent`/`pg_trgm` extension, causing `"đà nẵng"` / `"nguyen van a"` queries to miss Vietnamese accented customer records.
2. **Product Catalog & Price History UI Regressions (`GR02-F-03` [P1] & `GR02-C-01` [P2] — Fixed in Phase E Batch 1):**
   - `ProductCatalogPage.tsx:414` renders `priceMinor` directly instead of `formatMoneyMinor(item.priceMinor, item.currency)` → `$12.50` (`1250`) renders as **`1,250 USD` (100x error!)**.
   - `ProductCatalogPage.tsx:64–70` does not reset `history` / `historyName` when workspace `generation` changes → Admin switching workspaces while modal is open sees **prior workspace's price history**.
   - `ProductCatalogPage.tsx:183–191` lacks request generation fencing & `encodeURIComponent(item.id)`.
   - `ProductCatalogPage.tsx:302` `"Xóa bộ lọc"` clears search/category/active filters but forgets `setStatusFilter('all')` (regression introduced in `b22a228`).
   - `ProductCatalogPage.tsx:332` hides the price-history button from `sales`/`viewer` even though the backend grants read access (`GR02-A-02` [P3]).
3. **Frontend Test Rigor Deficit (`GR02-H-08` [P2]):**
   - 8 of 11 frontend contract test files rely on static regex matching of `.tsx` source strings rather than DOM rendering or HTTP contract verification. This allowed `priceMinor` 100x, `statusFilter` reset omission, and `syncWindowDays` drop to pass `npm test` silently.
4. **AI / Copilot & Automation UI Gaps (`GR02-G-05` [P2]):**
   - `/intelligence` UI exposes Copilot draft generation and Knowledge list, but omits operator correction submission (`POST /v1/copilot/drafts/:id/corrections`) and a governed action audit list for Automation.
