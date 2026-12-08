-- 045_native_crm_core_and_education_profile — Native CRM Core & Education/Training Business Profile
-- Canonical invariants enforced:
--   I-01 & I-02: Customer != Lead != ContactPoint != Deal (separate tables, never collapsed)
--   I-05: Append-only reversible customer-lead links & deal stage history (no overwrite/delete)
--   I-06 & ID-1: Contact points & lead extensions enable duplicate candidate observation only (never auto-merge)
--   I-07 & I-09: Composite FK (lead_id, workspace_id) -> lead(id, workspace_id) preserves stable Lead ID & workspace scope
--   CE-1: crm_deal stage_key is configurable CRM pipeline state and never mutates canonical lead.status

CREATE TABLE crm_workspace_profile (
  workspace_id   TEXT PRIMARY KEY REFERENCES workspace(id) ON DELETE CASCADE,
  profile_key    TEXT NOT NULL DEFAULT 'education_training'
    CHECK (length(profile_key) BETWEEN 1 AND 64 AND profile_key !~ '[[:cntrl:]]'),
  display_name   TEXT NOT NULL
    CHECK (length(display_name) BETWEEN 1 AND 200 AND display_name !~ '[[:cntrl:]]'),
  operating_mode TEXT NOT NULL DEFAULT 'native_crm'
    CHECK (operating_mode IN ('native_crm', 'crm_connected')),
  custom_fields  JSONB NOT NULL DEFAULT '[]'::jsonb,
  pipelines      JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by     TEXT NOT NULL
    CHECK (length(updated_by) BETWEEN 1 AND 128 AND updated_by !~ '[[:cntrl:]]'),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE crm_product_catalog (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  code           TEXT NOT NULL
    CHECK (length(code) BETWEEN 1 AND 64 AND code !~ '[[:cntrl:]]'),
  name           TEXT NOT NULL
    CHECK (length(name) BETWEEN 1 AND 200 AND name !~ '[[:cntrl:]]'),
  category       TEXT NOT NULL DEFAULT 'course'
    CHECK (length(category) BETWEEN 1 AND 64 AND category !~ '[[:cntrl:]]'),
  price_minor    BIGINT NOT NULL CHECK (price_minor >= 0),
  currency       TEXT NOT NULL DEFAULT 'VND' CHECK (currency ~ '^[A-Z]{3}$'),
  duration_label TEXT CHECK (duration_label IS NULL OR (length(duration_label) BETWEEN 1 AND 120 AND duration_label !~ '[[:cntrl:]]')),
  active         BOOLEAN NOT NULL DEFAULT true,
  created_by     TEXT NOT NULL
    CHECK (length(created_by) BETWEEN 1 AND 128 AND created_by !~ '[[:cntrl:]]'),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, code),
  UNIQUE (workspace_id, id)
);

CREATE INDEX idx_crm_product_catalog_workspace
  ON crm_product_catalog (workspace_id, active, code);

-- Separate Customer entity (I-01: Customer != Lead)
CREATE TABLE crm_customer (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  display_name  TEXT NOT NULL
    CHECK (length(display_name) BETWEEN 1 AND 200 AND display_name !~ '[[:cntrl:]]'),
  notes         TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by    TEXT NOT NULL
    CHECK (length(created_by) BETWEEN 1 AND 128 AND created_by !~ '[[:cntrl:]]'),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);

CREATE INDEX idx_crm_customer_workspace
  ON crm_customer (workspace_id, created_at DESC);

-- Separate ContactPoint entity (I-01/I-02: ContactPoint != Customer != Lead)
CREATE TABLE crm_contact_point (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  customer_id      UUID NOT NULL,
  kind             TEXT NOT NULL CHECK (kind IN ('phone', 'email', 'zalo', 'facebook', 'other')),
  normalized_value TEXT NOT NULL
    CHECK (length(normalized_value) BETWEEN 1 AND 320 AND normalized_value !~ '[[:cntrl:]]'),
  masked_value     TEXT NOT NULL
    CHECK (length(masked_value) BETWEEN 1 AND 320 AND masked_value !~ '[[:cntrl:]]'),
  is_primary       BOOLEAN NOT NULL DEFAULT false,
  created_by       TEXT NOT NULL
    CHECK (length(created_by) BETWEEN 1 AND 128 AND created_by !~ '[[:cntrl:]]'),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES crm_customer(workspace_id, id) ON DELETE CASCADE,
  UNIQUE (workspace_id, customer_id, kind, normalized_value)
);

CREATE INDEX idx_crm_contact_point_lookup
  ON crm_contact_point (workspace_id, kind, normalized_value);

-- Append-only reversible association between Customer and Lead (I-05, I-06, ID-1)
CREATE TABLE crm_customer_lead_link (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  customer_id        UUID NOT NULL,
  lead_id            UUID NOT NULL,
  action             TEXT NOT NULL CHECK (action IN ('link', 'unlink')),
  reason             TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 1000),
  evidence_ref       TEXT CHECK (evidence_ref IS NULL OR (length(evidence_ref) BETWEEN 1 AND 256 AND evidence_ref !~ '[[:cntrl:]]')),
  supersedes_link_id UUID REFERENCES crm_customer_lead_link(id),
  actor_id           TEXT NOT NULL
    CHECK (length(actor_id) BETWEEN 1 AND 128 AND actor_id !~ '[[:cntrl:]]'),
  recorded_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES crm_customer(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (lead_id, workspace_id) REFERENCES lead(id, workspace_id) ON DELETE CASCADE,
  CONSTRAINT crm_customer_lead_link_evidence_check CHECK (
    action <> 'link' OR (evidence_ref IS NOT NULL AND length(evidence_ref) >= 1)
  )
);

