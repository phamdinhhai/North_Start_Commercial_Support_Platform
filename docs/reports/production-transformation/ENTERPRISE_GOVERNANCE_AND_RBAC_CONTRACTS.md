# Enterprise Governance, Organization, RBAC & Responsibility Contracts (Workstreams P02–P05)

> **Canonical Compliance:** Preserves frozen **ADR-006** (exact 4 canonical base roles: `admin`, `manager`, `sales`, `viewer`), **ADR-012** (external customer `crm_organization` strictly separated from internal company `org_unit`), **I-01..I-12** (`I-03` AI draft-only, `I-05` append-only audit, `I-09` tenant/lead scope).

---

## 1. Migration 103 (`103_wave_g_enterprise_governance_identity_ai_ops`)

Adds 13 additive tables + fixes migration `027` vs `101` `distribution_proposal` trigger/constraint alignment (`accepted`/`declined`):

- **P02 Identity & Onboarding:** `browser_pre_membership_session` (durable pre-membership sessions), `workspace_onboarding_checklist` (`registration_policy`, `allowed_email_domains`, timezone/currency, one-time `bootstrap_completed_at` lock).
- **P03 Internal Organization:** `org_unit` (`branch` → `department` → `team`, recursive cycle detection), `job_position` (mapped strictly to `ADR-006` `base_role_ceiling`), `employee_profile`, `employee_availability_window` (`leave`/`ooo`/`shift_override`), `workspace_resource_assignment_audit` (I-05 append-only audit on grant/revoke).
- **P04 Functional Permission Bundles & Approvals:** `user_permission_bundle`, `authority_delegation` (time-bounded, audited, ceiling-locked), `approval_policy_rule` (`require_sod = true` enforced at DB constraint), `business_approval_request.expires_at`.
- **P05 Responsibility & Escalation:** `responsibility_raci_template`, `sla_escalation_event`.
- **P08/P09 AI & Automation Persistence:** `ai_workspace_runtime_policy`, `agent_schedule_state` accountability columns (`owner_user_id`, `allowed_tool_ids`, `scope_filter_json`, `daily_budget_micro_usd`, `max_runs_per_day`), `automation_dead_letter`.

---

## 2. ADR-006 Functional Permission Bundle Matrix (Server-Enforced)

Formula: `EffectiveCapabilities = (Union(bundle.allowed) ∩ BaseRoleCeiling(ADR-006)) \ Union(bundle.denied)`. Explicit deny always wins; delegation NEVER escalates above the delegate's canonical base role ceiling.

| Functional Bundle | Base Role Ceiling | Explicitly Permitted | Explicitly Denied |
|---|---|---|---|
| `workspace_admin` | `admin` | Full workspace administration, IAM, kill-switch, model admin | — |
| `sales_manager` | `manager` | Lead read/reclaim, quote/order write, discount approval, SLA | `kill_switch:manage`, `membership:manage`, `revenue:payment_corroborate`, `pricing:policy_write` |
| `marketing_manager` | `manager` | Ads read/optimization, revenue read, AI proposals | `sales:quote_order_write`, `sales:discount_approve`, `crm:lead_reclaim`, `pricing:policy_write`, `revenue:payment_record`, `revenue:payment_corroborate`, `kill_switch:manage` |
| `ops_manager` | `manager` | SLA, service cases, onboarding/retention, consent, automation | `sales:discount_approve`, `revenue:payment_corroborate`, `pricing:policy_write`, `kill_switch:manage` |
| `finance_reviewer` | `admin` | Revenue read & payment corroboration | `crm:lead_write`, `crm:outcome_mutate`, `sales:quote_order_write`, `ads:optimization_manage` |
| `sales_rep` | `sales` | Assigned leads, quotes/orders, payment recording, inbox | `service:case_write`, `service:onboarding_retention_write`, `revenue:payment_corroborate` |
| `cskh_agent` | `sales` | Assigned inbox, service cases, onboarding/retention, consent | `sales:quote_order_write`, `revenue:payment_record`, `revenue:payment_corroborate`, `crm:lead_claim`, `crm:outcome_mutate` |
| `executive_viewer` | `viewer` | Read-only assigned leads, revenue read, ads read, read-only Copilot | All mutations (`403`) |

### Immediate ADR-006 Security Seams Closed in Code
1. **Automation Kill Switch (`workflow-automation.service.ts`):** `killSwitchActive` mutation restricted strictly to canonical `admin` (`manager` receives `403`).
2. **Server-Authoritative Approval Target Digests (`business-governance.service.ts`):** Always resolves live DB version & SHA-256 digest when target is resolvable (eliminates caller-supplied digest spoofing).
3. **Append-Only Resource Scope Audit (`customer-consent-and-scope.service.ts`):** Every `assignWorkspaceResource` and `revokeWorkspaceResource` writes an immutable `workspace_resource_assignment_audit` entry (`I-05`).
4. **Transactional Offboarding Handover (`enterprise-org-and-onboarding.service.ts`):** Atomically transfers open Leads (writing `lead_assignment_history.action_kind = 'offboarding_transfer'`), open work items, open service cases, open onboarding plans; revokes resource assignments (audited), bundles, delegations, and membership (with last-admin lock); preserves historic `Won` leads & audit records intact.

