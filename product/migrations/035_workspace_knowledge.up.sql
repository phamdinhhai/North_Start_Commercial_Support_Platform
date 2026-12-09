-- 034_workspace_knowledge — KB-01 native workspace-scoped knowledge store.
--
-- Guardrails:
-- - Workspace-scoped only; zero foreign keys or mutations against customer/lead/handoff/outcome/CE-1.
-- - Revisions and chunks are immutable and append-only (I-05): UPDATE, DELETE, and TRUNCATE are forbidden.
-- - Document pointer rows cannot be deleted or truncated, and `current_revision_number` is monotonic.
-- - Tombstone marks a document inactive for retrieval while retaining full immutable revision history
--   and recording an atomic `audit_record` entry (I-05, ADR-009, RFC-DATA-LIFECYCLE).
-- - `content_digest` stores workspace-keyed HMAC-SHA256 JSON metadata (ADR-009).

CREATE FUNCTION knowledge_append_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is forbidden: knowledge history is append-only (I-05)', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TABLE knowledge_document (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspace(id),
  external_key text NOT NULL CHECK (external_key ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'tombstoned')),
  is_synthetic boolean NOT NULL,
  current_revision_id uuid,
  current_revision_number integer NOT NULL DEFAULT 0 CHECK (current_revision_number >= 0),
  retention_mode text NOT NULL CHECK (retention_mode IN ('retain_indefinitely', 'synthetic_ttl_tombstone')),
  retention_ttl_seconds integer CHECK (
    (retention_mode = 'retain_indefinitely' AND retention_ttl_seconds IS NULL)
    OR (retention_mode = 'synthetic_ttl_tombstone' AND is_synthetic = true AND retention_ttl_seconds BETWEEN 1 AND 604800)
  ),
  expires_at timestamptz CHECK (
    (retention_mode = 'retain_indefinitely' AND expires_at IS NULL)
    OR (retention_mode = 'synthetic_ttl_tombstone' AND is_synthetic = true AND expires_at IS NOT NULL)
  ),
  tombstoned_at timestamptz,
  tombstoned_by text CHECK (tombstoned_by IS NULL OR (length(tombstoned_by) BETWEEN 1 AND 256 AND tombstoned_by !~ '[[:cntrl:]]')),
  tombstone_reason text CHECK (tombstone_reason IS NULL OR (length(tombstone_reason) BETWEEN 3 AND 256 AND tombstone_reason !~ '[[:cntrl:]]')),
  created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 256 AND created_by !~ '[[:cntrl:]]'),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  UNIQUE (workspace_id, external_key),
  UNIQUE (workspace_id, id),
  CHECK (
    (status = 'active' AND tombstoned_at IS NULL AND tombstoned_by IS NULL AND tombstone_reason IS NULL)
    OR (status = 'tombstoned' AND tombstoned_at IS NOT NULL AND tombstoned_by IS NOT NULL AND tombstone_reason IS NOT NULL)
  )
);

CREATE INDEX idx_knowledge_document_workspace_status
  ON knowledge_document (workspace_id, status, updated_at DESC, id);

CREATE INDEX idx_knowledge_document_synthetic_expiry
  ON knowledge_document (workspace_id, expires_at)
  WHERE status = 'active' AND is_synthetic = true AND expires_at IS NOT NULL;

CREATE TABLE knowledge_revision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  document_id uuid NOT NULL,
  revision_number integer NOT NULL CHECK (revision_number >= 1),
  supersedes_revision_id uuid,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  content text NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 65536),
  content_digest jsonb NOT NULL CHECK (
    jsonb_typeof(content_digest) = 'object'
    AND content_digest->>'alg' = 'HMAC-SHA256'
    AND (content_digest->>'kid') ~ '^[A-Za-z0-9._-]{1,64}$'
    AND (content_digest->>'value') ~ '^[a-f0-9]{64}$'
  ),
  chunker_version text NOT NULL CHECK (chunker_version = 'lexical-v1'),
  chunk_count integer NOT NULL CHECK (chunk_count >= 1),
  is_synthetic boolean NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('synthetic_fixture', 'manual_upload', 'playbook', 'faq', 'policy_doc')),
  source_system text NOT NULL CHECK (length(source_system) BETWEEN 1 AND 128),
  source_ref text NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 256),
  source_uri text CHECK (source_uri IS NULL OR length(source_uri) BETWEEN 1 AND 512),
  source_captured_at timestamptz NOT NULL,
  source_author text CHECK (source_author IS NULL OR length(source_author) BETWEEN 1 AND 128),
  retention_mode text NOT NULL CHECK (retention_mode IN ('retain_indefinitely', 'synthetic_ttl_tombstone')),
  retention_ttl_seconds integer CHECK (
    (retention_mode = 'retain_indefinitely' AND retention_ttl_seconds IS NULL)
    OR (retention_mode = 'synthetic_ttl_tombstone' AND is_synthetic = true AND retention_ttl_seconds BETWEEN 1 AND 604800)
  ),
  expires_at timestamptz CHECK (
    (retention_mode = 'retain_indefinitely' AND expires_at IS NULL)
    OR (retention_mode = 'synthetic_ttl_tombstone' AND is_synthetic = true AND expires_at IS NOT NULL)
  ),
  created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 256 AND created_by !~ '[[:cntrl:]]'),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  UNIQUE (workspace_id, document_id, revision_number),
  UNIQUE (workspace_id, document_id, id),
  FOREIGN KEY (workspace_id, document_id) REFERENCES knowledge_document (workspace_id, id),
  FOREIGN KEY (workspace_id, document_id, supersedes_revision_id)
    REFERENCES knowledge_revision (workspace_id, document_id, id)
);

