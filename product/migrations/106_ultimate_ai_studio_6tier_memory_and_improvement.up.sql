-- Migration 106: Ultimate AI Complete Capabilities — 6-Tier Cognitive Memory,
-- No-Code Agent Studio, Enterprise Custom Skill Registry & Governed Self-Improvement Proposals.
-- Strictly additive and non-destructive for live Losa247 operational data.

ALTER TABLE ai_memory_entry
  DROP CONSTRAINT IF EXISTS ai_memory_entry_tier_check;

ALTER TABLE ai_memory_entry
  ADD CONSTRAINT ai_memory_entry_tier_check
  CHECK (tier IN ('working', 'conversational', 'episodic', 'semantic', 'procedural', 'user_org'));

ALTER TABLE agent_action_proposal
  DROP CONSTRAINT IF EXISTS agent_action_proposal_proposal_kind_check;

ALTER TABLE agent_action_proposal
  ADD CONSTRAINT agent_action_proposal_proposal_kind_check
  CHECK (proposal_kind IN (
    'follow_up_work_item',
    'kb_review_reminder',
    'quote_follow_up',
    'handoff_review',
    'qualification_candidate',
    'service_retention_action',
    'revenue_reconciliation_review',
    'executive_action_plan',
    'proactive_anomaly_alert'
  ));

CREATE TABLE IF NOT EXISTS ai_custom_agent_profile (
  id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  agent_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  goal TEXT NOT NULL,
  role_scope TEXT NOT NULL DEFAULT 'manager' CHECK (role_scope IN ('admin', 'manager', 'sales', 'viewer')),
  preferred_model_role TEXT NOT NULL DEFAULT 'balanced' CHECK (preferred_model_role IN ('fast', 'balanced', 'deep', 'research', 'multimodal')),
  system_instructions TEXT NOT NULL,
  allowed_skills TEXT[] NOT NULL DEFAULT '{}'::text[],
  allowed_tools TEXT[] NOT NULL DEFAULT '{}'::text[],
  knowledge_scope TEXT NOT NULL DEFAULT 'approved_workspace',
  memory_policy TEXT NOT NULL DEFAULT 'scoped_read_only',
  data_scope_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  trigger_mode TEXT NOT NULL DEFAULT 'manual' CHECK (trigger_mode IN ('manual', 'event', 'scheduled')),
  schedule_cron TEXT,
  max_steps INT NOT NULL DEFAULT 3 CHECK (max_steps >= 1 AND max_steps <= 6),
  timeout_ms INT NOT NULL DEFAULT 45000 CHECK (timeout_ms >= 1000 AND timeout_ms <= 90000),
  budget_micro_usd INT NOT NULL DEFAULT 50000 CHECK (budget_micro_usd >= 0 AND budget_micro_usd <= 5000000),
  requires_approval BOOLEAN NOT NULL DEFAULT TRUE,
  owner_user_id TEXT NOT NULL,
  evaluation_criteria TEXT NOT NULL DEFAULT 'grounded_numeric_and_i03_draft_only',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  version INT NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, agent_key)
);

CREATE INDEX IF NOT EXISTS idx_ai_custom_agent_profile_ws
  ON ai_custom_agent_profile (workspace_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_custom_skill_definition (
  id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  skill_key TEXT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  display_name TEXT NOT NULL,
  purpose TEXT NOT NULL,
  when_to_use TEXT NOT NULL,
  required_data TEXT NOT NULL DEFAULT '',
  allowed_tools TEXT[] NOT NULL DEFAULT '{}'::text[],
  analysis_procedure TEXT NOT NULL,
  policy_notes TEXT NOT NULL DEFAULT 'Strictly I-03 draft-only; never grants extra backend permissions.',
  output_format TEXT NOT NULL DEFAULT 'structured_vietnamese_brief',
  evaluation_criteria TEXT NOT NULL DEFAULT 'citation_and_numeric_grounding',
  allowed_roles TEXT[] NOT NULL DEFAULT ARRAY['admin', 'manager', 'sales']::text[],
  approval_status TEXT NOT NULL DEFAULT 'draft' CHECK (approval_status IN ('draft', 'approved', 'archived')),
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, skill_key, version)
);

CREATE INDEX IF NOT EXISTS idx_ai_custom_skill_ws
  ON ai_custom_skill_definition (workspace_id, approval_status, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_improvement_proposal (
  id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('skill', 'prompt', 'qualification_rule')),
  target_key TEXT NOT NULL,
  title TEXT NOT NULL,
  evidence_summary TEXT NOT NULL,
  feedback_sample_count INT NOT NULL DEFAULT 0,
  proposed_diff_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  offline_eval_status TEXT NOT NULL DEFAULT 'pending' CHECK (offline_eval_status IN ('pending', 'passed', 'failed')),
  offline_eval_summary TEXT,
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'approved', 'rejected', 'activated')),
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_improvement_proposal_ws
  ON ai_improvement_proposal (workspace_id, status, created_at DESC);
