-- 064_w1_direct_order_lines_and_quotes — Ratified CCX W1 (OD-01 + OD-07-W1) & GR02-F-04 Idempotency.
--
-- Delivers strictly bounded W1 capabilities:
--   W1-1: Direct Customer Order (crm_order.lead_id nullable; lead_id OR customer_id required;
--         attribution_record.lead_id nullable for honest DIRECT_CUSTOMER_ORDER_NO_LEAD)
--   W1-2: Typed Line Items & Immutable Price Snapshots (crm_order_line_item + protect_source_history)
--   W1-3: Optional Versioned Quote (crm_quote + crm_quote_line_item + idempotent conversion)
--   GR02-F-04: Workspace-scoped idempotency keys & request fingerprints on orders and payments

ALTER TABLE crm_product_price_revision
  ADD CONSTRAINT crm_product_price_revision_workspace_id_unique
  UNIQUE (workspace_id, id);

ALTER TABLE crm_order
  ALTER COLUMN lead_id DROP NOT NULL;

ALTER TABLE crm_order
  ADD CONSTRAINT crm_order_subject_required
  CHECK (lead_id IS NOT NULL OR customer_id IS NOT NULL);

ALTER TABLE crm_order
  ADD CONSTRAINT crm_order_workspace_customer_fk
  FOREIGN KEY (workspace_id, customer_id) REFERENCES crm_customer(workspace_id, id);

ALTER TABLE crm_order
  ADD COLUMN order_model TEXT NOT NULL DEFAULT 'legacy_gross'
    CHECK (order_model IN ('legacy_gross', 'itemized_w1')),
  ADD COLUMN subtotal_minor BIGINT NULL
    CHECK (subtotal_minor IS NULL OR subtotal_minor >= 0),
  ADD COLUMN discount_minor BIGINT NOT NULL DEFAULT 0
    CHECK (discount_minor >= 0),
  ADD COLUMN quote_id UUID NULL,
  ADD COLUMN idempotency_key TEXT NULL
    CHECK (idempotency_key IS NULL OR (length(idempotency_key) BETWEEN 1 AND 128 AND idempotency_key !~ '[[:cntrl:]]')),
  ADD COLUMN request_fingerprint TEXT NULL
    CHECK (request_fingerprint IS NULL OR (length(request_fingerprint) BETWEEN 1 AND 128 AND request_fingerprint !~ '[[:cntrl:]]'));

CREATE UNIQUE INDEX idx_crm_order_workspace_idempotency
  ON crm_order (workspace_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX idx_crm_order_workspace_customer
  ON crm_order (workspace_id, customer_id, created_at DESC, id DESC)
  WHERE customer_id IS NOT NULL;

ALTER TABLE crm_payment_evidence
  ADD COLUMN idempotency_key TEXT NULL
    CHECK (idempotency_key IS NULL OR (length(idempotency_key) BETWEEN 1 AND 128 AND idempotency_key !~ '[[:cntrl:]]')),
  ADD COLUMN request_fingerprint TEXT NULL
    CHECK (request_fingerprint IS NULL OR (length(request_fingerprint) BETWEEN 1 AND 128 AND request_fingerprint !~ '[[:cntrl:]]'));

CREATE UNIQUE INDEX idx_crm_payment_workspace_idempotency
  ON crm_payment_evidence (workspace_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE attribution_record
  ALTER COLUMN lead_id DROP NOT NULL;

CREATE TABLE crm_order_line_item (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id           TEXT NOT NULL REFERENCES workspace(id),
  order_id               UUID NOT NULL,
  line_index             INT NOT NULL CHECK (line_index >= 1),
  product_id             UUID NULL,
  price_revision_id      UUID NULL,
  product_code_snapshot  TEXT NOT NULL
    CHECK (length(product_code_snapshot) BETWEEN 1 AND 64 AND product_code_snapshot !~ '[[:cntrl:]]'),
  product_name_snapshot  TEXT NOT NULL
    CHECK (length(product_name_snapshot) BETWEEN 1 AND 200 AND product_name_snapshot !~ '[[:cntrl:]]'),
  description_snapshot   TEXT NULL CHECK (description_snapshot IS NULL OR length(description_snapshot) <= 1000),
  unit_label_snapshot    TEXT NULL
    CHECK (unit_label_snapshot IS NULL OR (length(unit_label_snapshot) BETWEEN 1 AND 120 AND unit_label_snapshot !~ '[[:cntrl:]]')),
  quantity               INT NOT NULL CHECK (quantity > 0),
  unit_price_minor       BIGINT NOT NULL CHECK (unit_price_minor >= 0),
  discount_minor         BIGINT NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  line_total_minor       BIGINT NOT NULL CHECK (line_total_minor >= 0),
  currency               TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, order_id, line_index),
  FOREIGN KEY (workspace_id, order_id) REFERENCES crm_order(workspace_id, id),
  FOREIGN KEY (workspace_id, product_id) REFERENCES crm_product_catalog(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, price_revision_id) REFERENCES crm_product_price_revision(workspace_id, id) ON DELETE RESTRICT
);

CREATE INDEX idx_crm_order_line_item_order
  ON crm_order_line_item (workspace_id, order_id, line_index ASC);

CREATE TRIGGER immutable_crm_order_line_item
  BEFORE UPDATE OR DELETE ON crm_order_line_item
  FOR EACH ROW EXECUTE FUNCTION protect_source_history();

CREATE TRIGGER no_truncate_crm_order_line_item
  BEFORE TRUNCATE ON crm_order_line_item
  FOR EACH STATEMENT EXECUTE FUNCTION protect_source_history();

CREATE TABLE crm_quote (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id               TEXT NOT NULL REFERENCES workspace(id),
  customer_id                UUID NOT NULL,
  lead_id                    UUID NULL,
  deal_id                    UUID NULL,
  quote_number               TEXT NOT NULL
    CHECK (length(quote_number) BETWEEN 1 AND 64 AND quote_number !~ '[[:cntrl:]]'),
  version_no                 INT NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  parent_quote_id            UUID NULL,
  status                     TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'issued', 'accepted', 'superseded', 'cancelled', 'converted')),
  currency                   TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  subtotal_minor             BIGINT NOT NULL CHECK (subtotal_minor >= 0),
  discount_minor             BIGINT NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  total_minor                BIGINT NOT NULL CHECK (total_minor >= 0),
  valid_until                TIMESTAMPTZ NULL,
  notes                      TEXT NULL CHECK (notes IS NULL OR length(notes) <= 2000),
  issued_at                  TIMESTAMPTZ NULL,
  issued_by                  TEXT NULL
    CHECK (issued_by IS NULL OR (length(issued_by) BETWEEN 1 AND 128 AND issued_by !~ '[[:cntrl:]]')),
  accepted_at                TIMESTAMPTZ NULL,
  accepted_by                TEXT NULL
    CHECK (accepted_by IS NULL OR (length(accepted_by) BETWEEN 1 AND 128 AND accepted_by !~ '[[:cntrl:]]')),
  converted_order_id         UUID NULL,
  conversion_idempotency_key TEXT NULL
    CHECK (conversion_idempotency_key IS NULL OR (length(conversion_idempotency_key) BETWEEN 1 AND 128 AND conversion_idempotency_key !~ '[[:cntrl:]]')),
  created_by                 TEXT NOT NULL
    CHECK (length(created_by) BETWEEN 1 AND 128 AND created_by !~ '[[:cntrl:]]'),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, quote_number, version_no),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES crm_customer(workspace_id, id),
  FOREIGN KEY (lead_id, workspace_id) REFERENCES lead(id, workspace_id),
  FOREIGN KEY (workspace_id, deal_id) REFERENCES crm_deal(workspace_id, id),
  FOREIGN KEY (workspace_id, parent_quote_id) REFERENCES crm_quote(workspace_id, id),
  FOREIGN KEY (workspace_id, converted_order_id) REFERENCES crm_order(workspace_id, id)
);

