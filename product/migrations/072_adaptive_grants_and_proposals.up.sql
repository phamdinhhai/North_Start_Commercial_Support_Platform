-- Migration 072: Fail-closed Adaptive Acquisition Grants, Kill-Switch & Durable Repair Proposals (AG-04, AG-06)

CREATE TABLE IF NOT EXISTS adaptive_acquisition_grant (
  grant_id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  account_or_resource TEXT NOT NULL,
  grant_kind TEXT NOT NULL CHECK (grant_kind IN ('bounded_live_qualification','operational_read')),
  allowed_operations TEXT[] NOT NULL DEFAULT ARRAY['read']::TEXT[],
  allowed_data_categories TEXT[] NOT NULL DEFAULT ARRAY['metadata']::TEXT[],
  date_window_start TEXT NOT NULL,
  date_window_end TEXT NOT NULL,
  max_requests INT NOT NULL CHECK (max_requests > 0),
  requests_used INT NOT NULL DEFAULT 0 CHECK (requests_used >= 0 AND requests_used <= max_requests),
  max_bytes BIGINT NOT NULL CHECK (max_bytes > 0),
  bytes_used BIGINT NOT NULL DEFAULT 0 CHECK (bytes_used >= 0 AND bytes_used <= max_bytes),
  starts_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired','exhausted')),
  approved_by TEXT NOT NULL,
  approved_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoke_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_adaptive_grant_ws_provider
  ON adaptive_acquisition_grant (workspace_id, provider, account_or_resource, status);

CREATE TABLE IF NOT EXISTS adaptive_kill_switch (
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  killed BOOLEAN NOT NULL DEFAULT FALSE,
  reason TEXT,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, provider)
);

CREATE TABLE IF NOT EXISTS adaptive_repair_proposal (
  proposal_id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  route_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  object_type TEXT NOT NULL,
  requested_scope JSONB NOT NULL DEFAULT '{}'::jsonb,
  evidence_summary TEXT NOT NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('low','medium','high')),
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected','dispatched','completed','failed')),
  proposed_by TEXT NOT NULL,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  dispatched_job_id UUID REFERENCES adaptive_acquisition_job(job_id) ON DELETE SET NULL,
  reconciliation_summary JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_adaptive_proposal_ws_created
  ON adaptive_repair_proposal (workspace_id, created_at DESC);

-- AG-02: Allow non-quarantined source_receipt rows to be retained WITHOUT fabricating a commercial Lead!
ALTER TABLE source_receipt DROP CONSTRAINT IF EXISTS source_receipt_check;
ALTER TABLE source_receipt DROP CONSTRAINT IF EXISTS source_receipt_disposition_check;
ALTER TABLE source_receipt ADD CONSTRAINT source_receipt_disposition_check CHECK (
  disposition IN ('stored','object_aligned','distinct_event','conversation_only','unknown')
);
ALTER TABLE source_receipt ADD CONSTRAINT source_receipt_check CHECK (
  (quarantine_reason IS NULL AND envelope_id IS NOT NULL) OR
  (quarantine_reason IS NOT NULL AND lead_id IS NULL AND envelope_id IS NULL)
);
