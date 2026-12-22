-- Rollback Migration 105: Connected Data Quality & Qualification Continuity

DROP INDEX IF EXISTS uq_qual_candidate_active_source;

ALTER TABLE commercial_qualification_candidate
  DROP COLUMN IF EXISTS extracted_fields,
  DROP COLUMN IF EXISTS source_observed_at,
  DROP COLUMN IF EXISTS source_page_id,
  DROP COLUMN IF EXISTS source_connection_id,
  DROP COLUMN IF EXISTS proposal_id,
  DROP COLUMN IF EXISTS confidence;

ALTER TABLE integration_sync_job
  DROP COLUMN IF EXISTS date_coverage_json,
  DROP COLUMN IF EXISTS truncation_reason,
  DROP COLUMN IF EXISTS continuation_cursor;

ALTER TABLE agent_action_proposal
  DROP CONSTRAINT IF EXISTS agent_action_proposal_proposal_kind_check;

ALTER TABLE agent_action_proposal
  ADD CONSTRAINT agent_action_proposal_proposal_kind_check
  CHECK (proposal_kind IN (
    'follow_up_work_item',
    'kb_review_reminder',
    'quote_follow_up',
    'handoff_review'
  ));

ALTER TABLE agent_action_proposal
  DROP CONSTRAINT IF EXISTS agent_action_proposal_target_entity_type_check;

ALTER TABLE agent_action_proposal
  ADD CONSTRAINT agent_action_proposal_target_entity_type_check
  CHECK (target_entity_type IN (
    'lead',
    'customer',
    'knowledge_document',
    'workspace'
  ));
