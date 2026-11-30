-- Refuse rollback if reconciliation resolution history exists (I-05).
DO $$ BEGIN
  IF EXISTS (
       SELECT 1 FROM attention_obligation
        WHERE deadline_unknown_reason = 'RECONCILIATION_HELD_UNKNOWN'
     )
     OR EXISTS (
       SELECT 1 FROM attention_event
        WHERE event_kind = 'ReconciliationResolved'
     )
     OR EXISTS (
       SELECT 1 FROM attention_command
        WHERE operation = 'resolve_reconciliation'
     ) THEN
    RAISE EXCEPTION 'cannot roll back nonempty attention reconciliation resolution history';
  END IF;
END $$;

DROP INDEX IF EXISTS idx_attention_event_reconciliation_latest;
DROP INDEX IF EXISTS idx_attention_obligation_deadline_status;

ALTER TABLE attention_command
  DROP CONSTRAINT IF EXISTS attention_command_operation_check;

ALTER TABLE attention_command
  ADD CONSTRAINT attention_command_operation_check CHECK (
    operation IN (
      'observe_receipt',
      'close_human',
      'archive',
      'reopen',
      'configure_policy'
    )
  );

ALTER TABLE attention_event
  DROP CONSTRAINT IF EXISTS attention_event_event_kind_check;

ALTER TABLE attention_event
  ADD CONSTRAINT attention_event_event_kind_check CHECK (
    event_kind IN (
      'InboundObserved',
      'HumanResponseObserved',
      'BotResponseObserved',
      'ArchiveRequested',
      'PolicySnapshotResolved',
      'DeadlineComputed',
      'EvidenceRejected',
      'AssociationScopeReconciled',
      'CycleReopened'
    )
  );

ALTER TABLE attention_obligation
  DROP CONSTRAINT IF EXISTS attention_obligation_deadline_unknown_reason_check;

ALTER TABLE attention_obligation
  ADD CONSTRAINT attention_obligation_deadline_unknown_reason_check CHECK (
    deadline_unknown_reason IS NULL OR deadline_unknown_reason IN (
      'POLICY_UNCONFIGURED',
      'POLICY_DISABLED',
      'OCCURRED_AT_UNKNOWN',
      'CHRONOLOGY_UNKNOWN',
      'INVALID_TIMEZONE',
      'DST_GAP_AMBIGUOUS',
      'DST_FOLD_AMBIGUOUS',
      'EMPTY_WORKING_SCHEDULE',
      'POLICY_REVISION_CONFLICT',
      'ASSIGNEE_CLOCK_UNAVAILABLE'
    )
  );
