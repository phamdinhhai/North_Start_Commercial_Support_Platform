-- Migration 096: Connected Platform Product Closure
-- Additive, reversible schema extensions for:
-- 1) ads_reporting_observation.data_origin (no UPDATE on immutable rows)
-- 2) ads_entity_metadata display-metadata cache + idempotent one-time backfill
-- 3) source_connection additive Page metadata columns + idempotent backfill
-- 4) pancake_webhook_binding durable tenant-scoped webhook custody

ALTER TABLE ads_reporting_observation
  ADD COLUMN IF NOT EXISTS data_origin TEXT NOT NULL DEFAULT 'unknown'
  CHECK (data_origin IN ('live', 'synthetic', 'imported', 'unknown'));

CREATE INDEX IF NOT EXISTS idx_ads_obs_ws_level_origin_period
  ON ads_reporting_observation (workspace_id, provider, data_origin, period_start DESC, observed_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_ads_reporting_delivery_obs
  ON ads_reporting_delivery (observation_id, received_at DESC);

CREATE TABLE IF NOT EXISTS ads_entity_metadata (
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL CHECK (provider IN ('google-ads', 'meta-ads', 'tiktok-ads')),
  advertiser_scope TEXT NOT NULL,
  entity_level TEXT NOT NULL CHECK (entity_level IN ('account', 'campaign', 'ad_set', 'adgroup', 'ad', 'creative')),
  entity_id TEXT NOT NULL,
  native_resource_id TEXT,
  parent_entity_id TEXT,
  campaign_id TEXT,
  entity_name TEXT,
  status TEXT,
  objective TEXT,
  campaign_type TEXT,
  currency TEXT,
  account_timezone TEXT,
  source_updated_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, provider, advertiser_scope, entity_level, entity_id)
);

CREATE INDEX IF NOT EXISTS idx_ads_entity_metadata_ws_res
  ON ads_entity_metadata (workspace_id, provider, native_resource_id);

-- Backfill 1: ads_reporting_delivery provenance joined with ads_reporting_observation
INSERT INTO ads_entity_metadata (
  workspace_id, provider, advertiser_scope, entity_level, entity_id,
  native_resource_id, parent_entity_id, campaign_id,
  entity_name, status, objective, campaign_type,
  currency, account_timezone, source_updated_at
)
SELECT DISTINCT ON (o.workspace_id, o.provider, o.advertiser_scope, norm_level, norm_entity_id)
  o.workspace_id,
  o.provider,
  o.advertiser_scope,
  norm_level AS entity_level,
  norm_entity_id AS entity_id,
  o.native_resource_id,
  COALESCE(NULLIF(BTRIM(o.dimensions->>'parentEntityId'), ''), NULLIF(BTRIM(d.provenance->>'parentEntityId'), '')) AS parent_entity_id,
  COALESCE(
    NULLIF(BTRIM(o.dimensions->>'campaignId'), ''),
    NULLIF(BTRIM(d.provenance->>'campaignId'), ''),
    CASE WHEN norm_level = 'campaign' THEN norm_entity_id ELSE NULL END
  ) AS campaign_id,
  CASE
    WHEN norm_level = 'ad_set' THEN COALESCE(NULLIF(BTRIM(d.provenance->>'adsetName'), ''), NULLIF(BTRIM(d.provenance->>'adSetName'), ''), NULLIF(BTRIM(o.dimensions->>'adSetName'), ''))
    WHEN norm_level = 'adgroup' THEN COALESCE(NULLIF(BTRIM(d.provenance->>'adsetName'), ''), NULLIF(BTRIM(d.provenance->>'adGroupName'), ''), NULLIF(BTRIM(o.dimensions->>'adGroupName'), ''), NULLIF(BTRIM(o.dimensions->>'adSetName'), ''))
    WHEN norm_level = 'ad' THEN COALESCE(NULLIF(BTRIM(d.provenance->>'adName'), ''), NULLIF(BTRIM(o.dimensions->>'adName'), ''))
    ELSE COALESCE(NULLIF(BTRIM(d.provenance->>'campaignName'), ''), NULLIF(BTRIM(o.dimensions->>'campaignName'), ''))
  END AS entity_name,
  NULLIF(BTRIM(d.provenance->>'campaignStatus'), '') AS status,
  NULLIF(BTRIM(d.provenance->>'objective'), '') AS objective,
  COALESCE(NULLIF(BTRIM(d.provenance->>'campaignType'), ''), NULLIF(BTRIM(d.provenance->>'campaignFamily'), '')) AS campaign_type,
  NULLIF(UPPER(BTRIM(o.currency)), '') AS currency,
  NULLIF(BTRIM(o.account_timezone), '') AS account_timezone,
  d.received_at AS source_updated_at
