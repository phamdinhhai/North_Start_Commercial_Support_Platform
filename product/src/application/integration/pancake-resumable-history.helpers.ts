import {
  extractPancakeAttachments,
  sanitizePancakeHtmlContent,
  type PancakeConversationReferral,
  type PancakeMessageAttachment,
  type PancakeTagDetail,
} from '../../ports/pancake-content-sanitizer';
import {
  buildProtectedEvidencePayload,
  derivePancakeMessageRevision,
  extractSafeId,
  extractSpeakerWithAuthority,
  normalizeTimestamp,
  type PancakeConversationSummaryMetadata,
  type PancakeFieldAuthority,
  type PancakeFieldLossAccounting,
} from './pancake-token-normalize';
import { extractPancakeMessageActor } from './pancake-token-normalize.helpers';

export const PANCAKE_V2_CONVERSATIONS_FIXED_PAGE_SIZE = 60;
export const PANCAKE_V1_MESSAGES_FIXED_PAGE_SIZE = 30;
export const PANCAKE_DEFAULT_MAX_CALLS_PER_SEC_PER_PAGE = 5;
export const PANCAKE_CONSERVATIVE_MAX_CALLS_PER_SEC_PER_PAGE = 4;

export type PancakeCurrentCountMode =
  | 'offset_from_newest'
  | 'backward_index_from_total'
  | 'uncalibrated_single_page';

export interface PancakeHistoricalBatchCursor {
  readonly conversationOffset: number;
  readonly activeConversationId: string | null;
  readonly activeMessageOffset: number;
  readonly batchesCompleted: number;
  readonly lastConversationId?: string | null;
  readonly directoryExhausted?: boolean;
  /** §1 Separated from scanned count: exact next `current_count` query value (null = omit on first page). */
  readonly activeHistoryIndexCursor?: number | null;
  readonly activeMessageScannedCount?: number;
  readonly activeMessageCurrentCount?: number;
  readonly activeMessageAnchorIds?: readonly string[];
  readonly activeExpectedMessageCount?: number | null;
  readonly currentCountMode?: PancakeCurrentCountMode;
  readonly consumedSourceRecords?: number;
  readonly acceptedMessages?: number;
  readonly quarantinedRecords?: number;
  readonly cumulativeConversations?: number;
  readonly cumulativeMessages?: number;
  readonly outOfWindowDiscardedCount?: number;
  readonly stoppedByChronologyCutoff?: boolean;
  readonly unresolvedGapReason?: string | null;
}

export type PancakeFieldCoverageStatus =
  | 'present'
  | 'source_omitted'
  | 'normalization_loss'
  | 'media_unavailable'
  | 'unauthorized_scope';

export interface PancakeHistoryQuarantineEvent {
  readonly scope: 'conversation' | 'message' | 'response';
  readonly reason:
    | 'INVALID_CONVERSATION_ID'
    | 'CONVERSATION_PAGE_MISMATCH'
    | 'RESPONSE_SCOPE_MISMATCH'
    | 'INVALID_MESSAGE_ID'
    | 'MESSAGE_SCOPE_MISMATCH'
    | 'UNVERIFIED_CHRONOLOGY_IN_WINDOWED_GRANT';
  readonly conversationId: string | null;
  readonly detail: string;
}

export interface PancakeRichMessageRecord {
  readonly messageId: string;
  readonly conversationId: string;
  readonly pageId: string;
  readonly senderId: string | null;
  readonly senderName: string | null;
  readonly adminId?: string | null;
  readonly adminName?: string | null;
  readonly isAutomated?: boolean;
  readonly aiGenerated?: boolean;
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
  readonly threadType?: string | null;
  readonly pagePlatform?: string | null;
  readonly tags: readonly string[];
  readonly tagsDetailed?: readonly PancakeTagDetail[];
  readonly conversationSummary?: PancakeConversationSummaryMetadata | null;
  readonly assigneeStaffId: string | null;
  readonly assigneeStaffName: string | null;
  readonly referral: PancakeConversationReferral | null;
  readonly lifecycleStatus: 'open' | 'resolved' | 'archived' | 'unknown';
  readonly messages: readonly PancakeRichMessageRecord[];
  readonly historyCompleteForConversation: boolean;
  /** §1 Max verified source event timestamp across conversation/messages (never oldest msg or ingest time). */
  readonly latestActivityAt?: string | null;
  readonly expectedMessageCount?: number | null;
  readonly stoppedByChronologyCutoff?: boolean;
  readonly stoppedByRepeatedPage?: boolean;
  readonly unresolvedGapReason?: string | null;
  readonly overlapDedupCount?: number;
  readonly rawConversation?: Readonly<Record<string, unknown>>;
  readonly rawMessagesResponse?: Readonly<Record<string, unknown>> | null;
}

