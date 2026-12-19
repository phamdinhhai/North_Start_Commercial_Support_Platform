-- Migration 095: Approval Inbox payload integrity hash, edit-invalidation, expiry & dispatch receipt (W08-06).
ALTER TABLE agent_action_proposal
  ADD COLUMN IF NOT EXISTS payload_sha256 TEXT,
  ADD COLUMN IF NOT EXISTS approved_payload_sha256 TEXT,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dispatch_idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS dispatched_receipt_json JSONB;

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_proposal_ws_dispatch_idem
  ON agent_action_proposal (workspace_id, dispatch_idempotency_key)
  WHERE dispatch_idempotency_key IS NOT NULL;
