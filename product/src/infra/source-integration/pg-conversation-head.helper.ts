import type { PostgresService } from '../postgres/postgres.service';

export interface ConversationHeadRebuildResult {
  readonly workspaceId: string | null;
  readonly upsertedHeads: number;
  readonly removedOrphans: number;
  readonly batchesProcessed: number;
  readonly rebuiltAt: string;
}

export interface ConversationHeadRebuildOptions {
  readonly batchSize?: number;
  /** Optional test hook invoked after each committed batch to verify concurrent intake or interruption recovery. */
  readonly onBatchCommitted?: (batchIndex: number, batchKeysCount: number) => Promise<void> | void;
}

interface HeadKeyRow {
  readonly workspace_id: string;
  readonly connection_id: string;
  readonly native_system: string;
  readonly page_id: string;
  readonly conversation_id: string;
}

const DEFAULT_REBUILD_BATCH_SIZE = 200;

/**
 * Online-safe, chunked, idempotent rebuild of `conversation_head_projection` strictly from
 * immutable `source_receipt` + `commercial_envelope` + `source_connection` (I-05, I-12).
 *
 * Concurrency safety under READ COMMITTED:
 * - Processes conversations in bounded batches (default 200 keys per short transaction) instead of
 *   holding row locks across 25k+ rows for ~79s.
 * - Inside each short batch tx, locks ONLY that batch's existing `conversation_head_projection`
 *   rows `FOR UPDATE` *before* aggregating `source_receipt`. Because PostgreSQL READ COMMITTED
 *   acquires a fresh statement snapshot after lock acquisition, every concurrent `intake()` that
 *   committed before the lock is guaranteed visible in the aggregation — eliminating stale-snapshot
 *   lost updates while keeping lock durations short (~50-150ms) and making interrupted rebuilds
 *   safely resumable.
 */
