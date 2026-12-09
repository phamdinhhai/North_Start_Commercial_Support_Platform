-- 052_wave7_crm_flexibility_and_governance — Wave 7 CRM Flexibility, Versioning, Branches, Rotting & Smart Views
-- Canonical invariants enforced:
--   I-01 & I-02: Separate Branch, Deal, Lead, Customer entities (never collapsed)
--   I-05: Append-only versioned workspace config snapshots (UPDATE/DELETE prohibited) & deal stage history
--   I-06 & ADR-012: Repeat-purchase episodes create new Deals linked via parent_deal_id (never auto-merge/overwrite)
--   I-08: Deal stage history records explicit unknown_exceptions when mandatory exit fields are honestly UNKNOWN
--   ADR-011 (CE-1): Deal stage, sub_status_category, and sub_status_reason never mutate canonical Lead CommercialState

-- 1. Extend crm_workspace_profile with starter kit, versioning, layout preset, branch toggle & SLA rotting defaults
ALTER TABLE crm_workspace_profile
  ADD COLUMN IF NOT EXISTS starter_kit_key TEXT NOT NULL DEFAULT 'education_training'
    CHECK (length(starter_kit_key) BETWEEN 1 AND 64 AND starter_kit_key !~ '[[:cntrl:]]'),
  ADD COLUMN IF NOT EXISTS config_version INTEGER NOT NULL DEFAULT 1
    CHECK (config_version >= 1),
  ADD COLUMN IF NOT EXISTS layout_preset TEXT NOT NULL DEFAULT 'standard_cockpit'
    CHECK (layout_preset IN ('standard_cockpit', 'telesales_high_velocity', 'consultative_b2b')),
  ADD COLUMN IF NOT EXISTS branches_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sla_rotting_defaults JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(sla_rotting_defaults) = 'object');

-- 2. Append-only versioned workspace CRM configuration snapshots (I-05)
CREATE TABLE crm_workspace_config_version (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id         TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  version              INTEGER NOT NULL CHECK (version >= 1),
  starter_kit_key      TEXT NOT NULL
    CHECK (length(starter_kit_key) BETWEEN 1 AND 64 AND starter_kit_key !~ '[[:cntrl:]]'),
  display_name         TEXT NOT NULL
    CHECK (length(display_name) BETWEEN 1 AND 200 AND display_name !~ '[[:cntrl:]]'),
  operating_mode       TEXT NOT NULL
    CHECK (operating_mode IN ('native_crm', 'crm_connected')),
  custom_fields        JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(custom_fields) = 'array'),
  pipelines            JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(pipelines) = 'array'),
  layout_preset        TEXT NOT NULL DEFAULT 'standard_cockpit'
    CHECK (layout_preset IN ('standard_cockpit', 'telesales_high_velocity', 'consultative_b2b')),
  branches_enabled     BOOLEAN NOT NULL DEFAULT false,
  sla_rotting_defaults JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(sla_rotting_defaults) = 'object'),
  change_summary       TEXT CHECK (change_summary IS NULL OR length(change_summary) <= 1000),
  impact_preview       JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(impact_preview) = 'object'),
  published_by         TEXT NOT NULL
    CHECK (length(published_by) BETWEEN 1 AND 128 AND published_by !~ '[[:cntrl:]]'),
  published_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, version)
);

CREATE INDEX idx_crm_workspace_config_version_lookup
  ON crm_workspace_config_version (workspace_id, version DESC);

CREATE OR REPLACE FUNCTION enforce_wave7_config_version_append_only() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'crm_workspace_config_version is append-only (UPDATE/DELETE prohibited)';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_crm_workspace_config_version_append_only
  BEFORE UPDATE OR DELETE ON crm_workspace_config_version
  FOR EACH ROW EXECUTE FUNCTION enforce_wave7_config_version_append_only();

-- 3. Optional Branch / Campus organizational unit (opt-in via crm_workspace_profile.branches_enabled)
CREATE TABLE crm_branch (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  code         TEXT NOT NULL
    CHECK (length(code) BETWEEN 1 AND 64 AND code !~ '[[:cntrl:]]'),
  name         TEXT NOT NULL
    CHECK (length(name) BETWEEN 1 AND 200 AND name !~ '[[:cntrl:]]'),
  timezone     TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh'
    CHECK (length(timezone) BETWEEN 1 AND 64 AND timezone !~ '[[:cntrl:]]'),
  active       BOOLEAN NOT NULL DEFAULT true,
  created_by   TEXT NOT NULL
    CHECK (length(created_by) BETWEEN 1 AND 128 AND created_by !~ '[[:cntrl:]]'),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, code),
  UNIQUE (workspace_id, id)
);

CREATE INDEX idx_crm_branch_workspace
  ON crm_branch (workspace_id, active, code);

