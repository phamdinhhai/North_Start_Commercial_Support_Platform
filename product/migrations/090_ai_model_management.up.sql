CREATE TABLE ai_model_connection (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  provider TEXT NOT NULL CHECK (provider IN ('openai','anthropic','google','openrouter','openai_compatible','local_ollama','deterministic')),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  base_url TEXT NULL,
  status TEXT NOT NULL CHECK (status IN ('configured_untested','offline_verified','synthetic_verified','live_verified','disabled')),
  credential_ref TEXT NULL,
  last_checked_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(workspace_id, id)
);
CREATE TABLE ai_model_definition (
  connection_id TEXT NOT NULL REFERENCES ai_model_connection(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  model_id TEXT NOT NULL CHECK (length(model_id) BETWEEN 2 AND 100),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  capabilities JSONB NOT NULL DEFAULT '[]'::jsonb,
  qualification TEXT NOT NULL CHECK (qualification IN ('registry_only','offline_contract_verified','synthetic_verified','live_verified')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(connection_id, model_id),
  UNIQUE(workspace_id, connection_id, model_id),
  FOREIGN KEY(workspace_id, connection_id) REFERENCES ai_model_connection(workspace_id, id) ON DELETE CASCADE
);
CREATE TABLE ai_model_assignment (
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  task TEXT NOT NULL CHECK (length(task) BETWEEN 2 AND 80),
  connection_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id, task),
  FOREIGN KEY(workspace_id, connection_id, model_id) REFERENCES ai_model_definition(workspace_id, connection_id, model_id)
);
CREATE INDEX ai_model_connection_workspace_idx ON ai_model_connection(workspace_id, updated_at DESC);
