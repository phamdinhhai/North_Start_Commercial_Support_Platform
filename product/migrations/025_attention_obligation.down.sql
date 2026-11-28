-- Refuse history loss. Only an empty/disposable schema can roll back 025_attention_obligation.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM attention_obligation)
     OR EXISTS (SELECT 1 FROM attention_event)
     OR EXISTS (SELECT 1 FROM attention_command) THEN
    RAISE EXCEPTION 'cannot roll back nonempty attention obligation history';
  END IF;
END $$;

DROP TABLE attention_command;
DROP TABLE attention_event;
DROP TABLE attention_obligation;
DROP FUNCTION attention_history_append_only();
DROP FUNCTION attention_obligation_truncate_guard();
DROP FUNCTION attention_obligation_guard();
