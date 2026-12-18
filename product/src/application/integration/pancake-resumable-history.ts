import {
  extractPancakeAttachments,
  extractPancakeConversationMetadata,
  sanitizePancakeHtmlContent,
  type PancakeConversationReferral,
  type PancakeMessageAttachment,
} from '../../ports/pancake-content-sanitizer';
import {
  buildProtectedEvidencePayload,
  derivePancakeMessageRevision,
  extractSafeId,
  extractSpeakerWithAuthority,
  normalizeTimestamp,
  type PancakeFieldAuthority,
  type PancakeFieldLossAccounting,
} from './pancake-token-normalize';

export interface PancakeHistoricalBatchCursor {
  readonly conversationOffset: number;
  readonly activeConversationId: string | null;
  readonly activeMessageOffset: number;
  readonly batchesCompleted: number;
  readonly lastConversationId?: string | null;
}

export type PancakeFieldCoverageStatus =
  | 'present'
  | 'source_omitted'
  | 'normalization_loss'
  | 'media_unavailable'
  | 'unauthorized_scope';

export interface PancakeRichMessageRecord {
  readonly messageId: string;
  readonly conversationId: string;
  readonly pageId: string;
  readonly senderId: string | null;
  readonly senderName: string | null;
  readonly speaker: 'customer' | 'staff' | 'unknown';
  readonly occurredAt: string | null;
  readonly text: string;
  readonly replyToMessageId: string | null;
  readonly quotedText: string | null;
  readonly attachments: readonly PancakeMessageAttachment[];
  readonly lifecycle: 'active' | 'deleted';
  readonly revision?: string | null;
  readonly isRemoved?: boolean;
  readonly removedBy?: string | null;
  readonly excludeFromAiRetrieval?: boolean;
  readonly fieldAuthority?: PancakeFieldAuthority;
  readonly protectedEvidencePayload?: Readonly<Record<string, unknown>>;
  readonly fieldLossAccounting?: PancakeFieldLossAccounting;
}

export interface PancakeRichConversationRecord {
  readonly conversationId: string;
  readonly pageId: string;
  readonly pageAvatarUrl: string | null;
  readonly customerId: string | null;
  readonly customerName: string | null;
  readonly customerAvatarUrl: string | null;
  readonly channel: string | null;
  readonly tags: readonly string[];
  readonly assigneeStaffId: string | null;
  readonly assigneeStaffName: string | null;
  readonly referral: PancakeConversationReferral | null;
  readonly lifecycleStatus: 'open' | 'resolved' | 'archived' | 'unknown';
  readonly messages: readonly PancakeRichMessageRecord[];
  readonly historyCompleteForConversation: boolean;
}

export interface PancakeBatchAcquisitionOutcome {
  readonly conversations: readonly PancakeRichConversationRecord[];
  readonly totalMessagesAcquiredInBatch: number;
  readonly nextCursor: PancakeHistoricalBatchCursor | null;
  readonly reachedBatchMessageLimit: boolean;
  /** Never claims complete history from a bounded sample! */
  readonly historyCompleteness: 'PARTIAL_BATCH_RESUMABLE' | 'EXHAUSTED_RETURNED_PAGES_DENOMINATOR_UNKNOWN';
  readonly fieldCoverage: Readonly<Record<string, PancakeFieldCoverageStatus>>;
}

export interface PancakeHistoricalPageSource {
  readonly fetchConversationDirectory: (offset: number, limit: number, lastConversationId?: string | null) => Promise<readonly Record<string, unknown>[]>;
  readonly fetchConversationMessages: (conversationId: string, offset: number, limit: number) => Promise<{
    readonly messages: readonly Record<string, unknown>[];
    readonly hasMore: boolean;
  }>;
  readonly fetchCustomerProfile?: (customerId: string) => Promise<Record<string, unknown> | null>;
}

const isRec = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max = 256): string | null =>
  typeof v === 'string' && v.trim() ? v.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max) : typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : null;

/**
 * §6 Resumable Multi-Batch Pancake Historical Acquisition Runner.
 * Advances beyond any single 100-message per-job cap by checkpointing `(conversationOffset, activeConversationId, activeMessageOffset)`
 * across multiple bounded jobs while preserving customer profiles, avatars, reply-to quotes, all media kinds,
 * tags, staff assignment, referral, lifecycle, and explicit field-by-field coverage classification.
 */
