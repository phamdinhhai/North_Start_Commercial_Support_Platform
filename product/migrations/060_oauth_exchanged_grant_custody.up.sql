CREATE TABLE oauth_exchanged_grant (
  grant_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  connector_id TEXT NOT NULL,
  grant_kind TEXT NOT NULL CHECK (grant_kind IN ('native-oauth','mcp-oauth')),
  execution_mode TEXT NOT NULL CHECK (execution_mode IN ('synthetic','live')),
  key_id TEXT NOT NULL,
  ciphertext BYTEA NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  status TEXT NOT NULL CHECK (status IN ('pending','claimed','completed','cancelled','expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  token_expires_at TIMESTAMPTZ,
  claim_token TEXT,
  claim_expires_at TIMESTAMPTZ,
  activation_result_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_oauth_exchanged_grant_scope ON oauth_exchanged_grant(workspace_id,actor_user_id,connector_id,status);
CREATE INDEX idx_oauth_exchanged_grant_expiry ON oauth_exchanged_grant(expires_at);
