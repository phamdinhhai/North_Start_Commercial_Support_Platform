import { extractPancakeConversationMetadata } from '../../ports/pancake-content-sanitizer';
import { extractDisplayName, normalizeTimestamp, type PancakeFieldAuthority } from './pancake-token-normalize';
import { extractPancakeConversationSummary } from './pancake-token-normalize.helpers';
import {
  buildPancakeFieldCoverage,
  buildPancakeRichMessageRecord,
  callWithRateAndRetry,
  computeNextNativeHistoryIndex,
  extractConversationAssigneeAndLifecycle,
  isRec,
  pageSignature,
  PANCAKE_V1_MESSAGES_FIXED_PAGE_SIZE,
  PANCAKE_V2_CONVERSATIONS_FIXED_PAGE_SIZE,
  PancakePageRateLimiter,
  parseWindowBoundMs,
  str,
  type PancakeBatchAcquisitionOutcome,
  type PancakeCurrentCountMode,
  type PancakeDirectoryQueryOptions,
  type PancakeFieldCoverageStatus,
  type PancakeHistoricalBatchCursor,
  type PancakeHistoricalPageSource,
  type PancakeHistoryCompleteness,
  type PancakeHistoryQuarantineEvent,
  type PancakeMessagesPageResult,
  type PancakeRichConversationRecord,
  type PancakeRichMessageRecord,
} from './pancake-resumable-history.helpers';

export {
  PANCAKE_DEFAULT_MAX_CALLS_PER_SEC_PER_PAGE,
  PANCAKE_V1_MESSAGES_FIXED_PAGE_SIZE,
  PANCAKE_V2_CONVERSATIONS_FIXED_PAGE_SIZE,
  PancakePageRateLimiter,
  type PancakeBatchAcquisitionOutcome,
  type PancakeCurrentCountMode,
  type PancakeDirectoryQueryOptions,
  type PancakeFieldCoverageStatus,
  type PancakeHistoricalBatchCursor,
  type PancakeHistoricalPageSource,
  type PancakeHistoryCompleteness,
  type PancakeHistoryQuarantineEvent,
  type PancakeMessagesPageResult,
  type PancakeRichConversationRecord,
  type PancakeRichMessageRecord,
} from './pancake-resumable-history.helpers';

const MAX_ANCHOR_IDS_IN_CURSOR = 60;
const MAX_CONSECUTIVE_OVERLAP_PAGES = 3;

/**
 * §3 / §6 Resumable Multi-Batch Pancake Historical Acquisition Runner.
 * Preserves directory page anchor (`lastConversationId`, `directoryExhausted`), active conversation,
 * native `current_count` + message-ID overlap anchors, boundary overfetch filtering, invalid-ID quarantine,
 * cumulative budget caps, and 5 calls/sec/page rate ceiling across every checkpoint.
 */
