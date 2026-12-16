# Owner Product Experience Findings & Honest H3 Remediation Register

**Date:** 2026-12-15 ICT
**Source:** Live Option B (`c19f4bdd95d0daf13db84374a3425e15808587c7`) promotion, real-API seeding across both Starter Kits, and 4-role RBAC verification on `http://127.0.0.1:3000/v1/app/`.

> Every finding below was directly observed during actual live execution on `:3000` (not guessed from code alone). None of these findings broke Option B safety invariants; all are prioritized cleanly for H3 product polish.

---

## 1. Confirmed Live UX & Operational Friction Findings

| ID | Severity | Area | Observed Behavior on Live `:3000` | Recommended H3 Fix |
|---|---|---|---|---|
| **`UX-OBS-01`** | **P1 (Ops/UX)** | Multi-Workspace Onboarding / ADR-009 Keyring | Creating a new workspace in PostgreSQL without also adding a workspace entry in `CONTENT_DIGEST_KEYS_JSON` causes `POST /v1/crm/intake` and `POST /v1/pilot/scenarios` to fail with a generic `500 {"code":"INTERNAL"}` (`digest_key_unavailable` internally). | Support a workspace-creation provisioning flow or envelope-KMS key derivation (HKDF per workspace from master custody key) AND map `digest_key_unavailable` to a clear `503 WORKSPACE_DIGEST_KEY_MISSING` operator diagnostic instead of generic 500. |
| **`UX-OBS-02`** | **P2 (PM-1 / UX)** | Viewer Role Read-Only Scope | Live verification proved `demo-viewer` receives `200` on `/v1/crm/profile`, `/starter-kits`, `/catalog`, `/deals`, but receives `403` on `/v1/crm/reports/funnel`, `/v1/revenue/intelligence`, `/v1/crm/customers`, `/v1/ai-center/runs`, and `/v1/integrations/eligibility`. While strictly safe (deny-by-default PII protection), an executive Viewer opening Reports or Revenue Intelligence sees empty/denied states. | Under `PM-1` decision, define explicit Viewer read-only access for **non-PII aggregate reporting** (`/v1/crm/reports/funnel`, `/v1/revenue/intelligence` aggregate totals) while keeping individual customer PII / lead mutations denied. |
| **`UX-OBS-03`** | **P2 (Safety Hardening)** | AI Proposal Execution vs Workspace Kill-Switch (§4.3) | Audit confirmed `executeProposalAsWorkItem` enforces Manager approval + I-09 Lead access + deterministic UUIDv5 crash safety, but does not yet check `workflow_automation_workspace_state.kill_switch_active`. Safe today because execution is strictly human-triggered, never autonomous. | In H3, enforce a unified workspace AI/Automation pause check inside `executeProposalAsWorkItem` when an Admin activates the emergency kill-switch. |
| **`UX-OBS-04`** | **P2 (SaaS UX)** | Integration Center Visual Density (Owner Wireframe Alignment) | Option B (`c19f4bd`) eliminated the dead-end disabled screen (`ConnectPreparationPanel`), added localhost callback policy notices, and removed OAuth-App noise for zero-App methods. Next SaaS refinement: bring the top-level Integration Center even closer to the Owner's minimalist SaaS wireframe (prioritizing the 4 strategic platforms — Meta Ads, TikTok Ads, Google Ads, Pancake Chat — with one primary CTA and collapsible secondary auth methods, hiding deferred/restricted providers behind an "Explore all platforms" tab). | Schedule as H3 EPX SaaS Polish pass once Owner completes first live `P0-A` walkthrough feedback. |
| **`UX-OBS-05`** | **P2 (AI Quality)** | Locked QA Corpus Residual Cases (`EVAL-02`) | Offline deterministic locked 72-case QA suite sits at `68/72` (`94.4%`, passing `>= 90%` gate) with 4 known Vietnamese unaccented / noisy edge cases (`QA-LOCK-29`, `QA-LOCK-35`, `QA-LOCK-37`, `QA-LOCK-50`). | Address the 4 lexical edge cases in H3 (`EVAL-03`) without overfitting to the locked set; keep OD-06 external LLM benchmark synthetic-only until separately authorized. |
| **`UX-OBS-06`** | **P3 (CRM Polish)** | Lead Intake -> Customer 360 Auto-Link Friction for Sales | Because `POST /v1/crm/intake` creates a Lead + optional Deal while `POST /v1/crm/customers/:id/link-lead` is strictly Manager/Admin-governed (I-06/ID-1), a Sales rep who captures a brand-new Customer + Lead manually cannot immediately see them linked in Customer 360 until Manager approves the link. | Preserve strict I-06 anti-auto-merge for existing Customers, while clarifying in the UI when a new Lead has a pending identity-link review for Manager. |

---

## 2. What Worked Exceptionally Well in Live Option B Verification

1. **Zero-Downtime Immutable Release Isolation:** Building `D:\ns-runtime\releases\c19f4bdd95d0\` cleanly separated the operational runtime (`:3000`) from dev worktrees; migration `068` rehearsal and cutover succeeded with `1ms` DB latency and zero regression to `ws-pilot-owner` or historical records.
2. **Real OIDC PKCE + CSRF + I-09 RBAC Enforcement:** All 8 real Keycloak login sessions (4 roles × 2 workspaces) worked cleanly; missing CSRF token failed closed (`403 CSRF_REQUIRED`); Sales accessing Admin-owned leads failed closed (`403`) in both General Sales and Education workspaces.
3. **Structured Flexibility Without Industry Forks:** `general_sales_default` (5 stages, no level codes) and `education_telesales_sashi` (7 stages L0–L8, 2 branches, Sashi delay reasons) ran concurrently on the exact same codebase purely via Layer 3 typed Starter Kits.
4. **Durable Agent Runtime (`068`) & Human-in-the-Loop Proposal Execution:** All 4 agents (`AG-06`, `AG-03`, `AG-04`, `AG-09`) persisted runs, append-only step traces, and proposals across all 4 lifecycle states (`pending_review`, `approved`, `executed`, `rejected`), executing approved proposals deterministically into canonical `PilotWorkItem` rows.
