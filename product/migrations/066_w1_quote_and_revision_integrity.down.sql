-- Revert 066_w1_quote_and_revision_integrity

ALTER TABLE crm_quote_line_item
  DROP CONSTRAINT IF EXISTS crm_quote_line_item_workspace_product_price_rev_fk;

ALTER TABLE crm_quote_line_item
  ADD CONSTRAINT crm_quote_line_item_workspace_id_price_revision_id_fkey
  FOREIGN KEY (workspace_id, price_revision_id)
  REFERENCES crm_product_price_revision (workspace_id, id)
  ON DELETE RESTRICT;

ALTER TABLE crm_order_line_item
  DROP CONSTRAINT IF EXISTS crm_order_line_item_workspace_product_price_rev_fk;

ALTER TABLE crm_order_line_item
  ADD CONSTRAINT crm_order_line_item_workspace_id_price_revision_id_fkey
  FOREIGN KEY (workspace_id, price_revision_id)
  REFERENCES crm_product_price_revision (workspace_id, id)
  ON DELETE RESTRICT;

ALTER TABLE crm_product_price_revision
  DROP CONSTRAINT IF EXISTS crm_product_price_revision_workspace_product_id_unique;
