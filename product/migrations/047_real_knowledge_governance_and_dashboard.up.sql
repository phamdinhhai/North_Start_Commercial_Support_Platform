-- 047_real_knowledge_governance_and_dashboard — KB-02 real business knowledge governance
-- and Dashboard Summary operational read indexes.
--
-- Guardrails:
-- - Backward-compatible defaults (`category = 'general'`, `approval_status = 'approved'`)
--   preserve all existing KB-01 synthetic documents and tests.
-- - `knowledge_revision` remains strictly append-only (035 trigger untouched; I-05).
-- - `knowledge_document` carries mutable governance pointer state (`approval_status`,
--   `approved_by`, `approved_at`, `category`, `effective_from`, `effective_until`).
-- - Grounded search only admits active, approved documents inside their effective window.

-- 1. Extend allowed knowledge source kinds to admit governed real business sources.
ALTER TABLE knowledge_revision
  DROP CONSTRAINT IF EXISTS knowledge_revision_source_kind_check;

ALTER TABLE knowledge_revision
  ADD CONSTRAINT knowledge_revision_source_kind_check CHECK (
    source_kind IN (
      'synthetic_fixture',
      'manual_upload',
      'playbook',
      'faq',
      'policy_doc',
      'workspace_authored',
      'approved_manual'
    )
  );

-- 2. Add backward-compatible KB-02 governance columns to `knowledge_document`.
ALTER TABLE knowledge_document
  ADD COLUMN category TEXT NOT NULL DEFAULT 'general'
    CHECK (category IN ('course_catalog', 'tuition_policy', 'faq', 'sales_playbook', 'sop', 'general')),
  ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved'
    CHECK (approval_status IN ('draft', 'approved')),
  ADD COLUMN approved_by TEXT NULL
    CHECK (approved_by IS NULL OR (length(approved_by) BETWEEN 1 AND 256 AND approved_by !~ '[[:cntrl:]]')),
  ADD COLUMN approved_at TIMESTAMPTZ NULL,
  ADD COLUMN effective_from TIMESTAMPTZ NULL,
  ADD COLUMN effective_until TIMESTAMPTZ NULL;

ALTER TABLE knowledge_document
  ADD CONSTRAINT knowledge_document_effective_window_check CHECK (
    effective_until IS NULL OR effective_from IS NULL OR effective_until > effective_from
  ),
  ADD CONSTRAINT knowledge_document_approval_consistency_check CHECK (
    (approval_status = 'draft' AND approved_by IS NULL AND approved_at IS NULL)
    OR (approval_status = 'approved' AND (approved_by IS NULL) = (approved_at IS NULL))
  );

-- 3. Add matching immutable snapshot columns to `knowledge_revision`.
ALTER TABLE knowledge_revision
  ADD COLUMN category TEXT NOT NULL DEFAULT 'general'
    CHECK (category IN ('course_catalog', 'tuition_policy', 'faq', 'sales_playbook', 'sop', 'general')),
  ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved'
    CHECK (approval_status IN ('draft', 'approved')),
  ADD COLUMN approved_by TEXT NULL
    CHECK (approved_by IS NULL OR (length(approved_by) BETWEEN 1 AND 256 AND approved_by !~ '[[:cntrl:]]')),
  ADD COLUMN approved_at TIMESTAMPTZ NULL,
  ADD COLUMN effective_from TIMESTAMPTZ NULL,
  ADD COLUMN effective_until TIMESTAMPTZ NULL;

ALTER TABLE knowledge_revision
  ADD CONSTRAINT knowledge_revision_effective_window_check CHECK (
    effective_until IS NULL OR effective_from IS NULL OR effective_until > effective_from
  ),
  ADD CONSTRAINT knowledge_revision_approval_consistency_check CHECK (
    (approval_status = 'draft' AND approved_by IS NULL AND approved_at IS NULL)
    OR (approval_status = 'approved' AND (approved_by IS NULL) = (approved_at IS NULL))
  );

-- 4. Governance & grounded-search indexes on `knowledge_document`.
CREATE INDEX idx_knowledge_document_workspace_governance
  ON knowledge_document (workspace_id, status, approval_status, category, updated_at DESC, id);

CREATE INDEX idx_knowledge_document_effective_window
  ON knowledge_document (workspace_id, effective_from, effective_until)
  WHERE status = 'active' AND approval_status = 'approved';

-- 5. Role-scoped operational dashboard read indexes (I-09).
CREATE INDEX IF NOT EXISTS idx_lead_workspace_owner_updated
  ON lead (workspace_id, owner_user_id, updated_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_pilot_work_item_workspace_actor_status
  ON pilot_work_item (workspace_id, actor, status, due_at);

CREATE INDEX IF NOT EXISTS idx_handoff_workspace_recipient
  ON handoff (workspace_id, recipient_user_id, lead_id, created_at DESC);