FROM ads_reporting_delivery d
JOIN ads_reporting_observation o
  ON o.id = d.observation_id
 AND o.workspace_id = d.workspace_id
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN lower(COALESCE(o.dimensions->>'entityLevel', 'campaign')) IN ('adset', 'ad_set') THEN 'ad_set'
      WHEN lower(COALESCE(o.dimensions->>'entityLevel', 'campaign')) IN ('adgroup', 'ad_group') THEN 'adgroup'
      WHEN lower(COALESCE(o.dimensions->>'entityLevel', 'campaign')) IN ('account', 'campaign', 'ad', 'creative')
        THEN lower(COALESCE(o.dimensions->>'entityLevel', 'campaign'))
      ELSE 'campaign'
    END AS norm_level
) lvl
CROSS JOIN LATERAL (
  SELECT
    COALESCE(
      CASE WHEN lvl.norm_level = 'campaign' THEN NULLIF(BTRIM(o.dimensions->>'campaignId'), '') ELSE NULL END,
      NULLIF(BTRIM(regexp_replace(o.native_resource_id, '^.*/', '')), ''),
      o.native_resource_id
    ) AS norm_entity_id
) eid
WHERE COALESCE(
  NULLIF(BTRIM(d.provenance->>'campaignName'), ''),
  NULLIF(BTRIM(d.provenance->>'adsetName'), ''),
  NULLIF(BTRIM(d.provenance->>'adName'), ''),
  NULLIF(BTRIM(d.provenance->>'campaignStatus'), ''),
  NULLIF(BTRIM(d.provenance->>'objective'), ''),
  NULLIF(BTRIM(d.provenance->>'campaignType'), '')
) IS NOT NULL
ORDER BY o.workspace_id, o.provider, o.advertiser_scope, norm_level, norm_entity_id, d.received_at DESC
ON CONFLICT (workspace_id, provider, advertiser_scope, entity_level, entity_id) DO NOTHING;

-- Backfill 2: ads_reporting_observation.dimensions metadata
INSERT INTO ads_entity_metadata (
  workspace_id, provider, advertiser_scope, entity_level, entity_id,
  native_resource_id, parent_entity_id, campaign_id,
  entity_name, currency, account_timezone, source_updated_at
)
SELECT DISTINCT ON (o.workspace_id, o.provider, o.advertiser_scope, lvl.norm_level, eid.norm_entity_id)
  o.workspace_id,
  o.provider,
  o.advertiser_scope,
  lvl.norm_level AS entity_level,
  eid.norm_entity_id AS entity_id,
  o.native_resource_id,
  NULLIF(BTRIM(o.dimensions->>'parentEntityId'), '') AS parent_entity_id,
  COALESCE(
    NULLIF(BTRIM(o.dimensions->>'campaignId'), ''),
    CASE WHEN lvl.norm_level = 'campaign' THEN eid.norm_entity_id ELSE NULL END
  ) AS campaign_id,
  CASE
    WHEN lvl.norm_level = 'ad_set' THEN COALESCE(NULLIF(BTRIM(o.dimensions->>'adSetName'), ''), NULLIF(BTRIM(o.dimensions->>'entityName'), ''))
    WHEN lvl.norm_level = 'adgroup' THEN COALESCE(NULLIF(BTRIM(o.dimensions->>'adGroupName'), ''), NULLIF(BTRIM(o.dimensions->>'adSetName'), ''), NULLIF(BTRIM(o.dimensions->>'entityName'), ''))
    WHEN lvl.norm_level = 'ad' THEN COALESCE(NULLIF(BTRIM(o.dimensions->>'adName'), ''), NULLIF(BTRIM(o.dimensions->>'entityName'), ''))
    ELSE COALESCE(NULLIF(BTRIM(o.dimensions->>'campaignName'), ''), NULLIF(BTRIM(o.dimensions->>'entityName'), ''))
  END AS entity_name,
  NULLIF(UPPER(BTRIM(o.currency)), '') AS currency,
  NULLIF(BTRIM(o.account_timezone), '') AS account_timezone,
  o.observed_at AS source_updated_at
