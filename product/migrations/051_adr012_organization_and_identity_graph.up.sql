-- 051_adr012_organization_and_identity_graph — ADR-012 (Resolves ID-1)
-- Enforces strict 6-entity separation (Customer != ContactPoint != ExternalIdentity != Organization != Lead != Deal),
-- shared-phone awareness (`is_shared_possible`), duplicate-contact candidates (`NCB-SASHI-02`),
-- governed manual linking with closed linkType enum, and append-only reversible Unlink/Undo (I-05, I-06).

ALTER TABLE crm_contact_point
  ADD COLUMN IF NOT EXISTS is_shared_possible BOOLEAN NOT NULL DEFAULT true;

-- Separate Organization entity (school, corporate sponsor, household/family account; never substitutes for Customer)
CREATE TABLE crm_organization (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  display_name      TEXT NOT NULL
    CHECK (length(display_name) BETWEEN 1 AND 200 AND display_name !~ '[[:cntrl:]]'),
  organization_kind TEXT NOT NULL DEFAULT 'household'
    CHECK (organization_kind IN ('school', 'corporate_sponsor', 'household', 'partner', 'other')),
  notes             TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  custom_fields     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by        TEXT NOT NULL
    CHECK (length(created_by) BETWEEN 1 AND 128 AND created_by !~ '[[:cntrl:]]'),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);

CREATE INDEX idx_crm_organization_workspace
  ON crm_organization (workspace_id, organization_kind, created_at DESC);

-- Append-only Customer <-> Organization explicit role association (I-05, ADR-012 Part A)
CREATE TABLE crm_customer_organization_link (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  customer_id        UUID NOT NULL,
  organization_id    UUID NOT NULL,
  relationship_role  TEXT NOT NULL
    CHECK (relationship_role IN ('employee', 'guardian', 'student', 'sponsor', 'member')),
  action             TEXT NOT NULL CHECK (action IN ('link', 'unlink')),
  reason             TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 1000),
  evidence_ref       TEXT CHECK (evidence_ref IS NULL OR (length(evidence_ref) BETWEEN 1 AND 256 AND evidence_ref !~ '[[:cntrl:]]')),
  supersedes_link_id UUID REFERENCES crm_customer_organization_link(id),
  actor_id           TEXT NOT NULL
    CHECK (length(actor_id) BETWEEN 1 AND 128 AND actor_id !~ '[[:cntrl:]]'),
  recorded_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES crm_customer(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, organization_id) REFERENCES crm_organization(workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX idx_crm_cust_org_link_org
  ON crm_customer_organization_link (workspace_id, organization_id, recorded_at DESC, id DESC);

CREATE INDEX idx_crm_cust_org_link_cust
  ON crm_customer_organization_link (workspace_id, customer_id, recorded_at DESC, id DESC);

-- Observation-only IdentityCandidate queue (NCB-SASHI-02 / ADR-012 Part B & C; zero auto-merge)
CREATE TABLE crm_identity_candidate (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  source_entity_type  TEXT NOT NULL CHECK (source_entity_type IN ('customer', 'lead', 'contact_point', 'external_identity')),
  source_entity_id    TEXT NOT NULL CHECK (length(source_entity_id) BETWEEN 1 AND 128 AND source_entity_id !~ '[[:cntrl:]]'),
  matched_entity_type TEXT NOT NULL CHECK (matched_entity_type IN ('customer', 'lead', 'contact_point', 'external_identity')),
  matched_entity_id   TEXT NOT NULL CHECK (length(matched_entity_id) BETWEEN 1 AND 128 AND matched_entity_id !~ '[[:cntrl:]]'),
  match_signal        TEXT NOT NULL CHECK (length(match_signal) BETWEEN 1 AND 64 AND match_signal !~ '[[:cntrl:]]'),
  evidence_tier       TEXT NOT NULL DEFAULT 'inferred' CHECK (evidence_tier IN ('known', 'inferred', 'unknown')),
  window_days         INTEGER NOT NULL DEFAULT 7 CHECK (window_days BETWEEN 1 AND 365),
  confidence          NUMERIC(4,3) NOT NULL DEFAULT 0.700 CHECK (confidence >= 0 AND confidence <= 1),
  rationale           TEXT NOT NULL CHECK (length(rationale) BETWEEN 1 AND 1000),
  evidence_refs       JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence_refs) = 'array'),
  status              TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'linked', 'dismissed')),
  dismiss_reason_code TEXT CHECK (
    dismiss_reason_code IS NULL OR dismiss_reason_code IN ('SHARED_GUARDIAN_PHONE', 'DIFFERENT_PERSON', 'SEPARATE_EPISODE', 'OTHER')
  ),
  dismiss_note        TEXT CHECK (dismiss_note IS NULL OR length(dismiss_note) <= 1000),
  reviewed_by         TEXT CHECK (reviewed_by IS NULL OR (length(reviewed_by) BETWEEN 1 AND 128 AND reviewed_by !~ '[[:cntrl:]]')),
  reviewed_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);

