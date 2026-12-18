-- Migration 071: Durable Adaptive Acquisition Runtime, Revision-Aware Cross-Route Reconciliation,
-- Persistent Media Asset Service, and Durable Lead Form Schema/Submission Receipts.
-- Preserves all canonical invariants (I-01..I-12), ADR-009 privacy, and append-only receipts.

CREATE TABLE adaptive_acquisition_route (
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  route_id TEXT NOT NULL,
  connection_id UUID NULL REFERENCES source_connection(id) ON DELETE SET NULL,
  provider TEXT NOT NULL CHECK (provider IN ('pancake', 'meta-ads', 'tiktok-ads', 'google-ads')),
  account_or_resource TEXT NOT NULL,
  object_type TEXT NOT NULL CHECK (object_type IN (
    'conversation_message', 'customer_profile', 'ads_reporting_observation',
    'ads_creative', 'lead_form_submission', 'pos_order', 'media_asset'
  )),
  route_family TEXT NOT NULL CHECK (route_family IN (
    'official_rest_sdk_mcp', 'provider_webhook_push', 'official_event_stream_ws',
    'native_bulk_scheduled_export', 'browser_assisted_export', 'managed_oss_elt',
    'provider_downstream_destination', 'manual_controlled_import'
  )),
  acquisition_modes TEXT[] NOT NULL DEFAULT '{}',
  field_coverage TEXT[] NOT NULL DEFAULT '{}',
  allowed_scope TEXT[] NOT NULL DEFAULT '{}',
  authorization_grant_ref TEXT NULL,
  credential_id TEXT NULL,
  qualification_state TEXT NOT NULL CHECK (qualification_state IN (
    'QUALIFIED_OFFLINE', 'QUALIFIED_LIVE', 'RESEARCH_ONLY',
    'COMPARATIVE_NOT_ACTIVATED', 'UNSUPPORTED', 'SUSPENDED', 'DENIED', 'EXPIRED'
  )),
  freshness_target_minutes INTEGER NULL,
  retention_policy TEXT NOT NULL,
  cost_estimate TEXT NOT NULL CHECK (cost_estimate IN (
    'zero_native', 'low_api_quota', 'medium_compute', 'paid_external_gated'
  )),
  rate_limit_behavior TEXT NOT NULL,
  replay_support TEXT NOT NULL,
  authority_precedence INTEGER NOT NULL CHECK (authority_precedence >= 1),
  content_privacy_boundary TEXT NOT NULL CHECK (content_privacy_boundary IN (
    'full_authorized_content', 'metadata_only_adr009', 'none'
  )),
  last_success_at TIMESTAMPTZ NULL,
  last_failure_reason TEXT NULL,
  unavailable_reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, route_id),
  CONSTRAINT adaptive_route_adr009_browser_guard CHECK (
    route_family <> 'browser_assisted_export' OR content_privacy_boundary <> 'full_authorized_content'
  )
);

CREATE INDEX adaptive_route_workspace_lookup
  ON adaptive_acquisition_route (workspace_id, provider, account_or_resource, object_type);

CREATE TABLE adaptive_acquisition_job (
  job_id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  route_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  account_or_resource TEXT NOT NULL,
  object_type TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN (
    'ongoing_events', 'on_demand_enrichment', 'reconciliation', 'backfill', 'manual_import'
  )),
  priority_rank INTEGER NOT NULL CHECK (priority_rank >= 1),
  status TEXT NOT NULL CHECK (status IN (
    'queued', 'leased', 'running', 'partial', 'completed',
    'failed', 'backpressure_deferred', 'cancelled', 'denied', 'expired'
  )),
  requested_by TEXT NOT NULL CHECK (requested_by IN (
    'human_operator', 'system_scheduler', 'ai_agent_proposal'
  )),
  partition_start TEXT NULL,
  partition_end TEXT NULL,
  checkpoint_cursor TEXT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_retries INTEGER NOT NULL DEFAULT 3 CHECK (max_retries BETWEEN 1 AND 10),
  fencing_token BIGINT NOT NULL DEFAULT 0 CHECK (fencing_token >= 0),
  lease_owner TEXT NULL,
  lease_expires_at TIMESTAMPTZ NULL,
  execution_receipt JSONB NULL,
  last_error TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ NULL,
  FOREIGN KEY (workspace_id, route_id)
    REFERENCES adaptive_acquisition_route (workspace_id, route_id) ON DELETE RESTRICT
);

CREATE INDEX adaptive_job_workspace_queue
  ON adaptive_acquisition_job (workspace_id, status, priority_rank, created_at);

CREATE UNIQUE INDEX adaptive_job_active_idempotency
  ON adaptive_acquisition_job (workspace_id, idempotency_key)
  WHERE status NOT IN ('failed', 'cancelled', 'denied', 'expired');

