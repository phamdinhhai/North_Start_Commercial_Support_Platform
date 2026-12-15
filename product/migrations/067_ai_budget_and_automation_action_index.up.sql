-- 067_ai_budget_and_automation_action_index — Long-Run H0 AI & Automation Integrity
--
-- Covers:
-- 1. AIA-02 / AIP-02 (GR02-G-02): Durable pre-call workspace AI model budget reservation &
--    settlement ledger (`ai_model_budget_reservation`) with concurrency leases and append-safe guards.
-- 2. AUT-01 (GR02-G-03): Indexed governed automation action state table (`workflow_governed_action_state`)
--    eliminating unbounded `audit_record` scans while keeping append-only `audit_record` writes atomic.
-- 3. KB-01 (GR02-G-04): Safe `draft` default for `knowledge_document`/`knowledge_revision` approval_status
--    plus pre-ranking/pre-limit composite retrieval index on `(workspace_id, is_synthetic, ...)`.

-- ---------------------------------------------------------------------------
-- 1. Durable AI Model Budget Reservation & Settlement Ledger (AIA-02 / AIP-02)
-- ---------------------------------------------------------------------------
CREATE TABLE ai_model_budget_reservation (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  actor_user_id TEXT NOT NULL
    CHECK (length(actor_user_id) BETWEEN 1 AND 256 AND actor_user_id !~ '[[:cntrl:]]'),
  correlation_id TEXT NOT NULL
    CHECK (length(correlation_id) BETWEEN 1 AND 128 AND correlation_id !~ '[[:cntrl:]]'),
  purpose TEXT NOT NULL
    CHECK (purpose IN ('copilot_analysis', 'reply_draft', 'handoff_brief', 'qualification_suggestion')),
  provider_id TEXT NOT NULL
    CHECK (length(provider_id) BETWEEN 1 AND 128 AND provider_id !~ '[[:cntrl:]]'),
  model_id TEXT NOT NULL
    CHECK (length(model_id) BETWEEN 1 AND 128 AND model_id !~ '[[:cntrl:]]'),
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'settled', 'released', 'ambiguous')),
  reserved_micro_usd BIGINT NOT NULL CHECK (reserved_micro_usd >= 0),
  observed_micro_usd BIGINT NULL CHECK (observed_micro_usd IS NULL OR observed_micro_usd >= 0),
  prompt_tokens INTEGER NULL CHECK (prompt_tokens IS NULL OR prompt_tokens >= 0),
  completion_tokens INTEGER NULL CHECK (completion_tokens IS NULL OR completion_tokens >= 0),
  usage_date DATE NOT NULL,
  lease_expires_at TIMESTAMPTZ NOT NULL,
  reason_code TEXT NULL
    CHECK (reason_code IS NULL OR (length(reason_code) BETWEEN 1 AND 128 AND reason_code !~ '[[:cntrl:]]')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT transaction_timestamp(),
  settled_at TIMESTAMPTZ NULL,
  UNIQUE (workspace_id, correlation_id),
  CHECK (
    (status = 'reserved' AND settled_at IS NULL)
    OR (status IN ('settled', 'released', 'ambiguous') AND settled_at IS NOT NULL)
  )
);

CREATE INDEX idx_ai_budget_res_ws_date_status
  ON ai_model_budget_reservation (workspace_id, usage_date, status);

CREATE INDEX idx_ai_budget_res_ws_active_lease
  ON ai_model_budget_reservation (workspace_id, lease_expires_at)
  WHERE status = 'reserved';

