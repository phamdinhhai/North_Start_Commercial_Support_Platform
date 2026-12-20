-- 100_wave_f_rag_acl_embeddings_and_memory.down.sql
DROP TRIGGER IF EXISTS trg_sync_knowledge_chunk_index ON knowledge_chunk;
DROP FUNCTION IF EXISTS fn_sync_knowledge_chunk_index();
DROP TABLE IF EXISTS knowledge_chunk_index;
ALTER TABLE knowledge_revision
  DROP COLUMN IF EXISTS exclude_from_ai_retrieval,
  DROP COLUMN IF EXISTS allowed_roles;
ALTER TABLE knowledge_document
  DROP COLUMN IF EXISTS exclude_from_ai_retrieval,
  DROP COLUMN IF EXISTS allowed_roles;
