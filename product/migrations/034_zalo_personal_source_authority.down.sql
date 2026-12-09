DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM source_receipt WHERE native_system = 'zalo-personal')
     OR EXISTS (SELECT 1 FROM source_native_message WHERE native_system = 'zalo-personal')
     OR EXISTS (SELECT 1 FROM source_connection WHERE provider = 'zalo-personal') THEN
    RAISE EXCEPTION 'Refusing to remove Zalo Personal source authority rows';
  END IF;
END $$;

ALTER TABLE source_native_message DROP CONSTRAINT IF EXISTS source_native_message_native_system_check;
ALTER TABLE source_native_message ADD CONSTRAINT source_native_message_native_system_check
  CHECK (native_system IN ('meta','pancake'));

ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_provider_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_provider_check
  CHECK (provider IN ('pancake','meta-page','google-ads','tiktok-ads','meta-ads'));