CREATE FUNCTION ai_budget_reservation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELETE on ai_model_budget_reservation is forbidden (I-05)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id <> OLD.id
       OR NEW.workspace_id <> OLD.workspace_id
       OR NEW.actor_user_id <> OLD.actor_user_id
       OR NEW.correlation_id <> OLD.correlation_id
       OR NEW.reserved_micro_usd <> OLD.reserved_micro_usd
       OR NEW.usage_date <> OLD.usage_date
       OR NEW.created_at <> OLD.created_at THEN
      RAISE EXCEPTION 'ai_model_budget_reservation identity and reserved amount are immutable (I-05)'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.status IN ('settled', 'released') AND NEW.status <> OLD.status THEN
      RAISE EXCEPTION 'ai_model_budget_reservation terminal status % cannot transition to %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status = 'ambiguous' AND NEW.status NOT IN ('ambiguous', 'settled', 'released') THEN
      RAISE EXCEPTION 'ai_model_budget_reservation ambiguous status cannot revert to %', NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION ai_budget_reservation_truncate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE on ai_model_budget_reservation is forbidden (I-05)'
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER guard_ai_budget_reservation_row
  BEFORE UPDATE OR DELETE ON ai_model_budget_reservation
  FOR EACH ROW EXECUTE FUNCTION ai_budget_reservation_guard();

CREATE TRIGGER guard_ai_budget_reservation_truncate
  BEFORE TRUNCATE ON ai_model_budget_reservation
  FOR EACH STATEMENT EXECUTE FUNCTION ai_budget_reservation_truncate_guard();

-- ---------------------------------------------------------------------------
-- 2. Indexed Governed Workflow Automation Action State (AUT-01 / GR02-G-03)
-- ---------------------------------------------------------------------------
CREATE TABLE workflow_governed_action_state (
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  finding_id TEXT NOT NULL
    CHECK (length(finding_id) BETWEEN 1 AND 128 AND finding_id !~ '[[:cntrl:]]'),
  action_id UUID NOT NULL,
  run_id TEXT NOT NULL
    CHECK (length(run_id) BETWEEN 1 AND 128 AND run_id !~ '[[:cntrl:]]'),
  action_type TEXT NOT NULL CHECK (action_type = 'CREATE_INTERNAL_WORK_ITEM'),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'resolved', 'cancelled')),
  rule_id TEXT NOT NULL,
  rule_key TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  lead_id TEXT NOT NULL,
  target_entity_type TEXT NOT NULL,
  target_entity_id TEXT NOT NULL,
  window_bucket TEXT NOT NULL,
  occurrence_key TEXT NOT NULL
    CHECK (length(occurrence_key) BETWEEN 1 AND 512 AND occurrence_key !~ '[[:cntrl:]]'),
  idempotency_key TEXT NOT NULL
    CHECK (length(idempotency_key) BETWEEN 1 AND 512 AND idempotency_key !~ '[[:cntrl:]]'),
  service_identity TEXT NOT NULL,
  capabilities JSONB NOT NULL DEFAULT '[]'::jsonb,
  worker_topology TEXT NOT NULL,
  work_item_id TEXT NULL,
  work_item_creation_mode TEXT NOT NULL
    CHECK (work_item_creation_mode IN ('authoritative_pilot_work_item', 'audit_proposal_only')),
  work_item_assigned_actor TEXT NULL,
  work_item_status TEXT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  recommended_action TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ NULL,
  resolved_by TEXT NULL,
  resolution_evidence TEXT NULL,
  cancelled_at TIMESTAMPTZ NULL,
  cancelled_by TEXT NULL,
  cancellation_reason TEXT NULL,
  created_audit_id UUID NOT NULL,
  PRIMARY KEY (workspace_id, finding_id),
  CHECK (
    (status = 'open' AND resolved_at IS NULL AND cancelled_at IS NULL)
    OR (status = 'resolved' AND resolved_at IS NOT NULL AND cancelled_at IS NULL)
    OR (status = 'cancelled' AND cancelled_at IS NOT NULL AND resolved_at IS NULL)
  )
);

CREATE UNIQUE INDEX idx_wf_gov_action_open_occurrence
  ON workflow_governed_action_state (workspace_id, occurrence_key)
  WHERE status = 'open';

CREATE UNIQUE INDEX idx_wf_gov_action_idempotency
  ON workflow_governed_action_state (workspace_id, idempotency_key);

CREATE INDEX idx_wf_gov_action_list
  ON workflow_governed_action_state (workspace_id, status, created_at DESC, action_id DESC);

CREATE INDEX idx_wf_gov_action_ws_created
  ON workflow_governed_action_state (workspace_id, created_at DESC, action_id DESC);

