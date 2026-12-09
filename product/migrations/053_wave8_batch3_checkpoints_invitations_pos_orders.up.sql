-- 053_wave8_batch3_checkpoints_invitations_pos_orders — Wave 8 Batch 3:
--   1. Durable Connector Sync Checkpoints (GR05-F04 / §6)
--   2. Real Workspace Employee Invitations bound to verified IdP issuer+subject (GR02-F05 / §10)
--   3. Typed Pancake POS Order Observations separated from Conversations & Verified Revenue (GR05-F01-POS / §7 / ADR-008)

CREATE TABLE connector_sync_checkpoint (
  workspace_id            TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  connection_id           TEXT NOT NULL CHECK (length(connection_id) BETWEEN 1 AND 128 AND connection_id !~ '[[:cntrl:]]'),
  connector_id            TEXT NOT NULL CHECK (length(connector_id) BETWEEN 1 AND 128 AND connector_id !~ '[[:cntrl:]]'),
  resource_scope          TEXT NOT NULL CHECK (length(resource_scope) BETWEEN 1 AND 256 AND resource_scope !~ '[[:cntrl:]]'),
  cursor_watermark        TEXT NOT NULL CHECK (length(cursor_watermark) BETWEEN 1 AND 4096 AND cursor_watermark !~ '[[:cntrl:]]'),
  cursor_strategy         TEXT NOT NULL DEFAULT 'watermark'
    CHECK (cursor_strategy IN ('opaque_token', 'updated_at_watermark', 'composite_cursor', 'reporting_window', 'watermark')),
  records_persisted_total BIGINT NOT NULL DEFAULT 0 CHECK (records_persisted_total >= 0),
  last_sync_outcome       TEXT NOT NULL CHECK (length(last_sync_outcome) BETWEEN 1 AND 64 AND last_sync_outcome !~ '[[:cntrl:]]'),
  lease_owner             TEXT NULL CHECK (lease_owner IS NULL OR (length(lease_owner) BETWEEN 1 AND 128 AND lease_owner !~ '[[:cntrl:]]')),
  lease_token             UUID NULL,
  lease_until             TIMESTAMPTZ NULL,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, connection_id, connector_id, resource_scope)
);

CREATE INDEX idx_connector_sync_checkpoint_ws_connector
  ON connector_sync_checkpoint (workspace_id, connector_id, updated_at DESC);

CREATE TABLE workspace_invitation (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  invitee_email       TEXT NOT NULL CHECK (length(invitee_email) BETWEEN 3 AND 320 AND invitee_email !~ '[[:cntrl:]]'),
  display_name        TEXT NULL CHECK (display_name IS NULL OR (length(display_name) BETWEEN 1 AND 160 AND display_name !~ '[[:cntrl:]]')),
  target_role         TEXT NOT NULL CHECK (target_role IN ('admin', 'manager', 'sales', 'viewer')),
  token_hash          TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  invited_by          TEXT NOT NULL CHECK (length(invited_by) BETWEEN 1 AND 128 AND invited_by !~ '[[:cntrl:]]'),
  expires_at          TIMESTAMPTZ NOT NULL,
  accepted_by_issuer  TEXT NULL CHECK (accepted_by_issuer IS NULL OR (length(accepted_by_issuer) BETWEEN 1 AND 2048 AND accepted_by_issuer !~ '[[:cntrl:]]')),
  accepted_by_subject TEXT NULL CHECK (accepted_by_subject IS NULL OR (length(accepted_by_subject) BETWEEN 1 AND 255 AND accepted_by_subject !~ '[[:cntrl:]]')),
  accepted_user_id    UUID NULL,
  accepted_at         TIMESTAMPTZ NULL,
  revoked_by          TEXT NULL CHECK (revoked_by IS NULL OR (length(revoked_by) BETWEEN 1 AND 128 AND revoked_by !~ '[[:cntrl:]]')),
  revoked_at          TIMESTAMPTZ NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT workspace_invitation_accept_consistency CHECK (
    (status = 'accepted' AND accepted_by_issuer IS NOT NULL AND accepted_by_subject IS NOT NULL AND accepted_at IS NOT NULL)
    OR (status <> 'accepted' AND accepted_at IS NULL)
  )
);

CREATE UNIQUE INDEX idx_workspace_invitation_pending_email
  ON workspace_invitation (workspace_id, lower(invitee_email))
  WHERE status = 'pending';

CREATE INDEX idx_workspace_invitation_workspace_status
  ON workspace_invitation (workspace_id, status, created_at DESC);

CREATE TABLE pos_order_observation (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id             TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  connection_id            TEXT NOT NULL CHECK (length(connection_id) BETWEEN 1 AND 128 AND connection_id !~ '[[:cntrl:]]'),
  shop_id                  TEXT NOT NULL CHECK (length(shop_id) BETWEEN 1 AND 160 AND shop_id !~ '[[:cntrl:]]'),
  external_order_id        TEXT NOT NULL CHECK (length(external_order_id) BETWEEN 1 AND 160 AND external_order_id !~ '[[:cntrl:]]'),
  order_status             TEXT NOT NULL CHECK (length(order_status) BETWEEN 1 AND 64 AND order_status !~ '[[:cntrl:]]'),
  total_amount_minor       BIGINT NULL CHECK (total_amount_minor IS NULL OR total_amount_minor >= 0),
  currency                 TEXT NULL CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  payment_status           TEXT NOT NULL DEFAULT 'UNVERIFIED_ORDER_OBSERVATION'
    CHECK (payment_status IN ('UNVERIFIED_ORDER_OBSERVATION', 'UNVERIFIED_PAYMENT_OBSERVATION', 'UNVERIFIED_REFUND_OBSERVATION')),
  refund_amount_minor      BIGINT NULL CHECK (refund_amount_minor IS NULL OR refund_amount_minor >= 0),
  customer_name            TEXT NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 160 AND customer_name !~ '[[:cntrl:]]'),
  external_customer_id     TEXT NULL CHECK (external_customer_id IS NULL OR (length(external_customer_id) BETWEEN 1 AND 160 AND external_customer_id !~ '[[:cntrl:]]')),
  matched_customer_id      UUID NULL,
  line_items               JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_metadata             JSONB NOT NULL DEFAULT '{}'::jsonb,
  verified_revenue_mutated BOOLEAN NOT NULL DEFAULT FALSE CHECK (verified_revenue_mutated = FALSE),
  provider_updated_at      TIMESTAMPTZ NULL,
  observed_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, connection_id, shop_id, external_order_id)
);

CREATE INDEX idx_pos_order_observation_ws_customer
  ON pos_order_observation (workspace_id, matched_customer_id, observed_at DESC);

CREATE INDEX idx_pos_order_observation_ws_updated
  ON pos_order_observation (workspace_id, provider_updated_at DESC NULLS LAST, observed_at DESC);
