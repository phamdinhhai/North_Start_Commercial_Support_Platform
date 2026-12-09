-- Restoring the old constraint fails safely while Google Ads streams exist.
ALTER TABLE sync_stream
 DROP CONSTRAINT sync_stream_provider_capability_check,
 ADD CONSTRAINT sync_stream_provider_check CHECK (provider IN ('pancake','meta-page')),
 ADD CONSTRAINT sync_stream_capability_check CHECK (capability='synthetic-messages');
