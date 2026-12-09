DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM ads_provider_binding)
     OR EXISTS (SELECT 1 FROM synthetic_provider_credential WHERE provider IN ('google-ads','tiktok-ads','meta-ads'))
     OR EXISTS (SELECT 1 FROM source_connection WHERE provider IN ('google-ads','tiktok-ads','meta-ads')) THEN
    RAISE EXCEPTION 'Refusing to remove Ads provider authority rows';
  END IF;
END $$;
DROP TABLE IF EXISTS ads_provider_binding;
ALTER TABLE synthetic_provider_credential DROP CONSTRAINT IF EXISTS synthetic_provider_credential_provider_check;
ALTER TABLE synthetic_provider_credential ADD CONSTRAINT synthetic_provider_credential_provider_check
  CHECK (provider IN ('pancake', 'meta-page'));
ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_provider_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_provider_check
  CHECK (provider IN ('pancake','meta-page'));
ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_check CHECK (route=provider||'-synthetic');
