ALTER TABLE crm_product_price_revision
  ADD CONSTRAINT crm_product_price_revision_workspace_product_fk
  FOREIGN KEY (workspace_id, product_id)
  REFERENCES crm_product_catalog (workspace_id, id)
  ON DELETE RESTRICT;

CREATE FUNCTION crm_product_price_revision_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'crm_product_price_revision is append-only (I-05)' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER crm_product_price_revision_immutable
  BEFORE UPDATE OR DELETE ON crm_product_price_revision
  FOR EACH ROW EXECUTE FUNCTION crm_product_price_revision_append_only();

CREATE TRIGGER crm_product_price_revision_no_truncate
  BEFORE TRUNCATE ON crm_product_price_revision
  FOR EACH STATEMENT EXECUTE FUNCTION crm_product_price_revision_append_only();
