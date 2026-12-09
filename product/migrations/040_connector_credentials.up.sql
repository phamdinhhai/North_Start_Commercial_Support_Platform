-- 040_connector_credentials — durable AES-256-GCM custody for multi-strategy connector credentials (UIF-C01 / UIF-C02).
-- Encryption keys are supplied strictly outside PostgreSQL via PANCAKE_TOKEN_CUSTODY_KEY / CREDENTIAL_CUSTODY_KEY.
-- Raw secrets are stored exclusively as AES-256-GCM ciphertext (12-byte nonce + 16-byte auth tag + ciphertext)
-- bound via AAD to workspace, connection, connector, strategy, resource, and credential version.

CREATE TABLE connector_credential (
  workspace_id            TEXT NOT NULL,
  connection_id           UUID NOT NULL,
  connector_id            TEXT NOT NULL,
  auth_strategy           TEXT NOT NULL CHECK (
    auth_strategy IN (
      'page-access-token',
      'api-key',
      'system-user-token',
      'private-app-token',
      'oauth2-bundle',
      'service-account'
    )
  ),
  resource_id             TEXT NOT NULL,
  credential_version      INTEGER NOT NULL CHECK (credential_version > 0),
  state                   TEXT NOT NULL CHECK (state IN ('active', 'rotated', 'revoked', 'expired')),
  allowed_capabilities    TEXT[] NOT NULL CHECK (
    cardinality(allowed_capabilities) BETWEEN 1 AND 8
    AND allowed_capabilities <@ ARRAY['read', 'validate', 'sync', 'write']::TEXT[]
  ),
  allowed_execution_modes TEXT[] NOT NULL CHECK (
    cardinality(allowed_execution_modes) BETWEEN 1 AND 2
    AND allowed_execution_modes <@ ARRAY['synthetic', 'live']::TEXT[]
  ),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  rotated_at              TIMESTAMPTZ NOT NULL,
  revoked_at              TIMESTAMPTZ,
  expires_at              TIMESTAMPTZ,
  ciphertext              BYTEA,
  PRIMARY KEY (workspace_id, connection_id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES source_connection(workspace_id, id),
  CONSTRAINT connector_credential_connector_id_check CHECK (
    length(connector_id) BETWEEN 1 AND 128 AND connector_id !~ '[[:cntrl:]]'
  ),
  CONSTRAINT connector_credential_resource_id_check CHECK (
    length(resource_id) BETWEEN 1 AND 256 AND resource_id !~ '[[:cntrl:]]'
  ),
  CONSTRAINT connector_credential_revoked_ciphertext_check CHECK (
    (state = 'revoked') = (revoked_at IS NOT NULL)
    AND (ciphertext IS NULL) = (revoked_at IS NOT NULL)
  ),
  CONSTRAINT connector_credential_ciphertext_size_check CHECK (
    ciphertext IS NULL OR octet_length(ciphertext) BETWEEN 29 AND 16384
  )
);

CREATE INDEX idx_connector_credential_workspace_connector
  ON connector_credential (workspace_id, connector_id, state);
