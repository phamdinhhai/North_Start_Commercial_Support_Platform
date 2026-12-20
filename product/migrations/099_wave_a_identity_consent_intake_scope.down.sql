-- 099_wave_a_identity_consent_intake_scope.down.sql
DROP INDEX IF EXISTS idx_media_asset_ws_provider_ref_active;
DROP TABLE IF EXISTS crm_customer_consent_preference;
DROP TABLE IF EXISTS workspace_resource_assignment;
DROP TABLE IF EXISTS crm_import_batch_row;
DROP TABLE IF EXISTS crm_import_batch;
DROP INDEX IF EXISTS idx_crm_identity_candidate_pending_dedup;
ALTER TABLE crm_identity_candidate DROP CONSTRAINT IF EXISTS crm_identity_candidate_window_days_check;
ALTER TABLE crm_identity_candidate
  ADD CONSTRAINT crm_identity_candidate_window_days_check CHECK (window_days BETWEEN 1 AND 365);
DROP INDEX IF EXISTS idx_crm_contact_point_ws_hmac;
ALTER TABLE crm_contact_point
  DROP COLUMN IF EXISTS replaced_by_id,
  DROP COLUMN IF EXISTS is_active,
  DROP COLUMN IF EXISTS contact_owner_relation,
  DROP COLUMN IF EXISTS contact_hmac;
DROP TABLE IF EXISTS conversation_assignment;
DROP TABLE IF EXISTS conversation_mutable_context;
ALTER TABLE source_receipt DROP CONSTRAINT IF EXISTS source_receipt_quarantine_reason_check;
ALTER TABLE source_receipt
  ADD CONSTRAINT source_receipt_quarantine_reason_check
  CHECK (quarantine_reason IS NULL OR quarantine_reason = 'UNKNOWN_NATIVE_ID');
