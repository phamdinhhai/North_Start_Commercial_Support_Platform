# RCX-01 — 7-Persona Role, Capability, Data Scope & Daily Journey Matrix

**Date:** 2026-12-10  
**Baseline SHA:** `2559ffe337771f00790427d8958f9a4b94f68746` (`candidate/controlled-pilot-03`)  
**Execution Branch:** `candidate/strategic-epx-rcx-r1`  
**Owner Lane:** L4 (RCX) + L9 (QA)

---

## 1. Authoritative Backend Role Mapping (No Invented Roles)

North Start currently enforces **4 canonical workspace roles** in PostgreSQL (`memberships.base_role`) and `NorthStartPermissionProvider`:

| Backend Role (`base_role`) | `canAdmin` | `canManage` | `canWrite` | `canIntake` | Served Business Personas |
|---|---|---|---|---|---|
| `admin` | ✅ | ✅ | ❌ (uses admin/manager commands) | ✅ | **Owner / CEO**, **Administrator** |
| `manager` | ❌ | ✅ | ❌ | ✅ | **Manager** |
| `sales` | ❌ | ❌ | ✅ | ✅ | **Sales**, **Customer Care** (Lead-scoped `I-09`) |
| `viewer` | ❌ | ❌ | ❌ | ❌ | **Viewer**, **Marketing** (read-only Ads/Overview/Leads/Knowledge; no PII/write widening pending `PM-1`) |

> Verified on `127.0.0.1:55460/north_start_op` (`acceptance-general-9d39aa63`: 2 `admin`, 1 `manager`, 3 `sales`, 1 `viewer`; `acceptance-education-9d39aa63`: 1 `admin`, 1 `manager`, 1 `sales`; `ws-pilot-owner`: 1 `admin`).

---

## 2. 7-Persona Navigation, Scope & Negative Verification Matrix

