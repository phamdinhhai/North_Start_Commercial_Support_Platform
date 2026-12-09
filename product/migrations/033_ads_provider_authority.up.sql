-- Additive reporting-only provider authority. Existing Pancake and Meta Page rows
-- remain valid. Ads connections use the same credential custody boundary and are
-- intentionally excluded from messaging and commercial mutation capabilities.
ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_provider_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_provider_check
  CHECK (provider IN ('pancake','meta-page','google-ads','tiktok-ads','meta-ads'));
ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_check
  CHECK (route = provider || '-synthetic' OR route IN ('google-ads-reporting','tiktok-ads-reporting','meta-ads-reporting'));

ALTER TABLE synthetic_provider_credential DROP CONSTRAINT IF EXISTS synthetic_provider_credential_provider_check;
ALTER TABLE synthetic_provider_credential ADD CONSTRAINT synthetic_provider_credential_provider_check
  CHECK (provider IN ('pancake','meta-page','google-ads','tiktok-ads','meta-ads'));

CREATE TABLE ads_provider_binding (
  workspace_id text NOT NULL,
  connection_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('google-ads','tiktok-ads','meta-ads')),
  purpose text NOT NULL CHECK (purpose = 'acquisition-reporting'),
  advertiser_scope text NOT NULL CHECK (length(advertiser_scope) BETWEEN 1 AND 256),
  credential_version integer NOT NULL CHECK (credential_version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, connection_id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES source_connection(workspace_id, id),
  UNIQUE (workspace_id, connection_id, provider, purpose, advertiser_scope)
);
CREATE INDEX ads_provider_binding_scope ON ads_provider_binding(workspace_id, provider, advertiser_scope);
