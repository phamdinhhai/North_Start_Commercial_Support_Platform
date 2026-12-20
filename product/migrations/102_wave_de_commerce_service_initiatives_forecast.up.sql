-- 102_wave_de_commerce_service_initiatives_forecast.up.sql
-- Waves D & E (BG-16..BG-28 | GR-B01, GR-B02, GR-M02, GR-M03):
-- 1) Deal ownership, close date, forecast category & exclusive alternative groups (BG-16, BG-18, BG-26)
-- 2) Pricing policy (discount caps, promo eligibility, non-stacking) & product relations (BG-17, BG-18)
-- 3) Parallel multi-option quote groups & payment installment schedules (BG-18, BG-19, BG-20)
-- 4) Customer Onboarding plans/steps, Multi-Channel Service Cases & Retention Schedules (BG-21, BG-22, BG-23)
-- 5) Cross-Platform Marketing Initiatives, UTM/first-touch columns, Forecast Snapshots & Optimization Experiments (BG-24..28)

-- 1. Deal extensions (BG-16, BG-18, BG-26)
ALTER TABLE crm_deal
  ADD COLUMN IF NOT EXISTS owner_user_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS expected_close_date DATE NULL,
  ADD COLUMN IF NOT EXISTS forecast_category TEXT NOT NULL DEFAULT 'pipeline'
    CHECK (forecast_category IN ('pipeline', 'best_case', 'commit', 'omitted')),
  ADD COLUMN IF NOT EXISTS alternative_group_id TEXT NULL;

CREATE INDEX IF NOT EXISTS idx_crm_deal_ws_close_date
  ON crm_deal (workspace_id, expected_close_date)
  WHERE expected_close_date IS NOT NULL;

-- 2. Pricing Policy & Product Relations (BG-17, BG-18)
CREATE TABLE IF NOT EXISTS crm_pricing_policy (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id             TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  policy_code              TEXT NOT NULL CHECK (length(policy_code) BETWEEN 1 AND 128),
  display_name             TEXT NOT NULL,
  policy_kind              TEXT NOT NULL CHECK (policy_kind IN ('sales_discount_cap', 'promotion', 'segment_price_book')),
  eligible_segment         TEXT NOT NULL DEFAULT 'all' CHECK (eligible_segment IN ('all', 'new_buyer', 'former_buyer', 'vip', 'b2b')),
  discount_pct             NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100),
  max_sales_discount_pct   NUMERIC(5,2) NULL CHECK (max_sales_discount_pct IS NULL OR (max_sales_discount_pct >= 0 AND max_sales_discount_pct <= 100)),
  allow_stacking           BOOLEAN NOT NULL DEFAULT FALSE,
  effective_from           TIMESTAMPTZ NOT NULL,
  effective_until          TIMESTAMPTZ NULL,
  active                   BOOLEAN NOT NULL DEFAULT TRUE,
  version                  INTEGER NOT NULL DEFAULT 1,
  created_by               TEXT NOT NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, policy_code, version)
);

CREATE TABLE IF NOT EXISTS crm_product_relation (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  product_id          UUID NOT NULL,
  related_product_id  UUID NOT NULL,
  relation_kind       TEXT NOT NULL CHECK (relation_kind IN ('alternative', 'upsell', 'cross_sell', 'bundle')),
  created_by          TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, product_id, related_product_id, relation_kind)
);

-- 3. Multi-option Quote groups & Payment schedules (BG-18, BG-19, BG-20)
ALTER TABLE crm_quote
  ADD COLUMN IF NOT EXISTS option_group_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS option_label TEXT NULL;

CREATE TABLE IF NOT EXISTS crm_payment_schedule (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  order_id           UUID NOT NULL,
  installment_no     INTEGER NOT NULL CHECK (installment_no >= 1),
  due_date           DATE NOT NULL,
  expected_minor     BIGINT NOT NULL CHECK (expected_minor > 0),
  currency           TEXT NOT NULL CHECK (length(currency) = 3),
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'partially_paid', 'paid', 'overdue', 'cancelled')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, order_id, installment_no)
);

-- 4. Post-Sale Onboarding, Multi-Channel Service Case & Retention Schedule (BG-21, BG-22, BG-23)
CREATE TABLE IF NOT EXISTS crm_onboarding_plan (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  customer_id        UUID NOT NULL,
  order_id           UUID NULL,
  deal_id            UUID NULL,
  owner_user_id      TEXT NULL,
  handoff_status     TEXT NOT NULL DEFAULT 'pending_ack'
    CHECK (handoff_status IN ('pending_ack', 'rejected', 'accepted', 'in_progress', 'completed', 'blocked')),
  rejection_reason   TEXT NULL,
  due_at             TIMESTAMPTZ NULL,
  completed_at       TIMESTAMPTZ NULL,
  created_by         TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_onboarding_step (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  plan_id            UUID NOT NULL REFERENCES crm_onboarding_plan(id) ON DELETE CASCADE,
  step_order         INTEGER NOT NULL,
  title              TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'blocked')),
  evidence_ref       TEXT NULL,
  completed_by       TEXT NULL,
  completed_at       TIMESTAMPTZ NULL
);

