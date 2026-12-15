-- Migration 068: H2 Durable Agent Runtime (AIP-05) & Governed ActionProposal Lifecycle (AUT-T03 / AG-06)
-- Additive schema only. Preserves all existing tables, invariants I-01..I-12, and PilotWorkItem authority.
-- Absent migration 058 is intentionally preserved (do not backfill).

CREATE TABLE agent_run (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      TEXT NOT NULL REFERENCES workspace(id),
  agent_id          TEXT NOT NULL
    CHECK (length(agent_id) BETWEEN 2 AND 64 AND agent_id !~ '[[:cntrl:]]'),
  agent_version     TEXT NOT NULL
    CHECK (length(agent_version) BETWEEN 1 AND 32 AND agent_version !~ '[[:cntrl:]]'),
  trigger_kind      TEXT NOT NULL
    CHECK (trigger_kind IN ('manual', 'fixture', 'scheduled_preview')),
  status            TEXT NOT NULL
    CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
  generation_mode   TEXT NOT NULL
    CHECK (generation_mode IN ('DETERMINISTIC_RULES', 'MODEL_ASSISTED', 'MODEL_ASSISTED_TEST_DOUBLE')),
  actor_user_id     TEXT NOT NULL
    CHECK (length(actor_user_id) BETWEEN 1 AND 128 AND actor_user_id !~ '[[:cntrl:]]'),
  actor_role        TEXT NOT NULL
    CHECK (actor_role IN ('admin', 'manager', 'sales', 'viewer')),
  input_summary     JSONB NOT NULL DEFAULT '{}'::jsonb,
  output_json       JSONB NULL,
  tools_invoked     TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  step_count        INT NOT NULL DEFAULT 0 CHECK (step_count >= 0),
  budget_tokens_max INT NOT NULL DEFAULT 0 CHECK (budget_tokens_max >= 0),
  timeout_ms        INT NOT NULL DEFAULT 15000 CHECK (timeout_ms BETWEEN 100 AND 120000),
  error_code        TEXT NULL CHECK (error_code IS NULL OR (length(error_code) BETWEEN 1 AND 64 AND error_code !~ '[[:cntrl:]]')),
  started_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at      TIMESTAMPTZ NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);

CREATE INDEX idx_agent_run_workspace_created
  ON agent_run (workspace_id, created_at DESC, id DESC);

CREATE INDEX idx_agent_run_workspace_agent_status
  ON agent_run (workspace_id, agent_id, status, created_at DESC);

CREATE TABLE agent_step (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    TEXT NOT NULL REFERENCES workspace(id),
  run_id          UUID NOT NULL,
  step_index      INT NOT NULL CHECK (step_index >= 1),
  step_kind       TEXT NOT NULL
    CHECK (step_kind IN ('context_load', 'tool_call', 'proposal_emit', 'verify', 'fallback')),
  tool_id         TEXT NULL CHECK (tool_id IS NULL OR (length(tool_id) BETWEEN 1 AND 64 AND tool_id !~ '[[:cntrl:]]')),
  status          TEXT NOT NULL CHECK (status IN ('completed', 'failed', 'skipped')),
  provenance_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  duration_ms     INT NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, run_id, step_index),
  FOREIGN KEY (workspace_id, run_id) REFERENCES agent_run(workspace_id, id) ON DELETE RESTRICT
);

CREATE INDEX idx_agent_step_workspace_run
  ON agent_step (workspace_id, run_id, step_index ASC);

CREATE TRIGGER immutable_agent_step
  BEFORE UPDATE OR DELETE ON agent_step
  FOR EACH ROW EXECUTE FUNCTION protect_source_history();

CREATE TRIGGER no_truncate_agent_step
  BEFORE TRUNCATE ON agent_step
  FOR EACH STATEMENT EXECUTE FUNCTION protect_source_history();

CREATE TABLE agent_action_proposal (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id          TEXT NOT NULL REFERENCES workspace(id),
  run_id                UUID NULL,
  agent_id              TEXT NOT NULL
    CHECK (length(agent_id) BETWEEN 2 AND 64 AND agent_id !~ '[[:cntrl:]]'),
  template_id           TEXT NOT NULL
    CHECK (length(template_id) BETWEEN 2 AND 64 AND template_id !~ '[[:cntrl:]]'),
  proposal_kind         TEXT NOT NULL
    CHECK (proposal_kind IN ('follow_up_work_item', 'kb_review_reminder', 'quote_follow_up', 'handoff_review')),
  target_entity_type    TEXT NOT NULL
    CHECK (target_entity_type IN ('lead', 'customer', 'knowledge_document', 'workspace')),
  target_entity_id      TEXT NOT NULL
    CHECK (length(target_entity_id) BETWEEN 1 AND 128 AND target_entity_id !~ '[[:cntrl:]]'),
  title                 TEXT NOT NULL
    CHECK (length(title) BETWEEN 3 AND 240 AND title !~ '[[:cntrl:]]'),
  rationale             TEXT NOT NULL
    CHECK (length(rationale) BETWEEN 3 AND 1000 AND rationale !~ '[[:cntrl:]]'),
  payload_json          JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key       TEXT NOT NULL
    CHECK (length(idempotency_key) BETWEEN 4 AND 160 AND idempotency_key !~ '[[:cntrl:]]'),
  status                TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'approved', 'rejected', 'executed', 'cancelled')),
  version               INT NOT NULL DEFAULT 1 CHECK (version >= 1),
  reviewed_by           TEXT NULL CHECK (reviewed_by IS NULL OR (length(reviewed_by) BETWEEN 1 AND 128 AND reviewed_by !~ '[[:cntrl:]]')),
  reviewed_at           TIMESTAMPTZ NULL,
  review_note           TEXT NULL CHECK (review_note IS NULL OR length(review_note) <= 500),
  executed_work_item_id UUID NULL,
  created_by            TEXT NOT NULL
    CHECK (length(created_by) BETWEEN 1 AND 128 AND created_by !~ '[[:cntrl:]]'),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, idempotency_key),
  FOREIGN KEY (workspace_id, run_id) REFERENCES agent_run(workspace_id, id) ON DELETE RESTRICT
);

CREATE INDEX idx_agent_action_proposal_workspace_status
  ON agent_action_proposal (workspace_id, status, created_at DESC, id DESC);

CREATE INDEX idx_agent_action_proposal_workspace_target
  ON agent_action_proposal (workspace_id, target_entity_type, target_entity_id);
