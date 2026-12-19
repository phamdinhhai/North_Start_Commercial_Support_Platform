import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type {
  CustomerNoteView,
  CustomerTagView,
  CustomerTimelineStorePort,
  CustomerTimelineView,
} from '../../ports/wave-b-product-read';
import { PostgresService } from '../postgres/postgres.service';

/**
 * W06-03 Durable Customer 360 timeline, notes, tags & authorized media assets store (migration 091).
 */
export class PgCustomerTimelineStore implements CustomerTimelineStorePort {
  constructor(private readonly db: PostgresService) {}

  async getTimeline(actor: AuthContext, customerId: string): Promise<CustomerTimelineView> {
    const [notesRes, tagsRes, leadsRes] = await Promise.all([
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
      this.db.query<{ lead_id: string }>(
        `SELECT lead_id::text AS lead_id FROM crm_customer_lead_link WHERE workspace_id = $1 AND customer_id = $2::uuid`,
        [actor.workspaceId, customerId],
      ),
    ]);

    const leadIds = leadsRes.rows.map((r) => r.lead_id);
    const effectiveTimeSql = `COALESCE(CASE WHEN r.observation->>'occurredAt' ~ '^\\d{4}-\\d{2}-\\d{2}T' THEN (r.observation->>'occurredAt')::timestamptz END, r.created_at)`;
    const convRes = leadIds.length > 0
      ? await this.db.query<Record<string, unknown>>(
          `SELECT r.conversation_id, r.page_id, max(${effectiveTimeSql}) AS last_activity_at,
                  count(*) FILTER (WHERE COALESCE(r.message_id, '') NOT LIKE 'conv-meta:%')::int AS message_count
             FROM source_receipt r
            WHERE r.workspace_id = $1 AND r.lead_id = ANY($2::uuid[]) AND r.conversation_id IS NOT NULL
            GROUP BY r.conversation_id, r.page_id
            ORDER BY last_activity_at DESC LIMIT 50`,
          [actor.workspaceId, leadIds],
        )
      : { rows: [] as Record<string, unknown>[] };

    const conversationIds = convRes.rows.map((r) => String(r.conversation_id)).filter(Boolean);
    const refPatterns = [
      customerId,
      ...conversationIds,
    ].map((ref) => `%${ref.replace(/[%_\\]/g, '\\$&')}%`);

    const mediaRes = await this.db.query<Record<string, unknown>>(
      `SELECT asset_id, domain, mime_type, state, source_object_ref
         FROM media_asset_record
        WHERE workspace_id = $1
          AND state <> 'revoked'
          AND (
            ($2::text[] <> '{}'::text[] AND owner_lead_id = ANY($2::text[]))
            OR source_object_ref ILIKE ANY($3::text[])
          )
        ORDER BY updated_at DESC LIMIT 50`,
      [actor.workspaceId, leadIds, refPatterns],
    );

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
      mediaAssets: Object.freeze(mediaRes.rows.map((r) => Object.freeze({
        assetId: String(r.asset_id),
        domain: String(r.domain),
        mimeType: typeof r.mime_type === 'string' ? r.mime_type : null,
        state: String(r.state),
        streamUrl: `/v1/media/${encodeURIComponent(String(r.asset_id))}/stream`,
        sourceObjectRef: String(r.source_object_ref),
      }))),
      conversations: Object.freeze(convRes.rows.map((r) => Object.freeze({
        conversationId: String(r.conversation_id),
        pageId: typeof r.page_id === 'string' ? r.page_id : null,
        lastActivityAt: new Date(String(r.last_activity_at)).toISOString(),
        messageCount: Number(r.message_count ?? 0),
      }))),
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
