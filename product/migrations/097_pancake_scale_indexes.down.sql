-- Revert Migration 097: Pancake & Inbox Scale Performance Indexes

DROP INDEX IF EXISTS idx_source_receipt_ws_conv_created;
DROP INDEX IF EXISTS idx_source_receipt_ws_conn_conv_created;
DROP INDEX IF EXISTS idx_media_asset_ws_provider_ref;
DROP INDEX IF EXISTS idx_crm_customer_ws_pancake_page_psid_pair;
DROP INDEX IF EXISTS idx_crm_customer_ws_pancake_page_psid;
DROP INDEX IF EXISTS idx_crm_customer_ws_pancake_native_key;
