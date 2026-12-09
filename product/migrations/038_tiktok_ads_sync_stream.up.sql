ALTER TABLE sync_stream
 DROP CONSTRAINT sync_stream_provider_capability_check,
 ADD CONSTRAINT sync_stream_provider_capability_check CHECK (
   (provider IN ('pancake','meta-page') AND capability='synthetic-messages')
   OR (provider IN ('google-ads','meta-ads','tiktok-ads') AND capability='ads-reporting')
 );
