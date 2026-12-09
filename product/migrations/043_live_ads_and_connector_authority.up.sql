-- 043_live_ads_and_connector_authority
-- 1. Preserve ads_provider_binding (033) and synthetic_provider_credential (029) untouched.
-- 2. Admit 'hubspot' provider and authorized live/connector routes on source_connection.
-- 3. Add canonical live_ads_provider_binding table backed by connector_credential custody
--    so live Ads reporting never places real secrets into synthetic_provider_credential.

ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_provider_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_provider_check CHECK (
  provider IN ('pancake', 'meta-page', 'zalo-personal', 'google-ads', 'tiktok-ads', 'meta-ads', 'hubspot')
);

ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_check CHECK (
  route = provider || '-synthetic'
  OR route IN ('google-ads-reporting', 'tiktok-ads-reporting', 'meta-ads-reporting')
  OR (provider = 'pancake' AND route IN ('pancake-page-api', 'pancake-pos-api'))
  OR (provider = 'hubspot' AND route = 'hubspot-private-app')
  OR (provider IN ('google-ads', 'meta-ads', 'tiktok-ads') AND route = provider || '-live')
);

CREATE TABLE live_ads_provider_binding (
  workspace_id       TEXT NOT NULL,
  connection_id      UUID NOT NULL,
  provider           TEXT NOT NULL CHECK (provider IN ('google-ads', 'meta-ads', 'tiktok-ads')),
  connector_id       TEXT NOT NULL CHECK (length(connector_id) BETWEEN 1 AND 128 AND connector_id !~ '[[:cntrl:]]'),
  purpose            TEXT NOT NULL CHECK (purpose = 'acquisition-reporting'),
  account_scope      TEXT NOT NULL CHECK (length(account_scope) BETWEEN 1 AND 256 AND account_scope !~ '[[:cntrl:]]'),
  credential_version INTEGER NOT NULL CHECK (credential_version > 0),
  execution_mode     TEXT NOT NULL CHECK (execution_mode IN ('synthetic', 'live')),
  status             TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at         TIMESTAMPTZ,
  PRIMARY KEY (workspace_id, connection_id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES source_connection(workspace_id, id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES connector_credential(workspace_id, connection_id),
  CONSTRAINT live_ads_provider_binding_revoked_check CHECK (
    (status = 'revoked') = (revoked_at IS NOT NULL)
  )
);

CREATE INDEX idx_live_ads_provider_binding_scope
  ON live_ads_provider_binding (workspace_id, provider, account_scope, status);
