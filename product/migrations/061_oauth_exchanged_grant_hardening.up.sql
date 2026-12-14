-- Additive hardening for migration 060 (oauth_exchanged_grant):
-- 1. Set explicit DEFAULT 'pending' on status so inserts remain safe.
-- 2. Allow ciphertext NULL so cancel() and finalize() can scrub token custody payloads.
-- 3. Enforce workspace_id referential integrity against workspace(id).
ALTER TABLE oauth_exchanged_grant
  ALTER COLUMN status SET DEFAULT 'pending',
  ALTER COLUMN ciphertext DROP NOT NULL;

ALTER TABLE oauth_exchanged_grant
  ADD CONSTRAINT fk_oauth_exchanged_grant_workspace
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT;