export async function rebuildConversationHeads(
  db: PostgresService,
  workspaceId?: string,
  options: ConversationHeadRebuildOptions = {},
): Promise<ConversationHeadRebuildResult> {
  const ws = workspaceId?.trim() || null;
  const batchSize = Math.min(Math.max(Math.trunc(options.batchSize ?? DEFAULT_REBUILD_BATCH_SIZE), 1), 1000);

  const keyRes = await db.query<HeadKeyRow>(
    `SELECT DISTINCT
       r.workspace_id,
       r.connection_id,
       COALESCE(r.native_system, '') AS native_system,
       COALESCE(r.page_id, '') AS page_id,
       r.conversation_id
     FROM source_receipt r
     JOIN source_connection c ON c.workspace_id = r.workspace_id AND c.id = r.connection_id
     WHERE r.conversation_id IS NOT NULL
       AND ($1::text IS NULL OR r.workspace_id = $1)
     ORDER BY r.workspace_id, r.connection_id, native_system, page_id, r.conversation_id`,
    [ws],
  );

  let upsertedHeads = 0;
  let batchesProcessed = 0;
  const allKeys = keyRes.rows;

  for (let offset = 0; offset < allKeys.length; offset += batchSize) {
    const chunk = allKeys.slice(offset, offset + batchSize);
    const wsArr = chunk.map((k) => k.workspace_id);
    const connArr = chunk.map((k) => k.connection_id);
    const sysArr = chunk.map((k) => k.native_system);
    const pageArr = chunk.map((k) => k.page_id);
    const convArr = chunk.map((k) => k.conversation_id);

    const batchUpserted = await db.withTransaction(async (tx) => {
      // Lock ONLY this batch's existing projection rows in deterministic PK order before reading receipts.
      await tx.query(
        `SELECT 1
           FROM conversation_head_projection h
           JOIN unnest($1::text[], $2::uuid[], $3::text[], $4::text[], $5::text[])
             AS k(workspace_id, connection_id, native_system, page_id, conversation_id)
             ON h.workspace_id = k.workspace_id
            AND h.connection_id = k.connection_id
            AND h.native_system = k.native_system
            AND h.page_id = k.page_id
            AND h.conversation_id = k.conversation_id
          ORDER BY h.workspace_id, h.connection_id, h.native_system, h.page_id, h.conversation_id
          FOR UPDATE`,
        [wsArr, connArr, sysArr, pageArr, convArr],
      );

      const upsertRes = await tx.query<{ cnt: number }>(
        `WITH batch_keys AS (
          SELECT * FROM unnest($1::text[], $2::uuid[], $3::text[], $4::text[], $5::text[])
            AS k(workspace_id, connection_id, native_system, page_id, conversation_id)
        ),
        base AS (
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
              CASE WHEN r.observation->>'occurredAt' ~ '^\\d{4}-\\d{2}-\\d{2}T' THEN (r.observation->>'occurredAt')::timestamptz END,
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
            (
              r.observation->>'lifecycle' = 'deletion-labelled'
              OR LOWER(COALESCE(e.raw_payload #>> '{original,isRemoved}', 'false')) = 'true'
            ) AS is_removed,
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
            NULLIF(BTRIM(COALESCE(e.raw_payload #>> '{original,referral,adId}', '')), '') AS ref_ad_id,
            e.raw_payload #> '{original,adIds}' AS raw_ad_ids
          FROM batch_keys k
          JOIN source_receipt r
            ON r.workspace_id = k.workspace_id
           AND r.connection_id = k.connection_id
           AND COALESCE(r.native_system, '') = k.native_system
           AND COALESCE(r.page_id, '') = k.page_id
           AND r.conversation_id = k.conversation_id
          JOIN source_connection c ON c.workspace_id = r.workspace_id AND c.id = r.connection_id
          LEFT JOIN commercial_envelope e ON e.workspace_id = r.workspace_id AND e.id = r.envelope_id
        ),
        latest_non_meta AS (
          SELECT DISTINCT ON (workspace_id, connection_id, native_system, page_id, conversation_id)
            workspace_id, connection_id, native_system, page_id, conversation_id,
            CASE WHEN is_removed THEN NULL ELSE snippet END AS latest_snippet,
            speaker AS latest_speaker
          FROM base
          WHERE COALESCE(message_id, '') NOT LIKE 'conv-meta:%'
          ORDER BY workspace_id, connection_id, native_system, page_id, conversation_id, eff_time DESC, created_at DESC, receipt_id DESC
        ),
        agg AS (
          SELECT
            workspace_id, connection_id, native_system, page_id, conversation_id,
            MAX(provider) AS provider,
            MAX(eff_time) AS last_activity_at,
            (array_agg(receipt_id ORDER BY eff_time DESC, created_at DESC, receipt_id DESC))[1] AS last_receipt_id,
            MAX(created_at) AS last_receipt_created_at,
            MAX(eff_time) FILTER (WHERE is_live_scoped) AS live_last_activity_at,
            (array_agg(receipt_id ORDER BY eff_time DESC, created_at DESC, receipt_id DESC) FILTER (WHERE is_live_scoped))[1] AS live_last_receipt_id,
            COALESCE(array_agg(DISTINCT live_connector) FILTER (WHERE is_live_scoped AND live_connector IS NOT NULL), '{}'::text[]) AS live_connectors,
            COUNT(DISTINCT COALESCE(NULLIF(BTRIM(message_id), ''), receipt_id::text)) FILTER (WHERE COALESCE(message_id, '') NOT LIKE 'conv-meta:%')::int AS message_count,
            (array_agg(display_name ORDER BY (display_name <> conversation_id AND display_name <> ('Pancake ' || conversation_id)) DESC, eff_time DESC) FILTER (WHERE display_name IS NOT NULL))[1] AS display_name,
            MAX(page_name) AS page_name,
            MAX(page_platform) AS page_platform,
            MAX(page_avatar_url) AS page_avatar_url,
            (array_agg(cust_avatar ORDER BY eff_time DESC) FILTER (WHERE cust_avatar IS NOT NULL))[1] AS customer_avatar_url,
            (array_agg(seen ORDER BY eff_time DESC) FILTER (WHERE seen IS NOT NULL))[1] AS seen,
            (array_agg(thread_type ORDER BY eff_time DESC) FILTER (WHERE thread_type IS NOT NULL))[1] AS thread_type,
            COALESCE((array_agg(raw_assignees ORDER BY eff_time DESC) FILTER (WHERE jsonb_typeof(raw_assignees) = 'array' AND jsonb_array_length(raw_assignees) > 0))[1], '[]'::jsonb) AS assignees,
            COALESCE(array_agg(DISTINCT assignee_uid) FILTER (WHERE assignee_uid IS NOT NULL), '{}'::text[]) AS assignee_user_ids,
            (array_agg(page_cust_id ORDER BY eff_time DESC) FILTER (WHERE page_cust_id IS NOT NULL))[1] AS pancake_page_customer_id,
            (array_agg(psid ORDER BY eff_time DESC) FILTER (WHERE psid IS NOT NULL))[1] AS pancake_psid,
            (array_agg(global_cust_id ORDER BY eff_time DESC) FILTER (WHERE global_cust_id IS NOT NULL))[1] AS pancake_global_customer_id
          FROM base
          GROUP BY workspace_id, connection_id, native_system, page_id, conversation_id
        ),
        tags_agg AS (
          SELECT
            b.workspace_id, b.connection_id, b.native_system, b.page_id, b.conversation_id,
            COALESCE(array_agg(DISTINCT BTRIM(CASE WHEN jsonb_typeof(el) = 'string' THEN el #>> '{}' ELSE COALESCE(el->>'text', el->>'name', '') END))
              FILTER (WHERE BTRIM(CASE WHEN jsonb_typeof(el) = 'string' THEN el #>> '{}' ELSE COALESCE(el->>'text', el->>'name', '') END) <> ''), '{}'::text[]) AS tags
          FROM base b, LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(b.raw_tags) = 'array' THEN b.raw_tags ELSE '[]'::jsonb END) AS el
          GROUP BY b.workspace_id, b.connection_id, b.native_system, b.page_id, b.conversation_id
        ),
        ads_agg AS (
          SELECT
            workspace_id, connection_id, native_system, page_id, conversation_id,
            COALESCE(array_agg(DISTINCT ad_id) FILTER (WHERE ad_id IS NOT NULL AND ad_id <> ''), '{}'::text[]) AS ad_ids
          FROM (
            SELECT workspace_id, connection_id, native_system, page_id, conversation_id, ref_ad_id AS ad_id FROM base WHERE ref_ad_id IS NOT NULL
            UNION ALL
            SELECT b.workspace_id, b.connection_id, b.native_system, b.page_id, b.conversation_id, BTRIM(el #>> '{}') AS ad_id
              FROM base b, LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(b.raw_ad_ids) = 'array' THEN b.raw_ad_ids ELSE '[]'::jsonb END) AS el
             WHERE jsonb_typeof(el) IN ('string', 'number')
          ) u
          GROUP BY workspace_id, connection_id, native_system, page_id, conversation_id
        ),
        upserted AS (
          INSERT INTO conversation_head_projection (
            workspace_id, connection_id, native_system, page_id, conversation_id, provider,
            last_activity_at, last_receipt_id, last_receipt_created_at,
            live_last_activity_at, live_last_receipt_id, live_connectors,
            message_count, latest_snippet, latest_speaker, display_name,
            page_name, page_platform, page_avatar_url, customer_avatar_url,
            seen, thread_type, tags, assignees, assignee_user_ids, ad_ids,
            pancake_page_customer_id, pancake_psid, pancake_global_customer_id,
            rebuilt_at, updated_at
          )
          SELECT
            a.workspace_id, a.connection_id, a.native_system, a.page_id, a.conversation_id, a.provider,
            a.last_activity_at, a.last_receipt_id, a.last_receipt_created_at,
            a.live_last_activity_at, a.live_last_receipt_id, a.live_connectors,
            a.message_count, l.latest_snippet, l.latest_speaker, a.display_name,
            a.page_name, a.page_platform, a.page_avatar_url, a.customer_avatar_url,
            a.seen, a.thread_type, COALESCE(t.tags, '{}'::text[]), a.assignees, a.assignee_user_ids, COALESCE(ad.ad_ids, '{}'::text[]),
            a.pancake_page_customer_id, a.pancake_psid, a.pancake_global_customer_id,
            now(), now()
          FROM agg a
          LEFT JOIN latest_non_meta l
            ON l.workspace_id = a.workspace_id AND l.connection_id = a.connection_id
           AND l.native_system = a.native_system AND l.page_id = a.page_id AND l.conversation_id = a.conversation_id
          LEFT JOIN tags_agg t
            ON t.workspace_id = a.workspace_id AND t.connection_id = a.connection_id
           AND t.native_system = a.native_system AND t.page_id = a.page_id AND t.conversation_id = a.conversation_id
          LEFT JOIN ads_agg ad
            ON ad.workspace_id = a.workspace_id AND ad.connection_id = a.connection_id
           AND ad.native_system = a.native_system AND ad.page_id = a.page_id AND ad.conversation_id = a.conversation_id
          ON CONFLICT (workspace_id, connection_id, native_system, page_id, conversation_id) DO UPDATE SET
            provider = EXCLUDED.provider,
            last_activity_at = EXCLUDED.last_activity_at,
            last_receipt_id = EXCLUDED.last_receipt_id,
            last_receipt_created_at = EXCLUDED.last_receipt_created_at,
            live_last_activity_at = EXCLUDED.live_last_activity_at,
            live_last_receipt_id = EXCLUDED.live_last_receipt_id,
            live_connectors = EXCLUDED.live_connectors,
            message_count = EXCLUDED.message_count,
            latest_snippet = EXCLUDED.latest_snippet,
            latest_speaker = EXCLUDED.latest_speaker,
            display_name = EXCLUDED.display_name,
            page_name = EXCLUDED.page_name,
            page_platform = EXCLUDED.page_platform,
            page_avatar_url = EXCLUDED.page_avatar_url,
            customer_avatar_url = EXCLUDED.customer_avatar_url,
            seen = EXCLUDED.seen,
            thread_type = EXCLUDED.thread_type,
            tags = EXCLUDED.tags,
            assignees = EXCLUDED.assignees,
            assignee_user_ids = EXCLUDED.assignee_user_ids,
            ad_ids = EXCLUDED.ad_ids,
            pancake_page_customer_id = EXCLUDED.pancake_page_customer_id,
            pancake_psid = EXCLUDED.pancake_psid,
            pancake_global_customer_id = EXCLUDED.pancake_global_customer_id,
            rebuilt_at = now(),
            updated_at = now()
          RETURNING 1
        )
        SELECT count(*)::int AS cnt FROM upserted`,
        [wsArr, connArr, sysArr, pageArr, convArr],
      );
      return upsertRes.rows[0]?.cnt ?? 0;
    });

    upsertedHeads += batchUpserted;
    batchesProcessed += 1;
    if (options.onBatchCommitted) {
      await options.onBatchCommitted(batchesProcessed, chunk.length);
    }
  }

  const delRes = await db.withTransaction(async (tx) =>
    tx.query<{ cnt: number }>(
      `WITH removed AS (
        DELETE FROM conversation_head_projection h
         WHERE ($1::text IS NULL OR h.workspace_id = $1)
           AND NOT EXISTS (
             SELECT 1 FROM source_receipt r
              WHERE r.workspace_id = h.workspace_id
                AND r.connection_id = h.connection_id
                AND COALESCE(r.native_system, '') = h.native_system
                AND COALESCE(r.page_id, '') = h.page_id
                AND r.conversation_id = h.conversation_id
           )
        RETURNING 1
      )
      SELECT count(*)::int AS cnt FROM removed`,
      [ws],
    ),
  );

  return {
    workspaceId: ws,
    upsertedHeads,
    removedOrphans: delRes.rows[0]?.cnt ?? 0,
    batchesProcessed,
    rebuiltAt: new Date().toISOString(),
  };
}