CREATE TABLE adaptive_route_receipt (
  receipt_id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  canonical_key TEXT NOT NULL,
  route_id TEXT NOT NULL,
  route_family TEXT NOT NULL,
  authority_precedence INTEGER NOT NULL CHECK (authority_precedence >= 1),
  provider TEXT NOT NULL,
  account_or_resource TEXT NOT NULL,
  object_type TEXT NOT NULL,
  native_key TEXT NOT NULL,
  source_version TEXT NULL,
  effective_at TIMESTAMPTZ NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  content_digest TEXT NOT NULL,
  raw_payload JSONB NOT NULL,
  disposition TEXT NOT NULL CHECK (disposition IN (
    'admitted', 'exact_duplicate', 'complementary_enriched',
    'authoritative_revision', 'late_older_ignored', 'conflict_visible', 'deleted_or_revoked'
  ))
);

CREATE INDEX adaptive_receipt_workspace_key
  ON adaptive_route_receipt (workspace_id, canonical_key, ingested_at DESC);

CREATE OR REPLACE FUNCTION reject_adaptive_route_receipt_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'adaptive_route_receipt is append-only (I-05 / I-12)';
END;
$$;

CREATE TRIGGER adaptive_route_receipt_append_only
  BEFORE UPDATE OR DELETE ON adaptive_route_receipt
  FOR EACH ROW EXECUTE FUNCTION reject_adaptive_route_receipt_mutation();

CREATE TABLE adaptive_reconciled_record (
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  canonical_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  account_or_resource TEXT NOT NULL,
  object_type TEXT NOT NULL,
  native_key TEXT NOT NULL,
  partition_day TEXT NULL,
  lifecycle_state TEXT NOT NULL DEFAULT 'active' CHECK (lifecycle_state IN ('active', 'deleted', 'revoked')),
  latest_effective_at TIMESTAMPTZ NOT NULL,
  latest_source_version TEXT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  first_ingested_at TIMESTAMPTZ NOT NULL,
  last_ingested_at TIMESTAMPTZ NOT NULL,
  observed_via_routes TEXT[] NOT NULL DEFAULT '{}',
  observed_via_families TEXT[] NOT NULL DEFAULT '{}',
  receipt_ids TEXT[] NOT NULL DEFAULT '{}',
  resolved_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  field_provenance JSONB NOT NULL DEFAULT '{}'::jsonb,
  conflicts JSONB NOT NULL DEFAULT '[]'::jsonb,
  has_visible_conflict BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (workspace_id, canonical_key)
);

CREATE INDEX adaptive_reconciled_workspace_provider
  ON adaptive_reconciled_record (workspace_id, provider, object_type, partition_day);

CREATE TABLE media_asset_record (
  asset_id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  domain TEXT NOT NULL CHECK (domain IN (
    'avatar', 'conversation_attachment', 'ad_creative', 'knowledge_asset'
  )),
  storage_mode TEXT NOT NULL CHECK (storage_mode IN (
    'reference_only', 'temporary_cache', 'durable_storage'
  )),
  state TEXT NOT NULL CHECK (state IN (
    'available', 'reference_only', 'expired', 'unavailable', 'unsupported', 'revoked'
  )),
  provider TEXT NOT NULL,
  source_object_ref TEXT NOT NULL,
  source_url TEXT NULL,
  redacted_source_url TEXT NULL,
  mime_type TEXT NULL,
  detected_mime_type TEXT NULL,
  size_bytes INTEGER NULL CHECK (size_bytes IS NULL OR size_bytes >= 0),
  sha256 TEXT NULL,
  thumbnail_asset_id UUID NULL REFERENCES media_asset_record(asset_id) ON DELETE SET NULL,
  cached_content_b64 TEXT NULL,
  retention_expires_at TIMESTAMPTZ NULL,
  owner_lead_id TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ NULL
);

CREATE INDEX media_asset_workspace_lookup
  ON media_asset_record (workspace_id, domain, state, created_at DESC);

CREATE TABLE lead_form_schema_revision (
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('meta-lead-ads', 'tiktok-instant-forms')),
  account_id TEXT NOT NULL,
  form_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  form_name TEXT NOT NULL,
  questions JSONB NOT NULL,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, provider, account_id, form_id, revision)
);

CREATE TABLE lead_form_submission_receipt (
  intake_id UUID PRIMARY KEY,
  idempotency_key TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('meta-lead-ads', 'tiktok-instant-forms')),
  account_id TEXT NOT NULL,
  form_id TEXT NOT NULL,
  form_revision TEXT NULL,
  submission_id TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivery_modes_observed TEXT[] NOT NULL DEFAULT '{}',
  lead_id UUID NULL REFERENCES lead(id) ON DELETE SET NULL,
  intake_decision TEXT NOT NULL DEFAULT 'lead_seeded',
  mapped_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  raw_answers_preserved JSONB NOT NULL DEFAULT '{}'::jsonb,
  attribution_tier TEXT NOT NULL CHECK (attribution_tier IN (
    'exact_evidence', 'user_confirmed', 'candidate_review', 'unknown'
  )),
  attribution_evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (workspace_id, provider, account_id, form_id, submission_id)
);

CREATE INDEX lead_form_submission_workspace_recent
  ON lead_form_submission_receipt (workspace_id, ingested_at DESC);