-- Backfill existing governed automation action events from `audit_record` safely (if any exist)
WITH created_rows AS (
  SELECT DISTINCT ON (a.workspace_id, a.entity_id)
    a.id AS created_audit_id,
    a.workspace_id,
    a.entity_id AS finding_id,
    a.new_value,
    a.timestamp AS created_ts
  FROM audit_record a
  WHERE a.entity_type = 'workflow-automation-action'
    AND a.event_type = 'workflow_automation_action_created'
    AND EXISTS (SELECT 1 FROM workspace w WHERE w.id = a.workspace_id)
  ORDER BY a.workspace_id, a.entity_id, a.timestamp ASC, a.id ASC
),
terminal_rows AS (
  SELECT DISTINCT ON (a.workspace_id, a.entity_id)
    a.workspace_id,
    a.entity_id AS finding_id,
    a.event_type,
    a.actor,
    a.new_value,
    a.timestamp AS term_ts
  FROM audit_record a
  WHERE a.entity_type = 'workflow-automation-action'
    AND a.event_type IN ('workflow_automation_action_resolved', 'workflow_automation_action_cancelled')
  ORDER BY a.workspace_id, a.entity_id, a.timestamp ASC, a.id ASC
)
INSERT INTO workflow_governed_action_state (
  workspace_id, finding_id, action_id, run_id, action_type, status,
  rule_id, rule_key, rule_version, lead_id, target_entity_type, target_entity_id,
  window_bucket, occurrence_key, idempotency_key, service_identity, capabilities,
  worker_topology, work_item_id, work_item_creation_mode, work_item_assigned_actor,
  work_item_status, title, summary, recommended_action, created_at,
  resolved_at, resolved_by, resolution_evidence,
  cancelled_at, cancelled_by, cancellation_reason, created_audit_id
)
SELECT
  c.workspace_id,
  c.finding_id,
  COALESCE(NULLIF(c.new_value->>'actionId', '')::uuid, c.created_audit_id),
  COALESCE(NULLIF(c.new_value->>'runId', ''), 'legacy-run'),
  'CREATE_INTERNAL_WORK_ITEM',
  CASE
    WHEN t.event_type = 'workflow_automation_action_resolved' THEN 'resolved'
    WHEN t.event_type = 'workflow_automation_action_cancelled' THEN 'cancelled'
    ELSE 'open'
  END,
  COALESCE(NULLIF(c.new_value->>'ruleId', ''), 'legacy-rule'),
  COALESCE(NULLIF(c.new_value->>'ruleKey', ''), 'UNASSIGNED_LEAD_ALERT'),
  COALESCE(NULLIF(c.new_value->>'ruleVersion', ''), 'v1'),
  COALESCE(NULLIF(c.new_value->>'leadId', ''), c.finding_id),
  COALESCE(NULLIF(c.new_value->>'targetEntityType', ''), 'lead'),
  COALESCE(NULLIF(c.new_value->>'targetEntityId', ''), c.finding_id),
  COALESCE(NULLIF(c.new_value->>'windowBucket', ''), '0'),
  COALESCE(
    NULLIF(c.new_value->>'occurrenceKey', ''),
    'occ:' || c.workspace_id || ':' || COALESCE(c.new_value->>'ruleKey', '') || ':'
      || COALESCE(c.new_value->>'targetEntityType', '') || ':'
      || COALESCE(c.new_value->>'targetEntityId', '')
  ),
  COALESCE(NULLIF(c.new_value->>'idempotencyKey', ''), 'legacy:' || c.finding_id),
  COALESCE(NULLIF(c.new_value->>'serviceIdentity', ''), 'system:workflow-automation'),
  COALESCE(c.new_value->'capabilities', '[]'::jsonb),
  COALESCE(NULLIF(c.new_value->>'workerTopology', ''), 'single_worker_verified'),
  NULLIF(c.new_value->>'workItemId', ''),
  CASE
    WHEN c.new_value->>'workItemCreationMode' = 'authoritative_pilot_work_item'
      THEN 'authoritative_pilot_work_item'
    ELSE 'audit_proposal_only'
  END,
  NULLIF(c.new_value->>'workItemAssignedActor', ''),
  COALESCE(NULLIF(t.new_value->>'workItemStatus', ''), NULLIF(c.new_value->>'workItemStatus', '')),
  COALESCE(NULLIF(c.new_value->>'title', ''), 'Governed Follow-Up'),
  COALESCE(NULLIF(c.new_value->>'summary', ''), ''),
  COALESCE(NULLIF(c.new_value->>'recommendedAction', ''), ''),
  COALESCE(NULLIF(c.new_value->>'createdAt', '')::timestamptz, c.created_ts),
  CASE WHEN t.event_type = 'workflow_automation_action_resolved'
    THEN COALESCE(NULLIF(t.new_value->>'resolvedAt', '')::timestamptz, t.term_ts)
    ELSE NULL END,
  CASE WHEN t.event_type = 'workflow_automation_action_resolved'
    THEN COALESCE(NULLIF(t.new_value->>'resolvedBy', ''), t.actor)
    ELSE NULL END,
  CASE WHEN t.event_type = 'workflow_automation_action_resolved'
    THEN NULLIF(t.new_value->>'resolutionEvidence', '')
    ELSE NULL END,
  CASE WHEN t.event_type = 'workflow_automation_action_cancelled'
    THEN COALESCE(NULLIF(t.new_value->>'cancelledAt', '')::timestamptz, t.term_ts)
    ELSE NULL END,
  CASE WHEN t.event_type = 'workflow_automation_action_cancelled'
    THEN COALESCE(NULLIF(t.new_value->>'cancelledBy', ''), t.actor)
    ELSE NULL END,
  CASE WHEN t.event_type = 'workflow_automation_action_cancelled'
    THEN NULLIF(t.new_value->>'cancellationReason', '')
    ELSE NULL END,
  c.created_audit_id