FROM ads_reporting_observation o
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN lower(COALESCE(o.dimensions->>'entityLevel', 'campaign')) IN ('adset', 'ad_set') THEN 'ad_set'
      WHEN lower(COALESCE(o.dimensions->>'entityLevel', 'campaign')) IN ('adgroup', 'ad_group') THEN 'adgroup'
      WHEN lower(COALESCE(o.dimensions->>'entityLevel', 'campaign')) IN ('account', 'campaign', 'ad', 'creative')
        THEN lower(COALESCE(o.dimensions->>'entityLevel', 'campaign'))
      ELSE 'campaign'
    END AS norm_level
) lvl
CROSS JOIN LATERAL (
  SELECT
    COALESCE(
      CASE WHEN lvl.norm_level = 'campaign' THEN NULLIF(BTRIM(o.dimensions->>'campaignId'), '') ELSE NULL END,
      NULLIF(BTRIM(regexp_replace(o.native_resource_id, '^.*/', '')), ''),
      o.native_resource_id
    ) AS norm_entity_id
) eid
WHERE COALESCE(
  NULLIF(BTRIM(o.dimensions->>'campaignName'), ''),
  NULLIF(BTRIM(o.dimensions->>'adSetName'), ''),
  NULLIF(BTRIM(o.dimensions->>'adGroupName'), ''),
  NULLIF(BTRIM(o.dimensions->>'adName'), ''),
  NULLIF(BTRIM(o.dimensions->>'entityName'), '')
) IS NOT NULL
ORDER BY o.workspace_id, o.provider, o.advertiser_scope, lvl.norm_level, eid.norm_entity_id, o.observed_at DESC
ON CONFLICT (workspace_id, provider, advertiser_scope, entity_level, entity_id) DO NOTHING;

-- Backfill 3: adaptive_reconciled_record hierarchy records
INSERT INTO ads_entity_metadata (
  workspace_id, provider, advertiser_scope, entity_level, entity_id,
  native_resource_id, parent_entity_id, campaign_id,
  entity_name, status, objective, campaign_type,
  currency, account_timezone, source_updated_at
)
SELECT DISTINCT ON (r.workspace_id, r.provider, r.account_or_resource, lvl.norm_level, eid.norm_entity_id)
  r.workspace_id,
  r.provider,
  r.account_or_resource AS advertiser_scope,
  lvl.norm_level AS entity_level,
  eid.norm_entity_id AS entity_id,
  CASE
    WHEN lvl.norm_level = 'account' THEN r.account_or_resource
    WHEN r.provider = 'meta-ads' THEN r.account_or_resource || '/' ||
      CASE lvl.norm_level WHEN 'ad_set' THEN 'adsets' WHEN 'ad' THEN 'ads' WHEN 'creative' THEN 'adcreatives' ELSE 'campaigns' END || '/' || eid.norm_entity_id
    WHEN r.provider = 'tiktok-ads' THEN 'advertisers/' || r.account_or_resource || '/' ||
      CASE lvl.norm_level WHEN 'adgroup' THEN 'adgroups' WHEN 'ad_set' THEN 'adgroups' WHEN 'ad' THEN 'ads' ELSE 'campaigns' END || '/' || eid.norm_entity_id
    ELSE 'customers/' || r.account_or_resource || '/campaigns/' || eid.norm_entity_id
  END AS native_resource_id,
  NULLIF(NULLIF(BTRIM(r.resolved_fields->>'parentEntityId'), ''), '__UNKNOWN__') AS parent_entity_id,
  COALESCE(
    NULLIF(NULLIF(BTRIM(r.resolved_fields->>'campaignId'), ''), '__UNKNOWN__'),
    CASE WHEN lvl.norm_level = 'campaign' THEN eid.norm_entity_id ELSE NULL END
  ) AS campaign_id,
  COALESCE(
    NULLIF(NULLIF(BTRIM(r.resolved_fields->>'campaignName'), ''), '__UNKNOWN__'),
    NULLIF(NULLIF(BTRIM(r.resolved_fields->>'adsetName'), ''), '__UNKNOWN__'),
    NULLIF(NULLIF(BTRIM(r.resolved_fields->>'adgroupName'), ''), '__UNKNOWN__'),
    NULLIF(NULLIF(BTRIM(r.resolved_fields->>'adName'), ''), '__UNKNOWN__'),
    NULLIF(NULLIF(BTRIM(r.resolved_fields->>'accountName'), ''), '__UNKNOWN__'),
    NULLIF(NULLIF(BTRIM(r.resolved_fields->>'name'), ''), '__UNKNOWN__')
  ) AS entity_name,
  COALESCE(
    NULLIF(NULLIF(BTRIM(r.resolved_fields->>'campaignStatus'), ''), '__UNKNOWN__'),
    NULLIF(NULLIF(BTRIM(r.resolved_fields->>'accountStatus'), ''), '__UNKNOWN__'),
    NULLIF(NULLIF(BTRIM(r.resolved_fields->>'status'), ''), '__UNKNOWN__')
  ) AS status,
  NULLIF(NULLIF(BTRIM(r.resolved_fields->>'objective'), ''), '__UNKNOWN__') AS objective,
  COALESCE(
    NULLIF(NULLIF(BTRIM(r.resolved_fields->>'campaignFamily'), ''), '__UNKNOWN__'),
    NULLIF(NULLIF(BTRIM(r.resolved_fields->>'campaignType'), ''), '__UNKNOWN__')
  ) AS campaign_type,
  NULLIF(UPPER(BTRIM(r.resolved_fields->>'currency')), '') AS currency,
  NULLIF(BTRIM(r.resolved_fields->>'timezone'), '') AS account_timezone,
  r.latest_effective_at AS source_updated_at
