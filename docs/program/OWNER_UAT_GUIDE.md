# North Start — Owner-Accessible Local Acceptance Environment & Role-Based UAT Guide

> **Notice:** This environment is an **isolated local Owner UAT runtime** seeded exclusively with **representative synthetic business fixtures**. It does **NOT** imply operational promotion (`O-PROMOTE`), protected `main` merge (`O-MAIN`), live provider authorization (`OD-04`), or hosted LLM spending (`OD-06`). Commercial Stable (`:3000`, `b426fba`, schema `070`), operational PostgreSQL (`:55460/north_start_op`), and AI Lab (`:3100`) remain **100% untouched**.

---

## 1. Runtime Identity & Access

| Property | Exact Verified Value |
|---|---|
| **Product App URL** | `http://127.0.0.1:3500/v1/app/` |
| **OIDC Sign-In Entry** | `http://127.0.0.1:3500/v1/operator` → click **Sign in** → redirects to Role Picker (`http://127.0.0.1:3501/authorize`) |
| **Executable SHA (Frontend = Backend)** | **`b722d43e3a03696fd9800fce983fdb64c4da47d3`** (`candidate/unified-runtime-closure`) |
| **Database (Isolated)** | `127.0.0.1:55501/north_start_owner_uat` (schema `095_proposal_integrity_and_dispatch`, 77 applied migrations) |
| **Workspace ID** | `owner-uat-unified` (*North Start — Owner UAT Acceptance (Synthetic)*) |
| **Restart Command (if ever needed)** | `OWNER_UAT_DATABASE_URL=postgresql://<user>:<pass>@127.0.0.1:55501/north_start_owner_uat node product/scripts/start-owner-uat-env.mjs` |

---

## 2. Authorized UAT Test Roles (1-Click Local OIDC Picker — Real Session Cookies + CSRF + RBAC)

| Persona | OIDC Account | Canonical Base Role | Permitted Primary Surfaces | Enforced Denials (`403 Forbidden`) |
|---|---|---|---|---|
| **Admin** | `uat-admin` | `admin` | Full workspace: Integration Center, Model Management Center, AI Workforce & Approval Inbox, Operations, Manager Cockpit, Ads, Revenue, CRM, Inbox, Knowledge | Live external provider sync & hosted LLM inference fail closed (`DISABLED`) |
| **Manager** | `uat-manager` | `manager` | Manager Operational Cockpit (`/#/`), Exceptions & SLA (`/#/operations`), Ads Explorer & `AG-05` (`/#/ads`), Revenue Attribution (`/#/intelligence`), Leads, Customers, Inbox, Knowledge | `GET /v1/ai-center/models` → `403`; provider kill-switch & gap-resolution admin controls → `403` |
| **Marketing** | `uat-marketing` | `manager` | Ads Hierarchy Explorer (`/#/ads`), Creative Intelligence (non-causal disclosure), `AG-05` Marketing Agent, Revenue Attribution (`/#/intelligence`), Campaigns & CSV Reconciliation | `GET /v1/ai-center/models` → `403`; zero external ad mutation (`O-ACTIONS` HOLD) |
| **Sales** | `uat-sales` | `sales` | Daily Work Center (`/#/tasks`), Leads & Pipeline (`/#/leads`), Customer 360 (`/#/customers`), Omnichannel Inbox (`/#/inbox`), Universal Copilot Drawer, W1 Quotes/Orders | `GET /v1/ai-center/models` → `403`; `POST /v1/ai-center/runs/marketing-intelligence` → `403` |
| **Customer Service** | `uat-customer-service` | `sales` | Omnichannel Inbox (`/#/inbox`, read-only support threads with `0` Leads created), Customer 360 Notes/Tags & W1 Retention Panel (`/#/customers`), Knowledge Base (`/#/knowledge`) | `GET /v1/ai-center/models` → `403`; `AG-05` → `403`; cannot send external messages (`I-03` draft-only) |

---

## 3. Capability Posture Matrix (Clear Distinction of Synthetic / Disabled / Read-Only / Owner-Gated)

| Capability | Posture in UAT Runtime | Governance Boundary |
|---|---|---|
| Customers, Leads, Conversations, Ads Hierarchy, Creatives, Orders, Payments, Attribution, AI Memory, Proposals, Automation Drafts | **SYNTHETIC** | Seeded strictly in isolated `north_start_owner_uat` (`is_synthetic = true` where applicable); zero real customer PII |
| Omnichannel Inbox & Ads Analytics | **READ-ONLY** | No outbound replies sent to Pancake/Meta/TikTok (`I-03` draft-only); `completeness` stays honestly `UNKNOWN` (`I-08`) |
| Hosted LLM Inference (`MODEL_PROVIDER_MODE=disabled`) | **DISABLED** | Model Center Playground returns fail-closed `503 MODEL_DISABLED` (`\$0` spend); gated by `O-AI` (`OD-06`) |
| Live External Provider Execution (`PROVIDER_EXECUTION_MODE=disabled`) | **DISABLED** | Zero outbound network calls to Meta/TikTok/Pancake/Google; gated by `O-PAN`, `O-META`, `O-TIK`, `O-MEDIA`, `O-EXTRA`, `O-SYNC` |
| External Action Dispatch, W2 Finance, W3 Fulfillment, Historical Repair, Local Promotion, Protected `main` Merge, Public Production | **OWNER-GATED (`HOLD`)** | All **17/17** gates in `OWNER_DECISION_QUEUE.json` remain strictly `HOLD` (`decision_ref: null`) |

