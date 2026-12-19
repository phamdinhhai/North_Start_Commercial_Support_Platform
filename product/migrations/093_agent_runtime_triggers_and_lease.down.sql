DROP TABLE IF EXISTS agent_schedule_state;
DROP INDEX IF EXISTS idx_agent_run_ws_idem;
ALTER TABLE agent_run
  DROP COLUMN IF EXISTS lease_expires_at,
  DROP COLUMN IF EXISTS lease_owner,
  DROP COLUMN IF EXISTS idempotency_key;