CREATE INDEX idx_crm_identity_candidate_workspace
  ON crm_identity_candidate (workspace_id, status, created_at DESC);

-- Non-destructive IdentityLinkRecord (ADR-012 Part D; never deletes entities or rewrites leadId/customerId)
CREATE TABLE crm_identity_link_record (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id             TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  link_type                TEXT NOT NULL CHECK (
    link_type IN (
      'customer_same_person_alias',
      'lead_reassociated_to_customer',
      'contact_point_shared_attachment',
      'external_identity_bound',
      'customer_household_guardian_link'
    )
  ),
  source_entity_ref        TEXT NOT NULL CHECK (length(source_entity_ref) BETWEEN 1 AND 200 AND source_entity_ref !~ '[[:cntrl:]]'),
  target_entity_ref        TEXT NOT NULL CHECK (length(target_entity_ref) BETWEEN 1 AND 200 AND target_entity_ref !~ '[[:cntrl:]]'),
  evidence_tier            TEXT NOT NULL DEFAULT 'known' CHECK (evidence_tier IN ('known', 'inferred', 'unknown')),
  evidence_refs            JSONB NOT NULL CHECK (jsonb_typeof(evidence_refs) = 'array' AND jsonb_array_length(evidence_refs) >= 1),
  reason                   TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 1000),
  actor_user_id            TEXT NOT NULL CHECK (length(actor_user_id) BETWEEN 1 AND 128 AND actor_user_id !~ '[[:cntrl:]]'),
  has_downstream_reference BOOLEAN NOT NULL DEFAULT false,
  status                   TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'unlinked')),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);

CREATE INDEX idx_crm_identity_link_workspace
  ON crm_identity_link_record (workspace_id, status, created_at DESC);

-- Append-only IdentityUnlinkRecord (ADR-012 Part D.3; DELETE strictly prohibited)
CREATE TABLE crm_identity_unlink_record (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  target_link_id     UUID NOT NULL,
  actor_user_id      TEXT NOT NULL CHECK (length(actor_user_id) BETWEEN 1 AND 128 AND actor_user_id !~ '[[:cntrl:]]'),
  reason             TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 1000),
  evidence_ref       TEXT CHECK (evidence_ref IS NULL OR (length(evidence_ref) BETWEEN 1 AND 256 AND evidence_ref !~ '[[:cntrl:]]')),
  emitted_alert_code TEXT CHECK (emitted_alert_code IS NULL OR emitted_alert_code = 'IDENTITY_LINK_REVERSED_REVIEW'),
  unlinked_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, target_link_id) REFERENCES crm_identity_link_record(workspace_id, id)
);

CREATE INDEX idx_crm_identity_unlink_target
  ON crm_identity_unlink_record (workspace_id, target_link_id, unlinked_at DESC);

-- Append-only immutability guard for ADR-012 identity audit tables (I-05, I-06)
CREATE OR REPLACE FUNCTION enforce_adr012_identity_append_only() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ADR-012 identity association history is append-only (UPDATE/DELETE prohibited)';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_crm_customer_org_link_append_only
  BEFORE UPDATE OR DELETE ON crm_customer_organization_link
  FOR EACH ROW EXECUTE FUNCTION enforce_adr012_identity_append_only();

CREATE TRIGGER trg_crm_identity_unlink_append_only
  BEFORE UPDATE OR DELETE ON crm_identity_unlink_record
  FOR EACH ROW EXECUTE FUNCTION enforce_adr012_identity_append_only();

CREATE OR REPLACE FUNCTION enforce_adr012_link_no_delete() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ADR-012 IdentityLinkRecord may never be deleted; use append-only IdentityUnlinkRecord';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_crm_identity_link_no_delete
  BEFORE DELETE ON crm_identity_link_record
  FOR EACH ROW EXECUTE FUNCTION enforce_adr012_link_no_delete();
