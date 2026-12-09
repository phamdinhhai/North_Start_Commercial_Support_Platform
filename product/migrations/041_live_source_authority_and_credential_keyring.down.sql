DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM source_connection WHERE route = 'pancake-page-api') THEN
    RAISE EXCEPTION 'Refusing to remove live pancake-page-api route while live connections exist';
  END IF;
  IF EXISTS (SELECT 1 FROM connector_credential WHERE auth_strategy = 'mcp-token') THEN
    RAISE EXCEPTION 'Refusing to remove mcp-token auth_strategy while credentials exist';
  END IF;
END $$;

ALTER TABLE connector_credential
  DROP CONSTRAINT IF EXISTS connector_credential_algorithm_version_check,
  DROP CONSTRAINT IF EXISTS connector_credential_key_id_check,
  DROP COLUMN IF EXISTS algorithm_version,
  DROP COLUMN IF EXISTS key_id;

ALTER TABLE connector_credential DROP CONSTRAINT IF EXISTS connector_credential_auth_strategy_check;
ALTER TABLE connector_credential ADD CONSTRAINT connector_credential_auth_strategy_check CHECK (
  auth_strategy IN (
    'page-access-token',
    'api-key',
    'system-user-token',
    'private-app-token',
    'oauth2-bundle',
    'service-account'
  )
);

ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_check CHECK (
  route = provider || '-synthetic'
  OR route IN ('google-ads-reporting', 'tiktok-ads-reporting', 'meta-ads-reporting')
);