export async function runPancakeResumableHistoryBatch(input: {
  readonly pageId: string; readonly pageAvatarUrl?: string | null; readonly source: PancakeHistoricalPageSource;
  readonly cursor: PancakeHistoricalBatchCursor | null; readonly maxMessagesPerBatch: number;
  readonly conversationBatchSize?: number; readonly mediaRetrievalAuthorized?: boolean;
  readonly maxConversations?: number; readonly maxMessages?: number;
  readonly grantWindowStart?: string | number | null; readonly grantWindowEnd?: string | number | null;
  readonly grantWindowEndExclusive?: string | number | null;
  readonly currentCountMode?: PancakeCurrentCountMode;
  readonly sinceSec?: number; readonly untilSec?: number; readonly orderBy?: 'inserted_at' | 'updated_at'; readonly fields?: string;
  readonly rateLimiter?: PancakePageRateLimiter; readonly maxCallsPerSecondPerPage?: number;
  readonly maxRetries429?: number; readonly retryBaseDelayMs?: number;
  readonly sleep?: (ms: number) => Promise<void>; readonly nowMs?: () => number;
}): Promise<PancakeBatchAcquisitionOutcome> {
  const startCursor: PancakeHistoricalBatchCursor = input.cursor ?? {
    conversationOffset: 0, activeConversationId: null, activeMessageOffset: 0, batchesCompleted: 0,
    lastConversationId: null, directoryExhausted: false, activeHistoryIndexCursor: null,
    activeMessageScannedCount: 0, activeMessageCurrentCount: 0, activeMessageAnchorIds: [],
    activeExpectedMessageCount: null, currentCountMode: input.currentCountMode ?? 'offset_from_newest',
    consumedSourceRecords: 0, acceptedMessages: 0, quarantinedRecords: 0,
    cumulativeConversations: 0, cumulativeMessages: 0, outOfWindowDiscardedCount: 0, stoppedByChronologyCutoff: false,
  };

  const isNativeV1 = input.source.paginationMode === 'pancake_native_v1';
  const currentCountMode: PancakeCurrentCountMode = input.currentCountMode ?? startCursor.currentCountMode ?? 'offset_from_newest';
  const convLimit = isNativeV1 ? PANCAKE_V2_CONVERSATIONS_FIXED_PAGE_SIZE : Math.max(1, input.conversationBatchSize ?? 20);
  const sleep = input.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const limiter = input.rateLimiter ?? (input.maxCallsPerSecondPerPage !== undefined
    ? new PancakePageRateLimiter(input.maxCallsPerSecondPerPage, input.nowMs, sleep)
    : undefined);
  const callOpts = {
    limiter,
    maxRetries429: Math.max(0, input.maxRetries429 ?? 2),
    retryBaseDelayMs: Math.max(1, input.retryBaseDelayMs ?? 25),
    sleep,
  };
  const windowStartMs = parseWindowBoundMs(input.grantWindowStart);
  const windowEndMs = parseWindowBoundMs(input.grantWindowEnd);
  const windowEndExclusiveMs = parseWindowBoundMs(input.grantWindowEndExclusive);
  const hasGrantWindow = windowStartMs !== null || windowEndMs !== null || windowEndExclusiveMs !== null;
  const dirQuery: PancakeDirectoryQueryOptions | undefined =
    input.sinceSec !== undefined || input.untilSec !== undefined || input.orderBy !== undefined || input.fields !== undefined
      ? { sinceSec: input.sinceSec, untilSec: input.untilSec, orderBy: input.orderBy, fields: input.fields }
      : undefined;

  let consumedSourceRecords = startCursor.consumedSourceRecords ?? 0;
  let acceptedMessages = startCursor.acceptedMessages ?? 0;
  let quarantinedRecords = startCursor.quarantinedRecords ?? 0;
  let cumulativeConversations = startCursor.cumulativeConversations ?? 0;
  let cumulativeMessages = startCursor.cumulativeMessages ?? 0;
  let outOfWindowDiscardedCount = startCursor.outOfWindowDiscardedCount ?? 0;
  let anyChronologyCutoff = startCursor.stoppedByChronologyCutoff === true;
  let unresolvedGapReason: string | null = null;
  let uncalibratedPaused = false;
  const quarantineEvents: PancakeHistoryQuarantineEvent[] = [];

  const remainingCumMsgs = input.maxMessages !== undefined ? Math.max(0, input.maxMessages - cumulativeMessages) : Number.POSITIVE_INFINITY;
  const remainingCumConvs = input.maxConversations !== undefined ? Math.max(0, input.maxConversations - cumulativeConversations) : Number.POSITIVE_INFINITY;
  let budgetLeft = Math.min(Math.max(1, input.maxMessagesPerBatch), remainingCumMsgs);
  let reachedCumulativeBudget = remainingCumMsgs === 0 || (remainingCumConvs === 0 && !startCursor.activeConversationId);

  const directory = reachedCumulativeBudget
    ? []
    : await callWithRateAndRetry(
        input.pageId,
        () => input.source.fetchConversationDirectory(startCursor.conversationOffset, convLimit, startCursor.lastConversationId ?? null, dirQuery),
        callOpts,
      );
  const directoryPageAnchor = startCursor.lastConversationId ?? null;
  const pageExhausted = directory.length < convLimit;

  const conversations: PancakeRichConversationRecord[] = [];
  let totalAcquired = 0;
  let nextCursor: PancakeHistoricalBatchCursor | null = null;
  let reachedBatchLimit = false;
  let sawInsertedAt = false;
  let sawUpdatedAt = false;

  const seenFields = {
    customerProfile: false, customerAvatar: false, pageAvatar: Boolean(input.pageAvatarUrl),
    senderIdentity: false, replyTo: false, attachmentsPresent: false, attachmentsUnavailable: false,
    tags: false, staffAssignee: false, referral: false, occurredAt: false,
  };

  let convIndex = 0;
  if (startCursor.activeConversationId) {
    const foundIdx = directory.findIndex((c) => str(c.id ?? c.conversation_id) === startCursor.activeConversationId);
    if (foundIdx >= 0) {
      convIndex = foundIdx;
    } else {
      // §1 Missing active anchor on resume MUST NOT silently complete; persist unresolved gap + recoverable anchor!
      unresolvedGapReason = `MISSING_ACTIVE_CONVERSATION_ON_RESUME:${startCursor.activeConversationId}`;
      convIndex = directory.length;
    }
  }

  const makeCheckpoint = (partial: {
    readonly conversationOffset: number; readonly activeConversationId: string | null; readonly activeMessageOffset: number;
    readonly lastConversationId: string | null; readonly directoryExhausted: boolean;
    readonly activeHistoryIndexCursor: number | null; readonly activeMessageScannedCount: number;
    readonly activeMessageCurrentCount: number; readonly activeMessageAnchorIds: readonly string[];
    readonly activeExpectedMessageCount: number | null; readonly unresolvedGapReason?: string | null;
  }): PancakeHistoricalBatchCursor => Object.freeze({
    ...partial, currentCountMode, batchesCompleted: startCursor.batchesCompleted + 1,
    consumedSourceRecords, acceptedMessages, quarantinedRecords, cumulativeConversations,
    cumulativeMessages, outOfWindowDiscardedCount, stoppedByChronologyCutoff: anyChronologyCutoff,
  });

  for (; convIndex < directory.length && budgetLeft > 0; convIndex += 1) {
    const rawConv = directory[convIndex]!;
    const convId = str(rawConv.id ?? rawConv.conversation_id);
    if (!convId) {
      quarantinedRecords += 1;
      quarantineEvents.push({ scope: 'conversation', reason: 'INVALID_CONVERSATION_ID', conversationId: null, detail: 'Missing or invalid conversation id' });
      continue;
    }
    const rawConvPageId = str(rawConv.page_id);
    if (rawConvPageId && rawConvPageId !== input.pageId) {
      quarantinedRecords += 1;
      quarantineEvents.push({ scope: 'conversation', reason: 'CONVERSATION_PAGE_MISMATCH', conversationId: convId, detail: `Conversation page_id ${rawConvPageId} !== ${input.pageId}` });
      continue;
    }
    const resumingThisConv = convId === startCursor.activeConversationId;
    if (!resumingThisConv && input.maxConversations !== undefined && cumulativeConversations >= input.maxConversations) {
      reachedCumulativeBudget = true;
      break;
    }
    if (!resumingThisConv) cumulativeConversations += 1;

    const meta = extractPancakeConversationMetadata(rawConv);
    const firstCust = Array.isArray(rawConv.customers) && isRec(rawConv.customers[0]) ? rawConv.customers[0] : null;
    const customerId = str(firstCust?.id ?? rawConv.customer_id);
    const profile = customerId && input.source.fetchCustomerProfile
      ? await callWithRateAndRetry(input.pageId, () => input.source.fetchCustomerProfile!(customerId), callOpts)
      : null;
    const customerName = str(extractDisplayName(rawConv, convId, null, profile));
    const customerAvatarUrl = str(profile?.avatar ?? profile?.avatar_url, 1024) ?? meta.customerAvatarUrl;
    if (profile || firstCust) seenFields.customerProfile = true;
    if (customerAvatarUrl) seenFields.customerAvatar = true;
    if (meta.tags.length > 0) seenFields.tags = true;
    if (meta.referral) seenFields.referral = true;

    const { assigneeId, assigneeName, lifecycleStatus } = extractConversationAssigneeAndLifecycle(rawConv);
    if (assigneeId || assigneeName) seenFields.staffAssignee = true;

    let expectedMessageCount: number | null = typeof rawConv.message_count === 'number' && Number.isSafeInteger(rawConv.message_count) && rawConv.message_count >= 0
      ? rawConv.message_count
      : (resumingThisConv ? (startCursor.activeExpectedMessageCount ?? null) : null);
    // §1 Separate native history index cursor from scanned message count!
    let scannedCount = resumingThisConv
      ? (startCursor.activeMessageScannedCount ?? startCursor.activeMessageOffset)
      : 0;
    let historyIndexCursor: number | null = resumingThisConv
      ? (startCursor.activeHistoryIndexCursor !== undefined ? startCursor.activeHistoryIndexCursor : (startCursor.activeMessageCurrentCount ?? startCursor.activeMessageOffset))
      : null;
    const seenAnchorList: string[] = resumingThisConv ? [...(startCursor.activeMessageAnchorIds ?? [])] : [];
    const seenMsgIds = new Set<string>(seenAnchorList);

    const collectedMsgs: PancakeRichMessageRecord[] = [];
    let latestActivityMs: number | null = parseWindowBoundMs(normalizeTimestamp(rawConv.updated_at));
    let convDone = false;
    let convCutoff = false;
    let convRepeatedPage = false;
    let convUnresolvedGap: string | null = null;
    let overlapDedupCount = 0;
    let lastPageSig: string | null = null;
    let consecutiveAllOverlapPages = 0;
    let lastRawMessagesResponse: Record<string, unknown> | null = null;

    while (budgetLeft > 0) {
      const fetchLimit = isNativeV1 ? PANCAKE_V1_MESSAGES_FIXED_PAGE_SIZE : budgetLeft;
      const requestCursor = isNativeV1 ? (historyIndexCursor ?? 0) : scannedCount;
      const page: PancakeMessagesPageResult = await callWithRateAndRetry<PancakeMessagesPageResult>(
        input.pageId,
        () => input.source.fetchConversationMessages(convId, requestCursor, fetchLimit),
        callOpts,
      );
      if (page.rawResponse) lastRawMessagesResponse = page.rawResponse;
      if (typeof page.messageCount === 'number' && Number.isSafeInteger(page.messageCount) && page.messageCount >= 0) {
        expectedMessageCount = page.messageCount;
      }
      if ((page.pageId && page.pageId !== input.pageId) || (page.conversationId && page.conversationId !== convId)) {
        quarantinedRecords += Math.max(1, page.messages.length);
        quarantineEvents.push({
          scope: 'response', reason: 'RESPONSE_SCOPE_MISMATCH', conversationId: convId,
          detail: `Response scope (${page.pageId ?? 'ok'}/${page.conversationId ?? 'ok'}) !== (${input.pageId}/${convId})`,
        });
        convUnresolvedGap = `RESPONSE_SCOPE_MISMATCH:${convId}`;
        unresolvedGapReason = convUnresolvedGap;
        break;
      }
      if (page.messages.length === 0) {
        convDone = true;
        break;
      }

      const sig = pageSignature(page.messages);
      if (lastPageSig !== null && sig === lastPageSig) {
        convRepeatedPage = true;
        convUnresolvedGap = `REPEATED_MESSAGE_PAGE:${convId}`;
        unresolvedGapReason = convUnresolvedGap;
        break;
      }
      lastPageSig = sig;

      let consumedInPage = 0;
      let newAcceptedOrScannedInPage = 0;
      let sawVerifiedInPage = false;
      let sawBelowStartInPage = false;
      let lastVerifiedMsInPage: number | null = null;
      let firstVerifiedMsInPage: number | null = null;

      for (const rawMsg of page.messages) {
        consumedInPage += 1;
        consumedSourceRecords += 1;
        scannedCount += 1;

        const msgId = str(rawMsg.id ?? rawMsg.message_id);
        if (!msgId) {
          quarantinedRecords += 1;
          quarantineEvents.push({ scope: 'message', reason: 'INVALID_MESSAGE_ID', conversationId: convId, detail: 'Missing or invalid message id' });
          continue;
        }
        const rawMsgPageId = str(rawMsg.page_id);
        const rawMsgConvId = str(rawMsg.conversation_id);
        if ((rawMsgPageId && rawMsgPageId !== input.pageId) || (rawMsgConvId && rawMsgConvId !== convId)) {
          quarantinedRecords += 1;
          quarantineEvents.push({ scope: 'message', reason: 'MESSAGE_SCOPE_MISMATCH', conversationId: convId, detail: `Message ${msgId} scope mismatch` });
          continue;
        }
        if (seenMsgIds.has(msgId)) {
          overlapDedupCount += 1;
          continue;
        }
        seenMsgIds.add(msgId);
        seenAnchorList.push(msgId);
        if (seenAnchorList.length > MAX_ANCHOR_IDS_IN_CURSOR) seenAnchorList.shift();
        newAcceptedOrScannedInPage += 1;

        const insertedNorm = normalizeTimestamp(rawMsg.inserted_at);
        const updatedNorm = normalizeTimestamp(rawMsg.updated_at);
        const occurredAt = insertedNorm ?? updatedNorm;
        const occurredAtAuthority: PancakeFieldAuthority['occurredAt'] = insertedNorm
          ? 'message_inserted_at'
          : updatedNorm
            ? 'message_updated_at'
            : 'unknown_omitted';
        if (insertedNorm) sawInsertedAt = true;
        else if (updatedNorm) sawUpdatedAt = true;

        if (occurredAt) {
          const occMs = Date.parse(occurredAt);
          if (Number.isFinite(occMs) && (latestActivityMs === null || occMs > latestActivityMs)) latestActivityMs = occMs;
        }
        if (hasGrantWindow) {
          if (!occurredAt) {
            outOfWindowDiscardedCount += 1;
            quarantinedRecords += 1;
            quarantineEvents.push({ scope: 'message', reason: 'UNVERIFIED_CHRONOLOGY_IN_WINDOWED_GRANT', conversationId: convId, detail: `Message ${msgId} lacks verified timestamp` });
            continue;
          }
          const msgMs = Date.parse(occurredAt);
          sawVerifiedInPage = true;
          if (firstVerifiedMsInPage === null) firstVerifiedMsInPage = msgMs;
          lastVerifiedMsInPage = msgMs;
          if ((windowEndExclusiveMs !== null && msgMs >= windowEndExclusiveMs) || (windowEndMs !== null && msgMs > windowEndMs)) {
            outOfWindowDiscardedCount += 1;
            continue;
          }
          if (windowStartMs !== null && msgMs < windowStartMs) {
            outOfWindowDiscardedCount += 1;
            sawBelowStartInPage = true;
            continue;
          }
        }

        collectedMsgs.push(buildPancakeRichMessageRecord({
          rawMsg, msgId, convId, pageId: input.pageId, occurredAt, occurredAtAuthority, seenFields,
        }));
        totalAcquired += 1;
        acceptedMessages += 1;
        cumulativeMessages += 1;
        budgetLeft -= 1;
        if (budgetLeft <= 0) break;
      }

      if (sawBelowStartInPage && sawVerifiedInPage && windowStartMs !== null) {
        const descendingOrSingle = firstVerifiedMsInPage === null || lastVerifiedMsInPage === null || firstVerifiedMsInPage >= lastVerifiedMsInPage;
        if (descendingOrSingle && lastVerifiedMsInPage !== null && lastVerifiedMsInPage < windowStartMs) {
          convCutoff = true;
          anyChronologyCutoff = true;
          convDone = true;
          break;
        }
      }

      if (newAcceptedOrScannedInPage === 0) {
        consecutiveAllOverlapPages += 1;
        if (consecutiveAllOverlapPages >= MAX_CONSECUTIVE_OVERLAP_PAGES) {
          convRepeatedPage = true;
          convUnresolvedGap = `CONSECUTIVE_OVERLAP_STALL:${convId}`;
          unresolvedGapReason = convUnresolvedGap;
          break;
        }
      } else {
        consecutiveAllOverlapPages = 0;
      }

      const exhaustedPage = consumedInPage >= page.messages.length;
      if (isNativeV1) {
        if (exhaustedPage) {
          const step = computeNextNativeHistoryIndex({
            mode: currentCountMode, currentHistoryIndex: historyIndexCursor, scannedCount,
            pageLength: page.messages.length, pageHasMore: page.hasMore, expectedMessageCount, convId,
          });
          historyIndexCursor = step.nextIndex;
          if (step.uncalibrated) { uncalibratedPaused = true; convUnresolvedGap = step.gapReason; break; }
          if (step.done) { convDone = true; break; }
        } else if (currentCountMode === 'offset_from_newest') {
          historyIndexCursor = scannedCount;
        }
      } else {
        historyIndexCursor = scannedCount;
      }

      if (!page.hasMore && exhaustedPage) { convDone = true; break; }
      if (isNativeV1 && page.messages.length < PANCAKE_V1_MESSAGES_FIXED_PAGE_SIZE && exhaustedPage) { convDone = true; break; }
      if (budgetLeft <= 0) {
        if (input.maxMessages !== undefined && cumulativeMessages >= input.maxMessages) {
          reachedCumulativeBudget = true;
        } else {
          reachedBatchLimit = true;
          nextCursor = makeCheckpoint({
            conversationOffset: startCursor.conversationOffset, activeConversationId: convId,
            activeMessageOffset: scannedCount, lastConversationId: directoryPageAnchor, directoryExhausted: pageExhausted,
            activeHistoryIndexCursor: historyIndexCursor, activeMessageScannedCount: scannedCount,
            activeMessageCurrentCount: historyIndexCursor ?? scannedCount,
            activeMessageAnchorIds: Object.freeze([...seenAnchorList]), activeExpectedMessageCount: expectedMessageCount,
          });
        }
        break;
      }
    }

    const resolvedCustomerName = lastRawMessagesResponse
      ? str(extractDisplayName(rawConv, convId, lastRawMessagesResponse, profile))
      : customerName;
    const convSummary = extractPancakeConversationSummary(rawConv, lastRawMessagesResponse, normalizeTimestamp);
    conversations.push({
      conversationId: convId, pageId: input.pageId, pageAvatarUrl: input.pageAvatarUrl ?? null,
      customerId, customerName: resolvedCustomerName, customerAvatarUrl, channel: meta.channel,
      threadType: meta.threadType, pagePlatform: meta.pagePlatform, tags: meta.tags, tagsDetailed: meta.tagsDetailed,
      conversationSummary: convSummary,
      assigneeStaffId: assigneeId, assigneeStaffName: assigneeName, referral: meta.referral,
      lifecycleStatus, messages: collectedMsgs, historyCompleteForConversation: convDone && !convUnresolvedGap,
      latestActivityAt: latestActivityMs !== null ? new Date(latestActivityMs).toISOString() : null,
      expectedMessageCount, stoppedByChronologyCutoff: convCutoff, stoppedByRepeatedPage: convRepeatedPage,
      unresolvedGapReason: convUnresolvedGap, overlapDedupCount, rawConversation: rawConv, rawMessagesResponse: lastRawMessagesResponse,
    });

    if (convUnresolvedGap && !nextCursor) {
      nextCursor = makeCheckpoint({
        conversationOffset: startCursor.conversationOffset, activeConversationId: convId,
        activeMessageOffset: scannedCount, lastConversationId: directoryPageAnchor, directoryExhausted: pageExhausted,
        activeHistoryIndexCursor: historyIndexCursor, activeMessageScannedCount: scannedCount,
        activeMessageCurrentCount: historyIndexCursor ?? scannedCount,
        activeMessageAnchorIds: Object.freeze([...seenAnchorList]), activeExpectedMessageCount: expectedMessageCount,
        unresolvedGapReason: convUnresolvedGap,
      });
      break;
    }

    if (budgetLeft <= 0 && convDone && !reachedCumulativeBudget) {
      const moreInPage = convIndex + 1 < directory.length;
      if (moreInPage || !pageExhausted) {
        reachedBatchLimit = true;
        nextCursor = makeCheckpoint({
          conversationOffset: startCursor.conversationOffset + convIndex + 1, activeConversationId: null,
          activeMessageOffset: 0, lastConversationId: convId, directoryExhausted: !moreInPage && pageExhausted,
          activeHistoryIndexCursor: null, activeMessageScannedCount: 0, activeMessageCurrentCount: 0,
          activeMessageAnchorIds: [], activeExpectedMessageCount: null,
        });
      }
    }
  }

  if (unresolvedGapReason && !nextCursor) {
    nextCursor = makeCheckpoint({
      conversationOffset: startCursor.conversationOffset, activeConversationId: startCursor.activeConversationId,
      activeMessageOffset: startCursor.activeMessageOffset, lastConversationId: directoryPageAnchor, directoryExhausted: pageExhausted,
      activeHistoryIndexCursor: startCursor.activeHistoryIndexCursor ?? null,
      activeMessageScannedCount: startCursor.activeMessageScannedCount ?? startCursor.activeMessageOffset,
      activeMessageCurrentCount: startCursor.activeMessageCurrentCount ?? 0,
      activeMessageAnchorIds: startCursor.activeMessageAnchorIds ?? [],
      activeExpectedMessageCount: startCursor.activeExpectedMessageCount ?? null,
      unresolvedGapReason,
    });
  }

  if (!nextCursor && !reachedCumulativeBudget && !unresolvedGapReason && !uncalibratedPaused && directory.length === convLimit) {
    let tailConvId: string | null = null;
    for (let i = directory.length - 1; i >= 0; i -= 1) {
      tailConvId = str(directory[i]!.id ?? directory[i]!.conversation_id);
      if (tailConvId) break;
    }
    nextCursor = makeCheckpoint({
      conversationOffset: startCursor.conversationOffset + directory.length, activeConversationId: null,
      activeMessageOffset: 0, lastConversationId: tailConvId ?? directoryPageAnchor, directoryExhausted: false,
      activeHistoryIndexCursor: null, activeMessageScannedCount: 0, activeMessageCurrentCount: 0,
      activeMessageAnchorIds: [], activeExpectedMessageCount: null,
    });
  }

  const fieldCoverage = buildPancakeFieldCoverage(seenFields, input.mediaRetrievalAuthorized);
  const dateTimeAuthority: PancakeBatchAcquisitionOutcome['dateTimeAuthority'] =
    sawInsertedAt && sawUpdatedAt ? 'mixed_verified' : sawInsertedAt ? 'message_inserted_at' : sawUpdatedAt ? 'message_updated_at' : 'unknown_omitted';
  const historyCompleteness: PancakeHistoryCompleteness = uncalibratedPaused ? 'PARTIAL_UNCALIBRATED'
    : unresolvedGapReason ? 'PARTIAL_GAP_UNRESOLVED'
      : reachedCumulativeBudget ? 'PARTIAL_BUDGET_BOUNDED'
        : nextCursor ? 'PARTIAL_BATCH_RESUMABLE' : 'EXHAUSTED_RETURNED_PAGES_DENOMINATOR_UNKNOWN';

  return Object.freeze({
    conversations: Object.freeze(conversations), totalMessagesAcquiredInBatch: totalAcquired, nextCursor,
    reachedBatchMessageLimit: reachedBatchLimit, reachedCumulativeBudgetLimit: reachedCumulativeBudget,
    historyCompleteness, unresolvedGapReason, fieldCoverage, consumedSourceRecords, acceptedMessages, quarantinedRecords,
    cumulativeConversations, cumulativeMessages, outOfWindowDiscardedCount, stoppedByChronologyCutoff: anyChronologyCutoff,
    dateTimeAuthority, quarantineEvents: Object.freeze(quarantineEvents),
  });
}
