-- 026_attention_sla_policy — R4.16.4 Conversation Attention SLA Policy Revisions (T4164-04)
--
-- Guardrails:
--   - Proposal policy choices ATT-POL-01..05 are non-canonical; workspaces start unconfigured (UNKNOWN).
--   - I-05: `attention_sla_policy_revision` is append-only immutable snapshot history.
--   - ATT-POL-04: `archive_policy` is strictly `lifecycle_only`.
--   - Dual-layer POSIX sign-inversion defense: rejects offset literals and `Etc/GMT*`.

CREATE TABLE attention_sla_policy_revision (
  id uuid PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspace(id),
  policy_id uuid NOT NULL,
  policy_revision integer NOT NULL CHECK (policy_revision >= 1),
  enabled boolean NOT NULL DEFAULT false,
  clock_mode text NOT NULL CHECK (
    clock_mode IN ('workspace_working_time', 'assignee_working_time', 'elapsed')
  ),
  revision_strategy text NOT NULL CHECK (
    revision_strategy IN ('freeze_snapshot', 'recompute_in_place', 'conflict_manual_review')
  ),
  dst_ambiguity_policy text NOT NULL CHECK (
    dst_ambiguity_policy IN ('reject_unknown', 'earlier_instant', 'later_instant')
  ),
  archive_policy text NOT NULL CHECK (archive_policy = 'lifecycle_only'),
  next_response_mode text NOT NULL CHECK (
    next_response_mode IN ('none', 'after_each_human_reply', 'once_per_cycle')
  ),
  first_response_target_seconds integer NOT NULL CHECK (
    first_response_target_seconds BETWEEN 60 AND 2592000
  ),
  next_response_target_seconds integer CHECK (
    next_response_target_seconds IS NULL OR next_response_target_seconds BETWEEN 60 AND 2592000
  ),
  breach_warning_ratio_percent integer NOT NULL CHECK (
    breach_warning_ratio_percent BETWEEN 1 AND 99
  ),
  iana_timezone text NOT NULL CHECK (
    length(iana_timezone) BETWEEN 1 AND 64
    AND iana_timezone !~ '[[:cntrl:]]'
    AND iana_timezone = btrim(iana_timezone)
    AND iana_timezone !~* '^(?:[+-][0-9]|(?:UTC|GMT|UCT)[+-]|[0-9]{1,2}:[0-9]{2})'
    AND iana_timezone !~* '^Etc/GMT'
  ),
  weekly_schedule jsonb NOT NULL CHECK (jsonb_typeof(weekly_schedule) = 'object'),
  holiday_overrides jsonb NOT NULL CHECK (jsonb_typeof(holiday_overrides) = 'array'),
  created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 256 AND created_by !~ '[[:cntrl:]]'),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, policy_revision),
  UNIQUE (workspace_id, id)
);

CREATE TRIGGER guard_attention_sla_policy_revision_row
  BEFORE UPDATE OR DELETE ON attention_sla_policy_revision
  FOR EACH ROW EXECUTE FUNCTION attention_history_append_only();

CREATE TRIGGER guard_attention_sla_policy_revision_truncate
  BEFORE TRUNCATE ON attention_sla_policy_revision
  FOR EACH STATEMENT EXECUTE FUNCTION attention_history_append_only();

-- Active SLA policy pointer: at most 1 row per workspace; revision must increment monotonically.
CREATE TABLE attention_sla_policy (
  workspace_id text PRIMARY KEY REFERENCES workspace(id),
  policy_id uuid NOT NULL,
  active_revision_id uuid NOT NULL,
  active_policy_revision integer NOT NULL CHECK (active_policy_revision >= 1),
  updated_by text NOT NULL CHECK (length(updated_by) BETWEEN 1 AND 256 AND updated_by !~ '[[:cntrl:]]'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, active_revision_id)
    REFERENCES attention_sla_policy_revision(workspace_id, id)
);

CREATE FUNCTION attention_sla_policy_pointer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'attention_sla_policy pointer cannot be deleted or truncated (I-05)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
     OR NEW.policy_id IS DISTINCT FROM OLD.policy_id THEN
    RAISE EXCEPTION 'attention_sla_policy identity cannot change'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.active_policy_revision <> OLD.active_policy_revision + 1 THEN
    RAISE EXCEPTION 'attention_sla_policy active_policy_revision must increment monotonically by 1'
      USING ERRCODE = 'restrict_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE FUNCTION attention_sla_policy_pointer_truncate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'attention_sla_policy pointer cannot be deleted or truncated (I-05)'
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER guard_attention_sla_policy_row
  BEFORE UPDATE OR DELETE ON attention_sla_policy
  FOR EACH ROW EXECUTE FUNCTION attention_sla_policy_pointer_guard();

CREATE TRIGGER guard_attention_sla_policy_truncate
  BEFORE TRUNCATE ON attention_sla_policy
  FOR EACH STATEMENT EXECUTE FUNCTION attention_sla_policy_pointer_truncate_guard();

-- Workspace-scoped FK binding obligation snapshots to immutable policy revisions.
ALTER TABLE attention_obligation
  ADD CONSTRAINT attention_obligation_policy_snapshot_fk
  FOREIGN KEY (workspace_id, policy_snapshot_id)
  REFERENCES attention_sla_policy_revision(workspace_id, id);
