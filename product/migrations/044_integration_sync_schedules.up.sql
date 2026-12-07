-- 044_integration_sync_schedules — durable recurring synchronization schedules,
-- exponential failure backoff, and automatic pause on reauthorization required (§8).

CREATE TABLE integration_sync_schedule (
  workspace_id         TEXT NOT NULL,
  connection_id        UUID NOT NULL,
  connector_id         TEXT NOT NULL CHECK (
    length(connector_id) BETWEEN 1 AND 128 AND connector_id !~ '[[:cntrl:]]'
  ),
  interval_seconds     INTEGER NOT NULL CHECK (interval_seconds BETWEEN 60 AND 86400),
  enabled              BOOLEAN NOT NULL DEFAULT true,
  paused               BOOLEAN NOT NULL DEFAULT false,
  pause_reason         TEXT CHECK (
    pause_reason IS NULL OR (length(pause_reason) BETWEEN 1 AND 256 AND pause_reason !~ '[[:cntrl:]]')
  ),
  next_run_at          TIMESTAMPTZ NOT NULL,
  last_run_at          TIMESTAMPTZ,
  last_job_id          UUID,
  consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  max_backoff_seconds  INTEGER NOT NULL DEFAULT 3600 CHECK (max_backoff_seconds BETWEEN 60 AND 86400),
  managed_actor_id     TEXT NOT NULL CHECK (
    length(managed_actor_id) BETWEEN 1 AND 128 AND managed_actor_id !~ '[[:cntrl:]]'
  ),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, connection_id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES source_connection(workspace_id, id)
);

CREATE INDEX idx_integration_sync_schedule_due
  ON integration_sync_schedule (enabled, paused, next_run_at);
