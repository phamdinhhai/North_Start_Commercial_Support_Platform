-- Revert 052_wave7_crm_flexibility_and_governance in exact reverse dependency order

-- 7. Drop Smart Views
DROP INDEX IF EXISTS idx_crm_smart_view_owner;
DROP INDEX IF EXISTS idx_crm_smart_view_workspace;
DROP TABLE IF EXISTS crm_smart_view;

-- 6. Revert crm_lead_extension branch_id
DROP INDEX IF EXISTS idx_crm_lead_extension_branch;
ALTER TABLE crm_lead_extension
  DROP CONSTRAINT IF EXISTS fk_crm_lead_extension_branch,
  DROP COLUMN IF EXISTS branch_id;

-- 5. Revert crm_deal_stage_history extensions
DROP INDEX IF EXISTS idx_crm_deal_stage_history_workspace_recorded;
ALTER TABLE crm_deal_stage_history
  DROP COLUMN IF EXISTS unknown_exceptions,
  DROP COLUMN IF EXISTS config_version,
  DROP COLUMN IF EXISTS to_sub_status_reason,
  DROP COLUMN IF EXISTS to_sub_status_category,
  DROP COLUMN IF EXISTS from_sub_status_category;

-- 4. Revert crm_deal extensions
DROP INDEX IF EXISTS idx_crm_deal_stage_entered;
DROP INDEX IF EXISTS idx_crm_deal_parent;
DROP INDEX IF EXISTS idx_crm_deal_branch;
ALTER TABLE crm_deal
  DROP CONSTRAINT IF EXISTS chk_crm_deal_parent_not_self,
  DROP CONSTRAINT IF EXISTS fk_crm_deal_parent_deal,
  DROP CONSTRAINT IF EXISTS fk_crm_deal_branch,
  DROP COLUMN IF EXISTS parent_deal_id,
  DROP COLUMN IF EXISTS episode_kind,
  DROP COLUMN IF EXISTS branch_id,
  DROP COLUMN IF EXISTS stage_entered_at,
  DROP COLUMN IF EXISTS sub_status_reason,
  DROP COLUMN IF EXISTS sub_status_category;

-- 3. Drop crm_branch
DROP INDEX IF EXISTS idx_crm_branch_workspace;
DROP TABLE IF EXISTS crm_branch;

-- 2. Drop append-only config version trigger, function & table
DROP TRIGGER IF EXISTS trg_crm_workspace_config_version_append_only ON crm_workspace_config_version;
DROP FUNCTION IF EXISTS enforce_wave7_config_version_append_only();
DROP INDEX IF EXISTS idx_crm_workspace_config_version_lookup;
DROP TABLE IF EXISTS crm_workspace_config_version;

-- 1. Revert crm_workspace_profile extensions
ALTER TABLE crm_workspace_profile
  DROP COLUMN IF EXISTS sla_rotting_defaults,
  DROP COLUMN IF EXISTS branches_enabled,
  DROP COLUMN IF EXISTS layout_preset,
  DROP COLUMN IF EXISTS config_version,
  DROP COLUMN IF EXISTS starter_kit_key;
