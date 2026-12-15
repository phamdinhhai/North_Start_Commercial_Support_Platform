-- Down migration for 067_ai_budget_and_automation_action_index
-- Fail-closed if governed AI budget or automation action history is non-empty (I-05).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM ai_model_budget_reservation LIMIT 1) THEN
    RAISE EXCEPTION 'cannot roll back nonempty ai_model_budget_reservation history (I-05)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM workflow_governed_action_state LIMIT 1) THEN
    RAISE EXCEPTION 'cannot roll back nonempty workflow_governed_action_state history (I-05)'
      USING ERRCODE = 'restrict_violation';
  END IF;
END;
$$;

DROP INDEX IF EXISTS idx_knowledge_document_retrieval_scope;
ALTER TABLE knowledge_revision ALTER COLUMN approval_status SET DEFAULT 'approved';
ALTER TABLE knowledge_document ALTER COLUMN approval_status SET DEFAULT 'approved';

DROP TRIGGER IF EXISTS guard_wf_governed_action_state_truncate ON workflow_governed_action_state;
DROP TRIGGER IF EXISTS guard_wf_governed_action_state_row ON workflow_governed_action_state;
DROP FUNCTION IF EXISTS wf_governed_action_state_truncate_guard();
DROP FUNCTION IF EXISTS wf_governed_action_state_guard();
DROP TABLE IF EXISTS workflow_governed_action_state;

DROP TRIGGER IF EXISTS guard_ai_budget_reservation_truncate ON ai_model_budget_reservation;
DROP TRIGGER IF EXISTS guard_ai_budget_reservation_row ON ai_model_budget_reservation;
DROP FUNCTION IF EXISTS ai_budget_reservation_truncate_guard();
DROP FUNCTION IF EXISTS ai_budget_reservation_guard();
DROP TABLE IF EXISTS ai_model_budget_reservation;
