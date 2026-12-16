-- 055_attention_exact_warning_seconds rollback

ALTER TABLE attention_sla_policy_revision
  DROP COLUMN IF EXISTS breach_warning_elapsed_seconds;
