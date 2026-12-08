-- Rollback 048_workflow_automation_and_copilot

DROP TRIGGER IF EXISTS guard_workflow_automation_finding_truncate ON workflow_automation_finding;
DROP TRIGGER IF EXISTS guard_workflow_automation_finding_row ON workflow_automation_finding;
DROP TRIGGER IF EXISTS guard_workflow_automation_run_truncate ON workflow_automation_run;
DROP TRIGGER IF EXISTS guard_workflow_automation_run_row ON workflow_automation_run;

DROP TABLE IF EXISTS workflow_automation_finding;
DROP TABLE IF EXISTS workflow_automation_run;
DROP TABLE IF EXISTS workflow_automation_rule;
DROP TABLE IF EXISTS workflow_automation_workspace_state;

DROP FUNCTION IF EXISTS workflow_automation_append_only_guard();
