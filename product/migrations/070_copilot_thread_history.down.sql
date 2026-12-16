LOCK TABLE copilot_thread_history IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM copilot_thread_history LIMIT 1) THEN
    RAISE EXCEPTION 'Copilot history exists: retain migration 070 and reconcile before downgrade';
  END IF;
END $$;
DROP TABLE copilot_thread_history;
