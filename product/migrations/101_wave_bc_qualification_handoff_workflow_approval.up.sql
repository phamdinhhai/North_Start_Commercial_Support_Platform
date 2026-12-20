-- 101_wave_bc_qualification_handoff_workflow_approval.up.sql
-- Waves B & C (BG-04..BG-15, BG-31 | GR-D04, GR-D05, GR-D06):
-- 1) Pre-Lead Qualification Candidate Queue (GR-D05 / BG-04)
-- 2) Handoff Lifecycle Event Log (BG-05) & Distribution Acceptance Status Extension (BG-06)
-- 3) Lead Assignment History, Reclaim Protection & Nurture Enrollment (BG-07, BG-09)
-- 4) Extended Commercial Activity & Work Item Typed Outcome / Unified Dedup (BG-08, BG-11)
-- 5) Attention SLA Obligation Kinds & Pause State (BG-12 / GR-D06)
-- 6) Bounded Typed Multi-Step Workflow Engine, Business Approvals, Unified Exceptions & Config Drafts (BG-13, BG-14, BG-15, BG-31)

-- 1. Qualification Candidate Queue (unqualified candidates stay strictly outside `lead` & revenue funnel)
CREATE TABLE IF NOT EXISTS commercial_qualification_candidate (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id             TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  source_kind              TEXT NOT NULL CHECK (source_kind IN ('conversation', 'lead_form', 'csv_import', 'manual')),
  source_ref               TEXT NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 256),
  customer_id              UUID NULL,
  intent_class             TEXT NOT NULL DEFAULT 'unknown'
    CHECK (intent_class IN ('sales_inquiry', 'support', 'order_follow_up', 'repeat_inquiry', 'spam', 'unknown')),
  product_code             TEXT NULL,
  missing_required_fields  JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence_refs            JSONB NOT NULL DEFAULT '[]'::jsonb,
  status                   TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN (
      'pending_review', 'confirmed_new_lead', 'linked_existing_lead',
      'routed_support_case', 'returned_for_info', 'deferred_revisit', 'rejected_unqualified'
    )),
  disposition_reason       TEXT NULL,
  revisit_at               TIMESTAMPTZ NULL,
  promoted_lead_id         UUID NULL,
  assigned_to              TEXT NULL,
  decided_by               TEXT NULL,
  decided_at               TIMESTAMPTZ NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_qual_candidate_ws_status
  ON commercial_qualification_candidate (workspace_id, status, created_at DESC);

