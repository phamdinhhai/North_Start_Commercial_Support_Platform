import type { AccountFirstSqlClient } from './account-first-store';
import {
  buildPortfolioInventory,
  type PortfolioInventoryResponse,
  type RawConnectionInventoryRow,
  type RawDiscoveredResourceRow,
} from './portfolio-inventory.service';

export async function queryWorkspacePortfolioInventory(
  db: AccountFirstSqlClient,
  workspaceId: string,
): Promise<PortfolioInventoryResponse> {
  const accountsRes = await db.query(
    `SELECT provider_family, connector_id, lifecycle_state, execution_mode
       FROM integration_parent_account
      WHERE workspace_id = $1`,
    [workspaceId],
  );
  const discoveredRes = await db.query(
    `SELECT pa.provider_family, pa.connector_id, pa.lifecycle_state AS parent_lifecycle_state, pa.execution_mode,
            dr.resource_id, dr.display_name, dr.parent_org_name, dr.queryable, dr.unavailable_reason,
            dr.metadata_json, dr.discovered_at
       FROM integration_discovered_resource dr
       JOIN integration_parent_account pa ON pa.id = dr.parent_account_id AND pa.workspace_id = dr.workspace_id
      WHERE dr.workspace_id = $1`,
    [workspaceId],
  );
  const connectionsRes = await db.query(
    `SELECT
        c.id, c.provider, c.route, c.page_id, c.status,
        c.page_name, c.page_platform, c.page_avatar_url,
        irb.display_name AS binding_display_name,
        irb.connector_id AS binding_connector_id,
        irb.status AS binding_status,
        aem.entity_name AS ads_account_name,
        cc.credential_version AS credential_version,
        cc.state AS credential_state,
        cc.expires_at AS credential_expires_at,
        wh.status AS webhook_status,
        sj.state AS last_sync_state,
        COALESCE(sj.finished_at, sj.started_at, sj.requested_at) AS last_sync_at,
        sch.enabled AS schedule_enabled,
        sch.paused AS schedule_paused,
        COALESCE(rc.receipt_count, 0)::int AS receipt_count,
        COALESCE(rc.quarantine_count, 0)::int AS quarantine_count,
        ch.conversation_count,
        ao.ad_record_count,
        COALESCE(canon_ch.canonical_conversation_count, ch.conversation_count) AS canonical_conversation_count,
        COALESCE(canon_ao.canonical_ad_record_count, ao.ad_record_count) AS canonical_ad_record_count,
        COALESCE(rec.has_reconciled, false) AS has_reconciled,
        COALESCE(rec.has_reconciled_conflict, false) AS has_reconciled_conflict,
        COALESCE(qr.has_qualified_route, false) AS has_qualified_route
       FROM source_connection c
       LEFT JOIN LATERAL (
         SELECT display_name, connector_id, status
           FROM integration_resource_binding
          WHERE workspace_id = c.workspace_id AND source_connection_id = c.id
          ORDER BY updated_at DESC LIMIT 1
       ) irb ON TRUE
       LEFT JOIN LATERAL (
         SELECT entity_name FROM ads_entity_metadata
          WHERE workspace_id = c.workspace_id AND entity_level = 'account'
            AND (entity_id = c.page_id OR entity_id = regexp_replace(c.page_id, '^act_', ''))
          ORDER BY updated_at DESC LIMIT 1
       ) aem ON TRUE
       LEFT JOIN LATERAL (
         SELECT credential_version, state, expires_at FROM connector_credential
          WHERE workspace_id = c.workspace_id AND connection_id = c.id
          ORDER BY credential_version DESC LIMIT 1
       ) cc ON TRUE
       LEFT JOIN LATERAL (
         SELECT status FROM pancake_webhook_binding
          WHERE workspace_id = c.workspace_id AND connection_id = c.id
          ORDER BY updated_at DESC LIMIT 1
       ) wh ON TRUE
       LEFT JOIN LATERAL (
         SELECT state, finished_at, started_at, requested_at FROM integration_sync_job
          WHERE workspace_id = c.workspace_id AND connection_id = c.id
          ORDER BY requested_at DESC LIMIT 1
       ) sj ON TRUE
       LEFT JOIN LATERAL (
         SELECT enabled, paused FROM integration_sync_schedule
          WHERE workspace_id = c.workspace_id AND connection_id = c.id
          ORDER BY updated_at DESC LIMIT 1
       ) sch ON TRUE
       LEFT JOIN LATERAL (
         SELECT count(*) FILTER (WHERE COALESCE(message_id, '') NOT LIKE 'conv-meta:%')::int AS receipt_count,
                count(*) FILTER (WHERE quarantine_reason IS NOT NULL)::int AS quarantine_count
           FROM source_receipt
          WHERE workspace_id = c.workspace_id AND connection_id = c.id
       ) rc ON TRUE
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS conversation_count
           FROM conversation_head_projection
          WHERE workspace_id = c.workspace_id AND connection_id = c.id
       ) ch ON TRUE
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS ad_record_count
           FROM ads_reporting_observation
          WHERE workspace_id = c.workspace_id AND connection_id = c.id
       ) ao ON TRUE
       LEFT JOIN LATERAL (
         SELECT count(DISTINCT (native_system, page_id, conversation_id))::int AS canonical_conversation_count
           FROM conversation_head_projection
          WHERE workspace_id = c.workspace_id AND page_id = c.page_id
       ) canon_ch ON TRUE
       LEFT JOIN LATERAL (
         SELECT count(DISTINCT (provider, advertiser_scope, native_resource_id, period_start, period_end, currency))::int AS canonical_ad_record_count
           FROM ads_reporting_observation
          WHERE workspace_id = c.workspace_id
            AND (advertiser_scope = c.page_id OR advertiser_scope = regexp_replace(c.page_id, '^act_', ''))
       ) canon_ao ON TRUE
       LEFT JOIN LATERAL (
         SELECT EXISTS (
           SELECT 1 FROM adaptive_reconciled_record arr
            WHERE arr.workspace_id = c.workspace_id
              AND arr.has_visible_conflict = FALSE
              AND (arr.account_or_resource = c.page_id OR arr.account_or_resource = regexp_replace(c.page_id, '^act_', ''))
         ) AS has_reconciled,
         EXISTS (
           SELECT 1 FROM adaptive_reconciled_record arr
            WHERE arr.workspace_id = c.workspace_id
              AND arr.has_visible_conflict = TRUE
              AND (arr.account_or_resource = c.page_id OR arr.account_or_resource = regexp_replace(c.page_id, '^act_', ''))
         ) AS has_reconciled_conflict
       ) rec ON TRUE
       LEFT JOIN LATERAL (
         SELECT EXISTS (
           SELECT 1 FROM adaptive_acquisition_route aar
            WHERE aar.workspace_id = c.workspace_id
              AND aar.qualification_state IN ('QUALIFIED_LIVE', 'QUALIFIED_OFFLINE')
              AND aar.last_success_at IS NOT NULL
              AND (aar.account_or_resource = c.page_id OR aar.account_or_resource = regexp_replace(c.page_id, '^act_', ''))
         ) AS has_qualified_route
       ) qr ON TRUE
      WHERE c.workspace_id = $1
      ORDER BY c.created_at, c.id`,
    [workspaceId],
  );

  return buildPortfolioInventory(
    workspaceId,
    discoveredRes.rows as unknown as readonly RawDiscoveredResourceRow[],
    connectionsRes.rows as unknown as readonly RawConnectionInventoryRow[],
    accountsRes.rows as unknown as ReadonlyArray<{
      readonly provider_family: string;
      readonly connector_id: string;
      readonly lifecycle_state: string;
      readonly execution_mode: string;
    }>,
  );
}
