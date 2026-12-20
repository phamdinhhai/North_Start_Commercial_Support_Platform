-- 099_wave_a_identity_consent_intake_scope.up.sql
-- Wave A (BG-01, BG-02, BG-03, BG-29, BG-30 | GR-D01..03, GR-Q03):
-- 1) Route-independent canonical conversation mutable context & assignment ledger
-- 2) Hardened M098 conversation_head_projection trigger (is_removed suppression, eff_time tie-break, distinct message_id count)
-- 3) Workspace-scoped contact HMAC index, contact ownership relation, active/replaced tracking & candidate dedup
-- 4) Idempotent type-aware CRM CSV/batch import tracking
-- 5) Workspace resource assignment authority (Page/Branch/Team scope) & append-audited customer consent/opt-out ledger
-- 6) Active media_asset_record uniqueness guard

-- ---------------------------------------------------------------------------
-- 1. Route-independent mutable conversation context (GR-D02 / GR-D03)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conversation_mutable_context (
  workspace_id            TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  native_system           TEXT NOT NULL,
  page_id                 TEXT NOT NULL,
  conversation_id         TEXT NOT NULL,
  last_occurred_at        TIMESTAMPTZ NOT NULL,
  display_name            TEXT,
  customer_avatar_url     TEXT,
  seen                    BOOLEAN,
  tags                    TEXT[] NOT NULL DEFAULT '{}'::text[],
  assignees               JSONB NOT NULL DEFAULT '[]'::jsonb,
  assignee_user_ids       TEXT[] NOT NULL DEFAULT '{}'::text[],
  observed_connection_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
  observed_connectors     TEXT[] NOT NULL DEFAULT '{}'::text[],
  is_removed              BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, native_system, page_id, conversation_id)
);

CREATE INDEX IF NOT EXISTS idx_conv_mutable_ctx_ws_page
  ON conversation_mutable_context (workspace_id, page_id, last_occurred_at DESC);

