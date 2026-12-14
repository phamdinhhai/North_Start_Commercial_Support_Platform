-- 065_durable_oauth_activation_fence — GR02-D-01 (D3/D4 crash-safe durable OAuth & MCP activation).
-- Extends oauth_exchanged_grant with fencing generation and durable side-effect checkpoints
-- so a process crash between connection/credential persistence and grant finalization can
-- deterministically recover without duplicate connections or unsafe cross-worker rollbacks.
ALTER TABLE oauth_exchanged_grant
  ADD COLUMN claim_generation INTEGER NOT NULL DEFAULT 0 CHECK (claim_generation >= 0),
  ADD COLUMN activation_phase TEXT NOT NULL DEFAULT 'none'
    CHECK (activation_phase IN ('none', 'claimed', 'persisted', 'completed', 'cancelled', 'expired')),
  ADD COLUMN persisted_connection_id TEXT NULL,
  ADD COLUMN persisted_credential_version INTEGER NULL CHECK (persisted_credential_version IS NULL OR persisted_credential_version > 0),
  ADD COLUMN persisted_resource_id TEXT NULL;

UPDATE oauth_exchanged_grant
   SET activation_phase = CASE status
     WHEN 'claimed' THEN 'claimed'
     WHEN 'completed' THEN 'completed'
     WHEN 'cancelled' THEN 'cancelled'
     WHEN 'expired' THEN 'expired'
     ELSE 'none'
   END
 WHERE activation_phase = 'none' AND status <> 'pending';
