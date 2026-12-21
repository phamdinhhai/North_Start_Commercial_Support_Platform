-- Migration 103: Wave G — Production Identity, Enterprise Organization, Permission Bundles,
-- Responsibility/RACI, Escalation, and Persistent AI/Automation Governance.
-- Preserves ADR-006 4 canonical base roles (admin, manager, sales, viewer), I-01..I-12,
-- and keeps internal org_unit strictly separate from external customer crm_organization (ADR-012).

-- 1. P02: Durable pre-membership browser sessions (survives restart & multi-replica)
CREATE TABLE IF NOT EXISTS browser_pre_membership_session (
  id_digest text PRIMARY KEY CHECK (id_digest ~ '^[a-f0-9]{64}$'),
  issuer text NOT NULL CHECK (length(issuer) BETWEEN 1 AND 512),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 256),
  email text,
  email_verified boolean NOT NULL DEFAULT false,
  csrf_digest text NOT NULL CHECK (csrf_digest ~ '^[a-f0-9]{64}$'),
  encrypted_access_token bytea NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_browser_pre_membership_expires
  ON browser_pre_membership_session (expires_at)
  WHERE revoked_at IS NULL;

-- 2. P02: Workspace onboarding checklist, registration policy & one-time auditable Owner bootstrap lock
CREATE TABLE IF NOT EXISTS workspace_onboarding_checklist (
  workspace_id text PRIMARY KEY REFERENCES workspace(id) ON DELETE CASCADE,
  registration_policy text NOT NULL DEFAULT 'invite_only'
    CHECK (registration_policy IN ('invite_only', 'domain_allowlist')),
  allowed_email_domains jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(allowed_email_domains) = 'array'),
  timezone text NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  default_currency text NOT NULL DEFAULT 'VND',
  profile_completed_at timestamptz,
  org_setup_completed_at timestamptz,
  team_invited_at timestamptz,
  connector_configured_at timestamptz,
  catalog_configured_at timestamptz,
  ai_configured_at timestamptz,
  bootstrap_completed_at timestamptz,
  bootstrap_actor_user_id uuid REFERENCES platform_user(id),
  updated_by uuid REFERENCES platform_user(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. P03: Internal Enterprise Organization Tree (strictly separate from customer crm_organization)
CREATE TABLE IF NOT EXISTS org_unit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  parent_unit_id uuid REFERENCES org_unit(id),
  unit_kind text NOT NULL CHECK (unit_kind IN ('branch', 'department', 'team')),
  code text NOT NULL CHECK (length(code) BETWEEN 1 AND 64),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  branch_id uuid REFERENCES crm_branch(id),
  manager_user_id uuid REFERENCES platform_user(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, code),
  CHECK (parent_unit_id IS NULL OR parent_unit_id <> id)
);
CREATE INDEX IF NOT EXISTS idx_org_unit_workspace_parent
  ON org_unit (workspace_id, parent_unit_id, status);

-- 4. P03: Internal Job Positions / Titles (mapped cleanly within ADR-006 4 base role ceilings)
CREATE TABLE IF NOT EXISTS job_position (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (length(code) BETWEEN 1 AND 64),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  base_role_ceiling text NOT NULL CHECK (base_role_ceiling IN ('admin', 'manager', 'sales', 'viewer')),
  default_bundle_keys jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(default_bundle_keys) = 'array'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, code)
);

-- 5. P03: Internal Employee Profile & Reporting Line
CREATE TABLE IF NOT EXISTS employee_profile (
  workspace_id text NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES platform_user(id),
  employee_code text,
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 160),
  work_email text,
  primary_unit_id uuid REFERENCES org_unit(id),
  position_id uuid REFERENCES job_position(id),
  reports_to_user_id uuid REFERENCES platform_user(id),
  employment_status text NOT NULL DEFAULT 'active'
    CHECK (employment_status IN ('active', 'on_leave', 'suspended', 'offboarding', 'offboarded')),
  working_hours_json jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(working_hours_json) = 'object'),
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id),
  CHECK (reports_to_user_id IS NULL OR reports_to_user_id <> user_id)
);
CREATE INDEX IF NOT EXISTS idx_employee_profile_unit_status
  ON employee_profile (workspace_id, primary_unit_id, employment_status);

