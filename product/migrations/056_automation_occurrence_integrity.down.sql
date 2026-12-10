-- 056_automation_occurrence_integrity (rollback)

DROP INDEX IF EXISTS idx_audit_record_wf_action_occurrence;
DROP INDEX IF EXISTS idx_pilot_work_item_active_occurrence;

ALTER TABLE pilot_work_item
  DROP COLUMN IF EXISTS automation_occurrence_key;
