DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM source_receipt WHERE native_system = 'zalo-oa')
     OR EXISTS (SELECT 1 FROM source_native_message WHERE native_system = 'zalo-oa')
     OR EXISTS (
       SELECT 1 FROM source_connection
        WHERE provider = 'zalo-oa'
           OR route = 'hubspot-oauth'
     ) THEN
    RAISE EXCEPTION 'Refusing to remove 050 full catalog connector authority while active or historical rows exist';
  END IF;
END $$;

ALTER TABLE source_native_message DROP CONSTRAINT IF EXISTS source_native_message_native_system_check;
ALTER TABLE source_native_message ADD CONSTRAINT source_native_message_native_system_check CHECK (
  native_system IN ('meta', 'pancake', 'zalo-personal')
);

ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_check CHECK (
  route = provider || '-synthetic'
  OR route IN ('google-ads-reporting', 'tiktok-ads-reporting', 'meta-ads-reporting')
  OR (provider = 'pancake' AND route IN ('pancake-page-api', 'pancake-pos-api'))
  OR (provider = 'meta-page' AND route = 'meta-page-api')
  OR (provider = 'zalo-personal' AND route = 'zalo-personal-companion')
  OR (provider = 'hubspot' AND route = 'hubspot-private-app')
  OR (provider IN ('google-ads', 'meta-ads', 'tiktok-ads') AND route = provider || '-live')
);

ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_provider_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_provider_check CHECK (
  provider IN ('pancake', 'meta-page', 'zalo-personal', 'google-ads', 'tiktok-ads', 'meta-ads', 'hubspot')
);
