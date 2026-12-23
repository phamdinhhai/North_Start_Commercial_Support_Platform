-- Migration 108: Deduplicate active source_connection records, re-point schedules to surviving active connections,
-- grant human outbound 'write' capability on active Pancake Page credentials, and add missing hot query indexes.

-- 1a. Re-point at most one schedule per (workspace_id, keeper_id, connector_id) from superseded duplicate connections
--     to the newest surviving active connection, clearing stale REAUTHORIZATION_REQUIRED pause on repointed schedules.
WITH ranked AS (
  SELECT id,
         workspace_id,
         provider,
         route,
         page_id,
         FIRST_VALUE(id) OVER (
           PARTITION BY workspace_id, provider, route, page_id
           ORDER BY created_at DESC, id DESC
         ) AS keeper_id,
         ROW_NUMBER() OVER (
           PARTITION BY workspace_id, provider, route, page_id
           ORDER BY created_at DESC, id DESC
         ) AS rn
    FROM source_connection
   WHERE status = 'active' AND route NOT LIKE '%-synthetic'
),
dups AS (
  SELECT id AS old_id, keeper_id, workspace_id
    FROM ranked
   WHERE rn > 1
),
repoint_candidates AS (
  SELECT s.ctid AS target_ctid,
         d.keeper_id,
         ROW_NUMBER() OVER (
           PARTITION BY s.workspace_id, d.keeper_id, s.connector_id
           ORDER BY s.updated_at DESC, s.connection_id DESC
         ) AS sched_rn
    FROM integration_sync_schedule s
    JOIN dups d
      ON d.workspace_id = s.workspace_id
     AND d.old_id = s.connection_id
   WHERE NOT EXISTS (
     SELECT 1 FROM integration_sync_schedule existing
      WHERE existing.workspace_id = s.workspace_id
        AND existing.connection_id = d.keeper_id
        AND existing.connector_id = s.connector_id
   )
)
UPDATE integration_sync_schedule s
   SET connection_id = rc.keeper_id,
       paused = CASE WHEN s.pause_reason = 'REAUTHORIZATION_REQUIRED' THEN false ELSE s.paused END,
       pause_reason = CASE WHEN s.pause_reason = 'REAUTHORIZATION_REQUIRED' THEN NULL ELSE s.pause_reason END,
       consecutive_failures = CASE WHEN s.pause_reason = 'REAUTHORIZATION_REQUIRED' THEN 0 ELSE s.consecutive_failures END,
       next_run_at = CASE WHEN s.pause_reason = 'REAUTHORIZATION_REQUIRED' THEN now() + interval '1 minute' ELSE s.next_run_at END,
       updated_at = now()
  FROM repoint_candidates rc
 WHERE s.ctid = rc.target_ctid
   AND rc.sched_rn = 1;

-- 1b. Delete any leftover schedules still referencing superseded duplicate connections.
WITH ranked AS (
  SELECT id,
         workspace_id,
         ROW_NUMBER() OVER (
           PARTITION BY workspace_id, provider, route, page_id
           ORDER BY created_at DESC, id DESC
         ) AS rn
    FROM source_connection
   WHERE status = 'active' AND route NOT LIKE '%-synthetic'
)
DELETE FROM integration_sync_schedule s
 USING ranked r
 WHERE r.rn > 1
   AND s.workspace_id = r.workspace_id
   AND s.connection_id = r.id;

-- 1c. Consolidate mutable conversation_head_projection rows from superseded duplicate connections
--     onto the surviving active connection (never touching immutable source_receipt rows per I-12).
WITH ranked AS (
  SELECT id,
         workspace_id,
         FIRST_VALUE(id) OVER (
           PARTITION BY workspace_id, provider, route, page_id
           ORDER BY created_at DESC, id DESC
         ) AS keeper_id,
         ROW_NUMBER() OVER (
           PARTITION BY workspace_id, provider, route, page_id
           ORDER BY created_at DESC, id DESC
         ) AS rn
    FROM source_connection
   WHERE status = 'active' AND route NOT LIKE '%-synthetic'
),
dups AS (
  SELECT id AS old_id, keeper_id, workspace_id
    FROM ranked
   WHERE rn > 1
)
UPDATE conversation_head_projection keep_row
   SET ad_ids = (
         SELECT ARRAY(SELECT DISTINCT aid FROM unnest(keep_row.ad_ids || old_row.ad_ids) AS aid)
       ),
       message_count = GREATEST(keep_row.message_count, old_row.message_count),
       updated_at = now()
  FROM dups d
  JOIN conversation_head_projection old_row
    ON old_row.workspace_id = d.workspace_id
   AND old_row.connection_id = d.old_id
 WHERE keep_row.workspace_id = old_row.workspace_id
   AND keep_row.connection_id = d.keeper_id
   AND keep_row.native_system = old_row.native_system
   AND keep_row.page_id = old_row.page_id
   AND keep_row.conversation_id = old_row.conversation_id;

