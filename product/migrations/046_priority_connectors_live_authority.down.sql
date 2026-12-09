DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM source_connection
     WHERE route IN ('meta-page-api', 'zalo-personal-companion')
  ) THEN
    RAISE EXCEPTION 'Refusing to remove 046 live connector routes while active or historical connections exist';
  END IF;
END $$;

ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_check CHECK (
  route = provider || '-synthetic'
  OR route IN ('google-ads-reporting', 'tiktok-ads-reporting', 'meta-ads-reporting')
  OR (provider = 'pancake' AND route IN ('pancake-page-api', 'pancake-pos-api'))
  OR (provider = 'hubspot' AND route = 'hubspot-private-app')
  OR (provider IN ('google-ads', 'meta-ads', 'tiktok-ads') AND route = provider || '-live')
);