-- 6. P03: Employee Leave / OOO / Shift Availability Windows
CREATE TABLE IF NOT EXISTS employee_availability_window (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES platform_user(id),
  kind text NOT NULL CHECK (kind IN ('leave', 'ooo', 'shift_override')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  fallback_delegate_user_id uuid REFERENCES platform_user(id),
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_employee_availability_active
  ON employee_availability_window (workspace_id, user_id, starts_at, ends_at)
  WHERE status = 'active';

-- 7. P03/P04: Append-only audit trail for workspace_resource_assignment (I-05)
CREATE TABLE IF NOT EXISTS workspace_resource_assignment_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  resource_kind text NOT NULL CHECK (resource_kind IN ('page', 'branch', 'team', 'ad_account')),
  resource_id text NOT NULL,
  scope_role text NOT NULL CHECK (scope_role IN ('operator', 'lead_owner', 'supervisor')),
  action text NOT NULL CHECK (action IN ('grant', 'revoke')),
  actor_user_id text NOT NULL,
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_resource_assignment_audit_ws
  ON workspace_resource_assignment_audit (workspace_id, user_id, created_at DESC);

-- 8. P04: Functional Permission Bundles (strictly narrows within ADR-006 base role ceiling)
CREATE TABLE IF NOT EXISTS user_permission_bundle (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES platform_user(id),
  bundle_key text NOT NULL CHECK (length(bundle_key) BETWEEN 1 AND 64),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  granted_by text NOT NULL,
  reason text NOT NULL DEFAULT '',
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_by text,
  revoked_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_user_permission_bundle_active
  ON user_permission_bundle (workspace_id, user_id, bundle_key)
  WHERE status = 'active';

-- 9. P04: Time-bounded, audited Authority Delegation (never exceeds ADR-006 ceiling)
CREATE TABLE IF NOT EXISTS authority_delegation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  delegator_user_id uuid NOT NULL REFERENCES platform_user(id),
  delegate_user_id uuid NOT NULL REFERENCES platform_user(id),
  bundle_keys jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(bundle_keys) = 'array'),
  unit_scope_id uuid REFERENCES org_unit(id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'expired')),
  revoked_by text,
  revoked_at timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (delegator_user_id <> delegate_user_id)
);
CREATE INDEX IF NOT EXISTS idx_authority_delegation_active
  ON authority_delegation (workspace_id, delegate_user_id, starts_at, ends_at)
  WHERE status = 'active';

-- 10. P04: Configurable Tiered Approval Policies + Approval Expiry
CREATE TABLE IF NOT EXISTS approval_policy_rule (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  approval_kind text NOT NULL CHECK (approval_kind IN (
    'discount_exception', 'identity_merge_split', 'outcome_correction',
    'lead_reclaim_transfer', 'workflow_step', 'agent_proposal'
  )),
  max_discount_pct numeric(5,2),
  max_amount_minor bigint,
  currency text NOT NULL DEFAULT 'VND',
  required_bundle_keys jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(required_bundle_keys) = 'array'),
  require_admin_ceiling boolean NOT NULL DEFAULT false,
  require_sod boolean NOT NULL DEFAULT true CHECK (require_sod = true),
  sla_minutes integer NOT NULL DEFAULT 240 CHECK (sla_minutes BETWEEN 5 AND 43200),
  active boolean NOT NULL DEFAULT true,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, approval_kind, currency)
);

ALTER TABLE business_approval_request
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

-- 11. P05: Responsibility RACI Templates & Append-Only SLA Escalation Events
CREATE TABLE IF NOT EXISTS responsibility_raci_template (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  process_key text NOT NULL CHECK (length(process_key) BETWEEN 1 AND 64),
  stage_key text NOT NULL CHECK (length(stage_key) BETWEEN 1 AND 64),
  responsible_bundle text NOT NULL CHECK (length(responsible_bundle) BETWEEN 1 AND 64),
  accountable_bundle text NOT NULL CHECK (length(accountable_bundle) BETWEEN 1 AND 64),
  consulted_bundles jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(consulted_bundles) = 'array'),
  informed_bundles jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(informed_bundles) = 'array'),
  ai_agent_id text,
  sla_minutes integer NOT NULL DEFAULT 120 CHECK (sla_minutes BETWEEN 5 AND 43200),
  escalation_chain_json jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(escalation_chain_json) = 'array'),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, process_key, stage_key)
);

