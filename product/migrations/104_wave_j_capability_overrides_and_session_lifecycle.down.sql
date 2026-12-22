-- Rollback Wave J (Sec 2 & Sec 3): remove browser_session inspection metadata & user_capability_override.

DROP INDEX IF EXISTS idx_browser_session_ws_user_active;

ALTER TABLE browser_session
  DROP COLUMN IF EXISTS last_seen_at,
  DROP COLUMN IF EXISTS user_agent,
  DROP COLUMN IF EXISTS user_id;

DROP INDEX IF EXISTS idx_user_capability_override_ws_user;
DROP INDEX IF EXISTS uq_user_capability_override_active;
DROP TABLE IF EXISTS user_capability_override;
