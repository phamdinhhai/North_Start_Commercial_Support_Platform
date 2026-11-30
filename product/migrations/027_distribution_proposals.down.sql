-- Refuse history loss. Only an empty/disposable schema can roll back 027_distribution_proposals.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM distribution_audit)
     OR EXISTS (SELECT 1 FROM distribution_proposal)
     OR EXISTS (SELECT 1 FROM distribution_capacity_bucket)
     OR EXISTS (SELECT 1 FROM distribution_policy_active)
     OR EXISTS (SELECT 1 FROM distribution_policy_revision) THEN
    RAISE EXCEPTION 'cannot roll back nonempty distribution history';
  END IF;
END $$;

DROP TABLE distribution_audit;
DROP TABLE distribution_proposal;
DROP TABLE distribution_capacity_bucket;
DROP TABLE distribution_policy_active;
DROP TABLE distribution_policy_revision;
DROP FUNCTION distribution_proposal_truncate_guard();
DROP FUNCTION distribution_proposal_guard();
DROP FUNCTION distribution_policy_active_truncate_guard();
DROP FUNCTION distribution_policy_active_guard();
DROP FUNCTION distribution_append_only_guard();
