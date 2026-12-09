-- 025_attention_obligation — R4.16.4 Conversation Attention operational persistence (T4164-04)
--
-- Guardrails:
--   - I-01 / I-07: Customer != Lead; native conversation IDs never become LeadId.
--   - I-05: attention_event and attention_command are append-only (UPDATE/DELETE/TRUNCATE forbidden).
--   - I-08 / I-12: Explicit UNKNOWN states; zero speculative backfill of historical receipts.
--   - ADR-009: attention_command stores validated keyed HMAC-SHA256 digests (`{alg,kid,value}`).
--   - OPEN: CE-1 — see ADR-001. Attention lifecycle is operational only; never mutates lead.status.

CREATE TABLE attention_obligation (
  id uuid PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspace(id),
  connection_id uuid NOT NULL,
  native_system text NOT NULL CHECK (native_system IN ('meta', 'pancake')),
  page_id text,
  conversation_id text NOT NULL CHECK (length(conversation_id) BETWEEN 1 AND 512 AND conversation_id !~ '[[:cntrl:]]'),
  conversation_ref_key text NOT NULL CHECK (length(conversation_ref_key) BETWEEN 2 AND 2048 AND conversation_ref_key !~ '[[:cntrl:]]'),
  scope_kind text NOT NULL CHECK (scope_kind IN ('lead', 'unlinked_conversation')),
  lead_scope_key text NOT NULL CHECK (length(lead_scope_key) BETWEEN 1 AND 128 AND lead_scope_key !~ '[[:cntrl:]]'),
  effective_lead_id uuid,
  origin_lead_id uuid,
  cycle_id uuid NOT NULL,
  cycle_no integer NOT NULL CHECK (cycle_no >= 1),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  lifecycle_state text NOT NULL CHECK (
    lifecycle_state IN (
      'OPEN_UNSCHEDULED',
      'OPEN_SCHEDULED',
      'BREACHING',
      'CLOSED_HUMAN',
      'CLOSED_ARCHIVED',
      'UNKNOWN'
    )
  ),
  chronology_status text NOT NULL CHECK (chronology_status IN ('ORDERED', 'UNKNOWN')),
  last_human_close_at timestamptz,
  earliest_unanswered_at timestamptz,
  latest_trusted_inbound_at timestamptz,
  latest_source_sequence text,
  policy_snapshot_id uuid,
  policy_revision integer CHECK (policy_revision IS NULL OR policy_revision >= 1),
  deadline_status text NOT NULL CHECK (
    deadline_status IN ('NOT_APPLICABLE', 'COMPUTED', 'UNKNOWN', 'RECONCILIATION_REQUIRED')
  ),
  due_at timestamptz,
  breach_warning_at timestamptz,
  deadline_unknown_reason text CHECK (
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
  ),
  is_synthetic boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES source_connection(workspace_id, id),
  FOREIGN KEY (effective_lead_id, workspace_id) REFERENCES lead(id, workspace_id),
  FOREIGN KEY (origin_lead_id, workspace_id) REFERENCES lead(id, workspace_id),
  CONSTRAINT attention_obligation_scope_coupling_check CHECK (
    (scope_kind = 'lead' AND effective_lead_id IS NOT NULL AND lead_scope_key = ('lead:' || effective_lead_id::text))
    OR
    (scope_kind = 'unlinked_conversation' AND effective_lead_id IS NULL AND lead_scope_key = 'unlinked:conversation')
  )
);

-- ATT-PG-01: At most one active obligation per (workspace_id, conversation_ref_key, lead_scope_key).
CREATE UNIQUE INDEX uniq_attention_active_scope
  ON attention_obligation (workspace_id, conversation_ref_key, lead_scope_key)
  WHERE lifecycle_state IN ('OPEN_UNSCHEDULED', 'OPEN_SCHEDULED', 'BREACHING', 'UNKNOWN');

CREATE INDEX idx_attention_obligation_workspace_state
  ON attention_obligation (workspace_id, lifecycle_state, created_at, id);

CREATE INDEX idx_attention_obligation_effective_lead
  ON attention_obligation (workspace_id, effective_lead_id, created_at, id)
  WHERE effective_lead_id IS NOT NULL;

CREATE INDEX idx_attention_obligation_origin_lead
  ON attention_obligation (workspace_id, origin_lead_id)
  WHERE origin_lead_id IS NOT NULL;

CREATE INDEX idx_attention_obligation_scope_lookup
  ON attention_obligation (workspace_id, conversation_ref_key, lead_scope_key, updated_at DESC, id DESC);

