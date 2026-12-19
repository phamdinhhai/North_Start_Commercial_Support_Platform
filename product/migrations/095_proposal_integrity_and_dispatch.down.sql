DROP INDEX IF EXISTS idx_agent_proposal_ws_dispatch_idem;
ALTER TABLE agent_action_proposal
  DROP COLUMN IF EXISTS dispatched_receipt_json,
  DROP COLUMN IF EXISTS dispatch_idempotency_key,
  DROP COLUMN IF EXISTS expires_at,
  DROP COLUMN IF EXISTS approved_payload_sha256,
  DROP COLUMN IF EXISTS payload_sha256;
