-- Migration 069: External Platform V2 — Account-First Parent Accounts, Discovered Resources, and Resource Bindings.
-- Strictly additive: preserves 100% of existing source_connection, connector_credential, and oauth_exchanged_grant rows.

CREATE TABLE IF NOT EXISTS integration_parent_account (
  id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  provider_family TEXT NOT NULL,
  connector_id TEXT NOT NULL,
  auth_strategy TEXT NOT NULL,
  principal_label TEXT NOT NULL,
  lifecycle_state TEXT NOT NULL CHECK (lifecycle_state IN (
    'AUTHENTICATING',
    'AUTHENTICATED',
    'DISCOVERY_PENDING',
    'DISCOVERY_FAILED_RETRYABLE',
    'RESOURCE_SELECTION_REQUIRED',
    'ACTIVE',
    'DEGRADED',
    'REFRESH_REQUIRED',
    'REAUTHORIZATION_REQUIRED',
    'REVOKED'
  )),
  execution_mode TEXT NOT NULL CHECK (execution_mode IN ('synthetic', 'live')),
  endpoint_url TEXT,
  last_discovered_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ,
  last_error_code TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_integration_parent_account_ws
  ON integration_parent_account (workspace_id, provider_family, lifecycle_state);

CREATE TABLE IF NOT EXISTS integration_discovered_resource (
  id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  parent_account_id UUID NOT NULL REFERENCES integration_parent_account(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  display_name TEXT NOT NULL,
  parent_org_name TEXT,
  queryable BOOLEAN NOT NULL DEFAULT TRUE,
  unavailable_reason TEXT,
  capabilities_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, parent_account_id, resource_id)
);

CREATE INDEX IF NOT EXISTS idx_integration_discovered_resource_parent
  ON integration_discovered_resource (workspace_id, parent_account_id);

CREATE TABLE IF NOT EXISTS integration_resource_binding (
  id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  parent_account_id UUID NOT NULL REFERENCES integration_parent_account(id) ON DELETE CASCADE,
  source_connection_id UUID NOT NULL,
  connector_id TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  display_name TEXT NOT NULL,
  selected_datasets_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  sync_window_days INTEGER NOT NULL DEFAULT 30 CHECK (sync_window_days BETWEEN 1 AND 365),
  status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'revoked', 'error')),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  UNIQUE (workspace_id, parent_account_id, resource_id)
);

CREATE INDEX IF NOT EXISTS idx_integration_resource_binding_ws
  ON integration_resource_binding (workspace_id, parent_account_id, status);
