-- 063_crm_search_and_price_revision_order — GR02-B-02/H-05 & GR02-F-02.
-- 1. Deterministic locale-independent Vietnamese search column on crm_customer (works on Alpine musl & Debian ICU).
-- 2. Aggregate-scoped durable revision_no on crm_product_price_revision (existing pre-063 rows stay NULL; never fabricated).
ALTER TABLE crm_customer
  ADD COLUMN display_name_search TEXT NULL;

UPDATE crm_customer
   SET display_name_search = btrim(regexp_replace(
     translate(
       lower(display_name),
       'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ',
       'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd'
     ),
     '\s+', ' ', 'g'
   ))
 WHERE display_name_search IS NULL;

CREATE INDEX idx_crm_customer_workspace_search
  ON crm_customer (workspace_id, display_name_search);

ALTER TABLE crm_product_price_revision
  ADD COLUMN revision_no INTEGER NULL CHECK (revision_no IS NULL OR revision_no > 0);

CREATE UNIQUE INDEX idx_crm_product_price_revision_order
  ON crm_product_price_revision (workspace_id, product_id, revision_no)
  WHERE revision_no IS NOT NULL;

CREATE INDEX idx_crm_product_price_revision_causal
  ON crm_product_price_revision (
    workspace_id,
    product_id,
    (revision_no IS NULL) DESC,
    revision_no ASC NULLS FIRST,
    effective_from ASC,
    id ASC
  );