CREATE INDEX idx_crm_customer_lead_link_lead
  ON crm_customer_lead_link (workspace_id, lead_id, recorded_at DESC, id DESC);

CREATE INDEX idx_crm_customer_lead_link_customer
  ON crm_customer_lead_link (workspace_id, customer_id, recorded_at DESC, id DESC);

-- CRM enrichment extension keyed by canonical Lead ID (does not alter lead table semantics)
CREATE TABLE crm_lead_extension (
  workspace_id        TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  lead_id             UUID NOT NULL,
  intake_mode         TEXT NOT NULL CHECK (intake_mode IN ('manual_capture', 'conversation_link', 'csv_import')),
  source_channel      TEXT NOT NULL CHECK (
    source_channel IN ('pancake', 'meta', 'tiktok', 'zalo', 'hotline', 'walk_in', 'website', 'csv_import')
  ),
  conversation_id     TEXT CHECK (conversation_id IS NULL OR (length(conversation_id) BETWEEN 1 AND 256 AND conversation_id !~ '[[:cntrl:]]')),
  connection_id       TEXT CHECK (connection_id IS NULL OR (length(connection_id) BETWEEN 1 AND 128 AND connection_id !~ '[[:cntrl:]]')),
  phone_normalized    TEXT CHECK (phone_normalized IS NULL OR (length(phone_normalized) BETWEEN 1 AND 64 AND phone_normalized !~ '[[:cntrl:]]')),
  phone_masked        TEXT CHECK (phone_masked IS NULL OR (length(phone_masked) BETWEEN 1 AND 64 AND phone_masked !~ '[[:cntrl:]]')),
  email_normalized    TEXT CHECK (email_normalized IS NULL OR (length(email_normalized) BETWEEN 1 AND 320 AND email_normalized !~ '[[:cntrl:]]')),
  email_masked        TEXT CHECK (email_masked IS NULL OR (length(email_masked) BETWEEN 1 AND 320 AND email_masked !~ '[[:cntrl:]]')),
  custom_field_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_synthetic        BOOLEAN NOT NULL DEFAULT false,
  created_by          TEXT NOT NULL
    CHECK (length(created_by) BETWEEN 1 AND 128 AND created_by !~ '[[:cntrl:]]'),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, lead_id),
  FOREIGN KEY (lead_id, workspace_id) REFERENCES lead(id, workspace_id) ON DELETE CASCADE
);

CREATE INDEX idx_crm_lead_extension_phone
  ON crm_lead_extension (workspace_id, phone_normalized)
  WHERE phone_normalized IS NOT NULL;

CREATE INDEX idx_crm_lead_extension_email
  ON crm_lead_extension (workspace_id, email_normalized)
  WHERE email_normalized IS NOT NULL;

-- Separate Deal entity (I-01: Deal != Lead != Customer; CE-1: stage_key separate from canonical Lead state)
CREATE TABLE crm_deal (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id         TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  lead_id              UUID NOT NULL,
  customer_id          UUID,
  product_id           UUID,
  pipeline_id          TEXT NOT NULL
    CHECK (length(pipeline_id) BETWEEN 1 AND 128 AND pipeline_id !~ '[[:cntrl:]]'),
  stage_key            TEXT NOT NULL
    CHECK (length(stage_key) BETWEEN 1 AND 128 AND stage_key !~ '[[:cntrl:]]'),
  title                TEXT NOT NULL
    CHECK (length(title) BETWEEN 1 AND 240 AND title !~ '[[:cntrl:]]'),
  expected_value_minor BIGINT NOT NULL DEFAULT 0 CHECK (expected_value_minor >= 0),
  currency             TEXT NOT NULL DEFAULT 'VND' CHECK (currency ~ '^[A-Z]{3}$'),
  custom_field_values  JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by           TEXT NOT NULL
    CHECK (length(created_by) BETWEEN 1 AND 128 AND created_by !~ '[[:cntrl:]]'),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (lead_id, workspace_id) REFERENCES lead(id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, customer_id) REFERENCES crm_customer(workspace_id, id) ON DELETE SET NULL,
  FOREIGN KEY (workspace_id, product_id) REFERENCES crm_product_catalog(workspace_id, id) ON DELETE SET NULL
);

CREATE INDEX idx_crm_deal_lead
  ON crm_deal (workspace_id, lead_id);

CREATE INDEX idx_crm_deal_pipeline_stage
  ON crm_deal (workspace_id, pipeline_id, stage_key);

CREATE INDEX idx_crm_deal_customer
  ON crm_deal (workspace_id, customer_id)
  WHERE customer_id IS NOT NULL;

-- Append-only Deal stage transition history (I-05)
CREATE TABLE crm_deal_stage_history (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  deal_id        UUID NOT NULL,
  pipeline_id    TEXT NOT NULL
    CHECK (length(pipeline_id) BETWEEN 1 AND 128 AND pipeline_id !~ '[[:cntrl:]]'),
  from_stage_key TEXT CHECK (from_stage_key IS NULL OR (length(from_stage_key) BETWEEN 1 AND 128 AND from_stage_key !~ '[[:cntrl:]]')),
  to_stage_key   TEXT NOT NULL
    CHECK (length(to_stage_key) BETWEEN 1 AND 128 AND to_stage_key !~ '[[:cntrl:]]'),
  reason         TEXT CHECK (reason IS NULL OR length(reason) <= 1000),
  actor_id       TEXT NOT NULL
    CHECK (length(actor_id) BETWEEN 1 AND 128 AND actor_id !~ '[[:cntrl:]]'),
  recorded_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, deal_id) REFERENCES crm_deal(workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX idx_crm_deal_stage_history_deal
  ON crm_deal_stage_history (workspace_id, deal_id, recorded_at DESC, id DESC);
