import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError } from '../../ports/adaptive-acquisition';
import type {
  AdaptiveAcquisitionStorePort,
  CrossRouteReconcilerPort,
} from '../../ports/adaptive-runtime-ports';
import type { SourceIntegrationStore, SourceObservation } from '../../ports/source-observation';
import {
  runPancakeResumableHistoryBatch,
  type PancakeBatchAcquisitionOutcome,
  type PancakeCurrentCountMode,
  type PancakeHistoricalBatchCursor,
  type PancakeHistoricalPageSource,
  type PancakeHistoryQuarantineEvent,
  type PancakePageRateLimiter,
} from './pancake-resumable-history';
import { mapPancakeMessagesResponseContext } from './pancake-native-customer-context';

export interface DurablePancakeHistoryBatchResult {
  readonly jobId: string;
  readonly fencingToken: number;
  readonly batchesExecuted: number;
  readonly totalMessagesAcquired: number;
  readonly totalReceiptsPersisted: number;
  readonly totalLeadsCreated: number;
  readonly finalCursor: PancakeHistoricalBatchCursor | null;
  readonly historyCompleteness: PancakeBatchAcquisitionOutcome['historyCompleteness'];
  readonly fieldCoverage: PancakeBatchAcquisitionOutcome['fieldCoverage'];
  readonly consumedSourceRecords: number;
  readonly acceptedMessages: number;
  readonly quarantinedRecords: number;
  readonly cumulativeConversations: number;
  readonly cumulativeMessages: number;
  readonly outOfWindowDiscardedCount: number;
  readonly stoppedByChronologyCutoff: boolean;
  readonly reachedCumulativeBudgetLimit: boolean;
  readonly quarantineEvents: readonly PancakeHistoryQuarantineEvent[];
}

/**
 * §3 / AG-03 End-to-End Durable Pancake Resumable History Orchestrator.
 * Connects PgAdaptiveAcquisitionStore (durable job/lease/fencing/checkpoint) ->
 * runPancakeResumableHistoryBatch() -> PgSourceIntegrationStore.intake() (strict AG-02 policy)
 * -> PgCrossRouteReconcilerStore (revision-aware conversation metadata reconciliation).
 */
export class PancakeDurableHistoryService {
  constructor(
    private readonly acquisition: AdaptiveAcquisitionStorePort,
    private readonly reconciler: CrossRouteReconcilerPort,
    private readonly sourceStore: Pick<SourceIntegrationStore, 'intake'> & Partial<Pick<SourceIntegrationStore, 'getConnection'>>,
  ) {}

