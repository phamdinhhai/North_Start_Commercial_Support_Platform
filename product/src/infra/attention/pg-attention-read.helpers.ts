/**
 * R4.16.4 Native Conversation Attention — Read / Query Helpers for `PgAttentionStore`.
 */

import type { AuthContext } from '../../ports/auth';
import type {
  AttentionObligationPage,
  AttentionObligationPageOptions,
} from '../../ports/conversation-attention';
import type { AttentionDomainEvent } from '../../domain/attention/attention-obligation';
import type { SqlExecutor } from '../postgres/postgres.service';
import {
  buildAttentionCursorScope,
  decodeAttentionCursor,
  encodeAttentionCursor,
  extractObligationEnrichment,
  rowToEvent,
  rowToObligation,
  toObligationView,
  type EventRow,
  type ObligationRow,
} from './pg-attention.mappers';

const LEAD_ACCESS_SQL = `(
  $2 IN ('admin', 'manager')
  OR (
    o.scope_kind = 'unlinked_conversation'
    AND $2 = 'sales'
    AND (
      EXISTS (
        SELECT 1 FROM workspace_resource_assignment wra
         WHERE wra.workspace_id = o.workspace_id AND wra.user_id = $3
           AND wra.resource_kind = 'page' AND wra.resource_id = o.page_id AND wra.active = TRUE
      )
      OR EXISTS (
        SELECT 1 FROM (
          SELECT ca.assignee_user_id, ca.status FROM conversation_assignment ca
           WHERE ca.workspace_id = o.workspace_id AND ca.native_system = COALESCE(o.native_system, '')
             AND ca.page_id = COALESCE(o.page_id, '') AND ca.conversation_id = o.conversation_id
           ORDER BY ca.recorded_at DESC, ca.id DESC LIMIT 1
        ) ca_lat
        WHERE ca_lat.assignee_user_id = $3 AND ca_lat.status = 'active'
      )
    )
  )
  OR (
    o.scope_kind = 'lead'
    AND (
      el.owner_user_id = $3
      OR EXISTS (
        SELECT 1 FROM pilot_work_item aw
         WHERE aw.workspace_id = o.workspace_id AND aw.lead_id = el.id AND aw.actor = $3
           AND aw.status IN ('proposed', 'accepted', 'open', 'awaiting-external')
      )
    )
    AND (
      o.origin_lead_id IS NULL OR o.origin_lead_id = o.effective_lead_id
      OR ol.owner_user_id = $3
      OR EXISTS (
        SELECT 1 FROM pilot_work_item ow
         WHERE ow.workspace_id = o.workspace_id AND ow.lead_id = ol.id AND ow.actor = $3
           AND ow.status IN ('proposed', 'accepted', 'open', 'awaiting-external')
      )
    )
  )
)`;

const ATTENTION_ENRICHMENT_SELECT = `
  COALESCE(
    NULLIF(BTRIM(crm_c.display_name), ''),
    NULLIF(BTRIM(CASE WHEN h.display_name IS NOT NULL AND h.display_name NOT IN (o.conversation_id, 'Pancake ' || o.conversation_id) THEN h.display_name END), ''),
    NULLIF(BTRIM(crm_native.display_name), '')
  ) AS customer_display_name,
  COALESCE(NULLIF(BTRIM(h.page_name), ''), NULLIF(BTRIM(sc.page_name), ''), rb.display_name) AS page_name,
  COALESCE(NULLIF(BTRIM(h.page_platform), ''), NULLIF(BTRIM(sc.page_platform), ''), rb.platform) AS native_channel,
  NULLIF(BTRIM(COALESCE(h.assignees->0->>'name', h.assignees->0->>'displayName', '')), '') AS assignee_name
`;

