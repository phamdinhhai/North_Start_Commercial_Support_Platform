CREATE TABLE ads_reporting_observation (
  id uuid PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspace(id),
  connection_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('tiktok-ads','google-ads','meta-ads')),
  purpose text NOT NULL CHECK (purpose = 'acquisition-reporting'),
  credential_version integer NOT NULL CHECK (credential_version > 0),
  native_resource_id text NOT NULL,
  advertiser_scope text NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  account_timezone text NOT NULL,
  currency text NOT NULL,
  units text NOT NULL,
  query_shape text NOT NULL,
  dimensions jsonb NOT NULL DEFAULT '{}'::jsonb,
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  context_digest jsonb NOT NULL,
  completeness text NOT NULL CHECK (completeness IN ('complete','partial','unknown')),
  observed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, connection_id, provider, purpose, native_resource_id, period_start, period_end, query_shape, dimensions),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES source_connection(workspace_id, id),
  CHECK (period_end >= period_start)
);
CREATE TABLE ads_reporting_delivery (
  id uuid PRIMARY KEY,
  observation_id uuid NOT NULL REFERENCES ads_reporting_observation(id),
  workspace_id text NOT NULL REFERENCES workspace(id),
  native_delivery_id text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  duplicate boolean NOT NULL DEFAULT false,
  provenance jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (workspace_id, native_delivery_id)
);
CREATE TABLE ads_reporting_metric_revision (
  id uuid PRIMARY KEY,
  observation_id uuid NOT NULL REFERENCES ads_reporting_observation(id),
  revision integer NOT NULL CHECK (revision > 0),
  metrics jsonb NOT NULL,
  context_digest jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (observation_id, revision)
);
CREATE TABLE ads_reporting_context_conflict (
  id uuid PRIMARY KEY,
  observation_id uuid NOT NULL REFERENCES ads_reporting_observation(id),
  expected_context jsonb NOT NULL,
  actual_context jsonb NOT NULL,
  detected_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ads_reporting_observation_scope ON ads_reporting_observation(workspace_id, provider, period_start, period_end);
CREATE TRIGGER immutable_ads_reporting_observation BEFORE UPDATE OR DELETE ON ads_reporting_observation FOR EACH ROW EXECUTE FUNCTION protect_source_history();
CREATE TRIGGER no_truncate_ads_reporting_observation BEFORE TRUNCATE ON ads_reporting_observation FOR EACH STATEMENT EXECUTE FUNCTION protect_source_history();
CREATE TRIGGER immutable_ads_reporting_delivery BEFORE UPDATE OR DELETE ON ads_reporting_delivery FOR EACH ROW EXECUTE FUNCTION protect_source_history();
CREATE TRIGGER no_truncate_ads_reporting_delivery BEFORE TRUNCATE ON ads_reporting_delivery FOR EACH STATEMENT EXECUTE FUNCTION protect_source_history();
CREATE TRIGGER immutable_ads_reporting_metric_revision BEFORE UPDATE OR DELETE ON ads_reporting_metric_revision FOR EACH ROW EXECUTE FUNCTION protect_source_history();
CREATE TRIGGER no_truncate_ads_reporting_metric_revision BEFORE TRUNCATE ON ads_reporting_metric_revision FOR EACH STATEMENT EXECUTE FUNCTION protect_source_history();
CREATE TRIGGER immutable_ads_reporting_context_conflict BEFORE UPDATE OR DELETE ON ads_reporting_context_conflict FOR EACH ROW EXECUTE FUNCTION protect_source_history();
CREATE TRIGGER no_truncate_ads_reporting_context_conflict BEFORE TRUNCATE ON ads_reporting_context_conflict FOR EACH STATEMENT EXECUTE FUNCTION protect_source_history();
