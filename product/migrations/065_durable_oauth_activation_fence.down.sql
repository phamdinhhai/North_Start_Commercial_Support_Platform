ALTER TABLE oauth_exchanged_grant
  DROP COLUMN IF EXISTS persisted_resource_id,
  DROP COLUMN IF EXISTS persisted_credential_version,
  DROP COLUMN IF EXISTS persisted_connection_id,
  DROP COLUMN IF EXISTS activation_phase,
  DROP COLUMN IF EXISTS claim_generation;