CREATE INDEX idx_crm_quote_workspace_customer
  ON crm_quote (workspace_id, customer_id, created_at DESC, id DESC);

CREATE INDEX idx_crm_quote_workspace_created
  ON crm_quote (workspace_id, created_at DESC, id DESC);

CREATE UNIQUE INDEX idx_crm_quote_conversion_idempotency
  ON crm_quote (workspace_id, conversion_idempotency_key)
  WHERE conversion_idempotency_key IS NOT NULL;

ALTER TABLE crm_order
  ADD CONSTRAINT crm_order_workspace_quote_fk
  FOREIGN KEY (workspace_id, quote_id) REFERENCES crm_quote(workspace_id, id);

CREATE TABLE crm_quote_line_item (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id           TEXT NOT NULL REFERENCES workspace(id),
  quote_id               UUID NOT NULL,
  line_index             INT NOT NULL CHECK (line_index >= 1),
  product_id             UUID NULL,
  price_revision_id      UUID NULL,
  product_code_snapshot  TEXT NOT NULL
    CHECK (length(product_code_snapshot) BETWEEN 1 AND 64 AND product_code_snapshot !~ '[[:cntrl:]]'),
  product_name_snapshot  TEXT NOT NULL
    CHECK (length(product_name_snapshot) BETWEEN 1 AND 200 AND product_name_snapshot !~ '[[:cntrl:]]'),
  description_snapshot   TEXT NULL CHECK (description_snapshot IS NULL OR length(description_snapshot) <= 1000),
  unit_label_snapshot    TEXT NULL
    CHECK (unit_label_snapshot IS NULL OR (length(unit_label_snapshot) BETWEEN 1 AND 120 AND unit_label_snapshot !~ '[[:cntrl:]]')),
  quantity               INT NOT NULL CHECK (quantity > 0),
  unit_price_minor       BIGINT NOT NULL CHECK (unit_price_minor >= 0),
  discount_minor         BIGINT NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  line_total_minor       BIGINT NOT NULL CHECK (line_total_minor >= 0),
  currency               TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, quote_id, line_index),
  FOREIGN KEY (workspace_id, quote_id) REFERENCES crm_quote(workspace_id, id),
  FOREIGN KEY (workspace_id, product_id) REFERENCES crm_product_catalog(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, price_revision_id) REFERENCES crm_product_price_revision(workspace_id, id) ON DELETE RESTRICT
);

CREATE INDEX idx_crm_quote_line_item_quote
  ON crm_quote_line_item (workspace_id, quote_id, line_index ASC);

CREATE TRIGGER immutable_crm_quote_line_item
  BEFORE UPDATE OR DELETE ON crm_quote_line_item
  FOR EACH ROW EXECUTE FUNCTION protect_source_history();

CREATE TRIGGER no_truncate_crm_quote_line_item
  BEFORE TRUNCATE ON crm_quote_line_item
  FOR EACH STATEMENT EXECUTE FUNCTION protect_source_history();
