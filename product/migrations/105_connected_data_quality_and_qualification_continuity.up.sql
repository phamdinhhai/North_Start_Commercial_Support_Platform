-- Migration 105: Connected Data Quality Persistence, Sync Cursor/Truncation Continuity
-- & Governed AI Conversation Qualification Proposal Continuity.
-- Strictly additive and non-destructive for live Losa247 operational data.

ALTER TABLE integration_sync_job
  ADD COLUMN IF NOT EXISTS continuation_cursor TEXT,
  ADD COLUMN IF NOT EXISTS truncation_reason TEXT,
  ADD COLUMN IF NOT EXISTS date_coverage_json JSONB;

ALTER TABLE commercial_qualification_candidate
  ADD COLUMN IF NOT EXISTS confidence NUMERIC(4,3),
  ADD COLUMN IF NOT EXISTS proposal_id UUID,
  ADD COLUMN IF NOT EXISTS source_connection_id UUID,
  ADD COLUMN IF NOT EXISTS source_page_id TEXT,
  ADD COLUMN IF NOT EXISTS source_observed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS extracted_fields JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS uq_qual_candidate_active_source
  ON commercial_qualification_candidate (workspace_id, source_kind, source_ref)
  WHERE status IN ('pending_review', 'returned_for_info', 'deferred_revisit');

ALTER TABLE agent_action_proposal
  DROP CONSTRAINT IF EXISTS agent_action_proposal_proposal_kind_check;

ALTER TABLE agent_action_proposal
  ADD CONSTRAINT agent_action_proposal_proposal_kind_check
  CHECK (proposal_kind IN (
    'follow_up_work_item',
    'kb_review_reminder',
    'quote_follow_up',
    'handoff_review',
    'qualification_candidate'
  ));

ALTER TABLE agent_action_proposal
  DROP CONSTRAINT IF EXISTS agent_action_proposal_target_entity_type_check;

ALTER TABLE agent_action_proposal
  ADD CONSTRAINT agent_action_proposal_target_entity_type_check
  CHECK (target_entity_type IN (
    'lead',
    'customer',
    'knowledge_document',
    'workspace',
    'conversation',
    'qualification_candidate'
  ));