---

## 3. Unified Command Center & API Surface (`EnterpriseGovernanceController`)

- `GET/PATCH /v1/enterprise/onboarding` — Onboarding checklist, registration policy & one-time Owner bootstrap lock.
- `GET/POST/PATCH /v1/enterprise/org-units` — Internal Branch/Department/Team tree with recursive cycle check.
- `GET/POST /v1/enterprise/employees` & `POST /v1/enterprise/availability` — Employee profiles & leave/OOO availability.
- `POST /v1/enterprise/offboarding/execute` — Transactional offboarding handover (`admin` only).
- `GET /v1/enterprise/permissions/effective`, `POST /v1/enterprise/permissions/bundles`, `POST /v1/enterprise/delegations`, `GET/PUT /v1/enterprise/approval-policies` — Effective permissions & approval thresholds.
- `GET /v1/command-center/work-hub`, `GET /v1/command-center/workload`, `GET/PUT /v1/command-center/raci`, `GET /v1/enterprise/audit` — Unified human + AI obligations, unit/staff workload with unavailability flags, RACI templates & workspace governance audit.

---

## 4. Wave H Enforcement & Self-Service Onboarding Closure

1. **Global Server-Side Effective Permission Enforcement (`EffectivePermissionGuard` + `route-capability-policy.ts`):**
   - Registered once as a global NestJS `APP_GUARD` in `AppModule`, backed by `EFFECTIVE_PERMISSION_EVALUATOR` (`product/src/ports/effective-permissions.ts`), request-memoized via `WeakMap`.
   - Enforces declarative `METHOD /path -> EnterpriseCapability` mapping across all protected controllers (IAM, Org, Offboarding, Approval Policies, Kill-Switch, Exports, AI Model Admin, Workforce Admin, CRM, Revenue, Payments, Service Cases, Ads).
   - `PgPricingApprovalGuard` enforces `sales:discount_approve` via `EffectivePermissionEvaluator` so `finance_reviewer` (under `admin` ceiling), `marketing_manager`, and `ops_manager` cannot bypass sales discount caps.
   - **12-Vector Adversarial PG16 Verification (`product/src/infra/auth/effective-permission-enforcement.integration.spec.ts`):** 4/4 tests PASS proving `finance_reviewer` is blocked (`403 CAPABILITY_DENIED`) on IAM, offboarding, kill-switch, exports, AI model admin, CRM/Order/Outcome writes; `marketing_manager`, `cskh_agent`, `sales_rep`, `viewer`, legacy no-bundle users, and expired delegations are strictly enforced.
2. **Durable Pre-Membership Sessions & Self-Service Enterprise Bootstrap (`P02`):**
   - `PgBrowserSessionStore` persists AES-256-GCM encrypted pre-membership sessions in `browser_pre_membership_session` (surviving process restart).
   - `GET/POST /v1/auth/workspaces` enables 0-membership authenticated OIDC users to bootstrap their first enterprise (`workspace` + `admin` membership + `workspace_onboarding_checklist` + owner `employee_profile`) directly through the Product UI (`InviteAcceptPage.tsx`), with atomic single-owner bootstrap and session upgrade (`Set-Cookie`).
   - `POST /v1/auth/switch-workspace` + `Layout.tsx` Account Menu enables one-click multi-workspace switching with fresh server-verified session rotation.
3. **AI Workforce Runtime Policy Enforcement & Automation Dead-Letter Queue (`P09`):**
   - `PgWorkforceGovernanceStore.enforceAgentExecutionPolicy` enforces persistent `ai_workspace_runtime_policy` + `agent_schedule_state` (`owner_user_id`, `allowed_tool_ids`, `max_runs_per_day`, pause/revoke) across BOTH `DurableAgentRuntimeService` and `MarketingIntelligenceAgentService`.
   - `PgAutomationDeadLetterStore` (`AUTOMATION_DEAD_LETTER_STORE`) persists failed scheduled automation runs into `automation_dead_letter`, escalates to `dead_letter` after `max_retries`, and exposes `GET /v1/automation/dead-letters`, `POST .../replay`, `POST .../dismiss` + `AutomationDeadLetterCard.tsx`.
   - **PG16 Verification (`product/src/infra/assist/p09-workforce-and-dlq.integration.spec.ts`):** 3/3 tests PASS.
