-- Roll back 047_real_knowledge_governance_and_dashboard.
-- Refuse rollback if KB-02 governed real-knowledge records would be lost.
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM knowledge_revision
     WHERE source_kind IN ('workspace_authored', 'approved_manual')
        OR approval_status = 'draft'
        OR category <> 'general'
        OR effective_from IS NOT NULL
        OR effective_until IS NOT NULL
  ) OR EXISTS (
    SELECT 1 FROM knowledge_document
     WHERE approval_status = 'draft'
        OR category <> 'general'
        OR effective_from IS NOT NULL
        OR effective_until IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'cannot roll back 047 while governed knowledge governance records exist';
  END IF;
END $$;

DROP INDEX IF EXISTS idx_handoff_workspace_recipient;
DROP INDEX IF EXISTS idx_pilot_work_item_workspace_actor_status;
DROP INDEX IF EXISTS idx_lead_workspace_owner_updated;
DROP INDEX IF EXISTS idx_knowledge_document_effective_window;
DROP INDEX IF EXISTS idx_knowledge_document_workspace_governance;

ALTER TABLE knowledge_revision
  DROP CONSTRAINT IF EXISTS knowledge_revision_approval_consistency_check,
  DROP CONSTRAINT IF EXISTS knowledge_revision_effective_window_check,
  DROP COLUMN IF EXISTS effective_until,
  DROP COLUMN IF EXISTS effective_from,
  DROP COLUMN IF EXISTS approved_at,
  DROP COLUMN IF EXISTS approved_by,
  DROP COLUMN IF EXISTS approval_status,
  DROP COLUMN IF EXISTS category;

ALTER TABLE knowledge_document
  DROP CONSTRAINT IF EXISTS knowledge_document_approval_consistency_check,
  DROP CONSTRAINT IF EXISTS knowledge_document_effective_window_check,
  DROP COLUMN IF EXISTS effective_until,
  DROP COLUMN IF EXISTS effective_from,
  DROP COLUMN IF EXISTS approved_at,
  DROP COLUMN IF EXISTS approved_by,
  DROP COLUMN IF EXISTS approval_status,
  DROP COLUMN IF EXISTS category;

ALTER TABLE knowledge_revision
  DROP CONSTRAINT IF EXISTS knowledge_revision_source_kind_check;

ALTER TABLE knowledge_revision
  ADD CONSTRAINT knowledge_revision_source_kind_check CHECK (
    source_kind IN ('synthetic_fixture', 'manual_upload', 'playbook', 'faq', 'policy_doc')
  );
