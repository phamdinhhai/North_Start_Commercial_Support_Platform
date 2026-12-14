DROP INDEX IF EXISTS idx_attribution_record_causal_latest;
DROP INDEX IF EXISTS idx_attribution_record_order_model_rev;

ALTER TABLE attribution_record
  DROP COLUMN IF EXISTS revision_seq;