-- Monotonicity and identity-immutability guard on `attention_obligation`.
CREATE FUNCTION attention_obligation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'attention_obligation rows cannot be deleted or truncated (I-05)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
     OR NEW.connection_id IS DISTINCT FROM OLD.connection_id
     OR NEW.conversation_ref_key IS DISTINCT FROM OLD.conversation_ref_key
     OR NEW.scope_kind IS DISTINCT FROM OLD.scope_kind
     OR NEW.lead_scope_key IS DISTINCT FROM OLD.lead_scope_key
     OR NEW.effective_lead_id IS DISTINCT FROM OLD.effective_lead_id
     OR NEW.origin_lead_id IS DISTINCT FROM OLD.origin_lead_id THEN
    RAISE EXCEPTION 'attention_obligation identity/scope fields are immutable (I-01/I-07)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.revision <> OLD.revision + 1 THEN
    RAISE EXCEPTION 'attention_obligation revision must increment monotonically by 1'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.cycle_no < OLD.cycle_no THEN
    RAISE EXCEPTION 'attention_obligation cycle_no cannot decrease'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.last_human_close_at IS NOT NULL
     AND (NEW.last_human_close_at IS NULL OR NEW.last_human_close_at < OLD.last_human_close_at) THEN
    RAISE EXCEPTION 'attention_obligation last_human_close_at watermark cannot regress'
      USING ERRCODE = 'restrict_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE FUNCTION attention_obligation_truncate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'attention_obligation rows cannot be deleted or truncated (I-05)'
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER guard_attention_obligation_update
  BEFORE UPDATE OR DELETE ON attention_obligation
  FOR EACH ROW EXECUTE FUNCTION attention_obligation_guard();

CREATE TRIGGER guard_attention_obligation_truncate
  BEFORE TRUNCATE ON attention_obligation
  FOR EACH STATEMENT EXECUTE FUNCTION attention_obligation_truncate_guard();

-- Append-only event stream for attention obligations (I-05).
CREATE TABLE attention_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id),
  obligation_id uuid NOT NULL,
  cycle_id uuid NOT NULL,
  event_kind text NOT NULL CHECK (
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
  ),
  connection_id uuid,
  receipt_id text,
  envelope_id uuid,
  occurred_at timestamptz,
  captured_at timestamptz,
  source_sequence text,
  actor_authority text NOT NULL CHECK (
    actor_authority IN (
      'verified_customer_receipt',
      'verified_staff_receipt',
      'verified_bot_receipt',
      'authorized_operator',
      'system_policy'
    )
  ),
  actor_id text,
  reason_code text,
  stale_relative_to_watermark boolean NOT NULL DEFAULT false,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, obligation_id) REFERENCES attention_obligation(workspace_id, id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES source_connection(workspace_id, id),
  FOREIGN KEY (envelope_id) REFERENCES commercial_envelope(id)
);

CREATE INDEX idx_attention_event_obligation
  ON attention_event (workspace_id, obligation_id, recorded_at, id);

CREATE INDEX idx_attention_event_receipt
  ON attention_event (workspace_id, connection_id, receipt_id)
  WHERE receipt_id IS NOT NULL;

-- Append-only command idempotency ledger (ADR-009 keyed HMAC-SHA256 digest).
CREATE TABLE attention_command (
  workspace_id text NOT NULL REFERENCES workspace(id),
  command_id text NOT NULL CHECK (length(command_id) BETWEEN 1 AND 128 AND command_id !~ '[[:cntrl:]]'),
  obligation_id uuid,
  operation text NOT NULL CHECK (
    operation IN ('observe_receipt', 'close_human', 'archive', 'reopen', 'configure_policy')
  ),
  actor_id text NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 256 AND actor_id !~ '[[:cntrl:]]'),
  command_digest jsonb NOT NULL,
  result_snapshot jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, command_id),
  FOREIGN KEY (workspace_id, obligation_id) REFERENCES attention_obligation(workspace_id, id),
  CONSTRAINT attention_command_digest_check CHECK (
    jsonb_typeof(command_digest) = 'object'
    AND command_digest ?& ARRAY['alg','kid','value']
    AND command_digest - ARRAY['alg','kid','value'] = '{}'::jsonb
    AND command_digest->>'alg' = 'HMAC-SHA256'
    AND command_digest->>'kid' ~ '^[A-Za-z0-9._-]{1,64}$'
    AND command_digest->>'value' ~ '^[a-f0-9]{64}$'
  )
);

CREATE INDEX idx_attention_command_obligation
  ON attention_command (workspace_id, obligation_id)
  WHERE obligation_id IS NOT NULL;

-- Append-only trigger for `attention_event` and `attention_command` (I-05).
CREATE FUNCTION attention_history_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'attention history ledger is append-only (I-05)'
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER guard_attention_event_row
  BEFORE UPDATE OR DELETE ON attention_event
  FOR EACH ROW EXECUTE FUNCTION attention_history_append_only();

CREATE TRIGGER guard_attention_event_truncate
  BEFORE TRUNCATE ON attention_event
  FOR EACH STATEMENT EXECUTE FUNCTION attention_history_append_only();

CREATE TRIGGER guard_attention_command_row
  BEFORE UPDATE OR DELETE ON attention_command
  FOR EACH ROW EXECUTE FUNCTION attention_history_append_only();

CREATE TRIGGER guard_attention_command_truncate
  BEFORE TRUNCATE ON attention_command
  FOR EACH STATEMENT EXECUTE FUNCTION attention_history_append_only();
