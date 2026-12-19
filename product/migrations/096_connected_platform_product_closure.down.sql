-- Revert Migration 096: Connected Platform Product Closure

DROP INDEX IF EXISTS idx_pancake_webhook_binding_conn;
DROP TABLE IF EXISTS pancake_webhook_binding;

ALTER TABLE source_connection DROP COLUMN IF EXISTS page_avatar_url;
ALTER TABLE source_connection DROP COLUMN IF EXISTS page_platform;
ALTER TABLE source_connection DROP COLUMN IF EXISTS page_name;

DROP INDEX IF EXISTS idx_ads_entity_metadata_ws_res;
DROP TABLE IF EXISTS ads_entity_metadata;

DROP INDEX IF EXISTS idx_ads_reporting_delivery_obs;
DROP INDEX IF EXISTS idx_ads_obs_ws_level_origin_period;
ALTER TABLE ads_reporting_observation DROP COLUMN IF EXISTS data_origin;
