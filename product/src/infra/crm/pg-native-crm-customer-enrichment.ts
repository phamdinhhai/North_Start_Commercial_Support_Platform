import type { CrmCustomer } from '../../domain/crm/crm.types';
import type { SqlExecutor } from '../postgres/postgres.service';

export interface CustomerHeadEnrichmentRow {
  readonly customer_id: string;
  readonly page_name: string | null;
  readonly page_platform: string | null;
  readonly conversation_count: number;
  readonly last_interaction_at: Date | string | null;
  readonly head_tags: string[] | null;
  readonly assignee_name: string | null;
}

/**
 * O(log C) single-query batch enrichment of CRM customers from `conversation_head_projection`
 * with strict Sales RBAC (`$8 = ANY(h.assignee_user_ids)`) and I-06 Page-scoped identity boundaries.
 */
export async function fetchCustomerHeadEnrichments(
  db: SqlExecutor,
  workspaceId: string,
  customers: readonly CrmCustomer[],
  customerIds: readonly string[],
  leadPairCustomerIds: readonly string[],
  leadPairLeadIds: readonly string[],
  salesUser: string | null,
): Promise<Map<string, CustomerHeadEnrichmentRow>> {
  const pageIdsIn: (string | null)[] = [];
  const psidsIn: (string | null)[] = [];
  const pageCustIdsIn: (string | null)[] = [];
  for (const c of customers) {
    const cf = c.customFields ?? {};
    pageIdsIn.push(typeof cf.pancakePageId === 'string' && cf.pancakePageId.trim() ? cf.pancakePageId.trim() : null);
    psidsIn.push(typeof cf.pancakePsid === 'string' && cf.pancakePsid.trim() ? cf.pancakePsid.trim() : null);
    pageCustIdsIn.push(
      typeof cf.pancakePageCustomerId === 'string' && cf.pancakePageCustomerId.trim()
        ? cf.pancakePageCustomerId.trim()
        : null,
    );
  }

  const enrichRes = await db.query<CustomerHeadEnrichmentRow>(
    `WITH cust_in AS (
       SELECT * FROM unnest($2::uuid[], $3::text[], $4::text[], $5::text[])
         AS t(customer_id, page_id, psid, page_cust_id)
     ),
     lead_convs AS (
       SELECT DISTINCT lp.customer_id, r.connection_id, COALESCE(r.native_system, '') AS native_system,
              COALESCE(r.page_id, '') AS page_id, r.conversation_id
         FROM unnest($6::uuid[], $7::uuid[]) AS lp(customer_id, lead_id)
         JOIN source_receipt r ON r.workspace_id = $1 AND r.lead_id = lp.lead_id AND r.conversation_id IS NOT NULL
     ),
     native_convs AS (
       SELECT ci.customer_id, h.connection_id, h.native_system, h.page_id, h.conversation_id
         FROM cust_in ci
         JOIN conversation_head_projection h
           ON h.workspace_id = $1 AND ci.page_id IS NOT NULL AND h.page_id = ci.page_id
          AND ((ci.psid IS NOT NULL AND h.pancake_psid = ci.psid)
            OR (ci.page_cust_id IS NOT NULL AND h.pancake_page_customer_id = ci.page_cust_id))
        WHERE ($8::text IS NULL OR $8 = ANY(h.assignee_user_ids))
     ),
     matched_keys AS (
       SELECT * FROM lead_convs UNION SELECT * FROM native_convs
     ),
     matched_heads AS (
       SELECT mk.customer_id, h.connection_id, h.page_id, h.conversation_id,
              COALESCE(NULLIF(BTRIM(h.page_name), ''), NULLIF(BTRIM(sc.page_name), '')) AS page_name,
              COALESCE(NULLIF(BTRIM(h.page_platform), ''), NULLIF(BTRIM(sc.page_platform), '')) AS page_platform,
              h.last_activity_at, h.tags,
              NULLIF(BTRIM(COALESCE(h.assignees->0->>'name', h.assignees->0->>'displayName', '')), '') AS assignee_name
         FROM matched_keys mk
         JOIN conversation_head_projection h
           ON h.workspace_id = $1 AND h.connection_id = mk.connection_id
          AND h.native_system = mk.native_system AND h.page_id = mk.page_id AND h.conversation_id = mk.conversation_id
         LEFT JOIN source_connection sc ON sc.workspace_id = h.workspace_id AND sc.id = h.connection_id
     ),
     latest_head AS (
       SELECT DISTINCT ON (customer_id) customer_id, page_name, page_platform, assignee_name
         FROM matched_heads
        ORDER BY customer_id, last_activity_at DESC
     ),
     agg_heads AS (
       SELECT customer_id,
              COUNT(DISTINCT (connection_id, page_id, conversation_id))::int AS conversation_count,
              MAX(last_activity_at) AS last_interaction_at
         FROM matched_heads
        GROUP BY customer_id
     ),
     agg_tags AS (
       SELECT mh.customer_id, array_agg(DISTINCT t) FILTER (WHERE t <> '') AS head_tags
         FROM matched_heads mh, LATERAL unnest(mh.tags) AS t
        GROUP BY mh.customer_id
     ),
     fallback_page AS (
       SELECT DISTINCT ON (ci.customer_id) ci.customer_id,
              COALESCE(NULLIF(BTRIM(sc.page_name), ''), NULLIF(BTRIM(idr.display_name), '')) AS page_name,
              COALESCE(NULLIF(BTRIM(sc.page_platform), ''), NULLIF(BTRIM(idr.metadata_json->>'platform'), '')) AS page_platform
         FROM cust_in ci
         LEFT JOIN source_connection sc ON sc.workspace_id = $1 AND ci.page_id IS NOT NULL AND sc.page_id = ci.page_id
         LEFT JOIN integration_discovered_resource idr ON idr.workspace_id = $1 AND ci.page_id IS NOT NULL AND idr.resource_id = ci.page_id
        WHERE ci.page_id IS NOT NULL
        ORDER BY ci.customer_id, (sc.status = 'active') DESC NULLS LAST, sc.created_at DESC NULLS LAST, idr.discovered_at DESC NULLS LAST
     )
     SELECT ci.customer_id,
            COALESCE(lh.page_name, fp.page_name) AS page_name,
            COALESCE(lh.page_platform, fp.page_platform) AS page_platform,
            COALESCE(ah.conversation_count, 0)::int AS conversation_count,
            ah.last_interaction_at,
            atg.head_tags,
            lh.assignee_name
       FROM cust_in ci
       LEFT JOIN latest_head lh ON lh.customer_id = ci.customer_id
       LEFT JOIN agg_heads ah ON ah.customer_id = ci.customer_id
       LEFT JOIN agg_tags atg ON atg.customer_id = ci.customer_id
       LEFT JOIN fallback_page fp ON fp.customer_id = ci.customer_id`,
    [workspaceId, customerIds, pageIdsIn, psidsIn, pageCustIdsIn, leadPairCustomerIds, leadPairLeadIds, salesUser],
  );

  return new Map(enrichRes.rows.map((r) => [r.customer_id, r]));
}
