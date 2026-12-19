-- Migration 092: Durable 4-tier AI memory with provenance, conflict/staleness and revocation (W07-05).
CREATE TABLE IF NOT EXISTS ai_memory_entry (
  id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('working', 'episodic', 'semantic', 'procedural')),
  scope_kind TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  memory_key TEXT NOT NULL,
  fact_kind TEXT NOT NULL CHECK (fact_kind IN ('verified_fact', 'model_hypothesis', 'operator_preference')),
  content TEXT NOT NULL,
  provenance_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'stale', 'conflicting', 'revoked')),
  expires_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  revoked_by TEXT,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_memory_entry_ws_scope
  ON ai_memory_entry (workspace_id, tier, scope_kind, scope_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_memory_entry_ws_key
  ON ai_memory_entry (workspace_id, memory_key, status);
