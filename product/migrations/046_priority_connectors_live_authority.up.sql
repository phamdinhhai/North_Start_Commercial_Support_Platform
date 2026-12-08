-- 046_priority_connectors_live_authority
-- Admit authorized live read-only routes for Meta Page / Lead Ads ('meta-page-api')
-- and Zalo Personal Local Companion push intake ('zalo-personal-companion') on source_connection,
-- preserving all existing synthetic, reporting, and live connector routes from migrations 034/041/043.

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
