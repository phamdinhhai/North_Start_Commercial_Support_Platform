-- Migration 094: Durable PostgreSQL natural-language workflow automation drafts (W08-05).
CREATE TABLE IF NOT EXISTS workflow_automation_draft (
  id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('draft', 'validated', 'active', 'paused', 'superseded')),
  prompt_text TEXT NOT NULL,
  name TEXT NOT NULL,
  spec_json JSONB NOT NULL,
  validation_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  dry_run_json JSONB,
  created_by TEXT NOT NULL,
  activated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_workflow_automation_draft_ws
  ON workflow_automation_draft (workspace_id, updated_at DESC);
