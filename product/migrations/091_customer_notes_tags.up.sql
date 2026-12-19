-- Migration 091: Durable Customer 360 notes and tags (W06-03).
CREATE TABLE IF NOT EXISTS crm_customer_note (
  id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL,
  body TEXT NOT NULL,
  author_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_customer_note_ws_cust
  ON crm_customer_note (workspace_id, customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS crm_customer_tag (
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL,
  tag_key TEXT NOT NULL,
  tag_label TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, customer_id, tag_key)
);
CREATE INDEX IF NOT EXISTS idx_crm_customer_tag_ws_cust
  ON crm_customer_tag (workspace_id, customer_id);
