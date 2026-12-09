-- 041_live_source_authority_and_credential_keyring
-- 1. Admit authorized live read-only Pancake Page API route ('pancake-page-api') on source_connection
--    while preserving all existing providers (including zalo-personal) and synthetic/reporting routes.
-- 2. Admit 'mcp-token' auth strategy on connector_credential for remote MCP connectors.
-- 3. Add explicit key lifecycle columns (key_id, algorithm_version) to connector_credential
--    so historical rows can be decrypted after custody key rotation.

ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_check CHECK (
  route = provider || '-synthetic'
  OR route IN ('google-ads-reporting', 'tiktok-ads-reporting', 'meta-ads-reporting')
  OR (provider = 'pancake' AND route = 'pancake-page-api')
);

ALTER TABLE connector_credential DROP CONSTRAINT IF EXISTS connector_credential_auth_strategy_check;
ALTER TABLE connector_credential ADD CONSTRAINT connector_credential_auth_strategy_check CHECK (
  auth_strategy IN (
    'page-access-token',
    'api-key',
    'system-user-token',
    'private-app-token',
    'oauth2-bundle',
    'service-account',
    'mcp-token'
  )
);

ALTER TABLE connector_credential
  ADD COLUMN key_id TEXT NOT NULL DEFAULT 'k1',
  ADD COLUMN algorithm_version TEXT NOT NULL DEFAULT 'aes-256-gcm-v1';

ALTER TABLE connector_credential
  ADD CONSTRAINT connector_credential_key_id_check CHECK (
    length(key_id) BETWEEN 1 AND 64 AND key_id !~ '[[:cntrl:]]'
  ),
  ADD CONSTRAINT connector_credential_algorithm_version_check CHECK (
    algorithm_version = 'aes-256-gcm-v1'
  );
