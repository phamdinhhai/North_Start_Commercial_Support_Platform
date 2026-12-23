-- Migration 107: Durable Human Outbound Reply Journal (Pancake Chat)
-- Enforces I-03 (origin = 'human_operator' ONLY — AI never sends autonomously),
-- I-05 (append-only event journal guarded by DB trigger), SendLedger crash-safe
-- state transitions, and atomic idempotency (no duplicate sends).

CREATE TABLE IF NOT EXISTS outbound_message_dispatch (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE RESTRICT,
  connection_id UUID NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('pancake')),
  page_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 128),
  actor_user_id TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('admin', 'manager', 'sales')),
  origin TEXT NOT NULL DEFAULT 'human_operator' CHECK (origin = 'human_operator'),
  action_type TEXT NOT NULL DEFAULT 'reply_inbox' CHECK (action_type IN ('reply_inbox')),
  message_text TEXT NOT NULL CHECK (length(message_text) BETWEEN 1 AND 4000),
  reply_to_message_id TEXT,
  payload_sha256 TEXT NOT NULL,
  state TEXT NOT NULL CHECK (
    state IN (
      'PLANNED',
      'RESERVED',
      'DISPATCH_STARTED',
      'CONFIRMED',
      'FAILED',
      'AMBIGUOUS',
      'MANUAL_REVIEW_REQUIRED'
    )
  ),
  provider_message_id TEXT,
  http_status INTEGER,
  error_code TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  dispatched_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, connection_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_outbound_dispatch_conv
  ON outbound_message_dispatch (workspace_id, connection_id, conversation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_outbound_dispatch_state
  ON outbound_message_dispatch (workspace_id, state, updated_at DESC);

CREATE TABLE IF NOT EXISTS outbound_message_dispatch_event (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_id UUID NOT NULL REFERENCES outbound_message_dispatch(id) ON DELETE RESTRICT,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE RESTRICT,
  sequence INTEGER NOT NULL CHECK (sequence >= 1),
  event_state TEXT NOT NULL CHECK (
    event_state IN (
      'PLANNED',
      'RESERVED',
      'DISPATCH_STARTED',
      'CONFIRMED',
      'FAILED',
      'AMBIGUOUS',
      'MANUAL_REVIEW_REQUIRED'
    )
  ),
  actor_user_id TEXT NOT NULL,
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (dispatch_id, sequence)
);

CREATE INDEX IF NOT EXISTS idx_outbound_dispatch_event_ws
  ON outbound_message_dispatch_event (workspace_id, dispatch_id, sequence ASC);

CREATE OR REPLACE FUNCTION outbound_message_dispatch_event_append_only_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'outbound_message_dispatch_event is append-only (I-05)';
END;
$$;

DROP TRIGGER IF EXISTS trg_outbound_dispatch_event_append_only ON outbound_message_dispatch_event;
CREATE TRIGGER trg_outbound_dispatch_event_append_only
  BEFORE UPDATE OR DELETE ON outbound_message_dispatch_event
  FOR EACH ROW EXECUTE FUNCTION outbound_message_dispatch_event_append_only_guard();

DROP TRIGGER IF EXISTS trg_outbound_dispatch_event_no_truncate ON outbound_message_dispatch_event;
CREATE TRIGGER trg_outbound_dispatch_event_no_truncate
  BEFORE TRUNCATE ON outbound_message_dispatch_event
  FOR EACH STATEMENT EXECUTE FUNCTION outbound_message_dispatch_event_append_only_guard();
