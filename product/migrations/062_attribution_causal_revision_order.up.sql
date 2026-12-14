-- 062_attribution_causal_revision_order — GR02-F-01 / I-05 causal attribution order.
-- Adds aggregate-scoped authoritative revision_seq allocated under the crm_order FOR UPDATE lock.
-- Existing historical rows intentionally remain revision_seq = NULL (never fabricated);
-- authoritative revisions always sort ahead of legacy NULL rows regardless of timestamp ties or UUID order.
ALTER TABLE attribution_record
  ADD COLUMN revision_seq INTEGER NULL CHECK (revision_seq IS NULL OR revision_seq > 0);

CREATE UNIQUE INDEX idx_attribution_record_order_model_rev
  ON attribution_record (workspace_id, order_id, model_version, revision_seq)
  WHERE revision_seq IS NOT NULL;

CREATE INDEX idx_attribution_record_causal_latest
  ON attribution_record (
    workspace_id,
    order_id,
    model_version,
    (revision_seq IS NULL) ASC,
    revision_seq DESC NULLS LAST,
    computed_at DESC,
    id DESC
  );
