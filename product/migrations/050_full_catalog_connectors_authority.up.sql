-- 050_full_catalog_connectors_authority
-- Admit authorized read-only Zalo OA provider ('zalo-oa', routes 'zalo-oa-synthetic' & 'zalo-oa-api',
-- native_system 'zalo-oa') and HubSpot OAuth 2.0 route ('hubspot-oauth') on source_connection,
-- preserving all existing synthetic, reporting, and live connector routes from migrations 034/041/043/046.

ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_provider_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_provider_check CHECK (
  provider IN (
    'pancake',
    'meta-page',
    'zalo-oa',
    'zalo-personal',
    'google-ads',
    'tiktok-ads',
    'meta-ads',
    'hubspot'
  )
);

ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_check CHECK (
  route = provider || '-synthetic'
  OR route IN ('google-ads-reporting', 'tiktok-ads-reporting', 'meta-ads-reporting')
  OR (provider = 'pancake' AND route IN ('pancake-page-api', 'pancake-pos-api'))
  OR (provider = 'meta-page' AND route = 'meta-page-api')
  OR (provider = 'zalo-oa' AND route = 'zalo-oa-api')
  OR (provider = 'zalo-personal' AND route = 'zalo-personal-companion')
  OR (provider = 'hubspot' AND route IN ('hubspot-private-app', 'hubspot-oauth'))
  OR (provider IN ('google-ads', 'meta-ads', 'tiktok-ads') AND route = provider || '-live')
);

ALTER TABLE source_native_message DROP CONSTRAINT IF EXISTS source_native_message_native_system_check;
ALTER TABLE source_native_message ADD CONSTRAINT source_native_message_native_system_check CHECK (
  native_system IN ('meta', 'pancake', 'zalo-oa', 'zalo-personal')
);
