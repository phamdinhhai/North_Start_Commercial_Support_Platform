-- 028_attention_reconciliation_resolution — Bounded RECONCILIATION_REQUIRED resolution workflow
--
-- Guardrails:
--   - I-05: Append-only history preserved (`attention_event` & `attention_command` remain immutable).
--   - I-08: Adds explicit `RECONCILIATION_HELD_UNKNOWN` deadline_unknown_reason for `hold_unknown`.
--   - Adds `ReconciliationResolved` event kind and `resolve_reconciliation` command operation.
--   - Never mutates `attention_obligation` scope/identity immutability triggers or CE-1 tables.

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
      'ASSIGNEE_CLOCK_UNAVAILABLE',
      'RECONCILIATION_HELD_UNKNOWN'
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
      'ReconciliationResolved',
      'CycleReopened'
    )
  );

ALTER TABLE attention_command
  DROP CONSTRAINT IF EXISTS attention_command_operation_check;

ALTER TABLE attention_command
  ADD CONSTRAINT attention_command_operation_check CHECK (
    operation IN (
      'observe_receipt',
      'close_human',
      'archive',
      'reopen',
      'configure_policy',
      'resolve_reconciliation'
    )
  );

CREATE INDEX idx_attention_obligation_deadline_status
  ON attention_obligation (workspace_id, deadline_status, created_at, id);

CREATE INDEX idx_attention_event_reconciliation_latest
  ON attention_event (workspace_id, obligation_id, recorded_at DESC, id DESC)
  WHERE event_kind = 'AssociationScopeReconciled';
