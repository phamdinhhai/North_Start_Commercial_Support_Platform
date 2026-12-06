-- Refuse history loss. Only an empty/disposable schema can roll back 034_workspace_knowledge.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM knowledge_chunk)
     OR EXISTS (SELECT 1 FROM knowledge_revision)
     OR EXISTS (SELECT 1 FROM knowledge_document) THEN
    RAISE EXCEPTION 'cannot roll back nonempty knowledge history';
  END IF;
END $$;

ALTER TABLE knowledge_document DROP CONSTRAINT fk_knowledge_document_current_revision;
DROP TABLE knowledge_chunk;
DROP TABLE knowledge_revision;
DROP TABLE knowledge_document;
DROP FUNCTION knowledge_document_truncate_guard();
DROP FUNCTION knowledge_document_guard();
DROP FUNCTION knowledge_append_only_guard();
