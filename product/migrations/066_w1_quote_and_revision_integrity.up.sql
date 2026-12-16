-- 066_w1_quote_and_revision_integrity — Bind W1 line items to (workspace_id, product_id, price_revision_id)
-- so a price revision belonging to Product B in the same workspace can NEVER be referenced by Product A.

ALTER TABLE crm_product_price_revision
  ADD CONSTRAINT crm_product_price_revision_workspace_product_id_unique
  UNIQUE (workspace_id, product_id, id);

ALTER TABLE crm_order_line_item
  DROP CONSTRAINT IF EXISTS crm_order_line_item_workspace_id_price_revision_id_fkey;

ALTER TABLE crm_order_line_item
  ADD CONSTRAINT crm_order_line_item_workspace_product_price_rev_fk
  FOREIGN KEY (workspace_id, product_id, price_revision_id)
  REFERENCES crm_product_price_revision (workspace_id, product_id, id)
  ON DELETE RESTRICT;

ALTER TABLE crm_quote_line_item
  DROP CONSTRAINT IF EXISTS crm_quote_line_item_workspace_id_price_revision_id_fkey;

ALTER TABLE crm_quote_line_item
  ADD CONSTRAINT crm_quote_line_item_workspace_product_price_rev_fk
  FOREIGN KEY (workspace_id, product_id, price_revision_id)
  REFERENCES crm_product_price_revision (workspace_id, product_id, id)
  ON DELETE RESTRICT;
