-- Migration 097: Pancake & Inbox Scale Performance Indexes (§9)
-- Additive, reversible B-tree & partial expression indexes eliminating sequential scans
-- across 37k / 100k / 1M+ message workspaces without weakening tenant isolation or provenance.

CREATE INDEX IF NOT EXISTS idx_crm_customer_ws_pancake_native_key
  ON crm_customer (workspace_id, (custom_fields->>'pancakeNativeKey'))
  WHERE custom_fields->>'pancakeNativeKey' IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_crm_customer_ws_pancake_page_psid
  ON crm_customer (workspace_id, (custom_fields->>'pancakePageId'), (custom_fields->>'pancakePsid'))
  WHERE custom_fields->>'pancakePageId' IS NOT NULL AND custom_fields->>'pancakePsid' IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_crm_customer_ws_pancake_page_psid_pair
  ON crm_customer (workspace_id, ((custom_fields->>'pancakePageId') || '::' || COALESCE(custom_fields->>'pancakePsid', '')))
  WHERE custom_fields->>'pancakePageId' IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_media_asset_ws_provider_ref
  ON media_asset_record (workspace_id, provider, source_object_ref)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_source_receipt_ws_conn_conv_created
  ON source_receipt (workspace_id, connection_id, conversation_id, created_at DESC, id DESC)
  WHERE conversation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_source_receipt_ws_conv_created
  ON source_receipt (workspace_id, conversation_id, created_at DESC, id DESC)
  WHERE conversation_id IS NOT NULL;