export async function runPancakeResumableHistoryBatch(input: {
  readonly pageId: string;
  readonly pageAvatarUrl?: string | null;
  readonly source: PancakeHistoricalPageSource;
  readonly cursor: PancakeHistoricalBatchCursor | null;
  readonly maxMessagesPerBatch: number;
  readonly conversationBatchSize?: number;
  readonly mediaRetrievalAuthorized?: boolean;
}): Promise<PancakeBatchAcquisitionOutcome> {
  const startCursor: PancakeHistoricalBatchCursor = input.cursor ?? {
    conversationOffset: 0,
    activeConversationId: null,
    activeMessageOffset: 0,
    batchesCompleted: 0,
    lastConversationId: null,
  };
  const convLimit = Math.max(1, input.conversationBatchSize ?? 20);
  const directory = await input.source.fetchConversationDirectory(
    startCursor.conversationOffset,
    convLimit,
    startCursor.lastConversationId ?? null,
  );

  const conversations: PancakeRichConversationRecord[] = [];
  let budgetLeft = Math.max(1, input.maxMessagesPerBatch);
  let totalAcquired = 0;
  let nextCursor: PancakeHistoricalBatchCursor | null = null;
  let reachedBatchLimit = false;

  const seenFields = {
    customerProfile: false,
    customerAvatar: false,
    pageAvatar: Boolean(input.pageAvatarUrl),
    senderIdentity: false,
    replyTo: false,
    attachmentsPresent: false,
    attachmentsUnavailable: false,
    tags: false,
    staffAssignee: false,
    referral: false,
    occurredAt: false,
  };

  let convIndex = 0;
  if (startCursor.activeConversationId) {
    const foundIdx = directory.findIndex((c) => str(c.id ?? c.conversation_id) === startCursor.activeConversationId);
    convIndex = foundIdx >= 0 ? foundIdx : 0;
  }

  for (; convIndex < directory.length && budgetLeft > 0; convIndex += 1) {
    const rawConv = directory[convIndex]!;
    const convId = str(rawConv.id ?? rawConv.conversation_id);
    if (!convId) continue;

    const meta = extractPancakeConversationMetadata(rawConv);
    const firstCust = Array.isArray(rawConv.customers) && isRec(rawConv.customers[0]) ? rawConv.customers[0] : null;
    const customerId = str(firstCust?.id ?? rawConv.customer_id);
    let profile: Record<string, unknown> | null = null;
    if (customerId && input.source.fetchCustomerProfile) {
      profile = await input.source.fetchCustomerProfile(customerId);
    }
    const customerName = str(profile?.name ?? firstCust?.name ?? rawConv.customer_name);
    const customerAvatarUrl = str(profile?.avatar ?? profile?.avatar_url, 1024) ?? meta.customerAvatarUrl;
    if (profile || firstCust) seenFields.customerProfile = true;
    if (customerAvatarUrl) seenFields.customerAvatar = true;
    if (meta.tags.length > 0) seenFields.tags = true;
    if (meta.referral) seenFields.referral = true;

    const assignee = Array.isArray(rawConv.assignee_ids) && rawConv.assignee_ids.length > 0
      ? { id: str(rawConv.assignee_ids[0]), name: str(isRec(rawConv.assignee) ? rawConv.assignee.name : rawConv.assignee_name) }
      : isRec(rawConv.assignee)
        ? { id: str(rawConv.assignee.id), name: str(rawConv.assignee.name) }
        : { id: null, name: null };
    if (assignee.id || assignee.name) seenFields.staffAssignee = true;

    const rawLifecycle = str(rawConv.status ?? rawConv.lifecycle)?.toLowerCase();
    const lifecycleStatus: PancakeRichConversationRecord['lifecycleStatus'] =
      rawLifecycle === 'open' || rawLifecycle === 'resolved' || rawLifecycle === 'archived' ? rawLifecycle : 'unknown';

    let msgOffset = convId === startCursor.activeConversationId ? startCursor.activeMessageOffset : 0;
    const collectedMsgs: PancakeRichMessageRecord[] = [];
    let convDone = false;

    while (budgetLeft > 0) {
      const page = await input.source.fetchConversationMessages(convId, msgOffset, budgetLeft);
      if (page.messages.length === 0) {
        convDone = true;
        break;
      }
      let consumedInPage = 0;
      for (const rawMsg of page.messages) {
        consumedInPage += 1;
        const msgId = str(rawMsg.id ?? rawMsg.message_id);
        if (!msgId) continue;
        const from = isRec(rawMsg.from) ? rawMsg.from : null;
        const senderId = str(from?.id ?? rawMsg.sender_id);
        const senderName = str(from?.name ?? rawMsg.sender_name);
        if (senderId || senderName) seenFields.senderIdentity = true;
        const speakerRes = extractSpeakerWithAuthority(rawMsg, input.pageId);
        const occurredAt = normalizeTimestamp(rawMsg.inserted_at ?? rawMsg.updated_at);
        const occurredAtAuthority: PancakeFieldAuthority['occurredAt'] = normalizeTimestamp(rawMsg.inserted_at)
          ? 'message_inserted_at'
          : normalizeTimestamp(rawMsg.updated_at)
            ? 'message_updated_at'
            : 'unknown_omitted';
        if (occurredAt) seenFields.occurredAt = true;
        const isRemoved = rawMsg.is_removed === true || rawMsg.is_deleted === true;
        const removedBy = isRemoved ? extractSafeId(rawMsg.removed_by) : null;
        const revision = derivePancakeMessageRevision(rawMsg, isRemoved);
        const rawText = rawMsg.message ?? rawMsg.original_message;
        const preTruncated = typeof rawText === 'string' && rawText.length > 4096 ? ['message'] : [];
        const sanitized = sanitizePancakeHtmlContent(rawText);
        const evidence = buildProtectedEvidencePayload(rawMsg, preTruncated);
        const attachments = extractPancakeAttachments(rawMsg);
        if (attachments.length > 0) {
          seenFields.attachmentsPresent = true;
          if (attachments.some((a) => a.assetState === 'expired' || a.assetState === 'unavailable')) {
            seenFields.attachmentsUnavailable = true;
          }
        }
        const replied = isRec(rawMsg.replied_message) ? rawMsg.replied_message : null;
        const replyToMessageId = str(rawMsg.parent_id ?? rawMsg.reply_to ?? replied?.id);
        const quotedText = replied ? sanitizePancakeHtmlContent(replied.message ?? replied.original_message).text || null : null;
        if (replyToMessageId || quotedText) seenFields.replyTo = true;

        collectedMsgs.push({
          messageId: msgId,
          conversationId: convId,
          pageId: input.pageId,
          senderId,
          senderName,
          speaker: speakerRes.speaker,
          occurredAt,
          text: isRemoved ? '' : sanitized.text,
          replyToMessageId,
          quotedText,
          attachments,
          lifecycle: isRemoved ? 'deleted' : 'active',
          revision,
          isRemoved,
          removedBy,
          excludeFromAiRetrieval: isRemoved,
          fieldAuthority: Object.freeze({ occurredAt: occurredAtAuthority, speaker: speakerRes.authority }),
          protectedEvidencePayload: evidence.payload,
          fieldLossAccounting: evidence.fieldLossAccounting,
        });
        totalAcquired += 1;
        budgetLeft -= 1;
        msgOffset += 1;
        if (budgetLeft <= 0) break;
      }
      const exhaustedPage = consumedInPage >= page.messages.length;
      if (!page.hasMore && exhaustedPage) {
        convDone = true;
        break;
      }
      if (budgetLeft <= 0) {
        reachedBatchLimit = true;
        nextCursor = {
          conversationOffset: startCursor.conversationOffset,
          activeConversationId: convId,
          activeMessageOffset: msgOffset,
          batchesCompleted: startCursor.batchesCompleted + 1,
        };
        break;
      }
    }

    conversations.push({
      conversationId: convId,
      pageId: input.pageId,
      pageAvatarUrl: input.pageAvatarUrl ?? null,
      customerId,
      customerName,
      customerAvatarUrl,
      channel: meta.channel,
      tags: meta.tags,
      assigneeStaffId: assignee.id,
      assigneeStaffName: assignee.name,
      referral: meta.referral,
      lifecycleStatus,
      messages: collectedMsgs,
      historyCompleteForConversation: convDone,
    });

    if (budgetLeft <= 0 && convDone && convIndex + 1 < directory.length) {
      reachedBatchLimit = true;
      nextCursor = {
        conversationOffset: startCursor.conversationOffset + convIndex + 1,
        activeConversationId: null,
        activeMessageOffset: 0,
        batchesCompleted: startCursor.batchesCompleted + 1,
      };
    }
  }

  if (!nextCursor && directory.length === convLimit) {
    const tailConv = directory.at(-1);
    const tailConvId = tailConv ? str(tailConv.id ?? tailConv.conversation_id) : null;
    nextCursor = {
      conversationOffset: startCursor.conversationOffset + directory.length,
      activeConversationId: null,
      activeMessageOffset: 0,
      batchesCompleted: startCursor.batchesCompleted + 1,
      lastConversationId: tailConvId,
    };
  }

  const fieldCoverage: Record<string, PancakeFieldCoverageStatus> = {
    customerProfile: seenFields.customerProfile ? 'present' : 'source_omitted',
    customerAvatar: seenFields.customerAvatar ? 'present' : 'source_omitted',
    pageAvatar: seenFields.pageAvatar ? 'present' : 'source_omitted',
    senderIdentity: seenFields.senderIdentity ? 'present' : 'source_omitted',
    replyToAndQuotes: seenFields.replyTo ? 'present' : 'source_omitted',
    mediaAttachments:
      input.mediaRetrievalAuthorized === false
        ? 'unauthorized_scope'
        : seenFields.attachmentsUnavailable
          ? 'media_unavailable'
          : seenFields.attachmentsPresent
            ? 'present'
            : 'source_omitted',
    tags: seenFields.tags ? 'present' : 'source_omitted',
    staffAssignee: seenFields.staffAssignee ? 'present' : 'source_omitted',
    referralEvidence: seenFields.referral ? 'present' : 'source_omitted',
    sourceEventChronology: seenFields.occurredAt ? 'present' : 'source_omitted',
  };

  return Object.freeze({
    conversations: Object.freeze(conversations),
    totalMessagesAcquiredInBatch: totalAcquired,
    nextCursor,
    reachedBatchMessageLimit: reachedBatchLimit,
    historyCompleteness: nextCursor ? 'PARTIAL_BATCH_RESUMABLE' : 'EXHAUSTED_RETURNED_PAGES_DENOMINATOR_UNKNOWN',
    fieldCoverage: Object.freeze(fieldCoverage),
  });
}
