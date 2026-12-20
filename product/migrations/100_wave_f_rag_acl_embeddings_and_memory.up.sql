-- 100_wave_f_rag_acl_embeddings_and_memory.up.sql
-- Wave F (BG-32, BG-33 | GR-A03, GR-A07):
-- 1) Document/Revision ACL (`allowed_roles`) & explicit AI retrieval exclusion (`exclude_from_ai_retrieval`)
-- 2) Full-corpus query-aware `knowledge_chunk_index` (persisted embeddings + PostgreSQL tsvector GIN index)
--    eliminating the blind recency-only `ORDER BY updated_at DESC LIMIT 250` preselection cap.

ALTER TABLE knowledge_document
  ADD COLUMN IF NOT EXISTS allowed_roles TEXT[] NULL,
  ADD COLUMN IF NOT EXISTS exclude_from_ai_retrieval BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE knowledge_revision
  ADD COLUMN IF NOT EXISTS allowed_roles TEXT[] NULL,
  ADD COLUMN IF NOT EXISTS exclude_from_ai_retrieval BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS knowledge_chunk_index (
  chunk_id      UUID PRIMARY KEY REFERENCES knowledge_chunk(id) ON DELETE CASCADE,
  workspace_id  TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  document_id   UUID NOT NULL,
  revision_id   UUID NOT NULL,
  model_id      TEXT NULL,
  embedding     DOUBLE PRECISION[] NULL,
  search_tsv    TSVECTOR NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunk_index_ws_doc
  ON knowledge_chunk_index (workspace_id, document_id, revision_id);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunk_index_tsv
  ON knowledge_chunk_index USING GIN (search_tsv);

-- Backfill full-corpus tsvector index for all existing active chunks
INSERT INTO knowledge_chunk_index (chunk_id, workspace_id, document_id, revision_id, search_tsv)
SELECT kc.id, kc.workspace_id, kc.document_id, kc.revision_id,
       to_tsvector('simple', COALESCE(kr.title, '') || ' ' || COALESCE(kc.content, ''))
  FROM knowledge_chunk kc
  JOIN knowledge_revision kr ON kr.id = kc.revision_id AND kr.workspace_id = kc.workspace_id
ON CONFLICT (chunk_id) DO NOTHING;

-- Keep knowledge_chunk_index automatically synchronized when new chunks are appended
CREATE OR REPLACE FUNCTION fn_sync_knowledge_chunk_index()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_title TEXT := '';
BEGIN
  SELECT COALESCE(title, '') INTO v_title
    FROM knowledge_revision
   WHERE id = NEW.revision_id AND workspace_id = NEW.workspace_id
   LIMIT 1;

  INSERT INTO knowledge_chunk_index (chunk_id, workspace_id, document_id, revision_id, search_tsv, updated_at)
  VALUES (
    NEW.id, NEW.workspace_id, NEW.document_id, NEW.revision_id,
    to_tsvector('simple', COALESCE(v_title, '') || ' ' || COALESCE(NEW.content, '')),
    now()
  )
  ON CONFLICT (chunk_id) DO UPDATE SET
    search_tsv = EXCLUDED.search_tsv,
    updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_knowledge_chunk_index ON knowledge_chunk;
CREATE TRIGGER trg_sync_knowledge_chunk_index
  AFTER INSERT ON knowledge_chunk
  FOR EACH ROW
  EXECUTE FUNCTION fn_sync_knowledge_chunk_index();