-- 4. Extend crm_deal with sub-status taxonomy, stage entry timestamp, branch scope & repeat-purchase lineage
ALTER TABLE crm_deal
  ADD COLUMN IF NOT EXISTS sub_status_category TEXT NOT NULL DEFAULT 'active'
    CHECK (sub_status_category IN ('active', 'delay', 'cancel')),
  ADD COLUMN IF NOT EXISTS sub_status_reason TEXT
    CHECK (sub_status_reason IS NULL OR (length(sub_status_reason) BETWEEN 1 AND 200 AND sub_status_reason !~ '[[:cntrl:]]')),
  ADD COLUMN IF NOT EXISTS stage_entered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS branch_id UUID,
  ADD COLUMN IF NOT EXISTS episode_kind TEXT NOT NULL DEFAULT 'initial'
    CHECK (episode_kind IN ('initial', 'repeat_purchase', 'renewal')),
  ADD COLUMN IF NOT EXISTS parent_deal_id UUID,
  ADD CONSTRAINT fk_crm_deal_branch
    FOREIGN KEY (workspace_id, branch_id) REFERENCES crm_branch(workspace_id, id) ON DELETE SET NULL (branch_id),
  ADD CONSTRAINT fk_crm_deal_parent_deal
    FOREIGN KEY (workspace_id, parent_deal_id) REFERENCES crm_deal(workspace_id, id) ON DELETE SET NULL (parent_deal_id),
  ADD CONSTRAINT chk_crm_deal_parent_not_self
    CHECK (parent_deal_id IS NULL OR parent_deal_id <> id);

CREATE INDEX idx_crm_deal_branch
  ON crm_deal (workspace_id, branch_id)
  WHERE branch_id IS NOT NULL;

CREATE INDEX idx_crm_deal_parent
  ON crm_deal (workspace_id, parent_deal_id)
  WHERE parent_deal_id IS NOT NULL;

CREATE INDEX idx_crm_deal_stage_entered
  ON crm_deal (workspace_id, pipeline_id, stage_key, stage_entered_at);

-- 5. Extend crm_deal_stage_history with sub-status transitions, config version & I-08 unknown exceptions
ALTER TABLE crm_deal_stage_history
  ADD COLUMN IF NOT EXISTS from_sub_status_category TEXT
    CHECK (from_sub_status_category IS NULL OR from_sub_status_category IN ('active', 'delay', 'cancel')),
  ADD COLUMN IF NOT EXISTS to_sub_status_category TEXT NOT NULL DEFAULT 'active'
    CHECK (to_sub_status_category IN ('active', 'delay', 'cancel')),
  ADD COLUMN IF NOT EXISTS to_sub_status_reason TEXT
    CHECK (to_sub_status_reason IS NULL OR (length(to_sub_status_reason) <= 200 AND to_sub_status_reason !~ '[[:cntrl:]]')),
  ADD COLUMN IF NOT EXISTS config_version INTEGER NOT NULL DEFAULT 1
    CHECK (config_version >= 1),
  ADD COLUMN IF NOT EXISTS unknown_exceptions JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(unknown_exceptions) = 'object');

CREATE INDEX idx_crm_deal_stage_history_workspace_recorded
  ON crm_deal_stage_history (workspace_id, pipeline_id, recorded_at DESC);

-- 6. Extend crm_lead_extension with optional branch_id
ALTER TABLE crm_lead_extension
  ADD COLUMN IF NOT EXISTS branch_id UUID,
  ADD CONSTRAINT fk_crm_lead_extension_branch
    FOREIGN KEY (workspace_id, branch_id) REFERENCES crm_branch(workspace_id, id) ON DELETE SET NULL (branch_id);

CREATE INDEX idx_crm_lead_extension_branch
  ON crm_lead_extension (workspace_id, branch_id)
  WHERE branch_id IS NOT NULL;

-- 7. Personal & workspace-shared Smart Views (Layer 5 Personal Preferences + Layer 3/4 Shared Views)
CREATE TABLE crm_smart_view (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  owner_user_id TEXT
    CHECK (owner_user_id IS NULL OR (length(owner_user_id) BETWEEN 1 AND 128 AND owner_user_id !~ '[[:cntrl:]]')),
  scope         TEXT NOT NULL CHECK (scope IN ('personal', 'workspace')),
  entity_kind   TEXT NOT NULL DEFAULT 'lead' CHECK (entity_kind IN ('lead', 'deal')),
  name          TEXT NOT NULL
    CHECK (length(name) BETWEEN 1 AND 160 AND name !~ '[[:cntrl:]]'),
  filters       JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(filters) = 'object'),
  display_prefs JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(display_prefs) = 'object'),
  is_pinned     BOOLEAN NOT NULL DEFAULT false,
  created_by    TEXT NOT NULL
    CHECK (length(created_by) BETWEEN 1 AND 128 AND created_by !~ '[[:cntrl:]]'),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_crm_smart_view_scope_owner CHECK (
    (scope = 'workspace' AND owner_user_id IS NULL) OR
    (scope = 'personal' AND owner_user_id IS NOT NULL)
  )
);

CREATE INDEX idx_crm_smart_view_workspace
  ON crm_smart_view (workspace_id, scope, entity_kind, is_pinned DESC, updated_at DESC);

CREATE INDEX idx_crm_smart_view_owner
  ON crm_smart_view (workspace_id, owner_user_id, entity_kind)
  WHERE owner_user_id IS NOT NULL;
