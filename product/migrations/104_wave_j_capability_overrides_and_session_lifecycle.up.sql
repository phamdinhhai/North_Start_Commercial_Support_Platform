-- Wave J (Sec 2 & Sec 3): Per-user capability overrides (strictly bounded by ADR-006 canonical
-- base-role ceilings; explicit deny always wins) + browser_session user inspection/revocation metadata.

CREATE TABLE IF NOT EXISTS user_capability_override (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES platform_user(id) ON DELETE CASCADE,
  capability text NOT NULL,
  effect text NOT NULL CHECK (effect IN ('grant', 'deny')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  reason text NOT NULL DEFAULT '',
  granted_by text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_by text,
  revoked_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_capability_override_active
  ON user_capability_override (workspace_id, user_id, capability)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_user_capability_override_ws_user
  ON user_capability_override (workspace_id, user_id, status);

ALTER TABLE browser_session
  ADD COLUMN IF NOT EXISTS user_id uuid,
  ADD COLUMN IF NOT EXISTS user_agent text,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_browser_session_ws_user_active
  ON browser_session (workspace_id, user_id, expires_at DESC)
  WHERE revoked_at IS NULL;