CREATE TABLE IF NOT EXISTS sla_escalation_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  source_kind text NOT NULL CHECK (source_kind IN ('attention_obligation', 'pilot_work_item', 'service_case', 'business_approval', 'agent_proposal')),
  source_id text NOT NULL,
  escalation_level integer NOT NULL CHECK (escalation_level BETWEEN 1 AND 4),
  escalated_to_user_id uuid REFERENCES platform_user(id),
  escalated_to_unit_id uuid REFERENCES org_unit(id),
  reason text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sla_escalation_ws
  ON sla_escalation_event (workspace_id, source_kind, source_id, created_at DESC);

-- Fix migration 027 vs 101 mismatch: allow proposed -> accepted | declined | expired | stale
ALTER TABLE distribution_proposal DROP CONSTRAINT IF EXISTS distribution_proposal_status_resolution_check;
ALTER TABLE distribution_proposal ADD CONSTRAINT distribution_proposal_status_resolution_check CHECK (
  (status = 'proposed' AND resolved_at IS NULL)
  OR (status IN ('accepted', 'declined', 'expired', 'stale') AND resolved_at IS NOT NULL)
);

CREATE OR REPLACE FUNCTION distribution_proposal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% on distribution_proposal is forbidden (I-05)', TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.proposal_id <> OLD.proposal_id
       OR NEW.workspace_id <> OLD.workspace_id
       OR NEW.idempotency_key <> OLD.idempotency_key
       OR NEW.request_digest <> OLD.request_digest
       OR NEW.lead_id <> OLD.lead_id
       OR NEW.proposed_recipient_user_id <> OLD.proposed_recipient_user_id
       OR NEW.proposed_by_actor_id <> OLD.proposed_by_actor_id
       OR NEW.policy_id <> OLD.policy_id
       OR NEW.policy_revision <> OLD.policy_revision
       OR NEW.bucket_key <> OLD.bucket_key
       OR NEW.day_key <> OLD.day_key
       OR NEW.fairness_disclosure <> OLD.fairness_disclosure
       OR NEW.created_at <> OLD.created_at
       OR NEW.expires_at <> OLD.expires_at THEN
      RAISE EXCEPTION 'distribution_proposal immutable columns cannot be modified (I-05)'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (OLD.status = 'proposed' AND NEW.status IN ('accepted', 'declined', 'expired', 'stale')) THEN
      RAISE EXCEPTION 'distribution_proposal only allows proposed -> accepted|declined|expired|stale transitions (% -> %)', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 12. P08/P09: Persistent AI Runtime Policy, Agent Accountability & Automation Dead-Letter Queue
CREATE TABLE IF NOT EXISTS ai_workspace_runtime_policy (
  workspace_id text PRIMARY KEY REFERENCES workspace(id) ON DELETE CASCADE,
  emergency_disabled boolean NOT NULL DEFAULT false,
  emergency_reason text,
  custom_routes_json jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(custom_routes_json) = 'object'),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE agent_schedule_state
  ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES platform_user(id),
  ADD COLUMN IF NOT EXISTS allowed_tool_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS scope_filter_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS daily_budget_micro_usd bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_runs_per_day integer NOT NULL DEFAULT 50;

CREATE TABLE IF NOT EXISTS automation_dead_letter (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  rule_key text NOT NULL,
  run_id text,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_code text NOT NULL,
  error_message text NOT NULL,
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  max_retries integer NOT NULL DEFAULT 3 CHECK (max_retries BETWEEN 0 AND 10),
  next_retry_at timestamptz,
  status text NOT NULL DEFAULT 'pending_retry'
    CHECK (status IN ('pending_retry', 'dead_letter', 'replayed', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_automation_dead_letter_ws
  ON automation_dead_letter (workspace_id, status, created_at DESC);
