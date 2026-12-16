CREATE TABLE workspace_integration_app_config (
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  provider_family TEXT NOT NULL CHECK (provider_family IN ('meta', 'google-ads', 'tiktok', 'zalo-oa')),
  key_id TEXT NOT NULL,
  ciphertext BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, provider_family)
);

CREATE TABLE oauth_mcp_pending_state (
  state_hash TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  actor_user_id TEXT NOT NULL,
  connector_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  ciphertext BYTEA,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  CHECK ((consumed_at IS NULL) = (ciphertext IS NOT NULL))
);
CREATE INDEX idx_oauth_mcp_pending_state_expiry ON oauth_mcp_pending_state(expires_at);
CREATE INDEX idx_oauth_mcp_pending_state_scope ON oauth_mcp_pending_state(workspace_id, actor_user_id);
