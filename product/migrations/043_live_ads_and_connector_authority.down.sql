DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM live_ads_provider_binding) THEN
    RAISE EXCEPTION 'Refusing to drop live_ads_provider_binding while binding rows exist';
  END IF;
  IF EXISTS (SELECT 1 FROM source_connection WHERE provider = 'hubspot') THEN
    RAISE EXCEPTION 'Refusing to remove hubspot provider while hubspot connections exist';
  END IF;
  IF EXISTS (
    SELECT 1 FROM source_connection
     WHERE route IN ('pancake-pos-api', 'hubspot-private-app', 'hubspot-synthetic', 'google-ads-live', 'meta-ads-live', 'tiktok-ads-live')
  ) THEN
    RAISE EXCEPTION 'Refusing to remove 043 connector routes while active or historical connections exist';
  END IF;
END $$;

DROP TABLE IF EXISTS live_ads_provider_binding;

ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_check CHECK (
  route = provider || '-synthetic'
  OR route IN ('google-ads-reporting', 'tiktok-ads-reporting', 'meta-ads-reporting')
  OR (provider = 'pancake' AND route = 'pancake-page-api')
);

ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_provider_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_provider_check CHECK (
  provider IN ('pancake', 'meta-page', 'zalo-personal', 'google-ads', 'tiktok-ads', 'meta-ads')
);
