-- 049_revenue_orders_payments_attribution — M4 / J08 Closed-Loop Revenue Continuity,
-- Order/Payment Evidence & Multi-Model Attribution (ADR-008).
--
-- Canonical invariants enforced:
--   I-01 / ADR-008: Commercial Outcome (Won) != Order != Payment Evidence != Verified Revenue
--   I-05: Append-only payment evidence (refunds are separate rows; corroboration guarded by
--         version + atomic audit_record) and strictly immutable attribution_record history
--   I-07 & I-09: Composite FK (lead_id, workspace_id) -> lead(id, workspace_id) preserves
--         stable Lead ID & workspace isolation
--   I-08: Currency kept explicit per row; mixed currencies never summed; uncorroborated
--         payments never count as verified revenue

CREATE TABLE crm_order (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  lead_id            UUID NOT NULL,
  deal_id            UUID NULL,
  customer_id        UUID NULL,
  external_order_ref TEXT NULL
    CHECK (external_order_ref IS NULL OR (length(external_order_ref) BETWEEN 1 AND 256 AND external_order_ref !~ '[[:cntrl:]]')),
  source_system      TEXT NOT NULL DEFAULT 'native_crm'
    CHECK (source_system IN ('native_crm', 'pancake_pos', 'external_crm')),
  order_status       TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (order_status IN ('draft', 'confirmed', 'partially_paid', 'paid', 'cancelled', 'refunded')),
  gross_amount_minor BIGINT NOT NULL CHECK (gross_amount_minor >= 0),
  currency           TEXT NOT NULL DEFAULT 'VND' CHECK (currency ~ '^[A-Z]{3}$'),
  notes              TEXT NULL CHECK (notes IS NULL OR length(notes) <= 2000),
  created_by         TEXT NOT NULL
    CHECK (length(created_by) BETWEEN 1 AND 128 AND created_by !~ '[[:cntrl:]]'),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (lead_id, workspace_id) REFERENCES lead(id, workspace_id) ON DELETE CASCADE
);

CREATE INDEX idx_crm_order_workspace_lead
  ON crm_order (workspace_id, lead_id, created_at DESC, id DESC);

CREATE INDEX idx_crm_order_workspace_created
  ON crm_order (workspace_id, created_at DESC, id DESC);

CREATE INDEX idx_crm_order_workspace_status
  ON crm_order (workspace_id, order_status, currency);

CREATE TABLE crm_payment_evidence (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        TEXT NOT NULL REFERENCES workspace(id),
  order_id            UUID NOT NULL REFERENCES crm_order(id),
  entry_kind          TEXT NOT NULL CHECK (entry_kind IN ('payment', 'refund')),
  amount_minor        BIGINT NOT NULL CHECK (amount_minor > 0),
  currency            TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  payment_method      TEXT NOT NULL
    CHECK (payment_method IN ('bank_transfer', 'cash', 'card', 'cod', 'other')),
  verification_status TEXT NOT NULL DEFAULT 'claimed'
    CHECK (verification_status IN ('claimed', 'corroborated', 'disputed')),
  evidence_ref        TEXT NOT NULL
    CHECK (length(evidence_ref) BETWEEN 1 AND 512 AND evidence_ref !~ '[[:cntrl:]]'),
  recorded_by         TEXT NOT NULL
    CHECK (length(recorded_by) BETWEEN 1 AND 128 AND recorded_by !~ '[[:cntrl:]]'),
  verified_by         TEXT NULL
    CHECK (verified_by IS NULL OR (length(verified_by) BETWEEN 1 AND 128 AND verified_by !~ '[[:cntrl:]]')),
  verified_at         TIMESTAMPTZ NULL,
  occurred_at         TIMESTAMPTZ NULL,
  version             INT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, order_id) REFERENCES crm_order(workspace_id, id),
  CONSTRAINT crm_payment_evidence_verification_consistency CHECK (
    (verification_status = 'corroborated' AND verified_by IS NOT NULL AND verified_at IS NOT NULL)
    OR (verification_status <> 'corroborated' AND verified_by IS NULL AND verified_at IS NULL)
  )
);

