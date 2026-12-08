-- 048_workflow_automation_and_copilot — Bounded Internal Workflow Automation (NCB-WF-01).
--
-- Guardrails:
-- - Strictly bounded 5 internal rules via CHECK constraint; zero arbitrary DSL/scripts (NCB-REJ-03).
-- - Advisory-only findings: never mutates Lead, Customer, Handoff, Outcome, or sends external messages (I-03).
-- - `workflow_automation_run` and `workflow_automation_finding` are strictly append-only (I-05):
--   UPDATE, DELETE, and TRUNCATE are forbidden by database triggers.
-- - Workspace isolation on every table and foreign key (I-09).

CREATE TABLE workflow_automation_workspace_state (
  workspace_id       TEXT PRIMARY KEY REFERENCES workspace(id) ON DELETE CASCADE,
  kill_switch_active BOOLEAN NOT NULL DEFAULT false,
  updated_by         TEXT NOT NULL CHECK (
    length(updated_by) BETWEEN 1 AND 256 AND updated_by !~ '[[:cntrl:]]'
  ),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE workflow_automation_rule (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  rule_key          TEXT NOT NULL CHECK (
    rule_key IN (
      'UNASSIGNED_LEAD_ALERT',
      'UNACCEPTED_HANDOFF_REMINDER',
      'OVERDUE_WORKITEM_ESCALATION',
      'ATTENTION_SLA_BREACH_ESCALATION',
      'SYNC_SCHEDULE_DEGRADED_ALERT'
    )
  ),
  display_name      TEXT NOT NULL CHECK (
    length(display_name) BETWEEN 1 AND 160 AND display_name !~ '[[:cntrl:]]'
  ),
  enabled           BOOLEAN NOT NULL DEFAULT true,
  threshold_minutes INTEGER NOT NULL CHECK (threshold_minutes BETWEEN 1 AND 43200),
  severity          TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  updated_by        TEXT NOT NULL CHECK (
    length(updated_by) BETWEEN 1 AND 256 AND updated_by !~ '[[:cntrl:]]'
  ),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, rule_key)
);

CREATE TABLE workflow_automation_run (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  triggered_by       TEXT NOT NULL CHECK (
    length(triggered_by) BETWEEN 1 AND 256 AND triggered_by !~ '[[:cntrl:]]'
  ),
  dry_run            BOOLEAN NOT NULL DEFAULT false,
  kill_switch_active BOOLEAN NOT NULL DEFAULT false,
  evaluated_rules    INTEGER NOT NULL CHECK (evaluated_rules BETWEEN 0 AND 5),
  findings_count     INTEGER NOT NULL CHECK (findings_count >= 0),
  started_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);

CREATE INDEX idx_workflow_automation_run_workspace_started
  ON workflow_automation_run (workspace_id, started_at DESC, id DESC);

CREATE TABLE workflow_automation_finding (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id             UUID NOT NULL,
  workspace_id       TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  rule_key           TEXT NOT NULL CHECK (
    rule_key IN (
      'UNASSIGNED_LEAD_ALERT',
      'UNACCEPTED_HANDOFF_REMINDER',
      'OVERDUE_WORKITEM_ESCALATION',
      'ATTENTION_SLA_BREACH_ESCALATION',
      'SYNC_SCHEDULE_DEGRADED_ALERT'
    )
  ),
  target_entity_type TEXT NOT NULL CHECK (
    target_entity_type IN (
      'lead',
      'handoff',
      'work_item',
      'attention_obligation',
      'sync_schedule'
    )
  ),
  target_entity_id   TEXT NOT NULL CHECK (
    length(target_entity_id) BETWEEN 1 AND 256 AND target_entity_id !~ '[[:cntrl:]]'
  ),
  dedup_key          TEXT NOT NULL CHECK (
    length(dedup_key) BETWEEN 1 AND 512 AND dedup_key !~ '[[:cntrl:]]'
  ),
  severity           TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  summary            TEXT NOT NULL CHECK (
    length(summary) BETWEEN 1 AND 500 AND summary !~ '[[:cntrl:]]'
  ),
  recommended_action TEXT NOT NULL CHECK (
    length(recommended_action) BETWEEN 1 AND 500 AND recommended_action !~ '[[:cntrl:]]'
  ),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, run_id) REFERENCES workflow_automation_run(workspace_id, id),
  UNIQUE (run_id, dedup_key)
);

CREATE INDEX idx_workflow_automation_finding_workspace_run
  ON workflow_automation_finding (workspace_id, run_id, created_at ASC, id ASC);

CREATE FUNCTION workflow_automation_append_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is forbidden (I-05 append-only)', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER guard_workflow_automation_run_row
  BEFORE UPDATE OR DELETE ON workflow_automation_run
  FOR EACH ROW EXECUTE FUNCTION workflow_automation_append_only_guard();

CREATE TRIGGER guard_workflow_automation_run_truncate
  BEFORE TRUNCATE ON workflow_automation_run
  FOR EACH STATEMENT EXECUTE FUNCTION workflow_automation_append_only_guard();

CREATE TRIGGER guard_workflow_automation_finding_row
  BEFORE UPDATE OR DELETE ON workflow_automation_finding
  FOR EACH ROW EXECUTE FUNCTION workflow_automation_append_only_guard();

CREATE TRIGGER guard_workflow_automation_finding_truncate
  BEFORE TRUNCATE ON workflow_automation_finding
  FOR EACH STATEMENT EXECUTE FUNCTION workflow_automation_append_only_guard();