const ATTENTION_ENRICHMENT_JOINS = `
  LEFT JOIN conversation_head_projection h
    ON h.workspace_id = o.workspace_id
   AND h.connection_id = o.connection_id
   AND h.native_system = COALESCE(o.native_system, '')
   AND h.page_id = COALESCE(o.page_id, '')
   AND h.conversation_id = o.conversation_id
  LEFT JOIN source_connection sc
    ON sc.workspace_id = o.workspace_id
   AND sc.id = o.connection_id
  LEFT JOIN LATERAL (
    SELECT NULLIF(BTRIM(COALESCE(idr.display_name, irb.display_name, '')), '') AS display_name,
           NULLIF(BTRIM(COALESCE(idr.metadata_json->>'platform', idr.metadata_json->>'pagePlatform', idr.metadata_json->>'channel', '')), '') AS platform
      FROM integration_resource_binding irb
      LEFT JOIN integration_discovered_resource idr
        ON idr.workspace_id = irb.workspace_id
       AND idr.parent_account_id = irb.parent_account_id
       AND idr.resource_id = irb.resource_id
     WHERE irb.workspace_id = o.workspace_id
       AND irb.source_connection_id = o.connection_id
     ORDER BY irb.created_at DESC
     LIMIT 1
  ) rb ON TRUE
  LEFT JOIN LATERAL (
    SELECT cc.display_name
      FROM (
        SELECT cll.customer_id, cll.action
          FROM crm_customer_lead_link cll
         WHERE o.effective_lead_id IS NOT NULL
           AND cll.workspace_id = o.workspace_id
           AND cll.lead_id = o.effective_lead_id
         ORDER BY cll.recorded_at DESC, cll.id DESC
         LIMIT 1
      ) latest_link
      JOIN crm_customer cc
        ON cc.workspace_id = o.workspace_id
       AND cc.id = latest_link.customer_id
     WHERE latest_link.action = 'link'
  ) crm_c ON TRUE
  LEFT JOIN LATERAL (
    SELECT cc2.display_name
      FROM crm_customer cc2
     WHERE h.page_id IS NOT NULL
       AND h.page_id <> ''
       AND h.pancake_psid IS NOT NULL
       AND cc2.workspace_id = o.workspace_id
       AND cc2.custom_fields->>'pancakePageId' = h.page_id
       AND cc2.custom_fields->>'pancakePsid' = h.pancake_psid
     LIMIT 1
  ) crm_native ON TRUE
`;

