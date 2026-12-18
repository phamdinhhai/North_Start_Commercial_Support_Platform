import type {
  PancakeConversationReferral,
  PancakeMessageAttachment,
} from '../../ports/pancake-content-sanitizer';
import {
  normalizeTimestamp,
  type PancakeFieldAuthority,
  type PancakeFieldLossAccounting,
} from './pancake-token-normalize';

export const PANCAKE_V2_CONVERSATIONS_FIXED_PAGE_SIZE = 60;
export const PANCAKE_V1_MESSAGES_FIXED_PAGE_SIZE = 30;
export const PANCAKE_DEFAULT_MAX_CALLS_PER_SEC_PER_PAGE = 5;

export interface PancakeHistoricalBatchCursor {
  readonly conversationOffset: number;
  readonly activeConversationId: string | null;
  readonly activeMessageOffset: number;
  readonly batchesCompleted: number;
  readonly lastConversationId?: string | null;
  readonly directoryExhausted?: boolean;
  readonly activeMessageCurrentCount?: number;
  readonly activeMessageAnchorIds?: readonly string[];
  readonly activeExpectedMessageCount?: number | null;
  readonly consumedSourceRecords?: number;
  readonly acceptedMessages?: number;
  readonly quarantinedRecords?: number;
  readonly cumulativeConversations?: number;
  readonly cumulativeMessages?: number;
  readonly outOfWindowDiscardedCount?: number;
  readonly stoppedByChronologyCutoff?: boolean;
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
  readonly expectedMessageCount?: number | null;
  readonly stoppedByChronologyCutoff?: boolean;
  readonly stoppedByRepeatedPage?: boolean;
  readonly overlapDedupCount?: number;
  readonly rawConversation?: Readonly<Record<string, unknown>>;
  readonly rawMessagesResponse?: Readonly<Record<string, unknown>> | null;
}

export interface PancakeBatchAcquisitionOutcome {
  readonly conversations: readonly PancakeRichConversationRecord[];
  readonly totalMessagesAcquiredInBatch: number;
  readonly nextCursor: PancakeHistoricalBatchCursor | null;
  readonly reachedBatchMessageLimit: boolean;
  readonly reachedCumulativeBudgetLimit?: boolean;
  readonly historyCompleteness: 'PARTIAL_BATCH_RESUMABLE' | 'EXHAUSTED_RETURNED_PAGES_DENOMINATOR_UNKNOWN';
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