FROM adaptive_reconciled_record r
CROSS JOIN LATERAL (
  SELECT
    CASE lower(COALESCE(NULLIF(r.resolved_fields->>'entityKind', ''), split_part(r.native_key, ':', 3)))
      WHEN 'account' THEN 'account'
      WHEN 'campaign' THEN 'campaign'
      WHEN 'campaigns' THEN 'campaign'
      WHEN 'adset' THEN 'ad_set'
      WHEN 'adsets' THEN 'ad_set'
      WHEN 'ad_set' THEN 'ad_set'
      WHEN 'adgroup' THEN 'adgroup'
      WHEN 'adgroups' THEN 'adgroup'
      WHEN 'ad_group' THEN 'adgroup'
      WHEN 'ad' THEN 'ad'
      WHEN 'ads' THEN 'ad'
      WHEN 'creative' THEN 'creative'
      WHEN 'adcreatives' THEN 'creative'
      ELSE NULL
    END AS norm_level
) lvl
CROSS JOIN LATERAL (
  SELECT COALESCE(NULLIF(BTRIM(r.resolved_fields->>'entityId'), ''), NULLIF(BTRIM(split_part(r.native_key, ':', 4)), '')) AS norm_entity_id
) eid
WHERE r.native_key LIKE '%:hierarchy:%'
  AND r.provider IN ('google-ads', 'meta-ads', 'tiktok-ads')
  AND lvl.norm_level IS NOT NULL
  AND eid.norm_entity_id IS NOT NULL
ORDER BY r.workspace_id, r.provider, r.account_or_resource, lvl.norm_level, eid.norm_entity_id, r.latest_effective_at DESC
ON CONFLICT (workspace_id, provider, advertiser_scope, entity_level, entity_id) DO NOTHING;

-- Additive Page metadata columns on source_connection (for Track 2)
ALTER TABLE source_connection ADD COLUMN IF NOT EXISTS page_name TEXT;
ALTER TABLE source_connection ADD COLUMN IF NOT EXISTS page_platform TEXT;
ALTER TABLE source_connection ADD COLUMN IF NOT EXISTS page_avatar_url TEXT;

UPDATE source_connection sc
   SET page_name = COALESCE(NULLIF(BTRIM(idr.display_name), ''), NULLIF(BTRIM(irb.display_name), '')),
       page_platform = COALESCE(
         sc.page_platform,
         NULLIF(BTRIM(idr.metadata_json->>'platform'), ''),
         NULLIF(BTRIM(idr.metadata_json->>'pagePlatform'), '')
       ),
       page_avatar_url = COALESCE(
         sc.page_avatar_url,
         NULLIF(BTRIM(idr.metadata_json->>'avatarUrl'), ''),
         NULLIF(BTRIM(idr.metadata_json->>'avatar_url'), ''),
         NULLIF(BTRIM(idr.metadata_json->>'pictureUrl'), '')
       )
  FROM integration_resource_binding irb
  LEFT JOIN integration_discovered_resource idr
    ON idr.workspace_id = irb.workspace_id
   AND idr.parent_account_id = irb.parent_account_id
   AND idr.resource_id = irb.resource_id
 WHERE sc.workspace_id = irb.workspace_id
   AND sc.id = irb.source_connection_id
   AND sc.page_name IS NULL
   AND COALESCE(NULLIF(BTRIM(idr.display_name), ''), NULLIF(BTRIM(irb.display_name), '')) IS NOT NULL;

-- Durable PG storage for Pancake webhook bindings (for Track 2)
CREATE TABLE IF NOT EXISTS pancake_webhook_binding (
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE RESTRICT,
  connection_id UUID NOT NULL,
  page_id TEXT NOT NULL,
  callback_secret_hash TEXT NOT NULL,
  allowed_source_ips TEXT[] NOT NULL DEFAULT ARRAY['203.171.22.6']::TEXT[],
  subscribed_events TEXT[] NOT NULL DEFAULT ARRAY['messaging', 'conversation']::TEXT[],
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'revoked')),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (workspace_id, connection_id)
);

CREATE INDEX IF NOT EXISTS idx_pancake_webhook_binding_conn
  ON pancake_webhook_binding (connection_id, status);
