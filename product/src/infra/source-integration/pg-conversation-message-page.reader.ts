import type { AuthContext } from '../../ports/auth';
import type {
  ConversationMessagePageReaderPort,
  ConversationMessagePageResult,
  PaginatedConversationMessageItem,
} from '../../ports/wave-b-product-read';
import { sanitizePancakeHtmlContent } from '../../ports/pancake-content-sanitizer';
import { resolveEffectiveMessageAttachments, resolveMessageTimeFields } from './pg-source-integration.helpers';
import { PostgresService } from '../postgres/postgres.service';

/**
 * W06-02 Cursor-paginated conversation message history reader (>100 messages).
 * Applies identical workspace + lead/leadless I-09 RBAC predicates as `PgSourceIntegrationStore`.
 */
export class PgConversationMessagePageReader implements ConversationMessagePageReaderPort {
  constructor(private readonly db: PostgresService) {}

  async listMessages(
    actor: AuthContext,
    input: {
      readonly conversationId: string;
      readonly connectionId?: string;
      readonly pageId?: string;
      readonly beforeTime?: string;
      readonly search?: string;
      readonly limit?: number;
    },
  ): Promise<ConversationMessagePageResult> {
    const limit = Math.min(Math.max(1, Math.trunc(input.limit ?? 50)), 100);
    const effectiveTimeSql = `COALESCE(CASE WHEN r.observation->>'occurredAt' ~ '^\\d{4}-\\d{2}-\\d{2}T' THEN (r.observation->>'occurredAt')::timestamptz END, r.created_at)`;
    const staffLeadless = `($2 = 'sales' AND r.quarantine_reason IS NULL AND r.lead_id IS NULL AND r.envelope_id IS NOT NULL AND COALESCE(sl.action,'') <> 'link' AND e.raw_payload #>> '{original,assigneeUserId}' = $3)`;
    const args: unknown[] = [actor.workspaceId, actor.role, actor.userId, input.conversationId];
    const where: string[] = [
      'r.workspace_id = $1',
      'r.conversation_id = $4',
      "c.status = 'active'",
      `($2 IN ('admin','manager') OR ${staffLeadless} OR ((l.owner_user_id=$3 OR EXISTS (SELECT 1 FROM pilot_work_item aw WHERE aw.workspace_id=r.workspace_id AND aw.lead_id=l.id AND aw.actor=$3 AND aw.status IN ('proposed','accepted','open','awaiting-external'))) AND (COALESCE(sl.action,'') <> 'link' OR origin_l.owner_user_id=$3 OR EXISTS (SELECT 1 FROM pilot_work_item ow WHERE ow.workspace_id=r.workspace_id AND ow.lead_id=origin_l.id AND ow.actor=$3 AND ow.status IN ('proposed','accepted','open','awaiting-external')))))`,
    ];
    if (input.connectionId) {
      args.push(input.connectionId);
      where.push(`r.connection_id = $${args.length}::uuid`);
    }
    if (input.pageId) {
      args.push(input.pageId);
      where.push(`r.page_id = $${args.length}`);
    }
    if (input.beforeTime) {
      args.push(input.beforeTime);
      where.push(`${effectiveTimeSql} < $${args.length}::timestamptz`);
    }
    if (input.search?.trim()) {
      args.push(input.search.trim());
      where.push(`strpos(lower(COALESCE(e.raw_payload->>'utterance','')), lower($${args.length}::text)) > 0`);
    }
    args.push(limit + 1);
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT r.receipt_id, r.message_id, r.conversation_id, r.page_id, r.created_at,
              ${effectiveTimeSql} AS effective_time,
              (r.observation->>'occurredAt' ~ '^\\d{4}-\\d{2}-\\d{2}T') AS has_occurred_at,
              e.raw_payload->'original' AS raw_original,
              COALESCE(e.raw_payload->>'utterance', NULL) AS utterance,
              COALESCE(e.raw_payload->>'speaker', 'unknown') AS speaker
         FROM source_receipt r
         JOIN source_connection c ON c.workspace_id = r.workspace_id AND c.id = r.connection_id
         LEFT JOIN commercial_envelope e ON e.id = r.envelope_id AND e.workspace_id = r.workspace_id
         LEFT JOIN LATERAL (
           SELECT effective_lead_id, action FROM source_episode_link sl0
            WHERE sl0.workspace_id = r.workspace_id AND sl0.connection_id = r.connection_id AND sl0.receipt_id = r.receipt_id
            ORDER BY sl0.version DESC LIMIT 1
         ) sl ON TRUE
         LEFT JOIN lead l ON l.workspace_id = r.workspace_id AND l.id = CASE WHEN sl.action='link' THEN sl.effective_lead_id ELSE r.lead_id END
         LEFT JOIN lead origin_l ON origin_l.workspace_id = r.workspace_id AND origin_l.id = r.lead_id
        WHERE ${where.join(' AND ')}
        ORDER BY ${effectiveTimeSql} DESC, r.created_at DESC, r.id DESC
        LIMIT $${args.length}`,
      args,
    );

    const hasMoreOlder = rows.rows.length > limit;
    const pageRows = rows.rows.slice(0, limit).reverse();
    const items: PaginatedConversationMessageItem[] = [];
    for (const row of pageRows) {
      const orig = row.raw_original && typeof row.raw_original === 'object' && !Array.isArray(row.raw_original)
        ? (row.raw_original as Record<string, unknown>)
        : null;
      if (orig?.zeroMessageConversation === true) continue;
      const sanitized = typeof row.utterance === 'string' ? sanitizePancakeHtmlContent(row.utterance) : null;
      const time = resolveMessageTimeFields(row, orig);
      const effectiveAttachments = resolveEffectiveMessageAttachments(orig);
      items.push(Object.freeze({
        receiptId: String(row.receipt_id),
        messageId: typeof row.message_id === 'string' ? row.message_id : null,
        conversationId: String(row.conversation_id),
        pageId: typeof row.page_id === 'string' ? row.page_id : null,
        observedAt: time.effectiveIso,
        occurredAt: time.occurredAt,
        ingestedAt: time.ingestedIso,
        timeSource: time.timeSource,
        utterance: sanitized ? sanitized.text : null,
        speaker: String(row.speaker ?? 'unknown'),
        ...(typeof orig?.senderId === 'string' ? { senderId: orig.senderId } : {}),
        ...(typeof orig?.senderName === 'string' ? { senderName: orig.senderName } : {}),
        ...(typeof orig?.adminId === 'string' ? { adminId: orig.adminId } : {}),
        ...(typeof orig?.adminName === 'string' ? { adminName: orig.adminName } : {}),
        ...(orig?.isAutomated === true ? { isAutomated: true } : {}),
        ...(orig?.aiGenerated === true ? { aiGenerated: true } : {}),
        ...(orig?.isRemoved === true ? { isRemoved: true, removedBy: typeof orig.removedBy === 'string' ? orig.removedBy : null } : {}),
        ...(typeof orig?.replyToMessageId === 'string' ? { replyToMessageId: orig.replyToMessageId } : {}),
        ...(typeof orig?.contentType === 'string' ? { contentType: orig.contentType } : {}),
        ...(effectiveAttachments && effectiveAttachments.length > 0 ? { attachments: effectiveAttachments as unknown as Record<string, unknown>[] } : {}),
        ...(sanitized?.hadHtml || orig?.hadHtml ? { hadHtml: true } : {}),
      }));
    }
    return Object.freeze({
      conversationId: input.conversationId,
      items: Object.freeze(items),
      hasMoreOlder,
      nextBeforeTime: hasMoreOlder && items.length > 0 ? items[0]!.observedAt : null,
      totalLoaded: items.length,
    });
  }
}
