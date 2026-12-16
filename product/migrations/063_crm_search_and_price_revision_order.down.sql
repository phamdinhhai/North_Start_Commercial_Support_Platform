DROP INDEX IF EXISTS idx_crm_product_price_revision_causal;
DROP INDEX IF EXISTS idx_crm_product_price_revision_order;
ALTER TABLE crm_product_price_revision DROP COLUMN IF EXISTS revision_no;

DROP INDEX IF EXISTS idx_crm_customer_workspace_search;
ALTER TABLE crm_customer DROP COLUMN IF EXISTS display_name_search;