| Persona | Mapped Role | Visible Navigation | Primary Daily Job | Negative Isolation / Boundary | Status & Defects Found |
|---|---|---|---|---|---|
| **1. Owner / CEO** | `admin` | Full workspace (`Tổng quan`, `Báo cáo & Phân tích`, `Doanh thu & Đối soát`, `Quảng cáo & Chiến dịch`, `Điều hành & SLA`, `Cài đặt`) | Review funnel conversion, verified net collections (`ADR-008`), team workload, exceptions | Cross-workspace tenant isolation (`I-09`); forecast ≠ verified revenue (`ADR-008`); acceptance workspace clearly labeled | **Product-verified** on General & Education; open: `INT-04` SLA disabled vs 0 disclosure + duplicate alert separation |
| **2. Manager** | `manager` | `Tổng quan`, `Công việc & Theo dõi`, `Hộp thư đa kênh`, `Khách tiềm năng`, `Khách hàng 360`, `Tiến độ bán hàng`, `Điều hành & SLA`, `Quảng cáo & Chiến dịch`, `Báo cáo & Phân tích`, `Doanh thu & Đối soát`, `Kho tri thức`, `Trung tâm tích hợp`, `Cài đặt` | Triage unassigned Leads, propose Distribution, inspect SLA/Attention, monitor workload, review exceptions | Proposal ≠ owner mutation (`DIST-POL-04`); cannot administer OAuth apps or mutate system admin controls (`canAdmin=false`) | **Product-verified** (UI-only E2E + live `:3000`); fixed stage age (`0.43 ngày` → `10 giờ`) |
| **3. Sales** | `sales` | `Tổng quan`, `Công việc & Theo dõi`, `Hộp thư đa kênh`, `Khách tiềm năng`, `Khách hàng 360` (`Khách hàng của tôi`), `Tiến độ bán hàng`, `Kho tri thức`, `Cài đặt` | Intake Lead, accept handoff, qualify, manage Deal stage, log contact, complete/reschedule WorkItems, record outcome | Cannot see unowned/other-rep Leads (`#/access-denied` + 403), cannot see Manager-only customers (`Pham Minh Thu`), cannot access `/reports`, `/operations`, `/integrations`, `/intelligence`, or identity governance | **Product-verified** (UI-only E2E + live `:3000`); fixed stage age formatting (`formatStageAgeVi`) |
| **4. Customer Care** | `sales` (scoped) | Same operator workspace (`Hộp thư đa kênh`, `Khách hàng của tôi`, `Công việc & Theo dõi`, `Kho tri thức`) | Review customer 360 & conversation context, draft replies (`I-03`), log care calls, trigger post-sale/renewal follow-up | Draft-only AI (`I-03`), zero outbound provider send, zero payment corroboration or org-wide identity merge (`I-06`) | **Implemented / Scoped-verified** via Sales operator role; dedicated post-sale Support Case & Renewal Care queue proposed in CCX W4 (`CCX-16`) |
| **5. Marketing** | `viewer` (read-only) | `Tổng quan`, `Khách tiềm năng` (read-only), `Quảng cáo & Chiến dịch`, `Kho tri thức`, `Cài đặt` | Inspect Ads campaign performance (`/v1/ads/reporting` allows `viewer`), acquisition provenance, approved KB | Zero mutation rights, zero provider secrets, zero outbound ad writes, zero `/integrations` or `/operations` access | **Defect fixed in R1:** `/intelligence` (`/v1/revenue/intelligence`) is restricted to `admin`/`manager` on backend (`revenue-continuity.service.ts:185`), previously shown in `viewer` nav causing a 403 dead-end; now hidden from `viewer` (`navigation.ts`) without widening permissions |
| **6. Administrator** | `admin` | Full workspace + Admin-only panels (`Kết nối` / OAuth App config, Keycloak employee invitation, Workspace Starter Kits) | Invite employees via Keycloak OIDC, configure starter profile, connect/revoke integrations, manage workspace settings | Actor/session binding, CSRF + SameSite session, encrypted credential custody (`postgres-aes-256-gcm`), fail-closed `PROVIDER_EXECUTION_MODE` | **Product-verified** (real Keycloak invite acceptance + live `:3000`); EPX SaaS redesign in progress on `candidate/strategic-epx-rcx-r1` |
| **7. Viewer** | `viewer` | `Tổng quan`, `Khách tiềm năng` (read-only), `Quảng cáo & Chiến dịch` (read-only), `Kho tri thức` (read-only), `Cài đặt` | Read-only business observation without mutation risk | Hidden forbidden nav (`/tasks`, `/inbox`, `/customers`, `/pipeline`, `/operations`, `/reports`, `/intelligence`, `/integrations`); direct URL & mutation APIs return 403 | **Defect fixed in R1:** removed 403 dead-end `/intelligence` nav link; live Keycloak Viewer walkthrough scheduled in R1 integration pass |

---

## 3. Concrete RCX Defects Identified & Fixed in First Batch

1. **`RCX-DEF-01` (P1 — Viewer 403 Nav Dead-End):** `frontend/src/design-system/navigation.ts` exposed `/intelligence` (`Doanh thu & Đối soát`) to `viewer` even though `RevenueContinuityService.getRevenueIntelligence` enforces `['admin', 'manager']`. **Fixed:** switched `/intelligence` visibility to `isManagerOrAdmin` (preserving `/ads` for `viewer`, zero permission widening) + regression assertion in `design-system.test.mjs`.
2. **`RCX-DEF-02` (P2 — Raw Fractional Stage Age `0.43 ngày`):** `LeadCareCockpitBar.tsx` and `PipelineDealCard.tsx` displayed raw fractional `daysInStage` (`0.43 ngày`). **Fixed:** added `formatStageAgeVi()` in `frontend/src/design-system/terminology.ts` (`< 1h` → phút, `< 1d` → giờ, `< 3d` → ngày + giờ, `≥ 3d` → ngày nguyên).
3. **`RCX-DEF-03` (P1 — `INT-04` Manager Overview Open Count & SLA Disabled Clarity):** Tracked with Lane L5 (`Overview.tsx` & `ManagerOperationalCockpit.tsx`) so `0 SLA` clearly distinguishes `Chưa bật SLA` vs `0 nghĩa vụ quá hạn` and `1,255` open WorkItems honestly reflects `1,252` historical duplicate alerts pending `OD-03` + `3` active Sales WorkItems.
4. **`RCX-DEF-04` (P2 — `Sales #shortTag` Display Name Fallback):** Verified `assignee-display.ts` already prefers authorized `displayName`/`name`/`subject` and only falls back to `Sales #...` when Keycloak user metadata lacks a human display name (honest, never fabricates names).
