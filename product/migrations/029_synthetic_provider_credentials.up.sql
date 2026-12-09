-- Fixture-only custody. The encryption key is supplied outside PostgreSQL.
CREATE TABLE synthetic_provider_credential (
  workspace_id text NOT NULL,
  connection_id uuid NOT NULL,
  credential_id uuid NOT NULL UNIQUE,
  provider text NOT NULL CHECK (provider IN ('pancake', 'meta-page')),
  account_id text NOT NULL,
  scopes text[] NOT NULL CHECK (cardinality(scopes) BETWEEN 1 AND 32),
  version integer NOT NULL CHECK (version > 0),
  expires_at timestamptz NOT NULL,
  rotated_at timestamptz NOT NULL,
  revoked_at timestamptz,
  refresh_lease_id uuid,
  refresh_lease_until timestamptz,
  ciphertext bytea,
  PRIMARY KEY (workspace_id, connection_id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES source_connection(workspace_id, id),
  CHECK ((ciphertext IS NULL) = (revoked_at IS NOT NULL)),
  CHECK ((refresh_lease_id IS NULL) = (refresh_lease_until IS NULL)),
  CHECK (ciphertext IS NULL OR octet_length(ciphertext) BETWEEN 29 AND 2048)
);
