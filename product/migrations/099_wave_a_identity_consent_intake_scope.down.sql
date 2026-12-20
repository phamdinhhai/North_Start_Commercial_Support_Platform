-- 099_wave_a_identity_consent_intake_scope.down.sql
-- Restore M098 fn_maintain_conversation_head_projection BEFORE dropping conversation_mutable_context
-- so rolling back 099 -> 098 keeps source_receipt inserts 100% functional (QA P1-1).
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
    v_orig->>'customerName', v_orig->'customer'->>'name', v_orig->'from'->>'name', NEW.observation->>'displayName', ''
  )), '');
  v_cust_avatar := NULLIF(BTRIM(COALESCE(v_orig->>'customerAvatarUrl', v_orig->'customer'->>'avatar', '')), '');
  v_seen := CASE WHEN jsonb_typeof(v_orig->'seen') = 'boolean' THEN (v_orig->>'seen')::boolean ELSE NULL END;
  v_thread_type := NULLIF(BTRIM(COALESCE(v_orig->>'threadType', v_orig->>'conversationType', '')), '');
  v_psid := NULLIF(BTRIM(COALESCE(
    v_orig->>'fromPsid', v_orig->'from'->>'id', v_orig->'customer'->>'id', v_orig->'customers'->0->>'id',
    v_orig->'protectedEvidencePayload'->'from'->>'id', NEW.observation->>'fromPsid', NEW.observation->'customerIdentity'->>'psid', ''
  )), '');
  v_page_cust_id := NULLIF(BTRIM(COALESCE(
    v_orig->>'pageCustomerId', v_orig->'customer'->>'customer_id', v_orig->>'customerId', NEW.observation->'customerIdentity'->>'pageCustomerId', ''
  )), '');
  v_global_cust_id := NULLIF(BTRIM(COALESCE(v_orig->>'globalCustomerId', NEW.observation->'customerIdentity'->>'globalCustomerId', '')), '');

  IF v_orig IS NOT NULL AND jsonb_typeof(v_orig->'tags') = 'array' THEN
    SELECT COALESCE(array_agg(DISTINCT t) FILTER (WHERE t <> ''), '{}'::text[]) INTO v_tags
      FROM (SELECT BTRIM(CASE WHEN jsonb_typeof(el) = 'string' THEN el #>> '{}' ELSE COALESCE(el->>'text', el->>'name', '') END) AS t
            FROM jsonb_array_elements(v_orig->'tags') AS el) s;
  END IF;
  IF v_orig IS NOT NULL AND jsonb_typeof(v_orig->'currentAssignUsers') = 'array' THEN v_assignees := v_orig->'currentAssignUsers'; END IF;
  IF v_orig IS NOT NULL AND NULLIF(BTRIM(COALESCE(v_orig->>'assigneeUserId', '')), '') IS NOT NULL THEN v_assignee_ids := ARRAY[BTRIM(v_orig->>'assigneeUserId')]; END IF;
  IF v_orig IS NOT NULL THEN
    SELECT COALESCE(array_agg(DISTINCT aid) FILTER (WHERE aid <> ''), '{}'::text[]) INTO v_ad_ids
      FROM (
        SELECT BTRIM(COALESCE(v_orig->'referral'->>'adId', '')) AS aid
        UNION ALL
        SELECT BTRIM(el #>> '{}') AS aid
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_orig->'adIds') = 'array' THEN v_orig->'adIds' ELSE '[]'::jsonb END) AS el
      ) s;
  END IF;

  v_live_connector := NULLIF(BTRIM(COALESCE(v_orig->>'connector', '')), '');
  IF v_conn_provider = 'pancake' AND v_conn_route = 'pancake-page-api' AND NEW.native_system = 'pancake'
     AND NEW.page_id = v_conn_page_id AND NEW.observation->>'provider' = v_conn_provider
     AND NEW.observation->>'route' = v_conn_route AND NEW.observation->>'accountId' = v_conn_page_id
     AND NEW.observation->>'sourceAuthority' = 'authorized_live_api' AND NEW.observation->'synthetic' = 'false'::jsonb
     AND v_env_synth IS FALSE AND v_env_conn = NEW.connection_id::text AND v_live_connector IS NOT NULL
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
    live_last_activity_at = CASE WHEN EXCLUDED.live_last_activity_at IS NULL THEN conversation_head_projection.live_last_activity_at WHEN conversation_head_projection.live_last_activity_at IS NULL THEN EXCLUDED.live_last_activity_at ELSE GREATEST(conversation_head_projection.live_last_activity_at, EXCLUDED.live_last_activity_at) END,
    live_last_receipt_id = CASE WHEN EXCLUDED.live_last_receipt_id IS NULL THEN conversation_head_projection.live_last_receipt_id WHEN conversation_head_projection.live_last_receipt_id IS NULL THEN EXCLUDED.live_last_receipt_id ELSE GREATEST(conversation_head_projection.live_last_receipt_id::text, EXCLUDED.live_last_receipt_id::text)::uuid END,
    live_connectors = CASE WHEN cardinality(EXCLUDED.live_connectors) = 0 THEN conversation_head_projection.live_connectors ELSE ARRAY(SELECT DISTINCT x FROM unnest(conversation_head_projection.live_connectors || EXCLUDED.live_connectors) AS x WHERE x IS NOT NULL AND x <> '') END,
    message_count = conversation_head_projection.message_count + EXCLUDED.message_count,
    latest_snippet = CASE WHEN EXCLUDED.last_activity_at >= conversation_head_projection.last_activity_at AND EXCLUDED.latest_snippet IS NOT NULL THEN EXCLUDED.latest_snippet ELSE COALESCE(conversation_head_projection.latest_snippet, EXCLUDED.latest_snippet) END,
    latest_speaker = CASE WHEN EXCLUDED.last_activity_at >= conversation_head_projection.last_activity_at AND EXCLUDED.latest_snippet IS NOT NULL THEN EXCLUDED.latest_speaker ELSE COALESCE(conversation_head_projection.latest_speaker, EXCLUDED.latest_speaker) END,
    display_name = CASE WHEN EXCLUDED.display_name IS NOT NULL AND (conversation_head_projection.display_name IS NULL OR conversation_head_projection.display_name = conversation_head_projection.conversation_id OR conversation_head_projection.display_name = ('Pancake ' || conversation_head_projection.conversation_id)) THEN EXCLUDED.display_name ELSE COALESCE(conversation_head_projection.display_name, EXCLUDED.display_name) END,
    page_name = COALESCE(EXCLUDED.page_name, conversation_head_projection.page_name),
    page_platform = COALESCE(EXCLUDED.page_platform, conversation_head_projection.page_platform),
    page_avatar_url = COALESCE(EXCLUDED.page_avatar_url, conversation_head_projection.page_avatar_url),
    customer_avatar_url = COALESCE(EXCLUDED.customer_avatar_url, conversation_head_projection.customer_avatar_url),
    seen = CASE WHEN EXCLUDED.last_activity_at >= conversation_head_projection.last_activity_at AND EXCLUDED.seen IS NOT NULL THEN EXCLUDED.seen ELSE COALESCE(conversation_head_projection.seen, EXCLUDED.seen) END,
    thread_type = COALESCE(EXCLUDED.thread_type, conversation_head_projection.thread_type),
    tags = CASE WHEN cardinality(EXCLUDED.tags) = 0 THEN conversation_head_projection.tags ELSE ARRAY(SELECT DISTINCT x FROM unnest(conversation_head_projection.tags || EXCLUDED.tags) AS x WHERE x IS NOT NULL AND x <> '') END,
    assignees = CASE WHEN jsonb_array_length(EXCLUDED.assignees) > 0 AND EXCLUDED.last_activity_at >= conversation_head_projection.last_activity_at THEN EXCLUDED.assignees WHEN jsonb_array_length(conversation_head_projection.assignees) > 0 THEN conversation_head_projection.assignees ELSE EXCLUDED.assignees END,
    assignee_user_ids = CASE WHEN cardinality(EXCLUDED.assignee_user_ids) = 0 THEN conversation_head_projection.assignee_user_ids ELSE ARRAY(SELECT DISTINCT x FROM unnest(conversation_head_projection.assignee_user_ids || EXCLUDED.assignee_user_ids) AS x WHERE x IS NOT NULL AND x <> '') END,
    ad_ids = CASE WHEN cardinality(EXCLUDED.ad_ids) = 0 THEN conversation_head_projection.ad_ids ELSE ARRAY(SELECT DISTINCT x FROM unnest(conversation_head_projection.ad_ids || EXCLUDED.ad_ids) AS x WHERE x IS NOT NULL AND x <> '') END,
    pancake_page_customer_id = COALESCE(EXCLUDED.pancake_page_customer_id, conversation_head_projection.pancake_page_customer_id),
    pancake_psid = COALESCE(EXCLUDED.pancake_psid, conversation_head_projection.pancake_psid),
    pancake_global_customer_id = COALESCE(EXCLUDED.pancake_global_customer_id, conversation_head_projection.pancake_global_customer_id),
    updated_at = now();

  RETURN NEW;
