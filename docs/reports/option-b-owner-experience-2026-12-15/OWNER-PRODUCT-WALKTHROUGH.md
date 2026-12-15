# Owner Product Walkthrough — End-to-End Commercial, AI, Automation & Connectivity Tour

**Date:** 2026-12-15 ICT
**Runtime:** `http://127.0.0.1:3000/v1/app/` (`c19f4bdd95d0daf13db84374a3425e15808587c7`)
**Estimated Tour Duration:** 20–30 minutes across both Starter Kits

---

## Stage 1 — Sign In & Verify Runtime Truth (2 min)

1. Open `http://127.0.0.1:3000/v1/auth/login?workspace=owner-demo-general-sales`.
2. Sign in with `owner@northstart.local` (your existing local Keycloak password).
3. Observe the Overview screen (`#/`) and confirm you are in `[SYNTHETIC DEMO] General Sales — North Start B2B`.

---

## Stage 2 — Native CRM & Commercial Core W1 (7 min)

1. **Product Catalog & Immutable Price Revisions (`#/products`):**
   - Inspect the 4 B2B products (`CRM-CORE-ANNUAL`, `IMPL-ONBOARD-PRO`, `AI-COPILOT-ADDON`, `SUPPORT-SLA-GOLD`).
   - Open Price History on `CRM-CORE-ANNUAL`: verify historical v1 price (`32,000,000 VND`) and current v2 price (`36,000,000 VND`) are preserved immutably without overwriting prior orders.
2. **Customer 360 & I-01 Separation (`#/customers`):**
   - Open `Nguyễn Minh Tuấn — Công ty TNHH Minh Phát Logistics` and `Vũ Thành Công — Công ty TNHH Nội thất Hoàng Nam`.
   - Verify contact points (phone/email masked & normalized), linked Leads (governed Manager/Admin link), Deals, Quotes, and Orders appear cleanly while preserving `Customer != Lead` (I-01).
3. **Pipeline Board & Delay Reasons (`#/pipeline`):**
   - Review the 5 human-readable stages (`New Inquiry` -> `Qualified` -> `Proposal Sent` -> `Won (Claimed)` / `Lost / Closed` — zero hardcoded L0–L8 level codes!).
   - Spot `Gia Hưng Retail` marked with delay reason `Awaiting internal approval`.
4. **W1 Quotes, Direct Customer Orders & Verified vs Claimed Revenue (`#/intelligence`):**
   - Review the 3 Quotes (`draft`, `issued`, `converted`).
   - Compare the **Converted Quote Order** (`52,000,000 VND`, corroborated by Manager -> counts as **Verified Revenue**) against the **Direct Customer Order** for `Nội thất Hoàng Nam` (`30,000,000 VND`, created **without** a fake Lead per OD-01, with a `15,000,000 VND` payment still in `claimed` / uncorroborated state -> honestly surfaced as **UNKNOWN** for Verified Revenue per I-08!).
   - Try creating a new Direct Order or corroborating the `15,000,000 VND` payment claim as Manager/Admin and watch Verified Revenue update atomically!

---

## Stage 3 — Daily Work Center & Embedded AI (`#/tasks`, 4 min)

1. Open **Daily Work Center (`#/tasks`)** to see the 4 seeded WorkItems (including the overdue priority handoff and the AI-executed canonical WorkItem).
2. Inspect inline WorkItem commands (`Accept`, `Advance`, `Complete`, `Reschedule`) and observe that evidence pointers and audit history are preserved (I-05, I-12).

---

## Stage 4 — AI Center: Durable Runs, Step Traces & Human-in-the-Loop Proposals (`#/ai-center`, 6 min)

1. Open **AI Center (`#/ai-center`)**.
2. Inspect the persisted **Agent Runs** (`AG-06_SALES_FOLLOWUP_AGENT`, `AG-03_MANAGER_OPS_COPILOT`, `AG-04_CUSTOMER_INTELLIGENCE`, `AG-09_KNOWLEDGE_STEWARD`).
3. Click any run to view its immutable **append-only Step Trace** (`agent_step` rows protected by PostgreSQL trigger) and explicit **`DETERMINISTIC_RULES`** execution disclosure (zero hidden LLM calls while `MODEL_PROVIDER_MODE=disabled`).
4. Switch to the **Action Proposals** tab:
   - Observe all 4 lifecycle states live: `pending_review` (5), `approved` (2), `executed` (1, linked to canonical `PilotWorkItem`), `rejected` (1).
   - **Hands-on test:** Click **Approve** on one `pending_review` follow-up proposal -> then click **Execute as WorkItem** -> verify a deterministic canonical WorkItem appears in `#/tasks` and re-clicking cannot duplicate it!
5. Click **Run Agent** (`AG-03 Manager Ops Copilot` or `AG-09 Knowledge Steward`) to see real-time durable run creation and reviewable advisory output (e.g., `AG-09` flags the 1 Draft KB document `[BẢN NHÁP] Chương trình Ưu đãi Gia hạn Q1/2027`).

---

## Stage 5 — Knowledge Base & Governed Automation (`#/knowledge` & `#/operations`, 4 min)

1. Open **Knowledge Base (`#/knowledge`)**: inspect the 3 Approved B2B policies/playbooks and the 1 Draft Q1 promo awaiting Manager approval.
2. Open **Operations & Automation Center (`#/operations`)**: inspect the active Automation rules, the persisted Evaluation Run, advisory findings, and the workspace Kill-Switch control.

---

## Stage 6 — Integration Center Preparation UX (`#/integrations`, 4 min)

1. Open **Integration Center (`#/integrations`)**.
2. Verify the new Option B **Preparation UX** (zero dead-end block screen!):
   - All 17 registered connectors are truthfully classified (`PROVIDER_EXECUTION_MODE=disabled`, `0/17` live-verified).
   - Click **Pancake Chat**, **Meta Ads**, **Google Ads**, **TikTok Ads**, or **Meta Lead Forms**:
     - You can switch between supported authentication methods (`MCP`, `Page Token`, `Service Account`, `OAuth`) even while live execution is paused.
     - Copyable `workspaceId` and exact per-provider `callbackLocalhostPolicy` notices (`google-ads: supported_loopback`, `meta: dev_mode_or_https`, `tiktok: https_required`) are visible right inside the setup checklist.
     - Zero-OAuth-App providers (`Pancake Chat`, `Meta Ads MCP`, `Google Ads Service Account`) clearly indicate no OAuth Client ID/Secret registration is needed.
   - Verify **HubSpot** is clearly marked `DEFERRED` and **Zalo Personal** is marked `POLICY_RESTRICTED`.

---

## Stage 7 — Switch to Education & Telesales Starter Kit (3 min)

1. Open `http://127.0.0.1:3000/v1/auth/login?workspace=owner-demo-education-telesales`.
2. Verify the exact same core product now renders the **Sashi Education & Telesales** profile purely via Layer 3 typed configuration:
   - `#/pipeline`: 7 stages (`C3/L0` -> `L8`) with level codes, delay reasons (`Chờ hỏi phụ huynh`), and contextual exit gates (`current_level`, `target_course`).
   - `#/settings`: 2 campus branches (`HN_CG` Cầu Giấy, `HCM_Q3` Quận 3).
   - `#/products`: 6 Education courses (`JLPT-N3-EXPRESS`, `KAIWA-N4-PRO`, + Sashi starter courses) with tuition price history.
   - `#/ai-center`: 4 durable agent runs and all 4 proposal states (`pending_review`, `approved`, `executed`, `rejected`) tailored to student admissions.
