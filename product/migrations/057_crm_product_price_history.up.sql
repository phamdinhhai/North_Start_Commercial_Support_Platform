CREATE TABLE crm_product_price_revision (
  id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  product_id UUID NOT NULL,
  price_minor BIGINT NOT NULL CHECK (price_minor >= 0),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT crm_product_price_revision_product_fk
    FOREIGN KEY (product_id) REFERENCES crm_product_catalog(id) ON DELETE RESTRICT
);
CREATE INDEX idx_crm_product_price_revision_scope
  ON crm_product_price_revision (workspace_id, product_id, effective_from DESC, id DESC);
