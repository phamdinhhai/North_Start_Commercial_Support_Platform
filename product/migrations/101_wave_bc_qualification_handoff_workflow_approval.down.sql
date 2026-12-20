-- 101_wave_bc_qualification_handoff_workflow_approval.down.sql
DROP TABLE IF EXISTS crm_workspace_config_draft;
DROP INDEX IF EXISTS idx_operational_exception_ws_dedup_open;
DROP TABLE IF EXISTS operational_exception;
DROP INDEX IF EXISTS idx_biz_approval_ws_idemp;
DROP TABLE IF EXISTS business_approval_request;
DROP TABLE IF EXISTS workflow_step_execution;
DROP TABLE IF EXISTS workflow_instance;
DROP TABLE IF EXISTS workflow_template_version;
ALTER TABLE attention_obligation
  DROP COLUMN IF EXISTS paused_working_seconds,
  DROP COLUMN IF EXISTS pause_reason,
  DROP COLUMN IF EXISTS paused_at,
  DROP COLUMN IF EXISTS obligation_kind;
DROP INDEX IF EXISTS idx_work_item_ws_unified_dedup_open;
ALTER TABLE pilot_work_item
  DROP COLUMN IF EXISTS unified_dedup_key,
  DROP COLUMN IF EXISTS typed_outcome_code;
ALTER TABLE pilot_contact_attempt
  DROP COLUMN IF EXISTS scheduled_at,
  DROP COLUMN IF EXISTS handoff_from_channel,
  DROP COLUMN IF EXISTS evidence_class,
  DROP COLUMN IF EXISTS deal_id,
  DROP COLUMN IF EXISTS customer_id;
ALTER TABLE pilot_contact_attempt DROP CONSTRAINT IF EXISTS pilot_contact_attempt_channel_check;
ALTER TABLE pilot_contact_attempt
  ADD CONSTRAINT pilot_contact_attempt_channel_check
  CHECK (channel IN ('phone', 'message', 'email', 'other'));
DROP TABLE IF EXISTS lead_nurture_enrollment;
DROP TABLE IF EXISTS lead_reclaim_state;
DROP TABLE IF EXISTS lead_assignment_history;
ALTER TABLE distribution_proposal DROP CONSTRAINT IF EXISTS distribution_proposal_status_check;
ALTER TABLE distribution_proposal
  ADD CONSTRAINT distribution_proposal_status_check
  CHECK (status IN ('proposed', 'expired', 'stale'));
DROP TABLE IF EXISTS handoff_lifecycle_event;
DROP TABLE IF EXISTS commercial_qualification_candidate;
