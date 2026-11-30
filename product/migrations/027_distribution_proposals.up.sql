-- 027_distribution_proposals — R4.16.4 proposal-only Distribution operational persistence.
--
-- Migration numbering:
--   025_attention_obligation and 026_attention_sla_policy are reserved by the parallel
--   R4.16.4 Conversation Attention slice; 027 is the next collision-free number.
--
-- Guardrails:
--   - Disabled by default (ADR-007 / LG-1): application config opt-in required.
--   - Proposal-only (DIST-POL-04 / I-03 / I-09): NEVER mutates `lead` ownership or `lead.status`.
--   - OPEN: CE-1 — see ADR-001: commercial state machine is not touched or transitioned here.
--   - ADR-006 (PM-1): base roles only (`admin | manager | sales | viewer`), `viewer` never eligible.
--   - ADR-009: `request_digest` is a validated workspace-scoped keyed HMAC-SHA256 JSON object.
--   - I-05: `distribution_policy_revision` and `distribution_audit` are append-only (UPDATE/DELETE/TRUNCATE forbidden);
--     `distribution_proposal` rows are never deleted or truncated, and terminal states are immutable.

CREATE FUNCTION distribution_append_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is forbidden: table is append-only (I-05)', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

-- 1. Immutable append-only distribution policy revisions (I-05).
CREATE TABLE distribution_policy_revision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id),
  policy_id text NOT NULL CHECK (length(policy_id) BETWEEN 1 AND 256 AND policy_id !~ '[[:cntrl:]]'),
  revision integer NOT NULL CHECK (revision >= 1),
  active boolean NOT NULL DEFAULT true,
  priority integer NOT NULL DEFAULT 0,
  overlap_resolution text NOT NULL CHECK (
    overlap_resolution IN ('fail_closed_conflict', 'explicit_priority')
  ),
  capacity_scope text NOT NULL CHECK (
    capacity_scope IN ('per_policy', 'per_recipient', 'workspace_global')
  ),
  fairness_strategy text NOT NULL CHECK (
    fairness_strategy IN ('round_robin', 'lowest_load', 'weighted', 'manager_order')
  ),
  daily_capacity_limit integer NOT NULL CHECK (daily_capacity_limit >= 1),
  eligible_roles text[] NOT NULL CHECK (
    cardinality(eligible_roles) >= 1
    AND eligible_roles <@ ARRAY['admin', 'manager', 'sales']::text[]
  ),
  criteria jsonb NOT NULL CHECK (jsonb_typeof(criteria) = 'object'),
  candidates jsonb NOT NULL CHECK (jsonb_typeof(candidates) = 'array'),
  created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 256 AND created_by !~ '[[:cntrl:]]'),
  recorded_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  UNIQUE (workspace_id, policy_id, revision)
);

CREATE INDEX idx_distribution_policy_rev_workspace
  ON distribution_policy_revision (workspace_id, policy_id, revision DESC);

CREATE TRIGGER guard_distribution_policy_revision_row
  BEFORE UPDATE OR DELETE ON distribution_policy_revision
  FOR EACH ROW EXECUTE FUNCTION distribution_append_only_guard();

CREATE TRIGGER guard_distribution_policy_revision_truncate
  BEFORE TRUNCATE ON distribution_policy_revision
  FOR EACH STATEMENT EXECUTE FUNCTION distribution_append_only_guard();

-- 2. Active pointer per (workspace_id, policy_id). Revision is monotonically non-decreasing.
CREATE TABLE distribution_policy_active (
  workspace_id text NOT NULL REFERENCES workspace(id),
  policy_id text NOT NULL CHECK (length(policy_id) BETWEEN 1 AND 256 AND policy_id !~ '[[:cntrl:]]'),
  active_revision integer NOT NULL CHECK (active_revision >= 1),
  active boolean NOT NULL DEFAULT true,
  updated_by text NOT NULL CHECK (length(updated_by) BETWEEN 1 AND 256 AND updated_by !~ '[[:cntrl:]]'),
  updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  PRIMARY KEY (workspace_id, policy_id),
  FOREIGN KEY (workspace_id, policy_id, active_revision)
    REFERENCES distribution_policy_revision (workspace_id, policy_id, revision)
);

CREATE INDEX idx_distribution_policy_active_lookup
  ON distribution_policy_active (workspace_id)
  WHERE active = true;

CREATE FUNCTION distribution_policy_active_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% on distribution_policy_active is forbidden (I-05); deactivate via a new revision', TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.active_revision < OLD.active_revision THEN
    RAISE EXCEPTION 'distribution_policy_active revision cannot regress (% -> %)', OLD.active_revision, NEW.active_revision
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION distribution_policy_active_truncate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE on distribution_policy_active is forbidden (I-05); deactivate via a new revision'
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER guard_distribution_policy_active_row
  BEFORE UPDATE OR DELETE ON distribution_policy_active
  FOR EACH ROW EXECUTE FUNCTION distribution_policy_active_guard();

