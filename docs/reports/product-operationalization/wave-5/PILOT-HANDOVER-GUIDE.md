# Pilot Handover & Onboarding Guide — Education / Training Vertical (Wave 5)

**Default Business Profile:** `education_training` (6-stage Admissions pipeline + 4 starter VND courses)
**Operating Mode:** Dual-Mode AI-native CRM (`ADR-010`) — **Native CRM Mode** active by default; optional **CRM-connected Mode** (`ADR-013`) for HubSpot.
**Canonical Invariants Preserved:** `I-01..I-12` (AI strictly draft-only `I-03`; no auto-merge `I-06`; uncorroborated revenue stays `UNKNOWN` `I-08`; lead-scoped RBAC `I-09`).

---

## 1. Workspace Roles & Daily Responsibilities (`ADR-006`)

| Role | Primary Surfaces | Authorized Capabilities |
|---|---|---|
| **Admin** | `/admin`, `/integrations`, `/operations`, `/knowledge`, `/intelligence` | Manage workspace members (enroll/revoke), connect/revoke external providers (Pancake, Meta, TikTok, Zalo, HubSpot, Google Ads), configure Business Profile & catalog, approve Real Knowledge Base documents, manage kill-switches & `/v1/ops/metrics` (when allowlisted). |
| **Manager** | `/`, `/operations`, `/leads`, `/customers`, `/reports`, `/intelligence`, `/knowledge` | Supervise all workspace leads & Attention SLA obligations, assign/rebalance leads via Distribution Center, approve KB revisions, perform manual Customer ↔ Lead link/unlink (`ADR-012`), corroborate payment receipts (`ADR-008`). |
| **Sales** | `/inbox`, `/leads`, `/tasks`, `/customers` | Work assigned leads only (`I-09`), convert real conversations into Leads/Deals, move Education pipeline stages, run 4-Tier AI Sales Copilot drafts (`I-03` human review required), log follow-ups, create enrollment orders & record claimed payment proofs. |
| **Viewer** | Read-only scoped views | Inspect authorized records with zero write or credential privileges. |

---

## 2. Day-1 Pilot Onboarding Checklist (Education / Training)

1. **Sign In via OIDC:** Navigate to `/v1/app/`, authenticate against Keycloak realm `north-start`, confirm workspace membership and role badge in the top bar.
2. **Initialize Education Profile & Starter Catalog:** Open `/leads` or `/customers` → verify `education_training` profile is active with 6 Admissions stages (`inquiry_received` → `consultation_booked` → `placement_assessed` → `proposal_sent` → `deposit_paid` → `enrolled_won`) and starter VND courses (`KAIWA-SO-CAP`, `JLPT-N4`, `JLPT-N3`, `KAIWA-1-1`).
3. **Connect Priority External Platforms (`/integrations`):**
   - **Pancake (`pancake-token`):** Connect with Account Token → click `Discover Pages` → select Facebook / TikTok Business Messaging page → run manual sync & configure recurring schedule.
   - **Meta (`meta-system-user` / `meta-ads` / `meta-lead-ads`):** Connect with authorized token/OAuth for live Ads reporting (`J03`) and Lead Ads admission (`J02`).
   - **TikTok Ads (`tiktok-ads`) & Zalo (`zalo-oa` / `zalo-personal-companion`):** Connect using authorized credentials (Zalo Personal companion stays explicitly flagged as unofficial session).
4. **Publish Approved Real Knowledge Base (`KB-02`, `/knowledge`):**
   - Create real workspace documents (course syllabi, tuition fee schedule, refund policy, placement test rules).
   - Admin/Manager clicks **Approve** so AI Sales Copilot cites only approved, effective revisions.

---

## 3. End-to-End Business Journey Acceptance Checklist (`J01..J08`)

- [ ] **J01 Conversation-to-Sales:** Real Pancake thread appears in `/inbox` → click **Convert to Real Lead** (`isSynthetic: false`) → qualify → handoff → Sales executes follow-up & logs outcome.
- [ ] **J02 Paid / Manual / CSV Lead Acquisition:** Create manual lead or preview+commit CSV import → verify duplicate-phone HMAC candidate detection (`NCB-SASHI-02`) → assign via Distribution Center (`/operations`).
- [ ] **J03 Live Ads Reporting:** Authorized Ads connector syncs spend/campaigns → verify date/account filtering in `/ads`.
- [ ] **J04 Attention Recovery:** Unanswered customer message creates Attention obligation → configure IANA timezone working-hours SLA in `/operations` → resolve with evidence.
- [ ] **J05 AI Sales Copilot (`I-03`):** Open Lead or Inbox thread → click **Phân tích & Gợi ý trả lời** → confirm summary, qualification suggestions, and evidence-cited draft reply (AI never auto-sends or mutates state).
- [ ] **J06 Customer 360 Continuity (`ADR-012`):** Inspect duplicate-phone candidates → Manager links Customer ↔ Lead with evidence + reason → verify reversible `Unlink / Undo` preserves full append-only audit trail.
- [ ] **J07 Operational Recovery:** Restart `api` and `sync-worker` → confirm sessions, encrypted credentials, and schedules survive and second sync yields `acquiredReceipts: 0, duplicateReceipts: N`.
- [ ] **J08 Closed-Loop Revenue Continuity (`ADR-008`):** Create enrollment order in `LeadOrdersPanel` → Sales records claimed bank transfer (`verifiedRevenueStatus: UNKNOWN`) → Manager corroborates against bank statement → verify Corroborated Revenue, Last-Touch/First-Touch attribution, and Funnel Leakage on `/intelligence`.
