-- 039_browser_sessions — durable OIDC browser sessions and PKCE login transactions.
-- Tokens and PKCE verifiers are stored exclusively as AES-256-GCM ciphertext;
-- encryption keys are supplied outside PostgreSQL via BROWSER_SESSION_ENCRYPTION_KEY.

CREATE TABLE browser_session (
  id_digest              TEXT PRIMARY KEY,
  workspace_id           TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  csrf_digest            TEXT NOT NULL,
  encrypted_access_token BYTEA NOT NULL,
  expires_at             TIMESTAMPTZ NOT NULL,
  revoked_at             TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT browser_session_id_digest_check CHECK (id_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT browser_session_csrf_digest_check CHECK (csrf_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT browser_session_ciphertext_check CHECK (octet_length(encrypted_access_token) BETWEEN 29 AND 16384),
  CONSTRAINT browser_session_expiry_check CHECK (expires_at > created_at)
);

CREATE INDEX idx_browser_session_workspace_active
  ON browser_session (workspace_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE INDEX idx_browser_session_expires
  ON browser_session (expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE browser_login_transaction (
  state_digest        TEXT PRIMARY KEY,
  binding_digest      TEXT NOT NULL,
  verifier_ciphertext BYTEA NOT NULL,
  nonce               TEXT NOT NULL,
  workspace_id        TEXT,
  return_to           TEXT,
  expires_at          TIMESTAMPTZ NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT browser_login_tx_state_digest_check CHECK (state_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT browser_login_tx_binding_digest_check CHECK (binding_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT browser_login_tx_verifier_check CHECK (octet_length(verifier_ciphertext) BETWEEN 29 AND 4096),
  CONSTRAINT browser_login_tx_nonce_check CHECK (length(nonce) BETWEEN 1 AND 128 AND nonce !~ '[[:cntrl:]]'),
  CONSTRAINT browser_login_tx_workspace_check CHECK (
    workspace_id IS NULL OR workspace_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
  ),
  CONSTRAINT browser_login_tx_return_to_check CHECK (
    return_to IS NULL OR (length(return_to) BETWEEN 1 AND 512 AND return_to !~ '[[:cntrl:]]')
  )
);

CREATE INDEX idx_browser_login_tx_expires ON browser_login_transaction (expires_at);
