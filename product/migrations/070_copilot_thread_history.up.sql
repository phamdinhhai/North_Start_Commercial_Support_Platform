-- Durable private Copilot history, scoped to the original ADR-006 membership grant.
CREATE TABLE copilot_thread_history (
  id UUID PRIMARY KEY,
  membership_id UUID NOT NULL REFERENCES memberships(id),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  head_turn INTEGER NOT NULL CHECK (head_turn > 0),
  content JSONB NOT NULL
);
CREATE INDEX copilot_thread_history_owner_recent
  ON copilot_thread_history (membership_id, updated_at DESC, id DESC);
