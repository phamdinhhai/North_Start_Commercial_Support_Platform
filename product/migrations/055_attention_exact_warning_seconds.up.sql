-- 055_attention_exact_warning_seconds — §22 Exact SLA breach warning threshold persistence
--
-- Guardrails:
--   - Additive nullable column preserves backward compatibility with legacy percentage-only
--     policy revisions (NULL falls back to breach_warning_ratio_percent).
--   - Positive integer check enforced at DB boundary; upper bound (< minTarget) enforced in
--     domain validation (`validatePolicySnapshot`).
--   - `attention_sla_policy_revision` remains append-only immutable snapshot history (I-05).

ALTER TABLE attention_sla_policy_revision
  ADD COLUMN breach_warning_elapsed_seconds INTEGER NULL
    CHECK (breach_warning_elapsed_seconds IS NULL OR breach_warning_elapsed_seconds >= 1);