CREATE INDEX idx_crm_payment_evidence_order
  ON crm_payment_evidence (workspace_id, order_id, created_at ASC, id ASC);

CREATE INDEX idx_crm_payment_evidence_status
  ON crm_payment_evidence (workspace_id, verification_status, created_at DESC);

CREATE FUNCTION protect_payment_evidence_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'payment evidence history is append-only; append a refund row instead of deleting';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.id <> NEW.id
      OR OLD.workspace_id <> NEW.workspace_id
      OR OLD.order_id <> NEW.order_id
      OR OLD.entry_kind <> NEW.entry_kind
      OR OLD.amount_minor <> NEW.amount_minor
      OR OLD.currency <> NEW.currency
      OR OLD.payment_method <> NEW.payment_method
      OR OLD.recorded_by <> NEW.recorded_by
      OR OLD.occurred_at IS DISTINCT FROM NEW.occurred_at
      OR OLD.created_at <> NEW.created_at THEN
      RAISE EXCEPTION 'payment evidence core fields are immutable';
    END IF;

    IF OLD.verification_status <> 'claimed'
      OR NEW.verification_status NOT IN ('corroborated', 'disputed')
      OR NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'payment evidence only permits a version-guarded transition from claimed to corroborated or disputed';
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END $$;

CREATE TRIGGER protect_crm_payment_evidence_mutation
  BEFORE UPDATE OR DELETE ON crm_payment_evidence
  FOR EACH ROW EXECUTE FUNCTION protect_payment_evidence_history();

CREATE TRIGGER no_truncate_crm_payment_evidence
  BEFORE TRUNCATE ON crm_payment_evidence
  FOR EACH STATEMENT EXECUTE FUNCTION protect_payment_evidence_history();

CREATE TABLE attribution_record (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id               TEXT NOT NULL REFERENCES workspace(id),
  order_id                   UUID NOT NULL REFERENCES crm_order(id),
  lead_id                    UUID NOT NULL,
  model_version              TEXT NOT NULL DEFAULT 'adr008-v1'
    CHECK (length(model_version) BETWEEN 1 AND 64 AND model_version !~ '[[:cntrl:]]'),
  last_qualifying_channel    TEXT NOT NULL
    CHECK (length(last_qualifying_channel) BETWEEN 1 AND 64 AND last_qualifying_channel !~ '[[:cntrl:]]'),
  first_touch_channel        TEXT NOT NULL
    CHECK (length(first_touch_channel) BETWEEN 1 AND 64 AND first_touch_channel !~ '[[:cntrl:]]'),
  campaign_ref               TEXT NULL
    CHECK (campaign_ref IS NULL OR (length(campaign_ref) BETWEEN 1 AND 256 AND campaign_ref !~ '[[:cntrl:]]')),
  window_days                INT NOT NULL DEFAULT 30 CHECK (window_days BETWEEN 1 AND 365),
  corroborated_revenue_minor BIGINT NOT NULL,
  currency                   TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status                     TEXT NOT NULL CHECK (status IN ('attributed', 'unknown')),
  unknown_reason             TEXT NULL
    CHECK (unknown_reason IS NULL OR (length(unknown_reason) BETWEEN 1 AND 128 AND unknown_reason !~ '[[:cntrl:]]')),
  computed_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, order_id) REFERENCES crm_order(workspace_id, id),
  FOREIGN KEY (lead_id, workspace_id) REFERENCES lead(id, workspace_id)
);

CREATE INDEX idx_attribution_record_order
  ON attribution_record (workspace_id, order_id, computed_at DESC, id DESC);

CREATE INDEX idx_attribution_record_workspace_computed
  ON attribution_record (workspace_id, computed_at DESC, model_version);

CREATE TRIGGER immutable_attribution_record
  BEFORE UPDATE OR DELETE ON attribution_record
  FOR EACH ROW EXECUTE FUNCTION protect_source_history();

CREATE TRIGGER no_truncate_attribution_record
  BEFORE TRUNCATE ON attribution_record
  FOR EACH STATEMENT EXECUTE FUNCTION protect_source_history();