CREATE TABLE IF NOT EXISTS crm_service_case (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id               TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  customer_id                UUID NOT NULL,
  order_id                   UUID NULL,
  title                      TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  category                   TEXT NOT NULL DEFAULT 'general_support',
  severity                   TEXT NOT NULL DEFAULT 'normal' CHECK (severity IN ('low', 'normal', 'high', 'critical')),
  status                     TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'assigned', 'in_progress', 'waiting_customer', 'waiting_internal', 'escalated', 'resolved', 'closed', 'reopened')),
  owner_user_id              TEXT NULL,
  linked_conversation_ids    TEXT[] NOT NULL DEFAULT '{}'::text[],
  response_sla_due_at        TIMESTAMPTZ NULL,
  response_sla_satisfied_at  TIMESTAMPTZ NULL,
  resolution_sla_due_at      TIMESTAMPTZ NULL,
  resolved_at                TIMESTAMPTZ NULL,
  resolution_note            TEXT NULL,
  reopen_count               INTEGER NOT NULL DEFAULT 0,
  created_by                 TEXT NOT NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_crm_service_case_ws_cust
  ON crm_service_case (workspace_id, customer_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS crm_retention_schedule (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  customer_id        UUID NOT NULL,
  parent_order_id    UUID NULL,
  parent_deal_id     UUID NULL,
  renewal_due_at     TIMESTAMPTZ NOT NULL,
  health_status      TEXT NOT NULL DEFAULT 'unknown' CHECK (health_status IN ('healthy', 'watch', 'at_risk', 'unknown')),
  suppressed_reason  TEXT NULL,
  last_checkin_at    TIMESTAMPTZ NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Marketing Initiatives, UTM/First-Touch Attribution, Forecast Snapshots & Optimization Experiments (BG-24..28)
CREATE TABLE IF NOT EXISTS marketing_initiative (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id          TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  code                  TEXT NOT NULL CHECK (length(code) BETWEEN 1 AND 128),
  display_name          TEXT NOT NULL,
  goal_description      TEXT NULL,
  product_code          TEXT NULL,
  budget_minor          BIGINT NULL CHECK (budget_minor IS NULL OR budget_minor >= 0),
  currency              TEXT NULL CHECK (currency IS NULL OR length(currency) = 3),
  linked_campaign_refs  JSONB NOT NULL DEFAULT '[]'::jsonb,
  start_date            DATE NULL,
  end_date              DATE NULL,
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'paused', 'completed', 'archived')),
  created_by            TEXT NOT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, code)
);

ALTER TABLE crm_lead_extension
  ADD COLUMN IF NOT EXISTS initiative_id UUID NULL REFERENCES marketing_initiative(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS utm_source TEXT NULL,
  ADD COLUMN IF NOT EXISTS utm_medium TEXT NULL,
  ADD COLUMN IF NOT EXISTS utm_campaign TEXT NULL,
  ADD COLUMN IF NOT EXISTS first_touch_channel TEXT NULL;

CREATE TABLE IF NOT EXISTS crm_forecast_snapshot (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  period_key      TEXT NOT NULL,
  owner_user_id   TEXT NULL,
  branch_id       TEXT NULL,
  currency        TEXT NOT NULL CHECK (length(currency) = 3),
  commit_minor    BIGINT NOT NULL DEFAULT 0,
  weighted_minor  BIGINT NOT NULL DEFAULT 0,
  verified_minor  BIGINT NOT NULL DEFAULT 0,
  as_of_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS optimization_experiment (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id             TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  proposal_id              UUID NULL,
  provider                 TEXT NOT NULL,
  target_entity_ref        TEXT NOT NULL,
  hypothesis               TEXT NOT NULL,
  decision                 TEXT NOT NULL CHECK (decision IN ('accepted_manual_applied', 'rejected', 'held')),
  applied_by               TEXT NULL,
  applied_at               TIMESTAMPTZ NULL,
  baseline_metrics_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  post_metrics_json        JSONB NULL,
  evaluation_caveats       TEXT NULL,
  evaluated_at             TIMESTAMPTZ NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
