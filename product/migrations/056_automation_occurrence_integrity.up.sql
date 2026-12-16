-- 056_automation_occurrence_integrity — CONTROLLED-PILOT-03 §4:
-- Typed business occurrence identity on `pilot_work_item` + unbounded occurrence lookup on `audit_record`.
--
-- Guardrails:
-- - Additive nullable column preserves backward compatibility with manual & legacy WorkItems.
-- - Partial unique index enforces at most ONE active (`open`, `proposed`, `accepted`) automation
--   WorkItem per `(workspace_id, automation_occurrence_key)` at the database boundary (race-safe),
--   while allowing legitimate recurrence after completion/cancellation.
-- - Expression index on `audit_record` enables fast occurrence lookup without 50-row caps and
--   without touching append-only immutability triggers (I-05).

ALTER TABLE pilot_work_item
  ADD COLUMN automation_occurrence_key TEXT NULL
    CHECK (
      automation_occurrence_key IS NULL
      OR (length(automation_occurrence_key) BETWEEN 1 AND 512 AND automation_occurrence_key !~ '[[:cntrl:]]')
    );

CREATE UNIQUE INDEX idx_pilot_work_item_active_occurrence
  ON pilot_work_item (workspace_id, automation_occurrence_key)
  WHERE status IN ('open', 'proposed', 'accepted')
    AND automation_occurrence_key IS NOT NULL;

CREATE INDEX idx_audit_record_wf_action_occurrence
  ON audit_record (
    workspace_id,
    COALESCE(
      new_value->>'occurrenceKey',
      'occ:' || workspace_id || ':' || COALESCE(new_value->>'ruleKey', '') || ':'
        || COALESCE(new_value->>'targetEntityType', '') || ':'
        || COALESCE(new_value->>'targetEntityId', '')
    ),
    timestamp ASC,
    id ASC
  )
  WHERE entity_type = 'workflow-automation-action'
    AND event_type = 'workflow_automation_action_created';
