import type { AuthContext } from '../../ports/auth';
import type {
  AdaptiveAcquisitionStorePort,
  CrossRouteReconcilerPort,
} from '../../ports/adaptive-runtime-ports';
import type { SourceIntegrationStore, SourceObservation } from '../../ports/source-observation';
import {
  runPancakeResumableHistoryBatch,
  type PancakeBatchAcquisitionOutcome,
  type PancakeHistoricalBatchCursor,
  type PancakeHistoricalPageSource,
} from './pancake-resumable-history';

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
}

/**
 * AG-03 End-to-End Durable Pancake Resumable History Orchestrator.
 * Connects PgAdaptiveAcquisitionStore (durable job/lease/fencing/checkpoint) ->
 * runPancakeResumableHistoryBatch() -> PgSourceIntegrationStore.intake() (with strict AG-02 policy)
 * -> PgCrossRouteReconcilerStore (revision-aware conversation metadata reconciliation).
 */
export class PancakeDurableHistoryService {
  constructor(
    private readonly acquisition: AdaptiveAcquisitionStorePort,
    private readonly reconciler: CrossRouteReconcilerPort,
    private readonly sourceStore: Pick<SourceIntegrationStore, 'intake'>,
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
      readonly interactionCategory?: 'sales_inquiry' | 'customer_service' | 'support_ticket' | 'order_follow_up' | 'unknown';
      readonly hasExplicitCommercialTrigger?: boolean;
      readonly existingJobId?: string;
      readonly idempotencySalt?: string;
    },
  ): Promise<DurablePancakeHistoryBatchResult> {
    const jobId = input.existingJobId
      ? input.existingJobId
      : (
          await this.acquisition.enqueueJob(actor, {
            routeId: input.routeId,
            mode: 'backfill',
            requiredScopes: ['messages.read'],
            executionMode: 'offline_fixture',
            requestedBy: 'human_operator',
            idempotencySalt: input.idempotencySalt,
          })
        ).job.jobId;

    const leased = await this.acquisition.claimLease(actor, jobId, input.workerId, {
      executionMode: 'offline_fixture',
      requiredScopes: ['messages.read'],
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
    let lastOutcome: PancakeBatchAcquisitionOutcome | null = null;

    while (batchesExecuted < Math.max(1, input.maxBatchesThisRun)) {
      const outcome = await runPancakeResumableHistoryBatch({
        pageId: input.pageId,
        source: input.source,
        cursor,
        maxMessagesPerBatch: input.maxMessagesPerBatch,
      });
      lastOutcome = outcome;
      batchesExecuted += 1;
      totalAcquired += outcome.totalMessagesAcquiredInBatch;

      for (const conv of outcome.conversations) {
        const nowIso = new Date().toISOString();
        await this.reconciler.ingest(actor, {
          routeId: input.routeId,
          routeFamily: 'official_rest_sdk_mcp',
          authorityPrecedence: 100,
          provider: 'pancake',
          accountOrResource: input.pageId,
          objectType: 'conversation_message',
          nativeKey: conv.conversationId,
          partitionDay: nowIso.slice(0, 10),
          occurredAt: conv.messages.at(-1)?.occurredAt ?? nowIso,
          sourceVersion: String(batchesExecuted),
          lifecycleAction: 'upsert',
          fields: {
            customerName: conv.customerName ?? '__UNKNOWN__',
            customerAvatarUrl: conv.customerAvatarUrl ?? '__UNKNOWN__',
            channel: conv.channel ?? '__UNKNOWN__',
            tagsCount: conv.tags.length,
            assigneeStaffName: conv.assigneeStaffName ?? '__UNKNOWN__',
          },
        });

        for (const msg of conv.messages) {
          const obs: SourceObservation = {
            schemaVersion: 1,
            receiptId: `pk-hist:${input.pageId}:${conv.conversationId}:${msg.messageId}`,
            provider: 'pancake',
            route: 'pancake-synthetic',
            accountId: input.pageId,
            sourceAuthority: 'synthetic_fixture',
            displayName: conv.customerName ?? `Pancake ${conv.conversationId}`,
            lifecycle: msg.lifecycle === 'deleted' ? 'deletion-labelled' : 'upsert-observed',
            occurredAt: msg.occurredAt ?? 'unknown',
            observedAt: nowIso,
            completeness: 'UNKNOWN',
            verification: 'UNVERIFIED',
            synthetic: true,
            native: {
              system: 'pancake',
              pageId: input.pageId,
              conversationId: conv.conversationId,
              messageId: msg.messageId,
              eventId: null,
              revision: null,
            },
            rawPayload: {
              utterance: msg.text,
              speaker: msg.speaker,
              original: {
                connector: 'pancake-page-token-api',
                commercialIntakePolicy: 'strict',
                interactionCategory: input.interactionCategory ?? 'unknown',
                hasExplicitCommercialTrigger: input.hasExplicitCommercialTrigger === true,
                channel: conv.channel,
                tags: conv.tags,
                customerAvatarUrl: conv.customerAvatarUrl,
                attachments: msg.attachments,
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

      await this.acquisition.advanceCheckpoint(actor, {
        jobId,
        workerId: input.workerId,
        fencingToken: leased.fencingToken,
        cursor: nextCursorJson ?? 'EXHAUSTED_RETURNED_PAGES',
        nextStatus: cursor === null ? 'completed' : 'running',
        executionReceipt: { batchesExecuted, totalAcquired, totalPersisted },
      });
      if (cursor === null) break;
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
    };
  }
}