  async executeResumableHistoryJob(
    actor: AuthContext,
    input: {
      readonly routeId: string;
      readonly connectionId: string;
      readonly pageId: string;
      readonly workerId: string;
      readonly source: PancakeHistoricalPageSource;
      readonly maxMessagesPerBatch: number;
      readonly maxBatchesThisRun: number;
      readonly executionMode?: 'offline_fixture' | 'live_authorized';
      readonly conversationBatchSize?: number;
      readonly interactionCategory?: 'sales_inquiry' | 'customer_service' | 'support_ticket' | 'order_follow_up' | 'unknown';
      readonly hasExplicitCommercialTrigger?: boolean;
      readonly existingJobId?: string;
      readonly idempotencySalt?: string;
      readonly maxConversations?: number;
      readonly maxMessages?: number;
      readonly grantWindowStart?: string | number | null;
      readonly grantWindowEnd?: string | number | null;
      readonly grantWindowEndExclusive?: string | number | null;
      readonly currentCountMode?: PancakeCurrentCountMode;
      readonly mediaRetrievalAuthorized?: boolean;
      readonly allowContactPii?: boolean;
      readonly dataCategory?: string;
      readonly partitionStart?: string | null;
      readonly partitionEnd?: string | null;
      readonly sinceSec?: number;
      readonly untilSec?: number;
      readonly orderBy?: 'inserted_at' | 'updated_at';
      readonly fields?: string;
      readonly rateLimiter?: PancakePageRateLimiter;
      readonly maxCallsPerSecondPerPage?: number;
      readonly maxRetries429?: number;
      readonly retryBaseDelayMs?: number;
      readonly sleep?: (ms: number) => Promise<void>;
      readonly nowMs?: () => number;
    },
  ): Promise<DurablePancakeHistoryBatchResult> {
    const executionMode: 'offline_fixture' | 'live_authorized' = input.executionMode ?? 'offline_fixture';
    const isLive = executionMode === 'live_authorized';
    const expectedRoute: 'pancake-page-api' | 'pancake-synthetic' = isLive ? 'pancake-page-api' : 'pancake-synthetic';
    const sourceAuthority = isLive ? 'authorized_live_api' as const : 'synthetic_fixture' as const;

    if (this.sourceStore.getConnection) {
      const conn = await this.sourceStore.getConnection(actor.workspaceId, input.connectionId);
      if (conn && conn.route !== expectedRoute) {
        throw new DurableAdaptiveError(
          'EXECUTION_NAMESPACE_MISMATCH',
          403,
          `Execution mode ${executionMode} cannot write to connection route ${conn.route}`,
        );
      }
    }

    const jobId = input.existingJobId
      ? input.existingJobId
      : (
          await this.acquisition.enqueueJob(actor, {
            routeId: input.routeId,
            mode: 'backfill',
            requiredScopes: ['messages.read'],
            executionMode,
            requestedBy: 'human_operator',
            partitionStart: input.partitionStart ?? null,
            partitionEnd: input.partitionEnd ?? null,
            operation: 'backfill',
            dataCategory: input.dataCategory ?? 'conversation_metadata',
            idempotencySalt: input.idempotencySalt,
          })
        ).job.jobId;

    const leased = await this.acquisition.claimLease(actor, jobId, input.workerId, {
      executionMode,
      requiredScopes: ['messages.read'],
      operation: 'backfill',
      dataCategory: input.dataCategory ?? 'conversation_metadata',
    });

    let cursor: PancakeHistoricalBatchCursor | null = null;
    if (leased.checkpointCursor) {
      try {
        cursor = JSON.parse(leased.checkpointCursor) as PancakeHistoricalBatchCursor;
      } catch {
        cursor = null;
      }
    }

    let batchesExecuted = 0;
    let totalAcquired = 0;
    let totalPersisted = 0;
    const seenLeads = new Set<string>();
    const seenCursors = new Set<string>();
    const allQuarantineEvents: PancakeHistoryQuarantineEvent[] = [];
    let lastOutcome: PancakeBatchAcquisitionOutcome | null = null;

    while (batchesExecuted < Math.max(1, input.maxBatchesThisRun)) {
      const outcome = await runPancakeResumableHistoryBatch({
        pageId: input.pageId,
        source: input.source,
        cursor,
        maxMessagesPerBatch: input.maxMessagesPerBatch,
        conversationBatchSize: input.conversationBatchSize,
        maxConversations: input.maxConversations,
        maxMessages: input.maxMessages,
        grantWindowStart: input.grantWindowStart,
        grantWindowEnd: input.grantWindowEnd,
        grantWindowEndExclusive: input.grantWindowEndExclusive,
        currentCountMode: input.currentCountMode,
        mediaRetrievalAuthorized: input.mediaRetrievalAuthorized,
        sinceSec: input.sinceSec,
        untilSec: input.untilSec,
        orderBy: input.orderBy,
        fields: input.fields,
        rateLimiter: input.rateLimiter,
        maxCallsPerSecondPerPage: input.maxCallsPerSecondPerPage,
        maxRetries429: input.maxRetries429,
        retryBaseDelayMs: input.retryBaseDelayMs,
        sleep: input.sleep,
        nowMs: input.nowMs,
      });
      lastOutcome = outcome;
      batchesExecuted += 1;
      totalAcquired += outcome.totalMessagesAcquiredInBatch;
      if (outcome.quarantineEvents.length > 0) allQuarantineEvents.push(...outcome.quarantineEvents);

      for (const conv of outcome.conversations) {
        const nowIso = new Date().toISOString();
        // §1 Reconcile newest activity independently of backfill order (NEVER oldest msg or ingest time!).
        let maxOccurredMs: number | null = conv.latestActivityAt ? Date.parse(conv.latestActivityAt) : null;
        let maxOccurredAt: string | null = conv.latestActivityAt ?? null;
        for (const m of conv.messages) {
          if (!m.occurredAt) continue;
          const ms = Date.parse(m.occurredAt);
          if (Number.isFinite(ms) && (maxOccurredMs === null || ms > maxOccurredMs)) {
            maxOccurredMs = ms;
            maxOccurredAt = m.occurredAt;
          }
        }
        // §3 Wire full authorized MessagesResponse context into canonical ingestion (never unnecessary PII).
        const mappedContext = conv.rawMessagesResponse
          ? mapPancakeMessagesResponseContext({
              workspaceId: actor.workspaceId,
              accountId: input.pageId,
              pageId: input.pageId,
              conversationId: conv.conversationId,
              messagesResponse: conv.rawMessagesResponse as Record<string, unknown>,
              conversation: (conv.rawConversation as Record<string, unknown> | undefined) ?? null,
              allowContactPii: input.allowContactPii === true,
            })
          : null;
        const stableVersionBasis = [
          executionMode, input.pageId, conv.conversationId,
          maxOccurredAt ?? '', String(conv.messages.length),
          String(mappedContext?.conversationContext.messageCount ?? conv.expectedMessageCount ?? ''),
        ].join('\0');
        const sourceVersion = `v-${createHash('sha256').update(stableVersionBasis, 'utf8').digest('hex').slice(0, 16)}`;

        const contextDigest = mappedContext
          ? createHash('sha256').update(JSON.stringify(mappedContext), 'utf8').digest('hex').slice(0, 16)
          : null;
        await this.reconciler.ingest(actor, {
          routeId: input.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
          provider: 'pancake', accountOrResource: input.pageId, objectType: 'conversation_message',
          nativeKey: isLive ? `live:${conv.conversationId}` : conv.conversationId,
          partitionDay: (maxOccurredAt ?? nowIso).slice(0, 10),
          occurredAt: maxOccurredAt ?? nowIso,
          sourceVersion, lifecycleAction: 'upsert',
          fields: {
            customerName: conv.customerName ?? '__UNKNOWN__',
            customerAvatarUrl: conv.customerAvatarUrl ?? '__UNKNOWN__',
            channel: conv.channel ?? '__UNKNOWN__',
            tagsCount: conv.tags.length,
            assigneeStaffName: conv.assigneeStaffName ?? '__UNKNOWN__',
            latestActivityAt: maxOccurredAt ?? '__UNKNOWN__',
            aiTrainingAuthorized: false,
            ...(mappedContext ? {
              contextDigest: contextDigest ?? '__UNKNOWN__',
              contextCustomersCount: mappedContext.customers.length,
              contextNotesCount: mappedContext.notes.length,
              contextAdClicksCount: mappedContext.adClicks.length,
              contextReadWatermarksCount: mappedContext.readWatermarks.length,
              contextRecentOrdersCount: mappedContext.recentOrders.length,
              contextProfileUpdatedAt: mappedContext.profileUpdatedAt ?? '__UNKNOWN__',
              contextMaskedPiiCount: mappedContext.maskedPiiFields.length,
            } : {}),
            executionNamespace: executionMode,
          },
          // §1 Persist full authorized MessagesResponse context ONCE at conversation-level reconciled receipt!
          ...(mappedContext ? { rawPayload: { conversationId: conv.conversationId, contextDigest, messagesResponseContext: mappedContext } } : {}),
        });

        // §1 / §3 Persist zero-message threads as `conversation_metadata_only` (0 Leads, NEVER inflates message counts!)
        if (conv.messages.length === 0) {
          const receiptId = `${isLive ? 'pk-live-conv' : 'pk-conv'}:${input.pageId}:${conv.conversationId}`;
          await this.sourceStore.intake(actor, input.connectionId, {
            schemaVersion: 1, receiptId, provider: 'pancake', route: expectedRoute,
            accountId: input.pageId, sourceAuthority,
            displayName: conv.customerName ?? `Pancake ${conv.conversationId}`,
            lifecycle: 'upsert-observed', occurredAt: maxOccurredAt, observedAt: nowIso,
            completeness: 'UNKNOWN', verification: 'UNVERIFIED', synthetic: !isLive,
            native: { system: 'pancake', pageId: input.pageId, conversationId: conv.conversationId, messageId: `conv-meta:${conv.conversationId}`, eventId: null, revision: sourceVersion },
            rawPayload: {
              utterance: '', speaker: 'unknown',
              original: {
                connector: 'pancake-page-token-api', executionMode, commercialIntakePolicy: 'strict',
                recordKind: 'conversation_metadata_only', zeroMessageConversation: true, isMessageReceipt: false,
                interactionCategory: 'unknown', hasExplicitCommercialTrigger: false, commercialTriggerVerified: false,
                channel: conv.channel, ...(conv.threadType ? { threadType: conv.threadType } : {}), ...(conv.pagePlatform ? { pagePlatform: conv.pagePlatform } : {}),
                tags: conv.tags, ...(conv.tagsDetailed?.length ? { tagsDetailed: conv.tagsDetailed } : {}), customerAvatarUrl: conv.customerAvatarUrl,
                ...(conv.conversationSummary ? { ...conv.conversationSummary } : {}),
                ...(mappedContext ? { contextRef: { conversationId: conv.conversationId, contextDigest, notesCount: mappedContext.notes.length, adClicksCount: mappedContext.adClicks.length, recentOrdersCount: mappedContext.recentOrders.length, maskedPiiCount: mappedContext.maskedPiiFields.length } } : {}),
              },
            },
          });
          totalPersisted += 1;
        }

        for (const msg of conv.messages) {
          const isRemoved = msg.lifecycle === 'deleted' || msg.isRemoved === true;
          const revision = msg.revision ?? null;
          const receiptPrefix = isLive ? 'pk-live-hist' : 'pk-hist';
          const receiptId = revision
            ? `${receiptPrefix}:${input.pageId}:${conv.conversationId}:${msg.messageId}:${revision}`
            : `${receiptPrefix}:${input.pageId}:${conv.conversationId}:${msg.messageId}`;
          const obs: SourceObservation = {
            schemaVersion: 1, receiptId, provider: 'pancake', route: expectedRoute,
            accountId: input.pageId, sourceAuthority,
            displayName: conv.customerName ?? `Pancake ${conv.conversationId}`,
            lifecycle: isRemoved ? 'deletion-labelled' : 'upsert-observed',
            occurredAt: msg.occurredAt, observedAt: nowIso,
            completeness: 'UNKNOWN', verification: 'UNVERIFIED', synthetic: !isLive,
            native: { system: 'pancake', pageId: input.pageId, conversationId: conv.conversationId, messageId: msg.messageId, eventId: null, revision },
            rawPayload: {
              utterance: isRemoved ? '' : msg.text, speaker: msg.speaker,
              original: {
                connector: 'pancake-page-token-api', executionMode, commercialIntakePolicy: 'strict',
                interactionCategory: isLive ? 'unknown' : (input.interactionCategory ?? 'unknown'),
                hasExplicitCommercialTrigger: isLive ? false : (input.hasExplicitCommercialTrigger === true),
                commercialTriggerVerified: false,
                ...(isRemoved ? { isRemoved: true, excludeFromAiRetrieval: true, removedBy: msg.removedBy ?? null } : { excludeFromAiRetrieval: false }),
                ...(revision ? { revision } : {}),
                ...(msg.fieldAuthority ? { fieldAuthority: msg.fieldAuthority } : {}),
                ...(msg.protectedEvidencePayload ? { protectedEvidencePayload: msg.protectedEvidencePayload } : {}),
                ...(msg.fieldLossAccounting ? { fieldLossAccounting: msg.fieldLossAccounting } : {}),
                // §1 Lightweight reference only (avoids N* duplication of full customer context across every message receipt)
                ...(mappedContext ? { contextRef: { conversationId: conv.conversationId, contextDigest, notesCount: mappedContext.notes.length, adClicksCount: mappedContext.adClicks.length, recentOrdersCount: mappedContext.recentOrders.length } } : {}),
                ...(msg.senderId ? { senderId: msg.senderId } : {}), ...(msg.senderName ? { senderName: msg.senderName } : {}),
                ...(msg.adminId ? { adminId: msg.adminId } : {}), ...(msg.adminName ? { adminName: msg.adminName } : {}),
                ...(msg.isAutomated ? { isAutomated: true } : {}), ...(msg.aiGenerated ? { aiGenerated: true } : {}),
                ...(msg.replyToMessageId ? { replyToMessageId: msg.replyToMessageId } : {}),
                channel: conv.channel, ...(conv.threadType ? { threadType: conv.threadType } : {}), ...(conv.pagePlatform ? { pagePlatform: conv.pagePlatform } : {}),
                tags: conv.tags, ...(conv.tagsDetailed?.length ? { tagsDetailed: conv.tagsDetailed } : {}), customerAvatarUrl: conv.customerAvatarUrl,
                ...(conv.conversationSummary ? { ...conv.conversationSummary } : {}), attachments: msg.attachments,
              },
            },
          };
          const receipt = await this.sourceStore.intake(actor, input.connectionId, obs);
          totalPersisted += 1;
          if (receipt.leadId) seenLeads.add(receipt.leadId);
        }
      }

      const nextCursorJson = outcome.nextCursor ? JSON.stringify(outcome.nextCursor) : null;
      // Guard against infinite repeated-cursor loops from shifting provider pagination!
      if (nextCursorJson && seenCursors.has(nextCursorJson)) {
        cursor = null;
        await this.acquisition.advanceCheckpoint(actor, {
          jobId,
          workerId: input.workerId,
          fencingToken: leased.fencingToken,
          cursor: nextCursorJson,
          nextStatus: 'partial',
          executionReceipt: { error: 'REPEATED_CURSOR_DETECTED', acquiredInBatch: outcome.totalMessagesAcquiredInBatch },
        });
        break;
      }
      if (nextCursorJson) seenCursors.add(nextCursorJson);
      cursor = outcome.nextCursor;

      const hasPartialStop = Boolean(
        outcome.reachedCumulativeBudgetLimit ||
        outcome.unresolvedGapReason ||
        outcome.historyCompleteness === 'PARTIAL_UNCALIBRATED' ||
        outcome.historyCompleteness === 'PARTIAL_GAP_UNRESOLVED',
      );
      const finalStatus = hasPartialStop
        ? 'partial'
        : cursor === null
          ? 'completed'
          : 'running';
      await this.acquisition.advanceCheckpoint(actor, {
        jobId, workerId: input.workerId, fencingToken: leased.fencingToken,
        cursor: nextCursorJson ?? (hasPartialStop ? (outcome.unresolvedGapReason ?? 'CUMULATIVE_BUDGET_REACHED') : 'EXHAUSTED_RETURNED_PAGES'),
        nextStatus: finalStatus,
        executionReceipt: {
          batchesExecuted, totalAcquired, totalPersisted,
          consumedSourceRecords: outcome.consumedSourceRecords, acceptedMessages: outcome.acceptedMessages,
          quarantinedRecords: outcome.quarantinedRecords, cumulativeConversations: outcome.cumulativeConversations,
          cumulativeMessages: outcome.cumulativeMessages, outOfWindowDiscardedCount: outcome.outOfWindowDiscardedCount,
          stoppedByChronologyCutoff: outcome.stoppedByChronologyCutoff,
          historyCompleteness: outcome.historyCompleteness, unresolvedGapReason: outcome.unresolvedGapReason ?? null,
        },
      });
      if (cursor === null || hasPartialStop) break;
    }

    return {
      jobId,
      fencingToken: leased.fencingToken,
      batchesExecuted,
      totalMessagesAcquired: totalAcquired,
      totalReceiptsPersisted: totalPersisted,
      totalLeadsCreated: seenLeads.size,
      finalCursor: cursor,
      historyCompleteness: lastOutcome?.historyCompleteness ?? 'EXHAUSTED_RETURNED_PAGES_DENOMINATOR_UNKNOWN',
      fieldCoverage: lastOutcome?.fieldCoverage ?? {},
      consumedSourceRecords: lastOutcome?.consumedSourceRecords ?? 0,
      acceptedMessages: lastOutcome?.acceptedMessages ?? 0,
      quarantinedRecords: lastOutcome?.quarantinedRecords ?? 0,
      cumulativeConversations: lastOutcome?.cumulativeConversations ?? 0,
      cumulativeMessages: lastOutcome?.cumulativeMessages ?? 0,
      outOfWindowDiscardedCount: lastOutcome?.outOfWindowDiscardedCount ?? 0,
      stoppedByChronologyCutoff: lastOutcome?.stoppedByChronologyCutoff ?? false,
      reachedCumulativeBudgetLimit: lastOutcome?.reachedCumulativeBudgetLimit ?? false,
      quarantineEvents: Object.freeze(allQuarantineEvents),
    };
  }
}