export async function listObligationsQuery(
  db: SqlExecutor,
  ctx: AuthContext,
  options: AttentionObligationPageOptions = {},
): Promise<AttentionObligationPage> {
  const asOfIso = options.asOfIso ?? new Date().toISOString();
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const cursorScope = buildAttentionCursorScope(ctx, { ...options, asOfIso });
  const position = options.cursor ? decodeAttentionCursor(cursorScope, options.cursor) : null;

  const params: unknown[] = [ctx.workspaceId, ctx.role, ctx.userId];
  const where: string[] = ['o.workspace_id = $1', LEAD_ACCESS_SQL];

  if (options.state === 'BREACHING') {
    params.push(asOfIso);
    where.push(
      `(o.lifecycle_state = 'BREACHING' OR (o.lifecycle_state = 'OPEN_SCHEDULED' AND o.deadline_status = 'COMPUTED' AND o.due_at IS NOT NULL AND o.due_at <= $${params.length}::timestamptz))`,
    );
  } else if (options.state === 'OPEN_SCHEDULED') {
    params.push(asOfIso);
    where.push(
      `(o.lifecycle_state = 'OPEN_SCHEDULED' AND NOT (o.deadline_status = 'COMPUTED' AND o.due_at IS NOT NULL AND o.due_at <= $${params.length}::timestamptz))`,
    );
  } else if (options.state) {
    params.push(options.state);
    where.push(`o.lifecycle_state = $${params.length}`);
  }
  if (options.deadlineStatus) {
    params.push(options.deadlineStatus);
    where.push(`o.deadline_status = $${params.length}`);
  }
  if (options.classification === 'real') where.push('o.is_synthetic = false');
  else if (options.classification === 'synthetic') where.push('o.is_synthetic = true');
  if (options.conversationId) {
    params.push(options.conversationId);
    where.push(`o.conversation_id = $${params.length}`);
  }
  if (options.pageId) {
    params.push(options.pageId);
    where.push(`o.page_id = $${params.length}`);
  }
  if (position) {
    params.push(position.time, position.id);
    where.push(`(o.created_at, o.id) > ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }
  params.push(limit + 1);

  const res = await db.query<ObligationRow>(
    `SELECT o.*,
            ${ATTENTION_ENRICHMENT_SELECT},
            to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time
       FROM attention_obligation o
       LEFT JOIN lead el ON el.id = o.effective_lead_id AND el.workspace_id = o.workspace_id
       LEFT JOIN lead ol ON ol.id = o.origin_lead_id AND ol.workspace_id = o.workspace_id
       ${ATTENTION_ENRICHMENT_JOINS}
      WHERE ${where.join(' AND ')}
      ORDER BY o.created_at ASC, o.id ASC
      LIMIT $${params.length}`,
    params,
  );

  const slice = res.rows.slice(0, limit);
  const last = slice.at(-1);
  return {
    items: slice.map((r) => toObligationView(rowToObligation(r), asOfIso, extractObligationEnrichment(r))),
    nextCursor:
      res.rows.length > limit && last?.cursor_time
        ? encodeAttentionCursor(cursorScope, { time: last.cursor_time, id: last.id })
        : null,
    asOf: asOfIso,
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
  };
}

export async function listLeadObligationsQuery(
  db: SqlExecutor,
  ctx: AuthContext,
  leadId: string,
  options: { readonly includeHistory?: boolean; readonly asOfIso?: string } = {},
) {
  const asOfIso = options.asOfIso ?? new Date().toISOString();
  const res = await db.query<ObligationRow>(
    `SELECT o.*,
            ${ATTENTION_ENRICHMENT_SELECT}
       FROM attention_obligation o
       LEFT JOIN lead el ON el.id = o.effective_lead_id AND el.workspace_id = o.workspace_id
       LEFT JOIN lead ol ON ol.id = o.origin_lead_id AND ol.workspace_id = o.workspace_id
       ${ATTENTION_ENRICHMENT_JOINS}
      WHERE o.workspace_id = $1 AND o.effective_lead_id = $4::uuid AND ${LEAD_ACCESS_SQL}
      ORDER BY o.created_at DESC, o.id DESC LIMIT 100`,
    [ctx.workspaceId, ctx.role, ctx.userId, leadId],
  );

  const items = res.rows.map((r) => toObligationView(rowToObligation(r), asOfIso, extractObligationEnrichment(r)));
  if (!options.includeHistory || items.length === 0) {
    return {
      items,
      ...(options.includeHistory ? { events: [] as AttentionDomainEvent[] } : {}),
      completeness: 'UNKNOWN' as const,
      verification: 'UNVERIFIED' as const,
    };
  }

  const evRes = await db.query<EventRow>(
    `SELECT id::text AS id, event_kind, obligation_id::text AS obligation_id, workspace_id, cycle_id::text AS cycle_id,
            connection_id::text AS connection_id, receipt_id, envelope_id::text AS envelope_id,
            occurred_at, source_sequence, actor_authority, actor_id, reason_code,
            stale_relative_to_watermark
       FROM attention_event
      WHERE workspace_id = $1 AND obligation_id = ANY($2::uuid[])
      ORDER BY recorded_at ASC, id ASC LIMIT 100`,
    [ctx.workspaceId, items.map((i) => i.obligationId)],
  );
  return {
    items,
    events: evRes.rows.map(rowToEvent),
    completeness: 'UNKNOWN' as const,
    verification: 'UNVERIFIED' as const,
  };
}
