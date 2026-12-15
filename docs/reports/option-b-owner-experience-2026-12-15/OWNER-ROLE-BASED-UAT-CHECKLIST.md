# Owner Role-Based UAT Checklist & Live Verification Matrix

**Date:** 2026-12-15 ICT
**Verified Runtime:** `http://127.0.0.1:3000/v1/app/` (exact SHA `c19f4bdd95d0daf13db84374a3425e15808587c7`)
**Credentials File (Local Only):** `D:\ns-runtime\owner-demo-credentials.local.txt`

---

## 1. Automated Live-API RBAC Verification Results (Executed on `:3000`)

All checks below were executed using real Keycloak OIDC PKCE sessions + HttpOnly cookies + `X-CSRF-Token` against the promoted Option B runtime:

| Role | Live Check | Workspace | Expected | Observed | Verdict |
|---|---|---|---|---|---|
| **All Roles (Unprotected CSRF test)** | `POST /v1/crm/catalog` without `X-CSRF-Token` | GS | `403 CSRF_REQUIRED` | `403 CSRF_REQUIRED` | **PASS** |
| **Admin** (`demo-admin`) | `POST /v1/crm/starter-kits/apply`, `POST /v1/crm/catalog`, `POST /v1/crm/branches` | GS + EDU | `200` | `200` | **PASS** |
| **Admin** (`demo-admin`) | `GET /v1/integrations/eligibility` (`17` connectors, `requiresWorkspaceOAuthApp`) | GS | `200` | `200` (`17` connectors) | **PASS** |
| **Admin** (`demo-admin`) | `GET /v1/integrations/app-configs` while `PROVIDER_EXECUTION_MODE=disabled` | GS | `200` | `200` (`4` OAuth families + localhost policy) | **PASS** |
| **Manager** (`demo-manager`) | `POST /v1/crm/customers/:id/link-lead`, `POST /v1/revenue/payments/:id/corroborate`, `POST /v1/knowledge/documents/:id/approve` | GS + EDU | `200` | `200` | **PASS** |
| **Manager** (`demo-manager`) | `POST /v1/ai-center/runs/AG-03_MANAGER_OPS_COPILOT`, `AG-09_KNOWLEDGE_STEWARD`, `reviewProposal`, `execute-work-item`, `POST /v1/automation/evaluate` | GS + EDU | `200` | `200` | **PASS** |
| **Manager** (`demo-manager`) | `POST /v1/crm/starter-kits/apply` (Admin-only boundary) | GS | `403` | `403` | **PASS** |
| **Sales** (`demo-sales`) | `POST /v1/crm/intake`, `POST /v1/revenue/quotes`, `POST /v1/ai-center/runs/sales-daily-brief` | GS + EDU | `200` | `200` | **PASS** |
| **Sales** (`demo-sales`) | `GET /v1/pilot/leads/:ownLeadId` (I-09 assigned lead) | GS + EDU | `200` | `200` | **PASS** |
| **Sales** (`demo-sales`) | `GET /v1/pilot/leads/:adminLeadId` (I-09 unassigned/admin lead) | GS + EDU | `403` | `403` (BOTH GS & EDU) | **PASS** |
| **Sales** (`demo-sales`) | `POST /v1/crm/customers/:id/link-lead` (I-06/ID-1 Manager-only identity link) | GS | `403` | `403` | **PASS** |
| **Sales** (`demo-sales`) | `POST /v1/ai-center/runs/AG-03_MANAGER_OPS_COPILOT`, `AG-09_KNOWLEDGE_STEWARD`, `POST /v1/automation/evaluate` | GS | `403` | `403` | **PASS** |
| **Viewer** (`demo-viewer`) | `GET /v1/crm/profile`, `/v1/crm/starter-kits`, `/v1/crm/catalog`, `/v1/crm/deals` | GS | `200` | `200` | **PASS** |
| **Viewer** (`demo-viewer`) | Mutations: `POST /v1/crm/intake`, `/v1/crm/catalog`, `/v1/ai-center/runs/sales-daily-brief`, `/v1/automation/evaluate`, `GET /v1/integrations/app-configs` | GS | `403` | `403` | **PASS** |
| **Viewer** (`demo-viewer`) | PII/Aggregate reads: `GET /v1/crm/customers`, `/v1/crm/reports/funnel`, `/v1/revenue/intelligence`, `/v1/ai-center/runs`, `/v1/integrations/eligibility` | GS | Observe exact policy | `403` (strict deny-by-default — see UX Finding `UX-OBS-02`) | **OBSERVED** |

---

## 2. Owner Interactive UAT Checklist (Sign-Off Sheet)

Use this checklist as you walk through `http://127.0.0.1:3000/v1/app/`:

- [ ] **UAT-01 (Identity & Workspace Switching):** Log in as `owner@northstart.local`, switch cleanly between `ws-pilot-owner`, `owner-demo-general-sales`, and `owner-demo-education-telesales`, verify data never leaks across workspaces.
- [ ] **UAT-02 (General Sales Native CRM):** Inspect 5-stage pipeline (`#/pipeline`), Customer 360 (`#/customers`), Catalog price history (`#/products`), Direct Customer Order vs Quote-converted Order (`#/intelligence`).
- [ ] **UAT-03 (Education & Telesales Starter Kit):** Verify Sashi `C3/L0`–`L8` pipeline, `Chờ hỏi phụ huynh` delay reason, 2 branches (`HN_CG`, `HCM_Q3`), tuition catalog & payment corroboration.
- [ ] **UAT-04 (Daily Work Center):** Complete or reschedule 1 WorkItem in `#/tasks` and verify audit trail updates cleanly.
- [ ] **UAT-05 (AI Center Human-in-the-Loop):** Run `AG-03` or `AG-09`, inspect step trace, approve 1 `pending_review` follow-up proposal, execute it into a canonical WorkItem, and verify no auto-mutation happened before approval.
- [ ] **UAT-06 (Knowledge & Automation):** Approve or inspect 1 Draft KB doc (`#/knowledge`) and run Automation evaluation (`#/operations`).
- [ ] **UAT-07 (Integration Center Preparation UX):** Open `#/integrations`, inspect Pancake Chat / Meta Ads / Google Ads / TikTok Ads / Meta Lead Forms preparation views, verify zero confusing dead-end text and clear localhost callback notices.
- [ ] **UAT-08 (Negative RBAC Spot-Check):** Sign in as `demo-sales@northstart.local` in Incognito and verify Manager-only actions (AI proposal approval, payment corroboration, automation evaluate) are hidden/denied.
