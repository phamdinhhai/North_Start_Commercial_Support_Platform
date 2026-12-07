-- 042_integration_sync_jobs — durable server-authoritative synchronization jobs,
-- idempotent request deduplication, worker lease fencing, and crash recovery (§6 / §7).

CREATE TABLE integration_sync_job (
  id                  UUID PRIMARY KEY,
  workspace_id        TEXT NOT NULL,
  connection_id       UUID NOT NULL,
  provider            TEXT NOT NULL CHECK (
    length(provider) BETWEEN 1 AND 64 AND provider !~ '[[:cntrl:]]'
  ),
  connector_id        TEXT CHECK (
    connector_id IS NULL OR (length(connector_id) BETWEEN 1 AND 128 AND connector_id !~ '[[:cntrl:]]')
  ),
  mode                TEXT NOT NULL CHECK (mode IN ('initial', 'manual', 'scheduled')),
  execution_mode      TEXT NOT NULL CHECK (execution_mode IN ('synthetic', 'live')),
  idempotency_key     TEXT CHECK (
    idempotency_key IS NULL OR (length(idempotency_key) BETWEEN 1 AND 128 AND idempotency_key !~ '[[:cntrl:]]')
  ),
  request_fingerprint TEXT NOT NULL CHECK (
    length(request_fingerprint) BETWEEN 1 AND 128 AND request_fingerprint !~ '[[:cntrl:]]'
  ),
  state               TEXT NOT NULL CHECK (
    state IN (
      'REQUESTED',
      'QUEUED',
      'RUNNING',
      'PARTIAL',
      'COMPLETED',
      'FAILED',
      'RETRY_SCHEDULED',
      'REAUTHORIZATION_REQUIRED',
      'PAUSED'
    )
  ),
  attempt_count       INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  lease_owner         TEXT CHECK (
    lease_owner IS NULL OR (length(lease_owner) BETWEEN 1 AND 128 AND lease_owner !~ '[[:cntrl:]]')
  ),
  lease_token         UUID,
  lease_until         TIMESTAMPTZ,
  credential_version  INTEGER CHECK (credential_version IS NULL OR credential_version > 0),
  pages_processed     INTEGER NOT NULL DEFAULT 0 CHECK (pages_processed >= 0),
  records_acquired    INTEGER CHECK (records_acquired IS NULL OR records_acquired >= 0),
  records_persisted   INTEGER CHECK (records_persisted IS NULL OR records_persisted >= 0),
  newly_admitted      INTEGER CHECK (newly_admitted IS NULL OR newly_admitted >= 0),
  duplicates          INTEGER CHECK (duplicates IS NULL OR duplicates >= 0),
  failed_records      INTEGER NOT NULL DEFAULT 0 CHECK (failed_records >= 0),
  completeness        TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (
    completeness IN ('UNKNOWN', 'PARTIAL', 'COMPLETE')
  ),
  error_code          TEXT CHECK (
    error_code IS NULL OR (length(error_code) BETWEEN 1 AND 128 AND error_code !~ '[[:cntrl:]]')
  ),
  next_action         TEXT NOT NULL CHECK (length(next_action) BETWEEN 1 AND 1024),
  requested_by        TEXT NOT NULL CHECK (
    length(requested_by) BETWEEN 1 AND 128 AND requested_by !~ '[[:cntrl:]]'
  ),
  requested_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at          TIMESTAMPTZ,
  finished_at         TIMESTAMPTZ,
  next_retry_at       TIMESTAMPTZ,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES source_connection(workspace_id, id),
  CONSTRAINT integration_sync_job_lease_consistency CHECK (
    (lease_owner IS NULL AND lease_token IS NULL AND lease_until IS NULL)
    OR (lease_owner IS NOT NULL AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
  )
);

CREATE UNIQUE INDEX idx_integration_sync_job_idempotency
  ON integration_sync_job (workspace_id, connection_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX idx_integration_sync_job_connection_history
  ON integration_sync_job (workspace_id, connection_id, requested_at DESC);

CREATE INDEX idx_integration_sync_job_lease_recovery
  ON integration_sync_job (state, lease_until);
