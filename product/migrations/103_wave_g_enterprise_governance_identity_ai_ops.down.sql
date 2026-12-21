-- Rollback Migration 103: Wave G — Enterprise Governance, Identity & AI Ops
DROP TABLE IF EXISTS automation_dead_letter;

ALTER TABLE agent_schedule_state
  DROP COLUMN IF EXISTS max_runs_per_day,
  DROP COLUMN IF EXISTS daily_budget_micro_usd,
  DROP COLUMN IF EXISTS scope_filter_json,
  DROP COLUMN IF EXISTS allowed_tool_ids,
  DROP COLUMN IF EXISTS owner_user_id;

DROP TABLE IF EXISTS ai_workspace_runtime_policy;

-- Restore migration 027 guard definition
ALTER TABLE distribution_proposal DROP CONSTRAINT IF EXISTS distribution_proposal_status_resolution_check;
ALTER TABLE distribution_proposal ADD CONSTRAINT distribution_proposal_status_resolution_check CHECK (
  (status = 'proposed' AND resolved_at IS NULL)
  OR (status IN ('expired', 'stale') AND resolved_at IS NOT NULL)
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
    IF NOT (OLD.status = 'proposed' AND NEW.status IN ('expired', 'stale')) THEN
      RAISE EXCEPTION 'distribution_proposal only allows proposed -> expired|stale transitions (% -> %)', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TABLE IF EXISTS sla_escalation_event;
DROP TABLE IF EXISTS responsibility_raci_template;

ALTER TABLE business_approval_request
  DROP COLUMN IF EXISTS expires_at;

DROP TABLE IF EXISTS approval_policy_rule;
DROP TABLE IF EXISTS authority_delegation;
DROP TABLE IF EXISTS user_permission_bundle;
DROP TABLE IF EXISTS workspace_resource_assignment_audit;
DROP TABLE IF EXISTS employee_availability_window;
DROP TABLE IF EXISTS employee_profile;
DROP TABLE IF EXISTS job_position;
DROP TABLE IF EXISTS org_unit;
DROP TABLE IF EXISTS workspace_onboarding_checklist;
DROP TABLE IF EXISTS browser_pre_membership_session;