FROM created_rows c
LEFT JOIN terminal_rows t
  ON t.workspace_id = c.workspace_id AND t.finding_id = c.finding_id
ORDER BY c.created_ts ASC, c.created_audit_id ASC
ON CONFLICT DO NOTHING;

CREATE FUNCTION wf_governed_action_state_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELETE on workflow_governed_action_state is forbidden (I-05)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.workspace_id <> OLD.workspace_id
       OR NEW.finding_id <> OLD.finding_id
       OR NEW.action_id <> OLD.action_id
       OR NEW.occurrence_key <> OLD.occurrence_key
       OR NEW.idempotency_key <> OLD.idempotency_key
       OR NEW.created_audit_id <> OLD.created_audit_id THEN
      RAISE EXCEPTION 'workflow_governed_action_state identity fields are immutable (I-05)'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.status IN ('resolved', 'cancelled') AND NEW.status <> OLD.status THEN
      RAISE EXCEPTION 'workflow_governed_action_state terminal status % cannot transition to %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION wf_governed_action_state_truncate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE on workflow_governed_action_state is forbidden (I-05)'
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER guard_wf_governed_action_state_row
  BEFORE UPDATE OR DELETE ON workflow_governed_action_state
  FOR EACH ROW EXECUTE FUNCTION wf_governed_action_state_guard();

CREATE TRIGGER guard_wf_governed_action_state_truncate
  BEFORE TRUNCATE ON workflow_governed_action_state
  FOR EACH STATEMENT EXECUTE FUNCTION wf_governed_action_state_truncate_guard();

-- ---------------------------------------------------------------------------
-- 3. KB-01 Governance Default & Pre-Limit Retrieval Scope Index (GR02-G-04)
-- ---------------------------------------------------------------------------
ALTER TABLE knowledge_document
  ALTER COLUMN approval_status SET DEFAULT 'draft';

ALTER TABLE knowledge_revision
  ALTER COLUMN approval_status SET DEFAULT 'draft';

CREATE INDEX idx_knowledge_document_retrieval_scope
  ON knowledge_document (workspace_id, is_synthetic, effective_from, effective_until, expires_at)
  WHERE status = 'active' AND approval_status = 'approved';