CREATE TRIGGER guard_distribution_policy_active_truncate
  BEFORE TRUNCATE ON distribution_policy_active
  FOR EACH STATEMENT EXECUTE FUNCTION distribution_policy_active_truncate_guard();

-- 3. Capacity reservation buckets (row-locked with SELECT ... FOR UPDATE during transactional proposal).
CREATE TABLE distribution_capacity_bucket (
  workspace_id text NOT NULL REFERENCES workspace(id),
  bucket_key text NOT NULL CHECK (length(bucket_key) BETWEEN 1 AND 512 AND bucket_key !~ '[[:cntrl:]]'),
  day_key text NOT NULL CHECK (day_key ~ '^\d{4}-\d{2}-\d{2}$'),
  reserved_count integer NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  PRIMARY KEY (workspace_id, bucket_key)
);

CREATE INDEX idx_distribution_capacity_bucket_day
  ON distribution_capacity_bucket (workspace_id, day_key);

-- 4. Proposal-only distribution records. Never mutates `lead` ownership or `lead.status`.
--    At most one active (`status = 'proposed'`) proposal per (workspace_id, lead_id).
CREATE TABLE distribution_proposal (
  proposal_id uuid PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspace(id),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 256 AND idempotency_key !~ '[[:cntrl:]]'),
  request_digest jsonb NOT NULL,
  lead_id uuid NOT NULL,
  proposed_recipient_user_id text NOT NULL CHECK (
    length(proposed_recipient_user_id) BETWEEN 1 AND 256 AND proposed_recipient_user_id !~ '[[:cntrl:]]'
  ),
  proposed_by_actor_id text NOT NULL CHECK (
    length(proposed_by_actor_id) BETWEEN 1 AND 256 AND proposed_by_actor_id !~ '[[:cntrl:]]'
  ),
  policy_id text NOT NULL CHECK (length(policy_id) BETWEEN 1 AND 256 AND policy_id !~ '[[:cntrl:]]'),
  policy_revision integer NOT NULL CHECK (policy_revision >= 1),
  bucket_key text NOT NULL CHECK (length(bucket_key) BETWEEN 1 AND 512 AND bucket_key !~ '[[:cntrl:]]'),
  day_key text NOT NULL CHECK (day_key ~ '^\d{4}-\d{2}-\d{2}$'),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'expired', 'stale')),
  status_reason text CHECK (
    status_reason IS NULL OR (length(status_reason) BETWEEN 1 AND 512 AND status_reason !~ '[[:cntrl:]]')
  ),
  requires_recipient_acceptance boolean NOT NULL DEFAULT true CHECK (requires_recipient_acceptance = true),
  ownership_mutated boolean NOT NULL DEFAULT false CHECK (ownership_mutated = false),
  lead_state_mutated boolean NOT NULL DEFAULT false CHECK (lead_state_mutated = false),
  fairness_disclosure jsonb NOT NULL CHECK (jsonb_typeof(fairness_disclosure) = 'object'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  resolved_at timestamptz,
  UNIQUE (workspace_id, idempotency_key),
  FOREIGN KEY (workspace_id, policy_id, policy_revision)
    REFERENCES distribution_policy_revision (workspace_id, policy_id, revision),
  CONSTRAINT distribution_proposal_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT distribution_proposal_status_resolution_check CHECK (
    (status = 'proposed' AND resolved_at IS NULL)
    OR (status IN ('expired', 'stale') AND resolved_at IS NOT NULL)
  ),
  CONSTRAINT distribution_proposal_digest_check CHECK (
    jsonb_typeof(request_digest) = 'object'
    AND request_digest ?& ARRAY['alg','kid','value']
    AND request_digest - ARRAY['alg','kid','value'] = '{}'::jsonb
    AND request_digest->>'alg' = 'HMAC-SHA256'
    AND request_digest->>'kid' ~ '^[A-Za-z0-9._-]{1,64}$'
    AND request_digest->>'value' ~ '^[a-f0-9]{64}$'
  )
);

-- Concurrency guard: at most one active proposal per lead per workspace.
CREATE UNIQUE INDEX uniq_distribution_proposal_active_lead
  ON distribution_proposal (workspace_id, lead_id)
  WHERE status = 'proposed';

CREATE INDEX idx_distribution_proposal_expires
  ON distribution_proposal (workspace_id, expires_at)
  WHERE status = 'proposed';

