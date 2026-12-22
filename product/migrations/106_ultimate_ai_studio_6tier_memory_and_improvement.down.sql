-- Reversible rollback for Migration 106.
DROP TABLE IF EXISTS ai_improvement_proposal;
DROP TABLE IF EXISTS ai_custom_skill_definition;
DROP TABLE IF EXISTS ai_custom_agent_profile;

DELETE FROM ai_memory_entry WHERE tier IN ('conversational', 'user_org');

ALTER TABLE ai_memory_entry
  DROP CONSTRAINT IF EXISTS ai_memory_entry_tier_check;

ALTER TABLE ai_memory_entry
  ADD CONSTRAINT ai_memory_entry_tier_check
  CHECK (tier IN ('working', 'episodic', 'semantic', 'procedural'));

DELETE FROM agent_action_proposal
 WHERE proposal_kind IN ('service_retention_action', 'revenue_reconciliation_review', 'executive_action_plan', 'proactive_anomaly_alert');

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