WITH ranked AS (
  SELECT id,
         workspace_id,
         FIRST_VALUE(id) OVER (
           PARTITION BY workspace_id, provider, route, page_id
           ORDER BY created_at DESC, id DESC
         ) AS keeper_id,
         ROW_NUMBER() OVER (
           PARTITION BY workspace_id, provider, route, page_id
           ORDER BY created_at DESC, id DESC
         ) AS rn
    FROM source_connection
   WHERE status = 'active' AND route NOT LIKE '%-synthetic'
),
dups AS (
  SELECT id AS old_id, keeper_id, workspace_id
    FROM ranked
   WHERE rn > 1
)
DELETE FROM conversation_head_projection old_row
 USING dups d
 WHERE old_row.workspace_id = d.workspace_id
   AND old_row.connection_id = d.old_id
   AND EXISTS (
     SELECT 1 FROM conversation_head_projection keep_row
      WHERE keep_row.workspace_id = old_row.workspace_id
        AND keep_row.connection_id = d.keeper_id
        AND keep_row.native_system = old_row.native_system
        AND keep_row.page_id = old_row.page_id
        AND keep_row.conversation_id = old_row.conversation_id
   );

WITH ranked AS (
  SELECT id,
         workspace_id,
         FIRST_VALUE(id) OVER (
           PARTITION BY workspace_id, provider, route, page_id
           ORDER BY created_at DESC, id DESC
         ) AS keeper_id,
         ROW_NUMBER() OVER (
           PARTITION BY workspace_id, provider, route, page_id
           ORDER BY created_at DESC, id DESC
         ) AS rn
    FROM source_connection
   WHERE status = 'active' AND route NOT LIKE '%-synthetic'
),
dups AS (
  SELECT id AS old_id, keeper_id, workspace_id
    FROM ranked
   WHERE rn > 1
),
move_candidates AS (
  SELECT old_row.ctid AS target_ctid,
         d.keeper_id,
         ROW_NUMBER() OVER (
           PARTITION BY old_row.workspace_id, d.keeper_id, old_row.native_system, old_row.page_id, old_row.conversation_id
           ORDER BY old_row.last_activity_at DESC, old_row.updated_at DESC
         ) AS proj_rn
    FROM conversation_head_projection old_row
    JOIN dups d
      ON d.workspace_id = old_row.workspace_id
     AND d.old_id = old_row.connection_id
   WHERE NOT EXISTS (
     SELECT 1 FROM conversation_head_projection keep_row
      WHERE keep_row.workspace_id = old_row.workspace_id
        AND keep_row.connection_id = d.keeper_id
        AND keep_row.native_system = old_row.native_system
        AND keep_row.page_id = old_row.page_id
        AND keep_row.conversation_id = old_row.conversation_id
   )
)
UPDATE conversation_head_projection old_row
   SET connection_id = mc.keeper_id,
       updated_at = now()
  FROM move_candidates mc
 WHERE old_row.ctid = mc.target_ctid
   AND mc.proj_rn = 1;

-- 1d. Revoke superseded duplicate active connections (keeping only rn = 1 active).
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY workspace_id, provider, route, page_id
           ORDER BY created_at DESC, id DESC
         ) AS rn
    FROM source_connection
   WHERE status = 'active' AND route NOT LIKE '%-synthetic'
)
UPDATE source_connection sc
   SET status = 'revoked',
       revoked_at = COALESCE(sc.revoked_at, now())
  FROM ranked r
 WHERE sc.id = r.id
   AND r.rn > 1;

-- 2. Enforce at most one active live connection per (workspace_id, provider, route, page_id)
CREATE UNIQUE INDEX IF NOT EXISTS idx_source_connection_active_unique
  ON source_connection (workspace_id, provider, route, page_id)
  WHERE status = 'active' AND route NOT LIKE '%-synthetic';

-- 3. Grant human outbound 'write' capability on active Pancake Page credentials (AI remains strictly blocked by I-03)
UPDATE connector_credential cc
   SET allowed_capabilities = (
         SELECT ARRAY(SELECT DISTINCT cap FROM unnest(cc.allowed_capabilities || ARRAY['write']::text[]) AS cap)
       )
  FROM source_connection sc
 WHERE sc.workspace_id = cc.workspace_id
   AND sc.id = cc.connection_id
   AND sc.status = 'active'
   AND cc.connector_id = 'pancake-page-token-api'
   AND cc.state = 'active'
   AND NOT ('write' = ANY(cc.allowed_capabilities));

-- 4. Hot composite/JSONB/GIN indexes missing from production & Losa247 queries
CREATE INDEX IF NOT EXISTS idx_crm_customer_pancake_page_customer
  ON crm_customer (workspace_id, (custom_fields->>'pancakePageCustomerId'))
  WHERE custom_fields ? 'pancakePageCustomerId';

CREATE INDEX IF NOT EXISTS idx_crm_customer_pancake_global_customer
  ON crm_customer (workspace_id, (custom_fields->>'pancakeGlobalCustomerId'))
  WHERE custom_fields ? 'pancakeGlobalCustomerId';

CREATE INDEX IF NOT EXISTS idx_conv_head_ad_ids_gin
  ON conversation_head_projection USING GIN (ad_ids);

CREATE INDEX IF NOT EXISTS idx_audit_record_workspace_ts
  ON audit_record (workspace_id, timestamp DESC);