export type PancakeHistoryCompleteness =
  | 'PARTIAL_BATCH_RESUMABLE'
  | 'PARTIAL_BUDGET_BOUNDED'
  | 'PARTIAL_GAP_UNRESOLVED'
  | 'PARTIAL_UNCALIBRATED'
  | 'EXHAUSTED_RETURNED_PAGES_DENOMINATOR_UNKNOWN';

export interface PancakeBatchAcquisitionOutcome {
  readonly conversations: readonly PancakeRichConversationRecord[];
  readonly totalMessagesAcquiredInBatch: number;
  readonly nextCursor: PancakeHistoricalBatchCursor | null;
  readonly reachedBatchMessageLimit: boolean;
  readonly reachedCumulativeBudgetLimit?: boolean;
  readonly historyCompleteness: PancakeHistoryCompleteness;
  readonly unresolvedGapReason?: string | null;
  readonly fieldCoverage: Readonly<Record<string, PancakeFieldCoverageStatus>>;
  readonly consumedSourceRecords: number;
  readonly acceptedMessages: number;
  readonly quarantinedRecords: number;
  readonly cumulativeConversations: number;
  readonly cumulativeMessages: number;
  readonly outOfWindowDiscardedCount: number;
  readonly stoppedByChronologyCutoff: boolean;
  readonly dateTimeAuthority: 'message_inserted_at' | 'message_updated_at' | 'mixed_verified' | 'unknown_omitted';
  readonly quarantineEvents: readonly PancakeHistoryQuarantineEvent[];
}

export interface PancakeDirectoryQueryOptions {
  readonly sinceSec?: number;
  readonly untilSec?: number;
  readonly orderBy?: 'inserted_at' | 'updated_at';
  readonly fields?: string;
}

export interface PancakeMessagesPageResult {
  readonly messages: readonly Record<string, unknown>[];
  readonly hasMore: boolean;
  readonly pageId?: string | null;
  readonly conversationId?: string | null;
  readonly messageCount?: number | null;
  readonly rawResponse?: Record<string, unknown>;
}

export interface PancakeHistoricalPageSource {
  readonly paginationMode?: 'offset' | 'pancake_native_v1';
  readonly fetchConversationDirectory: (
    offset: number,
    limit: number,
    lastConversationId?: string | null,
    query?: PancakeDirectoryQueryOptions,
  ) => Promise<readonly Record<string, unknown>[]>;
  readonly fetchConversationMessages: (
    conversationId: string,
    offsetOrCurrentCount: number,
    limit: number,
  ) => Promise<PancakeMessagesPageResult>;
  readonly fetchCustomerProfile?: (customerId: string) => Promise<Record<string, unknown> | null>;
}

