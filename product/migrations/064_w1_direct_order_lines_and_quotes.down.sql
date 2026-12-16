DROP TRIGGER IF EXISTS no_truncate_crm_quote_line_item ON crm_quote_line_item;
DROP TRIGGER IF EXISTS immutable_crm_quote_line_item ON crm_quote_line_item;
DROP TABLE IF EXISTS crm_quote_line_item;

ALTER TABLE crm_order
  DROP CONSTRAINT IF EXISTS crm_order_workspace_quote_fk;

DROP INDEX IF EXISTS idx_crm_quote_conversion_idempotency;
DROP INDEX IF EXISTS idx_crm_quote_workspace_created;
DROP INDEX IF EXISTS idx_crm_quote_workspace_customer;
DROP TABLE IF EXISTS crm_quote;

DROP TRIGGER IF EXISTS no_truncate_crm_order_line_item ON crm_order_line_item;
DROP TRIGGER IF EXISTS immutable_crm_order_line_item ON crm_order_line_item;
DROP TABLE IF EXISTS crm_order_line_item;

ALTER TABLE attribution_record
  ALTER COLUMN lead_id SET NOT NULL;

DROP INDEX IF EXISTS idx_crm_payment_workspace_idempotency;
ALTER TABLE crm_payment_evidence
  DROP COLUMN IF EXISTS request_fingerprint,
  DROP COLUMN IF EXISTS idempotency_key;

DROP INDEX IF EXISTS idx_crm_order_workspace_customer;
DROP INDEX IF EXISTS idx_crm_order_workspace_idempotency;
ALTER TABLE crm_order
  DROP CONSTRAINT IF EXISTS crm_order_workspace_customer_fk,
  DROP CONSTRAINT IF EXISTS crm_order_subject_required,
  DROP COLUMN IF EXISTS request_fingerprint,
  DROP COLUMN IF EXISTS idempotency_key,
  DROP COLUMN IF EXISTS quote_id,
  DROP COLUMN IF EXISTS discount_minor,
  DROP COLUMN IF EXISTS subtotal_minor,
  DROP COLUMN IF EXISTS order_model;

ALTER TABLE crm_order
  ALTER COLUMN lead_id SET NOT NULL;

ALTER TABLE crm_product_price_revision
  DROP CONSTRAINT IF EXISTS crm_product_price_revision_workspace_id_unique;