-- Append-audited conversation assignment ledger (BG-29 / GR-D06)
CREATE TABLE IF NOT EXISTS conversation_assignment (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  native_system     TEXT NOT NULL,
  page_id           TEXT NOT NULL,
  conversation_id   TEXT NOT NULL,
  assignee_user_id  TEXT NOT NULL CHECK (length(assignee_user_id) BETWEEN 1 AND 128),
  assigned_by       TEXT NOT NULL CHECK (length(assigned_by) BETWEEN 1 AND 128),
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reassigned', 'revoked')),
  reason            TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  recorded_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_conv_assignment_ws_conv
  ON conversation_assignment (workspace_id, native_system, page_id, conversation_id, recorded_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_conv_assignment_ws_user_active
  ON conversation_assignment (workspace_id, assignee_user_id, recorded_at DESC)
  WHERE status = 'active';

-- ---------------------------------------------------------------------------
-- 1b. Allow MISSING_CONVERSATION_ID quarantine reason on source_receipt (GR-D03)
-- ---------------------------------------------------------------------------
ALTER TABLE source_receipt DROP CONSTRAINT IF EXISTS source_receipt_quarantine_reason_check;
ALTER TABLE source_receipt
  ADD CONSTRAINT source_receipt_quarantine_reason_check
  CHECK (quarantine_reason IS NULL OR quarantine_reason IN ('UNKNOWN_NATIVE_ID', 'MISSING_CONVERSATION_ID'));

-- ---------------------------------------------------------------------------
-- 2. Harden M098 fn_maintain_conversation_head_projection trigger (GR-D03)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_maintain_conversation_head_projection()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_ns               TEXT;
  v_pid              TEXT;
  v_eff_time         TIMESTAMPTZ;
  v_conn_provider    TEXT;
  v_conn_route       TEXT;
  v_conn_page_id     TEXT;
  v_page_name        TEXT;
  v_page_platform    TEXT;
  v_page_avatar_url  TEXT;
  v_env_raw          JSONB;
  v_env_conn         TEXT;
  v_env_synth        BOOLEAN;
  v_orig             JSONB;
  v_is_removed       BOOLEAN := FALSE;
  v_is_dup_msg       BOOLEAN := FALSE;
  v_snippet          TEXT;
  v_speaker          TEXT := 'unknown';
  v_display_name     TEXT;
  v_cust_avatar      TEXT;
  v_seen             BOOLEAN;
  v_thread_type      TEXT;
  v_psid             TEXT;
  v_page_cust_id     TEXT;
  v_global_cust_id   TEXT;
  v_tags             TEXT[] := '{}'::text[];
  v_assignees        JSONB := '[]'::jsonb;
  v_assignee_ids     TEXT[] := '{}'::text[];
  v_ad_ids           TEXT[] := '{}'::text[];
  v_live_connector   TEXT;
  v_is_live_scoped   BOOLEAN := FALSE;
  v_msg_inc          INTEGER := 0;
BEGIN
  IF NEW.conversation_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_ns := COALESCE(NEW.native_system, '');
  v_pid := COALESCE(NEW.page_id, '');
  v_eff_time := COALESCE(
    CASE
      WHEN NEW.observation->>'occurredAt' ~ '^\d{4}-\d{2}-\d{2}T'
      THEN (NEW.observation->>'occurredAt')::timestamptz
    END,
    NEW.created_at
  );

  SELECT c.provider, c.route, c.page_id,
         NULLIF(BTRIM(COALESCE(c.page_name, rb.display_name, '')), ''),
         NULLIF(BTRIM(COALESCE(c.page_platform, rb.platform, '')), ''),
         NULLIF(BTRIM(COALESCE(c.page_avatar_url, rb.avatar_url, '')), '')
    INTO v_conn_provider, v_conn_route, v_conn_page_id, v_page_name, v_page_platform, v_page_avatar_url
    FROM source_connection c
    LEFT JOIN LATERAL (
      SELECT irb.display_name,
             idr.metadata_json->>'platform' AS platform,
             idr.metadata_json->>'avatarUrl' AS avatar_url
        FROM integration_resource_binding irb
        LEFT JOIN integration_discovered_resource idr
          ON idr.workspace_id = irb.workspace_id
         AND idr.parent_account_id = irb.parent_account_id
         AND idr.resource_id = irb.resource_id
       WHERE irb.workspace_id = c.workspace_id
         AND irb.source_connection_id = c.id
       ORDER BY irb.created_at DESC
       LIMIT 1
    ) rb ON TRUE
   WHERE c.workspace_id = NEW.workspace_id
     AND c.id = NEW.connection_id;

  IF NEW.envelope_id IS NOT NULL THEN
    SELECT e.raw_payload, e.connection, e.is_synthetic
      INTO v_env_raw, v_env_conn, v_env_synth
      FROM commercial_envelope e
     WHERE e.workspace_id = NEW.workspace_id AND e.id = NEW.envelope_id;
  END IF;

  v_orig := CASE
    WHEN v_env_raw IS NOT NULL AND jsonb_typeof(v_env_raw->'original') = 'object'
    THEN v_env_raw->'original'
    ELSE NULL
  END;

  v_is_removed := (COALESCE(NEW.observation->>'lifecycle', '') = 'deletion-labelled')
    OR (v_orig IS NOT NULL AND COALESCE(v_orig->>'isRemoved', '') = 'true');

  IF NEW.message_id IS NOT NULL AND NEW.message_id NOT LIKE 'conv-meta:%' THEN
    SELECT EXISTS (
      SELECT 1 FROM source_receipt sr
       WHERE sr.workspace_id = NEW.workspace_id
         AND sr.connection_id = NEW.connection_id
         AND sr.conversation_id = NEW.conversation_id
         AND sr.message_id = NEW.message_id
         AND sr.id <> NEW.id
    ) INTO v_is_dup_msg;
    IF NOT v_is_dup_msg THEN
      v_msg_inc := 1;
    END IF;
  END IF;

  v_snippet := CASE
    WHEN v_is_removed THEN NULL
    ELSE NULLIF(LEFT(COALESCE(v_env_raw->>'utterance', ''), 300), '')
  END;
  v_speaker := COALESCE(NULLIF(v_env_raw->>'speaker', ''), 'unknown');
  v_display_name := NULLIF(BTRIM(COALESCE(
    v_orig->>'customerName',
    v_orig->'customer'->>'name',
    v_orig->'from'->>'name',
    NEW.observation->>'displayName',
    ''
  )), '');
  v_cust_avatar := NULLIF(BTRIM(COALESCE(
    v_orig->>'customerAvatarUrl',
    v_orig->'customer'->>'avatar',
    ''
  )), '');
  v_seen := CASE WHEN jsonb_typeof(v_orig->'seen') = 'boolean' THEN (v_orig->>'seen')::boolean ELSE NULL END;
  v_thread_type := NULLIF(BTRIM(COALESCE(v_orig->>'threadType', v_orig->>'conversationType', '')), '');

  v_psid := NULLIF(BTRIM(COALESCE(
    v_orig->>'fromPsid', v_orig->'from'->>'id', v_orig->'customer'->>'id',
    v_orig->'customers'->0->>'id', v_orig->'protectedEvidencePayload'->'from'->>'id',
    NEW.observation->>'fromPsid', NEW.observation->'customerIdentity'->>'psid', ''
  )), '');
  v_page_cust_id := NULLIF(BTRIM(COALESCE(
    v_orig->>'pageCustomerId', v_orig->'customer'->>'customer_id', v_orig->>'customerId',
    NEW.observation->'customerIdentity'->>'pageCustomerId', ''
  )), '');
  v_global_cust_id := NULLIF(BTRIM(COALESCE(
    v_orig->>'globalCustomerId', NEW.observation->'customerIdentity'->>'globalCustomerId', ''
  )), '');

  IF v_orig IS NOT NULL AND jsonb_typeof(v_orig->'tags') = 'array' THEN
    SELECT COALESCE(array_agg(DISTINCT t) FILTER (WHERE t <> ''), '{}'::text[])
      INTO v_tags
      FROM (
        SELECT BTRIM(CASE WHEN jsonb_typeof(el) = 'string' THEN el #>> '{}' ELSE COALESCE(el->>'text', el->>'name', '') END) AS t
        FROM jsonb_array_elements(v_orig->'tags') AS el
      ) s;
  END IF;

  IF v_orig IS NOT NULL AND jsonb_typeof(v_orig->'currentAssignUsers') = 'array' THEN
    v_assignees := v_orig->'currentAssignUsers';
  END IF;

  IF v_orig IS NOT NULL AND NULLIF(BTRIM(COALESCE(v_orig->>'assigneeUserId', '')), '') IS NOT NULL THEN
    v_assignee_ids := ARRAY[BTRIM(v_orig->>'assigneeUserId')];
  END IF;

  IF v_orig IS NOT NULL THEN
    SELECT COALESCE(array_agg(DISTINCT aid) FILTER (WHERE aid <> ''), '{}'::text[])
      INTO v_ad_ids
      FROM (
        SELECT BTRIM(COALESCE(v_orig->'referral'->>'adId', '')) AS aid
        UNION ALL
        SELECT BTRIM(el #>> '{}') AS aid
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_orig->'adIds') = 'array' THEN v_orig->'adIds' ELSE '[]'::jsonb END) AS el
      ) s;
  END IF;

  v_live_connector := NULLIF(BTRIM(COALESCE(v_orig->>'connector', '')), '');
  IF v_conn_provider = 'pancake'
     AND v_conn_route = 'pancake-page-api'
     AND NEW.native_system = 'pancake'
     AND NEW.page_id = v_conn_page_id
     AND NEW.observation->>'provider' = v_conn_provider
     AND NEW.observation->>'route' = v_conn_route
     AND NEW.observation->>'accountId' = v_conn_page_id
     AND NEW.observation->>'sourceAuthority' = 'authorized_live_api'
     AND NEW.observation->'synthetic' = 'false'::jsonb
     AND v_env_synth IS FALSE
     AND v_env_conn = NEW.connection_id::text
     AND v_live_connector IS NOT NULL
  THEN
    v_is_live_scoped := TRUE;
  END IF;

  INSERT INTO conversation_head_projection (
    workspace_id, connection_id, native_system, page_id, conversation_id, provider,
    last_activity_at, last_receipt_id, last_receipt_created_at,
    live_last_activity_at, live_last_receipt_id, live_connectors,
    message_count, latest_snippet, latest_speaker, display_name,
    page_name, page_platform, page_avatar_url, customer_avatar_url,
    seen, thread_type, tags, assignees, assignee_user_ids, ad_ids,
    pancake_page_customer_id, pancake_psid, pancake_global_customer_id,
    rebuilt_at, updated_at
  ) VALUES (
    NEW.workspace_id, NEW.connection_id, v_ns, v_pid, NEW.conversation_id, v_conn_provider,
    v_eff_time, NEW.id, NEW.created_at,
    CASE WHEN v_is_live_scoped THEN v_eff_time ELSE NULL END,
    CASE WHEN v_is_live_scoped THEN NEW.id ELSE NULL END,
    CASE WHEN v_is_live_scoped THEN ARRAY[v_live_connector] ELSE '{}'::text[] END,
    v_msg_inc, v_snippet, v_speaker, v_display_name,
    v_page_name, v_page_platform, v_page_avatar_url, v_cust_avatar,
    v_seen, v_thread_type, v_tags, v_assignees, v_assignee_ids, v_ad_ids,
    v_page_cust_id, v_psid, v_global_cust_id,
    now(), now()
  )
  ON CONFLICT (workspace_id, connection_id, native_system, page_id, conversation_id) DO UPDATE SET
    provider = COALESCE(EXCLUDED.provider, conversation_head_projection.provider),
    last_activity_at = GREATEST(conversation_head_projection.last_activity_at, EXCLUDED.last_activity_at),
    last_receipt_id = CASE
      WHEN EXCLUDED.last_activity_at > conversation_head_projection.last_activity_at THEN EXCLUDED.last_receipt_id
      WHEN EXCLUDED.last_activity_at = conversation_head_projection.last_activity_at
        THEN GREATEST(conversation_head_projection.last_receipt_id::text, EXCLUDED.last_receipt_id::text)::uuid
      ELSE conversation_head_projection.last_receipt_id
    END,
    last_receipt_created_at = GREATEST(conversation_head_projection.last_receipt_created_at, EXCLUDED.last_receipt_created_at),
    live_last_activity_at = CASE
      WHEN EXCLUDED.live_last_activity_at IS NULL THEN conversation_head_projection.live_last_activity_at
      WHEN conversation_head_projection.live_last_activity_at IS NULL THEN EXCLUDED.live_last_activity_at
      ELSE GREATEST(conversation_head_projection.live_last_activity_at, EXCLUDED.live_last_activity_at)
    END,
    live_last_receipt_id = CASE
      WHEN EXCLUDED.live_last_receipt_id IS NULL THEN conversation_head_projection.live_last_receipt_id
      WHEN conversation_head_projection.live_last_receipt_id IS NULL THEN EXCLUDED.live_last_receipt_id
      WHEN EXCLUDED.live_last_activity_at > conversation_head_projection.live_last_activity_at THEN EXCLUDED.live_last_receipt_id
      WHEN EXCLUDED.live_last_activity_at = conversation_head_projection.live_last_activity_at
        THEN GREATEST(conversation_head_projection.live_last_receipt_id::text, EXCLUDED.live_last_receipt_id::text)::uuid
      ELSE conversation_head_projection.live_last_receipt_id
    END,
    live_connectors = CASE
      WHEN cardinality(EXCLUDED.live_connectors) = 0 THEN conversation_head_projection.live_connectors
      ELSE ARRAY(SELECT DISTINCT x FROM unnest(conversation_head_projection.live_connectors || EXCLUDED.live_connectors) AS x WHERE x IS NOT NULL AND x <> '')
    END,
    message_count = conversation_head_projection.message_count + EXCLUDED.message_count,
    latest_snippet = CASE
      WHEN v_is_removed AND EXCLUDED.last_activity_at >= conversation_head_projection.last_activity_at THEN NULL
      WHEN EXCLUDED.last_activity_at >= conversation_head_projection.last_activity_at AND EXCLUDED.latest_snippet IS NOT NULL
        THEN EXCLUDED.latest_snippet
      ELSE COALESCE(conversation_head_projection.latest_snippet, EXCLUDED.latest_snippet)
    END,
    latest_speaker = CASE
      WHEN EXCLUDED.last_activity_at >= conversation_head_projection.last_activity_at AND EXCLUDED.latest_snippet IS NOT NULL
        THEN EXCLUDED.latest_speaker
      ELSE COALESCE(conversation_head_projection.latest_speaker, EXCLUDED.latest_speaker)
    END,
    display_name = CASE
      WHEN EXCLUDED.display_name IS NOT NULL AND (
        conversation_head_projection.display_name IS NULL
        OR conversation_head_projection.display_name = conversation_head_projection.conversation_id
        OR conversation_head_projection.display_name = ('Pancake ' || conversation_head_projection.conversation_id)
      ) THEN EXCLUDED.display_name
      ELSE COALESCE(conversation_head_projection.display_name, EXCLUDED.display_name)
    END,
    page_name = COALESCE(EXCLUDED.page_name, conversation_head_projection.page_name),
    page_platform = COALESCE(EXCLUDED.page_platform, conversation_head_projection.page_platform),
    page_avatar_url = COALESCE(EXCLUDED.page_avatar_url, conversation_head_projection.page_avatar_url),
    customer_avatar_url = COALESCE(EXCLUDED.customer_avatar_url, conversation_head_projection.customer_avatar_url),
    seen = COALESCE(EXCLUDED.seen, conversation_head_projection.seen),
    thread_type = COALESCE(EXCLUDED.thread_type, conversation_head_projection.thread_type),
    tags = CASE
      WHEN cardinality(EXCLUDED.tags) = 0 THEN conversation_head_projection.tags
      ELSE ARRAY(SELECT DISTINCT x FROM unnest(conversation_head_projection.tags || EXCLUDED.tags) AS x WHERE x IS NOT NULL AND x <> '')
    END,
    assignees = CASE
      WHEN jsonb_array_length(EXCLUDED.assignees) > 0 THEN EXCLUDED.assignees
      ELSE conversation_head_projection.assignees
    END,
    assignee_user_ids = CASE
      WHEN cardinality(EXCLUDED.assignee_user_ids) = 0 THEN conversation_head_projection.assignee_user_ids
      ELSE ARRAY(SELECT DISTINCT x FROM unnest(conversation_head_projection.assignee_user_ids || EXCLUDED.assignee_user_ids) AS x WHERE x IS NOT NULL AND x <> '')
    END,
    ad_ids = CASE
      WHEN cardinality(EXCLUDED.ad_ids) = 0 THEN conversation_head_projection.ad_ids
      ELSE ARRAY(SELECT DISTINCT x FROM unnest(conversation_head_projection.ad_ids || EXCLUDED.ad_ids) AS x WHERE x IS NOT NULL AND x <> '')
    END,
    pancake_page_customer_id = COALESCE(conversation_head_projection.pancake_page_customer_id, EXCLUDED.pancake_page_customer_id),
    pancake_psid = COALESCE(conversation_head_projection.pancake_psid, EXCLUDED.pancake_psid),
    pancake_global_customer_id = COALESCE(conversation_head_projection.pancake_global_customer_id, EXCLUDED.pancake_global_customer_id),
    updated_at = now();

  -- Maintain route-independent conversation_mutable_context with monotonic occurred_at
  INSERT INTO conversation_mutable_context (
    workspace_id, native_system, page_id, conversation_id, last_occurred_at,
    display_name, customer_avatar_url, seen, tags, assignees, assignee_user_ids,
    observed_connection_ids, observed_connectors, is_removed, updated_at
  ) VALUES (
    NEW.workspace_id, v_ns, v_pid, NEW.conversation_id, v_eff_time,
    v_display_name, v_cust_avatar, v_seen, v_tags, v_assignees, v_assignee_ids,
    ARRAY[NEW.connection_id],
    CASE WHEN v_live_connector IS NOT NULL THEN ARRAY[v_live_connector] ELSE '{}'::text[] END,
    v_is_removed, now()
  )
  ON CONFLICT (workspace_id, native_system, page_id, conversation_id) DO UPDATE SET
    last_occurred_at = GREATEST(conversation_mutable_context.last_occurred_at, EXCLUDED.last_occurred_at),
    display_name = CASE
      WHEN EXCLUDED.last_occurred_at >= conversation_mutable_context.last_occurred_at AND EXCLUDED.display_name IS NOT NULL
        THEN EXCLUDED.display_name
      ELSE COALESCE(conversation_mutable_context.display_name, EXCLUDED.display_name)
    END,
    customer_avatar_url = CASE
      WHEN EXCLUDED.last_occurred_at >= conversation_mutable_context.last_occurred_at AND EXCLUDED.customer_avatar_url IS NOT NULL
        THEN EXCLUDED.customer_avatar_url
      ELSE COALESCE(conversation_mutable_context.customer_avatar_url, EXCLUDED.customer_avatar_url)
    END,
    seen = CASE
      WHEN EXCLUDED.last_occurred_at >= conversation_mutable_context.last_occurred_at AND EXCLUDED.seen IS NOT NULL
        THEN EXCLUDED.seen
      ELSE conversation_mutable_context.seen
    END,
    tags = CASE
      WHEN EXCLUDED.last_occurred_at >= conversation_mutable_context.last_occurred_at AND cardinality(EXCLUDED.tags) > 0
        THEN EXCLUDED.tags
      ELSE conversation_mutable_context.tags
    END,
    assignees = CASE
      WHEN EXCLUDED.last_occurred_at >= conversation_mutable_context.last_occurred_at AND jsonb_array_length(EXCLUDED.assignees) > 0
        THEN EXCLUDED.assignees
      ELSE conversation_mutable_context.assignees
    END,
    assignee_user_ids = CASE
      WHEN EXCLUDED.last_occurred_at >= conversation_mutable_context.last_occurred_at AND cardinality(EXCLUDED.assignee_user_ids) > 0
        THEN EXCLUDED.assignee_user_ids
      ELSE conversation_mutable_context.assignee_user_ids
    END,
    observed_connection_ids = ARRAY(
      SELECT DISTINCT x FROM unnest(conversation_mutable_context.observed_connection_ids || EXCLUDED.observed_connection_ids) AS x WHERE x IS NOT NULL
    ),
    observed_connectors = ARRAY(
      SELECT DISTINCT x FROM unnest(conversation_mutable_context.observed_connectors || EXCLUDED.observed_connectors) AS x WHERE x IS NOT NULL AND x <> ''
    ),
    is_removed = CASE
      WHEN EXCLUDED.last_occurred_at >= conversation_mutable_context.last_occurred_at THEN EXCLUDED.is_removed
      ELSE conversation_mutable_context.is_removed
    END,
    updated_at = now();

  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Protected Workspace Contact HMAC, Ownership & Candidate Dedup (BG-02)
-- ---------------------------------------------------------------------------
ALTER TABLE crm_contact_point
  ADD COLUMN IF NOT EXISTS contact_hmac TEXT,
  ADD COLUMN IF NOT EXISTS contact_owner_relation TEXT NOT NULL DEFAULT 'self'
    CHECK (contact_owner_relation IN ('self', 'guardian', 'third_party', 'shared_household', 'corporate', 'unknown')),
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS replaced_by_id UUID NULL;

CREATE INDEX IF NOT EXISTS idx_crm_contact_point_ws_hmac
  ON crm_contact_point (workspace_id, kind, contact_hmac)
  WHERE contact_hmac IS NOT NULL AND is_active = TRUE;

-- Allow multi-month / full-history identity matching (window_days = 0 means unbounded workspace history)
ALTER TABLE crm_identity_candidate DROP CONSTRAINT IF EXISTS crm_identity_candidate_window_days_check;
ALTER TABLE crm_identity_candidate
  ADD CONSTRAINT crm_identity_candidate_window_days_check CHECK (window_days >= 0 AND window_days <= 3650);

-- Remove duplicate pending candidates safely before creating partial unique index
DELETE FROM crm_identity_candidate a
 USING crm_identity_candidate b
 WHERE a.ctid > b.ctid
   AND a.status = 'pending_review'
   AND b.status = 'pending_review'
   AND a.workspace_id = b.workspace_id
   AND a.source_entity_type = b.source_entity_type
   AND a.source_entity_id = b.source_entity_id
   AND a.matched_entity_type = b.matched_entity_type
   AND a.matched_entity_id = b.matched_entity_id
   AND a.match_signal = b.match_signal;

CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_identity_candidate_pending_dedup
  ON crm_identity_candidate (workspace_id, source_entity_type, source_entity_id, matched_entity_type, matched_entity_id, match_signal)
  WHERE status = 'pending_review';

-- ---------------------------------------------------------------------------
-- 4. Idempotent Type-Aware CRM CSV/Batch Import (BG-03)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_import_batch (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  idempotency_key   TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 128),
  file_sha256       TEXT NOT NULL CHECK (length(file_sha256) = 64),
  intake_kind       TEXT NOT NULL DEFAULT 'lead'
    CHECK (intake_kind IN ('contact_only', 'customer_update', 'prospect', 'lead')),
  source_channel    TEXT NOT NULL,
  total_rows        INTEGER NOT NULL DEFAULT 0,
  imported_count    INTEGER NOT NULL DEFAULT 0,
  skipped_count     INTEGER NOT NULL DEFAULT 0,
  conflict_count    INTEGER NOT NULL DEFAULT 0,
  failed_count      INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'committed' CHECK (status IN ('previewed', 'committed', 'partial_failed')),
  result_json       JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id     TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS crm_import_batch_row (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  batch_id          UUID NOT NULL REFERENCES crm_import_batch(id) ON DELETE CASCADE,
  row_index         INTEGER NOT NULL,
  row_sha256        TEXT NOT NULL CHECK (length(row_sha256) = 64),
  outcome           TEXT NOT NULL
    CHECK (outcome IN ('imported', 'updated_customer', 'linked_candidate', 'skipped_duplicate', 'conflict_review', 'invalid')),
  customer_id       UUID NULL,
  lead_id           UUID NULL,
  deal_id           UUID NULL,
  errors_json       JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (batch_id, row_index)
);

-- ---------------------------------------------------------------------------
-- 5. Workspace Resource Assignment Authority & Customer Consent Ledger (BG-29 / BG-30)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workspace_resource_assignment (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL CHECK (length(user_id) BETWEEN 1 AND 128),
  resource_kind   TEXT NOT NULL CHECK (resource_kind IN ('page', 'branch', 'team', 'ad_account')),
  resource_id     TEXT NOT NULL CHECK (length(resource_id) BETWEEN 1 AND 200),
  scope_role      TEXT NOT NULL DEFAULT 'operator' CHECK (scope_role IN ('operator', 'lead_owner', 'supervisor')),
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  granted_by      TEXT NOT NULL CHECK (length(granted_by) BETWEEN 1 AND 128),
  granted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at      TIMESTAMPTZ NULL,
  UNIQUE (workspace_id, user_id, resource_kind, resource_id)
);

CREATE INDEX IF NOT EXISTS idx_ws_resource_assignment_lookup
  ON workspace_resource_assignment (workspace_id, user_id, resource_kind, resource_id)
  WHERE active = TRUE;

CREATE TABLE IF NOT EXISTS crm_customer_consent_preference (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id            TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  customer_id             UUID NOT NULL,
  channel                 TEXT NOT NULL CHECK (channel IN ('all', 'phone', 'email', 'facebook', 'tiktok', 'zalo', 'sms', 'ai')),
  purpose                 TEXT NOT NULL CHECK (purpose IN ('marketing', 'sales_outreach', 'service_support', 'ai_training', 'ai_processing')),
  status                  TEXT NOT NULL CHECK (status IN ('granted', 'opted_out', 'unknown')),
  reason                  TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  evidence_ref            TEXT NULL,
  recorded_by             TEXT NOT NULL CHECK (length(recorded_by) BETWEEN 1 AND 128),
  recorded_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES crm_customer(workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_crm_consent_ws_cust
  ON crm_customer_consent_preference (workspace_id, customer_id, channel, purpose, recorded_at DESC, id DESC);

-- ---------------------------------------------------------------------------
-- 6. Active media_asset_record uniqueness guard (BG-30)
--    Deterministic preference: preserve cached binaries and newest updated_at over physical ctid.
-- ---------------------------------------------------------------------------
WITH ranked_media AS (
  SELECT ctid,
         ROW_NUMBER() OVER (
           PARTITION BY workspace_id, provider, source_object_ref
           ORDER BY (cached_content_b64 IS NOT NULL) DESC, updated_at DESC, asset_id DESC
         ) AS rn
    FROM media_asset_record
   WHERE revoked_at IS NULL
)
DELETE FROM media_asset_record m
 USING ranked_media r
 WHERE m.ctid = r.ctid
   AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_media_asset_ws_provider_ref_active
  ON media_asset_record (workspace_id, provider, source_object_ref)
  WHERE revoked_at IS NULL;
