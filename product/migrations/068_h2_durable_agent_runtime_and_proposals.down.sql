DROP TABLE IF EXISTS agent_action_proposal;
DROP TRIGGER IF EXISTS no_truncate_agent_step ON agent_step;
DROP TRIGGER IF EXISTS immutable_agent_step ON agent_step;
DROP TABLE IF EXISTS agent_step;
DROP TABLE IF EXISTS agent_run;
