-- Refuse history loss. Only an empty/disposable schema can roll back 026_attention_sla_policy.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM attention_sla_policy)
     OR EXISTS (SELECT 1 FROM attention_sla_policy_revision) THEN
    RAISE EXCEPTION 'cannot roll back nonempty attention SLA policy history';
  END IF;
END $$;

ALTER TABLE attention_obligation
  DROP CONSTRAINT attention_obligation_policy_snapshot_fk;

DROP TABLE attention_sla_policy;
DROP TABLE attention_sla_policy_revision;
DROP FUNCTION attention_sla_policy_pointer_truncate_guard();
DROP FUNCTION attention_sla_policy_pointer_guard();