-- 2. Append-only Handoff Lifecycle Events (BG-05)
CREATE TABLE IF NOT EXISTS handoff_lifecycle_event (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  lead_id         UUID NOT NULL,
  handoff_id      TEXT NOT NULL CHECK (length(handoff_id) BETWEEN 1 AND 128),
  status          TEXT NOT NULL
    CHECK (status IN ('proposed', 'accepted', 'info_requested', 'rejected', 'returned', 'expired', 'reassigned')),
  reason_code     TEXT NULL
    CHECK (reason_code IS NULL OR reason_code IN (
      'invalid_contact', 'no_response', 'out_of_scope', 'duplicate', 'insufficient_context', 'expired_unaccepted', 'other'
    )),
  feedback_note   TEXT NULL CHECK (feedback_note IS NULL OR length(feedback_note) <= 1000),
  expires_at      TIMESTAMPTZ NULL,
  actor_user_id   TEXT NOT NULL CHECK (length(actor_user_id) BETWEEN 1 AND 128),
  recorded_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_handoff_lifecycle_ws_lead
  ON handoff_lifecycle_event (workspace_id, lead_id, recorded_at DESC, id DESC);

-- Extend distribution_proposal status to allow explicit recipient acceptance / decline (BG-06)
ALTER TABLE distribution_proposal DROP CONSTRAINT IF EXISTS distribution_proposal_status_check;
ALTER TABLE distribution_proposal
  ADD CONSTRAINT distribution_proposal_status_check
  CHECK (status IN ('proposed', 'accepted', 'declined', 'expired', 'stale'));

-- 3. Lead Assignment History, Reclaim State & Nurture Enrollment (BG-07, BG-09)
CREATE TABLE IF NOT EXISTS lead_assignment_history (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  lead_id         UUID NOT NULL,
  previous_owner  TEXT NULL,
  new_owner       TEXT NULL,
  action_kind     TEXT NOT NULL CHECK (action_kind IN ('assigned', 'accepted', 'reassigned', 'returned_to_pool', 'offboarding_transfer')),
  reason          TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  actor_user_id   TEXT NOT NULL CHECK (length(actor_user_id) BETWEEN 1 AND 128),
  recorded_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lead_assign_hist_ws_lead
  ON lead_assignment_history (workspace_id, lead_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS lead_reclaim_state (
  workspace_id      TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  lead_id           UUID NOT NULL,
  pool_status       TEXT NOT NULL DEFAULT 'assigned'
    CHECK (pool_status IN ('assigned', 'reminder_sent', 'grace_period', 'protected', 'in_pool')),
  protected_until   TIMESTAMPTZ NULL,
  protection_reason TEXT NULL,
  reclaim_due_at    TIMESTAMPTZ NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, lead_id)
);

CREATE TABLE IF NOT EXISTS lead_nurture_enrollment (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id            TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  lead_id                 UUID NOT NULL,
  customer_id             UUID NULL,
  disposition             TEXT NOT NULL
    CHECK (disposition IN (
      'delayed_demand', 'revisit_scheduled', 'nurture_active', 'paused',
      'stopped_reply', 'stopped_won', 'stopped_complaint', 'stopped_opt_out'
    )),
  revisit_at              TIMESTAMPTZ NULL,
  frequency_cap_per_week  INTEGER NOT NULL DEFAULT 2 CHECK (frequency_cap_per_week BETWEEN 1 AND 14),
  reclaim_protected_until TIMESTAMPTZ NULL,
  stop_reason             TEXT NULL,
  updated_by              TEXT NOT NULL,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lead_nurture_ws_lead
  ON lead_nurture_enrollment (workspace_id, lead_id, updated_at DESC);

-- 4. Extended Commercial Activity & Work Item Typed Outcomes (BG-08, BG-11)
ALTER TABLE pilot_contact_attempt DROP CONSTRAINT IF EXISTS pilot_contact_attempt_channel_check;
ALTER TABLE pilot_contact_attempt
  ADD CONSTRAINT pilot_contact_attempt_channel_check
  CHECK (channel IN ('phone', 'message', 'email', 'zalo_personal', 'meeting', 'appointment', 'offline_visit', 'other'));

ALTER TABLE pilot_contact_attempt
  ADD COLUMN IF NOT EXISTS customer_id UUID NULL,
  ADD COLUMN IF NOT EXISTS deal_id UUID NULL,
  ADD COLUMN IF NOT EXISTS evidence_class TEXT NOT NULL DEFAULT 'manual_declared'
    CHECK (evidence_class IN ('provider_observed', 'manual_declared', 'attachment_backed')),
  ADD COLUMN IF NOT EXISTS handoff_from_channel TEXT NULL,
  ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ NULL;

ALTER TABLE pilot_work_item
  ADD COLUMN IF NOT EXISTS typed_outcome_code TEXT NULL,
  ADD COLUMN IF NOT EXISTS unified_dedup_key TEXT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_work_item_ws_unified_dedup_open
  ON pilot_work_item (workspace_id, unified_dedup_key)
  WHERE unified_dedup_key IS NOT NULL AND status IN ('proposed', 'accepted', 'open', 'awaiting-external');

-- 5. Attention SLA Obligation Kinds & Pause State (BG-12 / GR-D06)
ALTER TABLE attention_obligation
  ADD COLUMN IF NOT EXISTS obligation_kind TEXT NOT NULL DEFAULT 'conversation_response'
    CHECK (obligation_kind IN ('conversation_response', 'handoff_acceptance', 'case_resolution')),
  ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS pause_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS paused_working_seconds INTEGER NOT NULL DEFAULT 0;

-- 6. Bounded Multi-Step Workflow, Business Approval, Unified Exceptions & Config Drafts (BG-13, BG-14, BG-15, BG-31)
CREATE TABLE IF NOT EXISTS workflow_template_version (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  template_key      TEXT NOT NULL CHECK (length(template_key) BETWEEN 1 AND 128),
  version           INTEGER NOT NULL CHECK (version >= 1),
  display_name      TEXT NOT NULL,
  definition_json   JSONB NOT NULL,
  active            BOOLEAN NOT NULL DEFAULT FALSE,
  created_by        TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, template_key, version)
);

CREATE TABLE IF NOT EXISTS workflow_instance (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  template_version_id UUID NOT NULL REFERENCES workflow_template_version(id),
  target_entity_type  TEXT NOT NULL,
  target_entity_id    TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'paused', 'waiting', 'completed', 'cancelled', 'compensated')),
  state_json          JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_by          TEXT NOT NULL,
  started_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workflow_step_execution (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  instance_id         UUID NOT NULL REFERENCES workflow_instance(id) ON DELETE CASCADE,
  step_key            TEXT NOT NULL,
  attempt_number      INTEGER NOT NULL DEFAULT 1,
  status              TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'returned_rework', 'rejected', 'cancelled')),
  actor_user_id       TEXT NULL,
  output_json         JSONB NOT NULL DEFAULT '{}'::jsonb,
  recorded_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS business_approval_request (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id               TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  request_source             TEXT NOT NULL DEFAULT 'human' CHECK (request_source IN ('human', 'ai', 'workflow')),
  approval_kind              TEXT NOT NULL
    CHECK (approval_kind IN ('discount_exception', 'identity_merge_split', 'outcome_correction', 'lead_reclaim_transfer', 'workflow_step', 'agent_proposal')),
  target_entity_type         TEXT NOT NULL,
  target_entity_id           TEXT NOT NULL,
  target_entity_version      INTEGER NOT NULL DEFAULT 1,
  target_entity_digest       TEXT NOT NULL CHECK (length(target_entity_digest) = 64),
  policy_version_ref         TEXT NULL,
  impact_preview_json        JSONB NOT NULL DEFAULT '{}'::jsonb,
  evidence_refs              JSONB NOT NULL DEFAULT '[]'::jsonb,
  require_separation_of_duties BOOLEAN NOT NULL DEFAULT TRUE,
  requester_user_id          TEXT NOT NULL,
  status                     TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'returned_for_info', 'pending_clarification', 'stale', 'cancelled')),
  reviewer_user_id           TEXT NULL,
  decision_reason            TEXT NULL,
  external_grant_verified    BOOLEAN NOT NULL DEFAULT FALSE,
  idempotency_key            TEXT NULL,
  version                    INTEGER NOT NULL DEFAULT 1,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at                 TIMESTAMPTZ NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_biz_approval_ws_idemp
  ON business_approval_request (workspace_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS operational_exception (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id          TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  source_kind           TEXT NOT NULL CHECK (source_kind IN ('identity', 'assignment', 'sla', 'payment', 'source_sync', 'onboarding', 'workflow')),
  source_entity_id      TEXT NOT NULL,
  dedup_key             TEXT NOT NULL,
  severity              TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'critical')),
  assigned_owner_role   TEXT NOT NULL,
  assigned_user_id      TEXT NULL,
  due_at                TIMESTAMPTZ NULL,
  status                TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'info_requested', 'deferred', 'resolved')),
  summary               TEXT NOT NULL,
  evidence_refs         JSONB NOT NULL DEFAULT '[]'::jsonb,
  resolution_event_ref  TEXT NULL,
  cooldown_until        TIMESTAMPTZ NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_operational_exception_ws_dedup_open
  ON operational_exception (workspace_id, dedup_key)
  WHERE status <> 'resolved';

CREATE TABLE IF NOT EXISTS crm_workspace_config_draft (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  base_version        INTEGER NOT NULL DEFAULT 1,
  starter_kit_key     TEXT NULL,
  draft_payload_json  JSONB NOT NULL,
  validation_json     JSONB NULL,
  simulation_json     JSONB NULL,
  status              TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'validated', 'simulated', 'published', 'discarded')),
  created_by          TEXT NOT NULL,
  approved_by         TEXT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