export class PancakePageRateLimiter {
  private readonly timestampsByPage = new Map<string, number[]>();
  constructor(
    private readonly maxCallsPerSec = PANCAKE_DEFAULT_MAX_CALLS_PER_SEC_PER_PAGE,
    private readonly nowMs: () => number = () => Date.now(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async acquire(pageId: string): Promise<void> {
    const cap = Math.max(1, Math.min(PANCAKE_DEFAULT_MAX_CALLS_PER_SEC_PER_PAGE, Math.trunc(this.maxCallsPerSec)));
    while (true) {
      const now = this.nowMs();
      const windowStart = now - 1000;
      const recent = (this.timestampsByPage.get(pageId) ?? []).filter((t) => t > windowStart);
      if (recent.length < cap) {
        recent.push(now);
        this.timestampsByPage.set(pageId, recent);
        return;
      }
      const waitMs = Math.max(1, recent[0]! + 1000 - now);
      await this.sleep(waitMs);
    }
  }
}

export const isRec = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
export const str = (v: unknown, max = 256): string | null =>
  typeof v === 'string' && v.trim()
    ? (/[\x00-\x1f\x7f]/.test(v) ? null : v.trim().slice(0, max))
    : typeof v === 'number' && Number.isSafeInteger(v)
      ? String(v)
      : null;

export function parseWindowBoundMs(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? Math.trunc(v) : Math.trunc(v * 1000);
  if (typeof v === 'string' && v.trim()) {
    const norm = normalizeTimestamp(v) ?? v.trim();
    const parsed = Date.parse(norm);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isRateLimitError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; status?: unknown; statusCode?: unknown; message?: unknown };
  return e.code === 'PROVIDER_RATE_LIMITED' || e.status === 429 || e.statusCode === 429 || String(e.message ?? '').includes('429');
}

export async function callWithRateAndRetry<T>(
  pageId: string,
  fn: () => Promise<T>,
  opts: {
    readonly limiter?: PancakePageRateLimiter;
    readonly maxRetries429: number;
    readonly retryBaseDelayMs: number;
    readonly sleep: (ms: number) => Promise<void>;
  },
): Promise<T> {
  let attempt = 0;
  while (true) {
    if (opts.limiter) await opts.limiter.acquire(pageId);
    try {
      return await fn();
    } catch (error) {
      if (isRateLimitError(error) && attempt < opts.maxRetries429) {
        attempt += 1;
        await opts.sleep(opts.retryBaseDelayMs * attempt);
        continue;
      }
      throw error;
    }
  }
}

export function pageSignature(messages: readonly Record<string, unknown>[]): string {
  return messages.map((m, i) => str(m.id ?? m.message_id) ?? `invalid:${i}`).join('|');
}

export function computeNextNativeHistoryIndex(input: {
  readonly mode: PancakeCurrentCountMode;
  readonly currentHistoryIndex: number | null;
  readonly scannedCount: number;
  readonly pageLength: number;
  readonly pageHasMore: boolean;
  readonly expectedMessageCount: number | null;
  readonly convId: string;
}): {
  readonly nextIndex: number | null;
  readonly done: boolean;
  readonly uncalibrated: boolean;
  readonly gapReason: string | null;
} {
  if (input.mode === 'backward_index_from_total') {
    const baseIdx = input.currentHistoryIndex ?? input.expectedMessageCount;
    if (baseIdx === null) {
      if (input.pageLength >= PANCAKE_V1_MESSAGES_FIXED_PAGE_SIZE || input.pageHasMore) {
        return { nextIndex: null, done: false, uncalibrated: true, gapReason: `UNCALIBRATED_MISSING_MESSAGE_COUNT:${input.convId}` };
      }
      return { nextIndex: null, done: true, uncalibrated: false, gapReason: null };
    }
    const nextIdx = baseIdx - input.pageLength;
    if (nextIdx <= 0) return { nextIndex: 0, done: true, uncalibrated: false, gapReason: null };
    return { nextIndex: nextIdx, done: false, uncalibrated: false, gapReason: null };
  }
  if (input.mode === 'uncalibrated_single_page') {
    if (input.pageLength >= PANCAKE_V1_MESSAGES_FIXED_PAGE_SIZE || input.pageHasMore) {
      return { nextIndex: null, done: false, uncalibrated: true, gapReason: `CURRENT_COUNT_CALIBRATION_REQUIRED:${input.convId}` };
    }
    return { nextIndex: null, done: true, uncalibrated: false, gapReason: null };
  }
  return { nextIndex: input.scannedCount, done: false, uncalibrated: false, gapReason: null };
}

export function extractConversationAssigneeAndLifecycle(rawConv: Record<string, unknown>): {
  readonly assigneeId: string | null;
  readonly assigneeName: string | null;
  readonly lifecycleStatus: PancakeRichConversationRecord['lifecycleStatus'];
} {
  const currentAssign = Array.isArray(rawConv.current_assign_users) && isRec(rawConv.current_assign_users[0]) ? rawConv.current_assign_users[0] : null;
  const assignee = Array.isArray(rawConv.assignee_ids) && rawConv.assignee_ids.length > 0
    ? { id: str(rawConv.assignee_ids[0]), name: str(currentAssign?.name ?? (isRec(rawConv.assignee) ? rawConv.assignee.name : rawConv.assignee_name)) }
    : currentAssign
      ? { id: str(currentAssign.id), name: str(currentAssign.name) }
      : isRec(rawConv.assignee)
        ? { id: str(rawConv.assignee.id), name: str(rawConv.assignee.name) }
        : { id: null, name: null };
  const rawLifecycle = str(rawConv.status ?? rawConv.lifecycle)?.toLowerCase();
  const lifecycleStatus: PancakeRichConversationRecord['lifecycleStatus'] =
    rawLifecycle === 'open' || rawLifecycle === 'resolved' || rawLifecycle === 'archived' ? rawLifecycle : 'unknown';
  return { assigneeId: assignee.id, assigneeName: assignee.name, lifecycleStatus };
}

export function buildPancakeRichMessageRecord(input: {
  readonly rawMsg: Record<string, unknown>; readonly msgId: string; readonly convId: string; readonly pageId: string;
  readonly occurredAt: string | null; readonly occurredAtAuthority: PancakeFieldAuthority['occurredAt'];
  readonly seenFields: { senderIdentity: boolean; replyTo: boolean; attachmentsPresent: boolean; attachmentsUnavailable: boolean; occurredAt: boolean };
}): PancakeRichMessageRecord {
  const { rawMsg, msgId, convId, pageId, occurredAt, occurredAtAuthority, seenFields } = input;
  if (occurredAt) seenFields.occurredAt = true;
  const actor = extractPancakeMessageActor(rawMsg);
  const senderId = actor.senderId;
  const senderName = actor.senderName;
  if (senderId || senderName) seenFields.senderIdentity = true;
  const speakerRes = extractSpeakerWithAuthority(rawMsg, pageId);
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
    if (attachments.some((a) => a.assetState === 'expired' || a.assetState === 'unavailable')) seenFields.attachmentsUnavailable = true;
  }
  const replied = isRec(rawMsg.replied_message) ? rawMsg.replied_message : null;
  const replyToMessageId = str(rawMsg.parent_id ?? rawMsg.reply_to ?? replied?.id);
  const quotedText = replied ? sanitizePancakeHtmlContent(replied.message ?? replied.original_message).text || null : null;
  if (replyToMessageId || quotedText) seenFields.replyTo = true;

  return {
    messageId: msgId, conversationId: convId, pageId, senderId, senderName,
    ...(actor.adminId ? { adminId: actor.adminId } : {}),
    ...(actor.adminName ? { adminName: actor.adminName } : {}),
    ...(actor.isAutomated ? { isAutomated: true } : {}),
    ...(actor.aiGenerated ? { aiGenerated: true } : {}),
    speaker: speakerRes.speaker, occurredAt, text: isRemoved ? '' : sanitized.text,
    replyToMessageId, quotedText, attachments, lifecycle: isRemoved ? 'deleted' : 'active',
    revision, isRemoved, removedBy, excludeFromAiRetrieval: isRemoved,
    fieldAuthority: Object.freeze({ occurredAt: occurredAtAuthority, speaker: speakerRes.authority }),
    protectedEvidencePayload: evidence.payload, fieldLossAccounting: evidence.fieldLossAccounting,
  };
}

export function buildPancakeFieldCoverage(
  seenFields: {
    customerProfile: boolean; customerAvatar: boolean; pageAvatar: boolean;
    senderIdentity: boolean; replyTo: boolean; attachmentsPresent: boolean;
    attachmentsUnavailable: boolean; tags: boolean; staffAssignee: boolean;
    referral: boolean; occurredAt: boolean;
  },
  mediaRetrievalAuthorized: boolean | undefined,
): Readonly<Record<string, PancakeFieldCoverageStatus>> {
  return Object.freeze({
    customerProfile: seenFields.customerProfile ? 'present' : 'source_omitted',
    customerAvatar: seenFields.customerAvatar ? 'present' : 'source_omitted',
    pageAvatar: seenFields.pageAvatar ? 'present' : 'source_omitted',
    senderIdentity: seenFields.senderIdentity ? 'present' : 'source_omitted',
    replyToAndQuotes: seenFields.replyTo ? 'present' : 'source_omitted',
    mediaAttachments: mediaRetrievalAuthorized === false ? 'unauthorized_scope'
      : seenFields.attachmentsUnavailable ? 'media_unavailable' : seenFields.attachmentsPresent ? 'present' : 'source_omitted',
    tags: seenFields.tags ? 'present' : 'source_omitted',
    staffAssignee: seenFields.staffAssignee ? 'present' : 'source_omitted',
    referralEvidence: seenFields.referral ? 'present' : 'source_omitted',
    sourceEventChronology: seenFields.occurredAt ? 'present' : 'source_omitted',
  });
}