END;
$$;

DROP INDEX IF EXISTS idx_media_asset_ws_provider_ref_active;
DROP TABLE IF EXISTS crm_customer_consent_preference;
DROP TABLE IF EXISTS workspace_resource_assignment;
DROP TABLE IF EXISTS crm_import_batch_row;
DROP TABLE IF EXISTS crm_import_batch;
DROP INDEX IF EXISTS idx_crm_identity_candidate_pending_dedup;
ALTER TABLE crm_identity_candidate DROP CONSTRAINT IF EXISTS crm_identity_candidate_window_days_check;
ALTER TABLE crm_identity_candidate
  ADD CONSTRAINT crm_identity_candidate_window_days_check CHECK (window_days BETWEEN 1 AND 365) NOT VALID;
DROP INDEX IF EXISTS idx_crm_contact_point_ws_hmac;
ALTER TABLE crm_contact_point
  DROP COLUMN IF EXISTS replaced_by_id,
  DROP COLUMN IF EXISTS is_active,
  DROP COLUMN IF EXISTS contact_owner_relation,
  DROP COLUMN IF EXISTS contact_hmac;
DROP TABLE IF EXISTS conversation_assignment;
DROP TABLE IF EXISTS conversation_mutable_context;
ALTER TABLE source_receipt DROP CONSTRAINT IF EXISTS source_receipt_quarantine_reason_check;
ALTER TABLE source_receipt
  ADD CONSTRAINT source_receipt_quarantine_reason_check
  CHECK (quarantine_reason IS NULL OR quarantine_reason = 'UNKNOWN_NATIVE_ID') NOT VALID;
