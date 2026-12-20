-- Migration 098: Rebuildable Conversation-Head Read-Model Projection (W10-03 / WS-6)
-- Eliminates O(M) full-workspace source_receipt aggregation on Inbox pagination
-- and enables O(log C) Customer 360 batch enrichment & timeline resolution at 1M+ messages.
-- Source of truth remains immutable source_receipt + commercial_envelope (I-05, I-12).

CREATE TABLE IF NOT EXISTS conversation_head_projection (
  workspace_id               TEXT        NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  connection_id              UUID        NOT NULL,
  native_system              TEXT        NOT NULL DEFAULT '',
  page_id                    TEXT        NOT NULL DEFAULT '',
  conversation_id            TEXT        NOT NULL,
  provider                   TEXT,

  -- Exact head timestamps & tie-breakers (parity with conversationPage sort_time / sort_id)
  last_activity_at           TIMESTAMPTZ NOT NULL,
  last_receipt_id            UUID        NOT NULL,
  last_receipt_created_at    TIMESTAMPTZ NOT NULL,
  live_last_activity_at      TIMESTAMPTZ,
  live_last_receipt_id       UUID,
  live_connectors            TEXT[]      NOT NULL DEFAULT '{}'::text[],
  message_count              INTEGER     NOT NULL DEFAULT 0,

  -- Display, snippet & page metadata
  latest_snippet             TEXT,
  latest_speaker             TEXT,
  display_name               TEXT,
  page_name                  TEXT,
  page_platform              TEXT,
  page_avatar_url            TEXT,
  customer_avatar_url        TEXT,
  seen                       BOOLEAN,
  thread_type                TEXT,
  tags                       TEXT[]      NOT NULL DEFAULT '{}'::text[],
  assignees                  JSONB       NOT NULL DEFAULT '[]'::jsonb,
  assignee_user_ids          TEXT[]      NOT NULL DEFAULT '{}'::text[],
  ad_ids                     TEXT[]      NOT NULL DEFAULT '{}'::text[],

  -- Canonical page-scoped Pancake native identity keys (I-06 safe)
  pancake_page_customer_id   TEXT,
  pancake_psid               TEXT,
  pancake_global_customer_id TEXT,

  rebuilt_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (workspace_id, connection_id, native_system, page_id, conversation_id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES source_connection(workspace_id, id) ON DELETE CASCADE
);

-- 1. Primary inbox pagination & cursor scan (O(log C + limit))
CREATE INDEX IF NOT EXISTS idx_conv_head_ws_activity
  ON conversation_head_projection (workspace_id, last_activity_at DESC, last_receipt_id DESC);

-- 2. Live-scoped Pancake inbox pagination
CREATE INDEX IF NOT EXISTS idx_conv_head_ws_live_activity
  ON conversation_head_projection (workspace_id, live_last_activity_at DESC, live_last_receipt_id DESC)
  WHERE live_last_activity_at IS NOT NULL;

-- 3. Filtered inbox pagination by page / connection / native_system
CREATE INDEX IF NOT EXISTS idx_conv_head_ws_page_activity
  ON conversation_head_projection (workspace_id, page_id, last_activity_at DESC, last_receipt_id DESC);

CREATE INDEX IF NOT EXISTS idx_conv_head_ws_conn_activity
  ON conversation_head_projection (workspace_id, connection_id, last_activity_at DESC, last_receipt_id DESC);

CREATE INDEX IF NOT EXISTS idx_conv_head_ws_sys_activity
  ON conversation_head_projection (workspace_id, native_system, last_activity_at DESC, last_receipt_id DESC)
  WHERE native_system <> '';

-- 4. Customer 360 O(log C) page-scoped native identity lookups (I-06 safe)
CREATE INDEX IF NOT EXISTS idx_conv_head_ws_page_psid
  ON conversation_head_projection (workspace_id, page_id, pancake_psid)
  WHERE pancake_psid IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_conv_head_ws_page_cust_id
  ON conversation_head_projection (workspace_id, page_id, pancake_page_customer_id)
  WHERE pancake_page_customer_id IS NOT NULL;

-- 5. Sales leadless RBAC lookup ($actorId = ANY(assignee_user_ids))
CREATE INDEX IF NOT EXISTS idx_conv_head_ws_assignees
  ON conversation_head_projection USING GIN (assignee_user_ids)
  WHERE cardinality(assignee_user_ids) > 0;

-- Atomic AFTER INSERT trigger maintaining conversation_head_projection for every appended source_receipt.
-- Duplicate replays return before INSERT in PgSourceIntegrationStore.intake(), so they trigger ZERO writes.
CREATE OR REPLACE FUNCTION fn_maintain_conversation_head_projection()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_ns              TEXT := COALESCE(NEW.native_system, '');
  v_pid             TEXT := COALESCE(NEW.page_id, '');
  v_eff_time        TIMESTAMPTZ;
  v_conn_provider   TEXT;
  v_conn_route      TEXT;
  v_conn_page_id    TEXT;
  v_page_name       TEXT;
  v_page_platform   TEXT;
  v_page_avatar_url TEXT;
  v_env_raw         JSONB;
  v_env_conn        TEXT;
  v_env_synth       BOOLEAN;
  v_orig            JSONB;
  v_is_live_scoped  BOOLEAN := FALSE;
  v_live_connector  TEXT;
  v_snippet         TEXT;
  v_speaker         TEXT;
  v_display_name    TEXT;
  v_cust_avatar     TEXT;
  v_seen            BOOLEAN;
  v_thread_type     TEXT;
  v_tags            TEXT[] := '{}'::text[];
  v_assignees       JSONB := '[]'::jsonb;
  v_assignee_ids    TEXT[] := '{}'::text[];
  v_ad_ids          TEXT[] := '{}'::text[];
  v_psid            TEXT;
  v_page_cust_id    TEXT;
  v_global_cust_id  TEXT;
  v_msg_inc         INTEGER := CASE WHEN COALESCE(NEW.message_id, '') LIKE 'conv-meta:%' THEN 0 ELSE 1 END;
BEGIN
  IF NEW.conversation_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_eff_time := COALESCE(
    CASE
      WHEN NEW.observation->>'occurredAt' ~ '^\d{4}-\d{2}-\d{2}T'
      THEN (NEW.observation->>'occurredAt')::timestamptz
    END,
    NEW.created_at
  );

  SELECT c.provider, c.route, c.page_id, c.page_name, c.page_platform, c.page_avatar_url
    INTO v_conn_provider, v_conn_route, v_conn_page_id, v_page_name, v_page_platform, v_page_avatar_url
    FROM source_connection c
   WHERE c.workspace_id = NEW.workspace_id AND c.id = NEW.connection_id;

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

  v_snippet := NULLIF(LEFT(COALESCE(v_env_raw->>'utterance', ''), 300), '');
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
    v_orig->>'fromPsid',
    v_orig->'from'->>'id',
    v_orig->'customer'->>'id',
    v_orig->'customers'->0->>'id',
    v_orig->'protectedEvidencePayload'->'from'->>'id',
    NEW.observation->>'fromPsid',
    NEW.observation->'customerIdentity'->>'psid',
    ''
  )), '');
  v_page_cust_id := NULLIF(BTRIM(COALESCE(
    v_orig->>'pageCustomerId',
    v_orig->'customer'->>'customer_id',
    v_orig->>'customerId',
    NEW.observation->'customerIdentity'->>'pageCustomerId',
    ''
  )), '');
  v_global_cust_id := NULLIF(BTRIM(COALESCE(
    v_orig->>'globalCustomerId',
    NEW.observation->'customerIdentity'->>'globalCustomerId',
    ''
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
    last_receipt_id = GREATEST(conversation_head_projection.last_receipt_id::text, EXCLUDED.last_receipt_id::text)::uuid,
    last_receipt_created_at = GREATEST(conversation_head_projection.last_receipt_created_at, EXCLUDED.last_receipt_created_at),
    live_last_activity_at = CASE
      WHEN EXCLUDED.live_last_activity_at IS NULL THEN conversation_head_projection.live_last_activity_at
      WHEN conversation_head_projection.live_last_activity_at IS NULL THEN EXCLUDED.live_last_activity_at
      ELSE GREATEST(conversation_head_projection.live_last_activity_at, EXCLUDED.live_last_activity_at)
    END,
    live_last_receipt_id = CASE
      WHEN EXCLUDED.live_last_receipt_id IS NULL THEN conversation_head_projection.live_last_receipt_id
      WHEN conversation_head_projection.live_last_receipt_id IS NULL THEN EXCLUDED.live_last_receipt_id
      ELSE GREATEST(conversation_head_projection.live_last_receipt_id::text, EXCLUDED.live_last_receipt_id::text)::uuid
    END,
    live_connectors = CASE
      WHEN cardinality(EXCLUDED.live_connectors) = 0 THEN conversation_head_projection.live_connectors
      ELSE ARRAY(SELECT DISTINCT x FROM unnest(conversation_head_projection.live_connectors || EXCLUDED.live_connectors) AS x WHERE x IS NOT NULL AND x <> '')
    END,
    message_count = conversation_head_projection.message_count + EXCLUDED.message_count,
    latest_snippet = CASE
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
    seen = CASE
      WHEN EXCLUDED.last_activity_at >= conversation_head_projection.last_activity_at AND EXCLUDED.seen IS NOT NULL
      THEN EXCLUDED.seen
      ELSE COALESCE(conversation_head_projection.seen, EXCLUDED.seen)
    END,
    thread_type = COALESCE(EXCLUDED.thread_type, conversation_head_projection.thread_type),
    tags = CASE
      WHEN cardinality(EXCLUDED.tags) = 0 THEN conversation_head_projection.tags
      ELSE ARRAY(SELECT DISTINCT x FROM unnest(conversation_head_projection.tags || EXCLUDED.tags) AS x WHERE x IS NOT NULL AND x <> '')
    END,
    assignees = CASE
      WHEN jsonb_array_length(EXCLUDED.assignees) > 0 AND EXCLUDED.last_activity_at >= conversation_head_projection.last_activity_at
      THEN EXCLUDED.assignees
      WHEN jsonb_array_length(conversation_head_projection.assignees) > 0
      THEN conversation_head_projection.assignees
      ELSE EXCLUDED.assignees
    END,
    assignee_user_ids = CASE
      WHEN cardinality(EXCLUDED.assignee_user_ids) = 0 THEN conversation_head_projection.assignee_user_ids
      ELSE ARRAY(SELECT DISTINCT x FROM unnest(conversation_head_projection.assignee_user_ids || EXCLUDED.assignee_user_ids) AS x WHERE x IS NOT NULL AND x <> '')
    END,
    ad_ids = CASE
      WHEN cardinality(EXCLUDED.ad_ids) = 0 THEN conversation_head_projection.ad_ids
      ELSE ARRAY(SELECT DISTINCT x FROM unnest(conversation_head_projection.ad_ids || EXCLUDED.ad_ids) AS x WHERE x IS NOT NULL AND x <> '')
    END,
    pancake_page_customer_id = COALESCE(EXCLUDED.pancake_page_customer_id, conversation_head_projection.pancake_page_customer_id),
    pancake_psid = COALESCE(EXCLUDED.pancake_psid, conversation_head_projection.pancake_psid),
    pancake_global_customer_id = COALESCE(EXCLUDED.pancake_global_customer_id, conversation_head_projection.pancake_global_customer_id),
    updated_at = now();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_source_receipt_maintain_conv_head ON source_receipt;
CREATE TRIGGER trg_source_receipt_maintain_conv_head
  AFTER INSERT ON source_receipt
  FOR EACH ROW
  WHEN (NEW.conversation_id IS NOT NULL)
  EXECUTE FUNCTION fn_maintain_conversation_head_projection();

-- Idempotent one-time backfill for existing receipts (safe on empty DBs & live UAT DBs).
WITH base AS (
  SELECT
    r.workspace_id,
    r.connection_id,
    COALESCE(r.native_system, '') AS native_system,
    COALESCE(r.page_id, '') AS page_id,
    r.conversation_id,
    c.provider,
    c.page_name,
    c.page_platform,
    c.page_avatar_url,
    r.id AS receipt_id,
    r.message_id,
    r.created_at,
    COALESCE(
      CASE WHEN r.observation->>'occurredAt' ~ '^\d{4}-\d{2}-\d{2}T' THEN (r.observation->>'occurredAt')::timestamptz END,
      r.created_at
    ) AS eff_time,
    (
      c.provider = 'pancake' AND c.route = 'pancake-page-api'
      AND r.native_system = 'pancake' AND r.page_id = c.page_id
      AND r.observation->>'provider' = c.provider AND r.observation->>'route' = c.route
      AND r.observation->>'accountId' = c.page_id
      AND r.observation->>'sourceAuthority' = 'authorized_live_api'
      AND r.observation->'synthetic' = 'false'::jsonb
      AND e.is_synthetic IS FALSE AND e.connection = r.connection_id::text
      AND NULLIF(BTRIM(COALESCE(e.raw_payload #>> '{original,connector}', '')), '') IS NOT NULL
    ) AS is_live_scoped,
    NULLIF(BTRIM(COALESCE(e.raw_payload #>> '{original,connector}', '')), '') AS live_connector,
    NULLIF(LEFT(COALESCE(e.raw_payload->>'utterance', ''), 300), '') AS snippet,
    COALESCE(NULLIF(e.raw_payload->>'speaker', ''), 'unknown') AS speaker,
    NULLIF(BTRIM(COALESCE(
      e.raw_payload #>> '{original,customerName}',
      e.raw_payload #>> '{original,customer,name}',
      e.raw_payload #>> '{original,from,name}',
      r.observation->>'displayName',
      ''
    )), '') AS display_name,
    NULLIF(BTRIM(COALESCE(e.raw_payload #>> '{original,customerAvatarUrl}', e.raw_payload #>> '{original,customer,avatar}', '')), '') AS cust_avatar,
    CASE WHEN jsonb_typeof(e.raw_payload #> '{original,seen}') = 'boolean' THEN (e.raw_payload #>> '{original,seen}')::boolean ELSE NULL END AS seen,
    NULLIF(BTRIM(COALESCE(e.raw_payload #>> '{original,threadType}', e.raw_payload #>> '{original,conversationType}', '')), '') AS thread_type,
    NULLIF(BTRIM(COALESCE(e.raw_payload #>> '{original,assigneeUserId}', '')), '') AS assignee_uid,
    NULLIF(BTRIM(COALESCE(
      e.raw_payload #>> '{original,fromPsid}',
      e.raw_payload #>> '{original,from,id}',
      e.raw_payload #>> '{original,customer,id}',
      e.raw_payload #>> '{original,customers,0,id}',
      e.raw_payload #>> '{original,protectedEvidencePayload,from,id}',
      r.observation->>'fromPsid',
      r.observation #>> '{customerIdentity,psid}',
      ''
    )), '') AS psid,
    NULLIF(BTRIM(COALESCE(
      e.raw_payload #>> '{original,pageCustomerId}',
      e.raw_payload #>> '{original,customer,customer_id}',
      e.raw_payload #>> '{original,customerId}',
      r.observation #>> '{customerIdentity,pageCustomerId}',
      ''
    )), '') AS page_cust_id,
    NULLIF(BTRIM(COALESCE(e.raw_payload #>> '{original,globalCustomerId}', r.observation #>> '{customerIdentity,globalCustomerId}', '')), '') AS global_cust_id,
    e.raw_payload #> '{original,tags}' AS raw_tags,
    e.raw_payload #> '{original,currentAssignUsers}' AS raw_assignees,
    NULLIF(BTRIM(COALESCE(e.raw_payload #>> '{original,referral,adId}', '')), '') AS ref_ad_id
  FROM source_receipt r
  JOIN source_connection c ON c.workspace_id = r.workspace_id AND c.id = r.connection_id
  LEFT JOIN commercial_envelope e ON e.workspace_id = r.workspace_id AND e.id = r.envelope_id
  WHERE r.conversation_id IS NOT NULL
),
agg AS (
  SELECT
    workspace_id, connection_id, native_system, page_id, conversation_id,
    MAX(provider) AS provider,
    MAX(eff_time) AS last_activity_at,
    MAX(receipt_id::text)::uuid AS last_receipt_id,
    MAX(created_at) AS last_receipt_created_at,
    MAX(eff_time) FILTER (WHERE is_live_scoped) AS live_last_activity_at,
    MAX(receipt_id::text) FILTER (WHERE is_live_scoped)::uuid AS live_last_receipt_id,
    COALESCE(array_agg(DISTINCT live_connector) FILTER (WHERE is_live_scoped AND live_connector IS NOT NULL), '{}'::text[]) AS live_connectors,
    COUNT(*) FILTER (WHERE COALESCE(message_id, '') NOT LIKE 'conv-meta:%')::int AS message_count,
    (array_agg(snippet ORDER BY eff_time DESC, created_at DESC, receipt_id DESC) FILTER (WHERE snippet IS NOT NULL))[1] AS latest_snippet,
    (array_agg(speaker ORDER BY eff_time DESC, created_at DESC, receipt_id DESC) FILTER (WHERE snippet IS NOT NULL))[1] AS latest_speaker,
    (array_agg(display_name ORDER BY (display_name <> conversation_id AND display_name <> ('Pancake ' || conversation_id)) DESC, eff_time DESC) FILTER (WHERE display_name IS NOT NULL))[1] AS display_name,
    MAX(page_name) AS page_name,
    MAX(page_platform) AS page_platform,
    MAX(page_avatar_url) AS page_avatar_url,
    (array_agg(cust_avatar ORDER BY eff_time DESC) FILTER (WHERE cust_avatar IS NOT NULL))[1] AS customer_avatar_url,
    (array_agg(seen ORDER BY eff_time DESC) FILTER (WHERE seen IS NOT NULL))[1] AS seen,
    (array_agg(thread_type ORDER BY eff_time DESC) FILTER (WHERE thread_type IS NOT NULL))[1] AS thread_type,
    COALESCE((array_agg(raw_assignees ORDER BY eff_time DESC) FILTER (WHERE jsonb_typeof(raw_assignees) = 'array' AND jsonb_array_length(raw_assignees) > 0))[1], '[]'::jsonb) AS assignees,
    COALESCE(array_agg(DISTINCT assignee_uid) FILTER (WHERE assignee_uid IS NOT NULL), '{}'::text[]) AS assignee_user_ids,
    COALESCE(array_agg(DISTINCT ref_ad_id) FILTER (WHERE ref_ad_id IS NOT NULL), '{}'::text[]) AS ad_ids,
    (array_agg(page_cust_id ORDER BY eff_time DESC) FILTER (WHERE page_cust_id IS NOT NULL))[1] AS pancake_page_customer_id,
    (array_agg(psid ORDER BY eff_time DESC) FILTER (WHERE psid IS NOT NULL))[1] AS pancake_psid,
    (array_agg(global_cust_id ORDER BY eff_time DESC) FILTER (WHERE global_cust_id IS NOT NULL))[1] AS pancake_global_customer_id
  FROM base
  GROUP BY workspace_id, connection_id, native_system, page_id, conversation_id
)
INSERT INTO conversation_head_projection (
  workspace_id, connection_id, native_system, page_id, conversation_id, provider,
  last_activity_at, last_receipt_id, last_receipt_created_at,
  live_last_activity_at, live_last_receipt_id, live_connectors,
  message_count, latest_snippet, latest_speaker, display_name,
  page_name, page_platform, page_avatar_url, customer_avatar_url,
  seen, thread_type, assignees, assignee_user_ids, ad_ids,
  pancake_page_customer_id, pancake_psid, pancake_global_customer_id
)
SELECT
  workspace_id, connection_id, native_system, page_id, conversation_id, provider,
  last_activity_at, last_receipt_id, last_receipt_created_at,
  live_last_activity_at, live_last_receipt_id, live_connectors,
  message_count, latest_snippet, latest_speaker, display_name,
  page_name, page_platform, page_avatar_url, customer_avatar_url,
  seen, thread_type, assignees, assignee_user_ids, ad_ids,
  pancake_page_customer_id, pancake_psid, pancake_global_customer_id
FROM agg
ON CONFLICT (workspace_id, connection_id, native_system, page_id, conversation_id) DO NOTHING;
