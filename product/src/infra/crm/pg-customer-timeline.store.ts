import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type {
  CustomerNoteView,
  CustomerTagView,
  CustomerTimelineStorePort,
  CustomerTimelineView,
} from '../../ports/wave-b-product-read';
import { PostgresService } from '../postgres/postgres.service';
import { loadCustomerAdsAndInteractionTimeline } from './pg-customer-timeline-ads.helper';

/**
 * W06-03 Durable Customer 360 timeline, notes, tags & authorized media assets store (migration 091).
 */
export class PgCustomerTimelineStore implements CustomerTimelineStorePort {
  constructor(private readonly db: PostgresService) {}

  async getTimeline(actor: AuthContext, customerId: string): Promise<CustomerTimelineView> {
    const isPrivileged = actor.role === 'admin' || actor.role === 'manager';
    const isSales = actor.role === 'sales';
    const [notesRes, tagsRes, leadsRes, custRes] = await Promise.all([
      this.db.query<Record<string, unknown>>(
        `SELECT id::text, customer_id::text, body, author_user_id, created_at
           FROM crm_customer_note
          WHERE workspace_id = $1 AND customer_id = $2::uuid
          ORDER BY created_at DESC LIMIT 100`,
        [actor.workspaceId, customerId],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT customer_id::text, tag_key, tag_label, created_by, created_at
           FROM crm_customer_tag
          WHERE workspace_id = $1 AND customer_id = $2::uuid
          ORDER BY created_at ASC LIMIT 100`,
        [actor.workspaceId, customerId],
      ),
      isPrivileged
        ? this.db.query<{ lead_id: string }>(
            `SELECT active_link.lead_id::text AS lead_id
               FROM (
                 SELECT DISTINCT ON (lead_id) lead_id, action
                   FROM crm_customer_lead_link
                  WHERE workspace_id = $1 AND customer_id = $2::uuid
                  ORDER BY lead_id, recorded_at DESC, id DESC
               ) active_link
              WHERE active_link.action = 'link'`,
            [actor.workspaceId, customerId],
          )
        : isSales
          ? this.db.query<{ lead_id: string }>(
              `SELECT active_link.lead_id::text AS lead_id
                 FROM (
                   SELECT DISTINCT ON (lead_id) lead_id, action
                     FROM crm_customer_lead_link
                    WHERE workspace_id = $1 AND customer_id = $2::uuid
                    ORDER BY lead_id, recorded_at DESC, id DESC
                 ) active_link
                 JOIN lead l ON l.workspace_id = $1 AND l.id = active_link.lead_id
                WHERE active_link.action = 'link'
                  AND (
                    l.owner_user_id = $3
                    OR EXISTS (
                      SELECT 1 FROM pilot_work_item aw
                       WHERE aw.workspace_id = $1 AND aw.lead_id = l.id
                         AND aw.actor = $3 AND aw.status IN ('proposed', 'accepted', 'open', 'awaiting-external')
                    )
                  )`,
              [actor.workspaceId, customerId, actor.userId],
            )
          : Promise.resolve({ rows: [] as { lead_id: string }[] }),
      this.db.query<{ custom_fields: Record<string, unknown> | null }>(
        `SELECT custom_fields FROM crm_customer WHERE workspace_id = $1 AND id = $2::uuid LIMIT 1`,
        [actor.workspaceId, customerId],
      ),
    ]);

    const leadIds = leadsRes.rows.map((r) => r.lead_id);
    const cf = (custRes.rows[0]?.custom_fields ?? {}) as Record<string, unknown>;
    const pancakePageId = typeof cf.pancakePageId === 'string' && cf.pancakePageId.trim() ? cf.pancakePageId.trim() : null;
    const pancakePsid = typeof cf.pancakePsid === 'string' && cf.pancakePsid.trim() ? cf.pancakePsid.trim() : null;
    const pancakePageCustomerId = typeof cf.pancakePageCustomerId === 'string' && cf.pancakePageCustomerId.trim() ? cf.pancakePageCustomerId.trim() : null;
    const hasNativeIdentity = Boolean(pancakePageId && (pancakePsid || pancakePageCustomerId));

    // UX-C360-02 / W10-03: O(log C) lookup via conversation_head_projection combining authorized lead links
    // and verified page-scoped canonical native identity (I-01/I-06/I-09 preserved).
    const convRes = (leadIds.length > 0 || (hasNativeIdentity && (isPrivileged || isSales)))
      ? await this.db.query<Record<string, unknown>>(
          `WITH lead_keys AS (
             SELECT DISTINCT r.connection_id, COALESCE(r.native_system, '') AS native_system,
                    COALESCE(r.page_id, '') AS page_id, r.conversation_id
               FROM source_receipt r
              WHERE r.workspace_id = $1 AND $2::uuid[] <> '{}'::uuid[]
                AND r.lead_id = ANY($2::uuid[]) AND r.conversation_id IS NOT NULL
           ),
           native_keys AS (
             SELECT h.connection_id, h.native_system, h.page_id, h.conversation_id
               FROM conversation_head_projection h
              WHERE h.workspace_id = $1
                AND $3::text IS NOT NULL AND h.page_id = $3
                AND ($6::boolean = TRUE OR ($7::text = 'sales' AND $8::text = ANY(h.assignee_user_ids)))
                AND (
                  ($4::text IS NOT NULL AND h.pancake_psid = $4)
                  OR ($5::text IS NOT NULL AND h.pancake_page_customer_id = $5)
                )
           ),
           matched AS (
             SELECT * FROM lead_keys UNION SELECT * FROM native_keys
           )
           SELECT h.conversation_id,
                  NULLIF(h.page_id, '') AS page_id,
                  MAX(COALESCE(NULLIF(BTRIM(h.page_name), ''), NULLIF(BTRIM(sc.page_name), ''))) AS page_name,
                  MAX(COALESCE(NULLIF(BTRIM(h.page_platform), ''), NULLIF(BTRIM(sc.page_platform), ''))) AS page_platform,
                  MAX(h.last_activity_at) AS last_activity_at,
                  SUM(h.message_count)::int AS message_count
             FROM matched m
             JOIN conversation_head_projection h
               ON h.workspace_id = $1 AND h.connection_id = m.connection_id
              AND h.native_system = m.native_system AND h.page_id = m.page_id AND h.conversation_id = m.conversation_id
             LEFT JOIN source_connection sc ON sc.workspace_id = h.workspace_id AND sc.id = h.connection_id
            GROUP BY h.conversation_id, NULLIF(h.page_id, '')
            ORDER BY last_activity_at DESC LIMIT 50`,
          [
            actor.workspaceId,
            leadIds,
            hasNativeIdentity ? pancakePageId : null,
            pancakePsid,
            pancakePageCustomerId,
            isPrivileged,
            actor.role,
            actor.userId,
          ],
        )
      : { rows: [] as Record<string, unknown>[] };

    const conversationIds = convRes.rows.map((r) => String(r.conversation_id)).filter(Boolean);
    const refPatterns = [
      customerId,
      ...conversationIds,
      ...(pancakePageId && pancakePsid ? [`pancake:avatar:${pancakePageId}:${pancakePsid}`] : []),
      ...(pancakePageId && pancakePageCustomerId ? [`pancake:avatar:${pancakePageId}:${pancakePageCustomerId}`] : []),
    ].map((ref) => `%${ref.replace(/[%_\\]/g, '\\$&')}%`);

    const conversations = convRes.rows.map((r) => Object.freeze({
      conversationId: String(r.conversation_id),
      pageId: typeof r.page_id === 'string' ? r.page_id : null,
      pageName: typeof r.page_name === 'string' ? r.page_name : null,
      pagePlatform: typeof r.page_platform === 'string' ? r.page_platform : null,
      lastActivityAt: new Date(String(r.last_activity_at)).toISOString(),
      messageCount: Number(r.message_count ?? 0),
    }));

    const [mediaRes, adsAndEvents] = await Promise.all([
      this.db.query<Record<string, unknown>>(
        `SELECT asset_id, domain, mime_type, state, source_object_ref,
                (cached_content_b64 IS NOT NULL AND state = 'available' AND (retention_expires_at IS NULL OR retention_expires_at > now())) AS has_cached_bytes
           FROM media_asset_record
          WHERE workspace_id = $1
            AND revoked_at IS NULL
            AND state <> 'revoked'
            AND (
              ($2::text[] <> '{}'::text[] AND owner_lead_id = ANY($2::text[]))
              OR source_object_ref ILIKE ANY($3::text[])
            )
          ORDER BY updated_at DESC LIMIT 50`,
        [actor.workspaceId, leadIds, refPatterns],
      ),
      loadCustomerAdsAndInteractionTimeline(this.db, actor.workspaceId, conversations, cf),
    ]);

    const allowLazyFetch = process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH === 'true';

    return Object.freeze({
      customerId,
      notes: Object.freeze(notesRes.rows.map((r) => Object.freeze({
        id: String(r.id),
        customerId: String(r.customer_id),
        body: String(r.body),
        authorUserId: String(r.author_user_id),
        createdAt: new Date(String(r.created_at)).toISOString(),
      }))),
      tags: Object.freeze(tagsRes.rows.map((r) => Object.freeze({
        customerId: String(r.customer_id),
        tagKey: String(r.tag_key),
        tagLabel: String(r.tag_label),
        createdBy: String(r.created_by),
        createdAt: new Date(String(r.created_at)).toISOString(),
      }))),
      mediaAssets: Object.freeze(mediaRes.rows.map((r) => {
        const state = String(r.state);
        const canStream = Boolean(r.has_cached_bytes) || (allowLazyFetch && state === 'reference_only');
        return Object.freeze({
          assetId: String(r.asset_id),
          domain: String(r.domain),
          mimeType: typeof r.mime_type === 'string' ? r.mime_type : null,
          state,
          streamUrl: canStream ? `/v1/media/${encodeURIComponent(String(r.asset_id))}/stream` : '',
          sourceObjectRef: String(r.source_object_ref),
        });
      })),
      conversations: Object.freeze(conversations),
      adTouchpoints: adsAndEvents.adTouchpoints,
      interactionEvents: adsAndEvents.interactionEvents,
    });
  }

  async addNote(actor: AuthContext, customerId: string, body: string): Promise<CustomerNoteView> {
    const id = randomUUID();
    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO crm_customer_note (id, workspace_id, customer_id, body, author_user_id)
       VALUES ($1::uuid, $2, $3::uuid, $4, $5)
       RETURNING id::text, customer_id::text, body, author_user_id, created_at`,
      [id, actor.workspaceId, customerId, body, actor.userId],
    );
    const r = res.rows[0]!;
    return Object.freeze({
      id: String(r.id),
      customerId: String(r.customer_id),
      body: String(r.body),
      authorUserId: String(r.author_user_id),
      createdAt: new Date(String(r.created_at)).toISOString(),
    });
  }

  async upsertTag(actor: AuthContext, customerId: string, tagKey: string, tagLabel: string): Promise<CustomerTagView> {
    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO crm_customer_tag (workspace_id, customer_id, tag_key, tag_label, created_by)
       VALUES ($1, $2::uuid, $3, $4, $5)
       ON CONFLICT (workspace_id, customer_id, tag_key) DO UPDATE SET tag_label = EXCLUDED.tag_label
       RETURNING customer_id::text, tag_key, tag_label, created_by, created_at`,
      [actor.workspaceId, customerId, tagKey, tagLabel, actor.userId],
    );
    const r = res.rows[0]!;
    return Object.freeze({
      customerId: String(r.customer_id),
      tagKey: String(r.tag_key),
      tagLabel: String(r.tag_label),
      createdBy: String(r.created_by),
      createdAt: new Date(String(r.created_at)).toISOString(),
    });
  }

  async removeTag(actor: AuthContext, customerId: string, tagKey: string): Promise<boolean> {
    const res = await this.db.query(
      `DELETE FROM crm_customer_tag WHERE workspace_id = $1 AND customer_id = $2::uuid AND tag_key = $3`,
      [actor.workspaceId, customerId, tagKey],
    );
    return (res.rowCount ?? 0) > 0;
  }
}