---

## 4. Seeded Representative Fixtures & Role-Based UAT Checklist

### A. Admin (`uat-admin`) — Governance, Integrations, AI Center & Model Center
1. **Integration Center (`/#/integrations`):** Inspect 3 durable adaptive routes (`uat-pancake-edu-rt`, `uat-meta-ads-rt`, `uat-tiktok-ads-rt`) and pending repair proposal with immutable `missingCanonicalKeys`. Switch to **Lịch sử đồng bộ**, test native Ads CSV reconciliation form.
2. **AI Center (`/#/ai-center`):**
   - **Lịch chạy & Điều phối:** Verify persisted cron `0 8 * * *` on `AG-05_MARKETING_INTELLIGENCE`, toggle pause, reload page to confirm PostgreSQL durability.
   - **Hộp duyệt Đề xuất (Approval Inbox):** Approve `Rà soát 2 Lead B2B quá hạn SLA phản hồi` → edit title → observe automatic approval invalidation (canonical `stableSha256`) → re-approve → dispatch safely (internal governed receipt, zero external mutation).
   - **Quản trị Model (Governance tab):** Create an offline provider connection, run Core Brain Playground → confirm DTO acceptance without `400` and fail-closed `503 MODEL_DISABLED` notice.
3. **Operations & Automation (`/#/operations` → Automation tab):** Inspect persisted PG16 draft `Cảnh báo Lead B2B quá hạn 20 phút`, author a new natural-language rule, run dry-run preview, save, and reload to verify durability.

### B. Manager (`uat-manager`) & Marketing (`uat-marketing`) — Cockpit, Ads & Attribution
1. **Manager Cockpit (`/#/`):** Verify channel/page statistics card (`pg-uat-edu-01`, `118` inbound conversations, honest `UNKNOWN` for null `avgResponseSeconds`) and exception deep-links (`?tab=exceptions`).
2. **Ads & Creative Intelligence (`/#/ads`):** Verify multi-currency separation — Meta Ads (`VND`, `IELTS Intensive Q4 2026` → drill down to `AdSet Hà Nội 18-24`) vs TikTok Ads (`USD`, `CRM SaaS B2B Q4` → `AdGroup HCM SME Founders`); inspect `Video Lộ Trình IELTS 7.0 Trong 12 Tuần` with mandatory non-causal attribution disclosure; run read-only `AG-05` Marketing Intelligence Agent and verify per-provider currency buckets.
3. **Revenue Intelligence (`/#/intelligence`):** Verify exact attribution conservation for corroborated order `ORD-UAT-IELTS-001` (`12,500,000` VND) and explicit unallocated bucket visibility.
4. **RBAC Boundary:** Confirm `/v1/ai-center/models` returns `403` (Admin-only).

### C. Sales (`uat-sales`) & Customer Service (`uat-customer-service`) — Daily Commercial Operations
1. **Omnichannel Inbox (`/#/inbox`):**
   - Select `conv-uat-115-history` (**Nguyễn Minh Anh**, `pg-uat-edu-01`) → observe truncation disclosure (`completeness vẫn UNKNOWN`) → click **Tải thêm tin cũ** to paginate `>100` messages.
   - Compare with `conv-uat-same-name-p2` (**Nguyễn Minh Anh**, `pg-uat-hcm-02`) → confirm amber same-name page disambiguation badge prevents cross-customer confusion.
   - Inspect `conv-uat-support-no-lead` (**Trần Thu Hà**) → confirm support thread stays cleanly leadless (`I-01`).
2. **Customer 360 (`/#/customers`):** Open **Nguyễn Minh Anh** → inspect W1 Customer Success Retention Panel → open **Ghi chú, Nhãn & Media** tab → verify persisted `VIP-IELTS`, `RETENTION-Q4`, and note → add/delete a tag and reload to verify PostgreSQL persistence (`091_crm_customer_notes_and_tags`).
3. **Universal Copilot Drawer:** Open Copilot drawer → toggle **Bộ nhớ AI (4-Tier Memory)** → inspect seeded workspace & customer memory entries (`tuition_policy_2026`, `preferred_schedule`), create and revoke a test memory entry (persisted in PG16 `092_ai_memory_entry`, zero `localStorage`/`sessionStorage`).
4. **RBAC Boundary:** Confirm `uat-sales` and `uat-customer-service` receive `403` on Admin Model Center and Manager `AG-05` endpoints.

---

## 5. Captured Primary Surface Screenshots (`docs/program/evidence/screenshots-b722d43e/`)

- **12 Live Owner UAT Surface Screenshots (`uat/`):** OIDC 5-Role Picker, Manager Cockpit (`/#/`), Omnichannel Inbox (`/#/inbox`), Customers & Customer 360 (`/#/customers`), Leads Pipeline (`/#/leads`), Daily Work Center (`/#/tasks`), Ads Hierarchy & Creatives (`/#/ads`), Revenue Intelligence (`/#/intelligence`), Operations & Automation (`/#/operations`), AI Center Workforce & Proposals (`/#/ai-center`), Knowledge Base (`/#/knowledge`), Integration Center (`/#/integrations`).
- **10 Clean-Tree Golden Journey E2E Screenshots (`golden/`):** Captured directly from a genuinely clean detached checkout (`workingTreeDirty: false`) of exact SHA `b722d43e3a03696fd9800fce983fdb64c4da47d3`.
