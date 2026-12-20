-- 102_wave_de_commerce_service_initiatives_forecast.down.sql
DROP TABLE IF EXISTS optimization_experiment;
DROP TABLE IF EXISTS crm_forecast_snapshot;
ALTER TABLE crm_lead_extension
  DROP COLUMN IF EXISTS first_touch_channel,
  DROP COLUMN IF EXISTS utm_campaign,
  DROP COLUMN IF EXISTS utm_medium,
  DROP COLUMN IF EXISTS utm_source,
  DROP COLUMN IF EXISTS initiative_id;
DROP TABLE IF EXISTS marketing_initiative;
DROP TABLE IF EXISTS crm_retention_schedule;
DROP TABLE IF EXISTS crm_service_case;
DROP TABLE IF EXISTS crm_onboarding_step;
DROP TABLE IF EXISTS crm_onboarding_plan;
DROP TABLE IF EXISTS crm_payment_schedule;
ALTER TABLE crm_quote
  DROP COLUMN IF EXISTS option_label,
  DROP COLUMN IF EXISTS option_group_id;
DROP TABLE IF EXISTS crm_product_relation;
DROP TABLE IF EXISTS crm_pricing_policy;
DROP INDEX IF EXISTS idx_crm_deal_ws_close_date;
ALTER TABLE crm_deal
  DROP COLUMN IF EXISTS alternative_group_id,
  DROP COLUMN IF EXISTS forecast_category,
  DROP COLUMN IF EXISTS expected_close_date,
  DROP COLUMN IF EXISTS owner_user_id;
