-- Additive synthetic Zalo Personal provider authority.
-- Existing Pancake, Meta Page, and Ads reporting rows remain valid.
-- Zalo Personal is strictly synthetic incoming fixture intake only (ADR-007);
-- no credential custody, live session, QR login, outbound messaging, friend
-- requests, or bulk collection are admitted.
ALTER TABLE source_connection DROP CONSTRAINT IF EXISTS source_connection_provider_check;
ALTER TABLE source_connection ADD CONSTRAINT source_connection_provider_check
  CHECK (provider IN ('pancake','meta-page','zalo-personal','google-ads','tiktok-ads','meta-ads'));

ALTER TABLE source_native_message DROP CONSTRAINT IF EXISTS source_native_message_native_system_check;
ALTER TABLE source_native_message ADD CONSTRAINT source_native_message_native_system_check
  CHECK (native_system IN ('meta','pancake','zalo-personal'));