CREATE INDEX idx_knowledge_revision_doc
  ON knowledge_revision (workspace_id, document_id, revision_number DESC);

ALTER TABLE knowledge_document
  ADD CONSTRAINT fk_knowledge_document_current_revision
  FOREIGN KEY (workspace_id, id, current_revision_id)
  REFERENCES knowledge_revision (workspace_id, document_id, id)
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE knowledge_chunk (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  document_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  revision_number integer NOT NULL CHECK (revision_number >= 1),
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  start_offset integer NOT NULL CHECK (start_offset >= 0),
  end_offset integer NOT NULL CHECK (end_offset > start_offset),
  content text NOT NULL CHECK (length(content) >= 1),
  normalized_tokens text[] NOT NULL,
  token_count integer NOT NULL CHECK (token_count >= 0),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  UNIQUE (workspace_id, revision_id, chunk_index),
  FOREIGN KEY (workspace_id, document_id, revision_id)
    REFERENCES knowledge_revision (workspace_id, document_id, id)
);

CREATE INDEX idx_knowledge_chunk_workspace_revision
  ON knowledge_chunk (workspace_id, revision_id, chunk_index);

CREATE INDEX idx_knowledge_chunk_tokens_gin
  ON knowledge_chunk USING GIN (normalized_tokens);

CREATE FUNCTION knowledge_document_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELETE on knowledge_document is forbidden (I-05); tombstone instead'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.workspace_id <> OLD.workspace_id OR NEW.external_key <> OLD.external_key OR NEW.is_synthetic <> OLD.is_synthetic THEN
      RAISE EXCEPTION 'knowledge_document identity and synthetic classification are immutable (I-05)'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.current_revision_number < OLD.current_revision_number THEN
      RAISE EXCEPTION 'knowledge_document revision cannot regress (% -> %)', OLD.current_revision_number, NEW.current_revision_number
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status = 'tombstoned' AND NEW.status <> 'tombstoned' THEN
      RAISE EXCEPTION 'tombstoned knowledge_document cannot be reactivated in place'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION knowledge_document_truncate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE on knowledge_document is forbidden (I-05)'
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER guard_knowledge_document_row
  BEFORE UPDATE OR DELETE ON knowledge_document
  FOR EACH ROW EXECUTE FUNCTION knowledge_document_guard();

CREATE TRIGGER guard_knowledge_document_truncate
  BEFORE TRUNCATE ON knowledge_document
  FOR EACH STATEMENT EXECUTE FUNCTION knowledge_document_truncate_guard();

CREATE TRIGGER guard_knowledge_revision_row
  BEFORE UPDATE OR DELETE ON knowledge_revision
  FOR EACH ROW EXECUTE FUNCTION knowledge_append_only_guard();

CREATE TRIGGER guard_knowledge_revision_truncate
  BEFORE TRUNCATE ON knowledge_revision
  FOR EACH STATEMENT EXECUTE FUNCTION knowledge_append_only_guard();

CREATE TRIGGER guard_knowledge_chunk_row
  BEFORE UPDATE OR DELETE ON knowledge_chunk
  FOR EACH ROW EXECUTE FUNCTION knowledge_append_only_guard();

CREATE TRIGGER guard_knowledge_chunk_truncate
  BEFORE TRUNCATE ON knowledge_chunk
  FOR EACH STATEMENT EXECUTE FUNCTION knowledge_append_only_guard();