CREATE INDEX idx_distribution_proposal_recipient_last
  ON distribution_proposal (workspace_id, proposed_recipient_user_id, created_at DESC);

CREATE INDEX idx_distribution_proposal_lead_history
  ON distribution_proposal (workspace_id, lead_id, created_at DESC);

-- Guard `distribution_proposal`: never deleted/truncated; only `proposed -> expired | stale` transitions allowed;
-- all immutable identity/policy/digest/disclosure fields cannot be modified.
CREATE FUNCTION distribution_proposal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% on distribution_proposal is forbidden (I-05)', TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.proposal_id <> OLD.proposal_id
       OR NEW.workspace_id <> OLD.workspace_id
       OR NEW.idempotency_key <> OLD.idempotency_key
       OR NEW.request_digest <> OLD.request_digest
       OR NEW.lead_id <> OLD.lead_id
       OR NEW.proposed_recipient_user_id <> OLD.proposed_recipient_user_id
       OR NEW.proposed_by_actor_id <> OLD.proposed_by_actor_id
       OR NEW.policy_id <> OLD.policy_id
       OR NEW.policy_revision <> OLD.policy_revision
       OR NEW.bucket_key <> OLD.bucket_key
       OR NEW.day_key <> OLD.day_key
       OR NEW.fairness_disclosure <> OLD.fairness_disclosure
       OR NEW.created_at <> OLD.created_at
       OR NEW.expires_at <> OLD.expires_at THEN
      RAISE EXCEPTION 'distribution_proposal immutable columns cannot be modified (I-05)'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (OLD.status = 'proposed' AND NEW.status IN ('expired', 'stale')) THEN
      RAISE EXCEPTION 'distribution_proposal only allows proposed -> expired|stale transitions (% -> %)', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION distribution_proposal_truncate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE on distribution_proposal is forbidden (I-05)'
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER guard_distribution_proposal_row
  BEFORE UPDATE OR DELETE ON distribution_proposal
  FOR EACH ROW EXECUTE FUNCTION distribution_proposal_guard();

CREATE TRIGGER guard_distribution_proposal_truncate
  BEFORE TRUNCATE ON distribution_proposal
  FOR EACH STATEMENT EXECUTE FUNCTION distribution_proposal_truncate_guard();

-- 5. Append-only audit log for all distribution policy, proposal, refusal, expiry, and stale events (I-05).
CREATE TABLE distribution_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id),
  proposal_id uuid REFERENCES distribution_proposal(proposal_id),
  lead_id uuid,
  policy_id text CHECK (policy_id IS NULL OR (length(policy_id) BETWEEN 1 AND 256 AND policy_id !~ '[[:cntrl:]]')),
  policy_revision integer CHECK (policy_revision IS NULL OR policy_revision >= 1),
  event_type text NOT NULL CHECK (
    event_type IN (
      'POLICY_RECORDED',
      'PROPOSAL_CREATED',
      'PROPOSAL_REPLAYED',
      'PROPOSAL_REFUSED',
      'PROPOSAL_EXPIRED',
      'PROPOSAL_MARKED_STALE',
      'CAPACITY_RESERVED',
      'CAPACITY_RELEASED'
    )
  ),
  actor_user_id text NOT NULL CHECK (length(actor_user_id) BETWEEN 1 AND 256 AND actor_user_id !~ '[[:cntrl:]]'),
  idempotency_key text CHECK (
    idempotency_key IS NULL OR (length(idempotency_key) BETWEEN 1 AND 256 AND idempotency_key !~ '[[:cntrl:]]')
  ),
  refusal_code text CHECK (
    refusal_code IS NULL OR (length(refusal_code) BETWEEN 1 AND 128 AND refusal_code !~ '[[:cntrl:]]')
  ),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  recorded_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  transaction_id text NOT NULL DEFAULT pg_current_xact_id()::text
);

CREATE INDEX idx_distribution_audit_workspace
  ON distribution_audit (workspace_id, recorded_at, id);

CREATE INDEX idx_distribution_audit_proposal
  ON distribution_audit (proposal_id, recorded_at)
  WHERE proposal_id IS NOT NULL;

CREATE INDEX idx_distribution_audit_lead
  ON distribution_audit (workspace_id, lead_id, recorded_at)
  WHERE lead_id IS NOT NULL;

CREATE TRIGGER guard_distribution_audit_row
  BEFORE UPDATE OR DELETE ON distribution_audit
  FOR EACH ROW EXECUTE FUNCTION distribution_append_only_guard();

CREATE TRIGGER guard_distribution_audit_truncate
  BEFORE TRUNCATE ON distribution_audit
  FOR EACH STATEMENT EXECUTE FUNCTION distribution_append_only_guard();
