/**
 * Pure Multi-Batch Resource Activation & Truthful Sync Status Helpers (§7, §9).
 * Partitions arbitrary resource selections (1, 8, 25, 50, 51, 125, 200+) into bounded
 * server batches of 50 with unified progress, partial failure isolation, and honest terminal status.
 */

import type { EpxHistoryMode } from './epx-profiles';

export const CLIENT_ACTIVATION_BATCH_SIZE = 50;

export function partitionIntoActivationBatches<T>(
  items: readonly T[],
  batchSize = CLIENT_ACTIVATION_BATCH_SIZE,
): readonly (readonly T[])[] {
  const safeSize = Math.max(1, Math.min(CLIENT_ACTIVATION_BATCH_SIZE, Math.trunc(batchSize)));
  const out: (readonly T[])[] = [];
  for (let i = 0; i < items.length; i += safeSize) out.push(items.slice(i, i + safeSize));
  return out;
}

export interface BatchSyncProgress {
  readonly phase: 'binding' | 'syncing';
  readonly currentBatch: number;
  readonly totalBatches: number;
  readonly processedCount: number;
  readonly totalCount: number;
}

export interface ExplorerSyncTriggeredItem {
  readonly connectionId: string;
  readonly resourceId: string;
  readonly syncJobId: string;
  readonly state: string;
  readonly recordsAcquired?: number | null;
  readonly recordsPersisted?: number | null;
  readonly newlyAdmitted?: number | null;
  readonly duplicates?: number | null;
  readonly completeness?: string;
  readonly nextAction?: string;
  readonly dateCoverage?: {
    readonly historyMode: string;
    readonly effectiveSince: string;
    readonly effectiveUntil: string;
    readonly effectiveWindowDays: number;
    readonly boundedByProviderLimit: boolean;
  };
}

export interface BatchedBindItem {
  readonly resourceId: string;
  readonly resourceName?: string;
  readonly selectedDatasets: readonly string[];
  readonly syncWindowDays: number;
}

export interface BatchedActivationRunResult {
  readonly effectiveAccountId: string;
  readonly resolvedConnectorId: string;
  readonly batchCount: number;
  readonly activated: readonly { readonly resourceId: string; readonly displayName: string; readonly connectionId: string; readonly reused?: boolean }[];
  readonly failed: readonly { readonly resourceId: string; readonly code: string; readonly message: string }[];
  readonly syncTriggered: readonly ExplorerSyncTriggeredItem[];
  readonly syncFailed: readonly { readonly connectionId: string; readonly resourceId: string; readonly code: string; readonly message: string }[];
}

export async function runBatchedActivationAndSync(input: {
  readonly request: <T>(path: string, init: { method: 'POST'; body: string; redirectOnForbidden: false }) => Promise<T>;
  readonly extractCode: (err: unknown) => string | null | undefined;
  readonly extractMessage: (err: unknown, fallback: string) => string;
  readonly connectorId: string;
  readonly parentAccountId: string | null;
  readonly grantId: string | null;
  readonly items: readonly BatchedBindItem[];
  readonly syncWindowDays: number;
  readonly historyMode: EpxHistoryMode;
  readonly sinceDate?: string;
  readonly untilDate?: string;
  readonly selectedDatasets?: readonly string[];
  readonly isActive: () => boolean;
  readonly onProgress: (p: BatchSyncProgress) => void;
}): Promise<BatchedActivationRunResult | null> {
  const resourceBatches = partitionIntoActivationBatches(input.items, CLIENT_ACTIVATION_BATCH_SIZE);
  const activated: { readonly resourceId: string; readonly displayName: string; readonly connectionId: string; readonly reused?: boolean }[] = [];
  const failed: { readonly resourceId: string; readonly code: string; readonly message: string }[] = [];
  let effectiveAccountId = input.parentAccountId || '';
  let resolvedConnectorId = input.connectorId;
  let processed = 0;

  for (let idx = 0; idx < resourceBatches.length; idx += 1) {
    const chunk = resourceBatches[idx];
    input.onProgress({ phase: 'binding', currentBatch: idx + 1, totalBatches: resourceBatches.length, processedCount: processed, totalCount: input.items.length });
    const bindPath = effectiveAccountId
      ? `/v1/integrations/accounts/${encodeURIComponent(effectiveAccountId)}/bindings`
      : `/v1/integrations/oauth/grants/${encodeURIComponent(input.grantId!)}/activate-bulk`;
    try {
      const bound = await input.request<{
        parentAccountId: string; connectorId: string;
        activated: readonly { readonly resourceId: string; readonly displayName: string; readonly connectionId: string; readonly reused?: boolean }[];
        failed: readonly { readonly resourceId: string; readonly code: string; readonly message: string }[];
      }>(bindPath, { method: 'POST', body: JSON.stringify({ resources: chunk }), redirectOnForbidden: false });
      if (!input.isActive()) return null;
      if (!effectiveAccountId && bound.parentAccountId) effectiveAccountId = bound.parentAccountId;
      if (bound.connectorId) resolvedConnectorId = bound.connectorId;
      activated.push(...(bound.activated ?? []));
      failed.push(...(bound.failed ?? []));
    } catch (batchErr) {
      if (!input.isActive()) return null;
      const code = input.extractCode(batchErr) ?? 'ACTIVATION_FAILED';
      const message = input.extractMessage(batchErr, 'Lỗi kích hoạt lô nguồn dữ liệu.');
      for (const item of chunk) failed.push({ resourceId: item.resourceId, code, message });
    }
    processed += chunk.length;
  }

  const syncTriggered: ExplorerSyncTriggeredItem[] = [];
  const syncFailed: { readonly connectionId: string; readonly resourceId: string; readonly code: string; readonly message: string }[] = [];
  if (activated.length > 0 && effectiveAccountId) {
    const syncBatches = partitionIntoActivationBatches(activated, CLIENT_ACTIVATION_BATCH_SIZE);
    let syncedCount = 0;
    for (let idx = 0; idx < syncBatches.length; idx += 1) {
      const chunk = syncBatches[idx];
      input.onProgress({ phase: 'syncing', currentBatch: idx + 1, totalBatches: syncBatches.length, processedCount: syncedCount, totalCount: activated.length });
      try {
        const syncRes = await input.request<{
          triggered: readonly ExplorerSyncTriggeredItem[];
          failed: readonly { readonly connectionId: string; readonly resourceId: string; readonly code: string; readonly message: string }[];
        }>(`/v1/integrations/accounts/${encodeURIComponent(effectiveAccountId)}/sync`, {
          method: 'POST',
          body: JSON.stringify({
            connectionIds: chunk.map((a) => a.connectionId),
            syncWindowDays: input.syncWindowDays,
            historyMode: input.historyMode,
            ...(input.historyMode === 'custom_range' && input.sinceDate && input.untilDate ? { sinceDate: input.sinceDate, untilDate: input.untilDate } : {}),
            ...(input.selectedDatasets?.length ? { selectedDatasets: input.selectedDatasets } : {}),
            mode: 'initial',
          }),
          redirectOnForbidden: false,
        });
        if (!input.isActive()) return null;
        syncTriggered.push(...(syncRes.triggered ?? []));
        syncFailed.push(...(syncRes.failed ?? []));
      } catch (syncErr) {
        const code = input.extractCode(syncErr) ?? 'SYNC_UNAVAILABLE';
        const message = input.extractMessage(syncErr, 'Không thể khởi chạy đồng bộ tự động.');
        for (const a of chunk) syncFailed.push({ connectionId: a.connectionId, resourceId: a.resourceId, code, message });
      }
      syncedCount += chunk.length;
    }
  }
  return { effectiveAccountId, resolvedConnectorId, batchCount: resourceBatches.length, activated, failed, syncTriggered, syncFailed };
}

export interface TruthfulSyncOverview {
  readonly overallPhase: 'completed' | 'in_progress' | 'partial' | 'failed' | 'bound_only';
  readonly headline: string;
  readonly selectedCount: number;
  readonly activatedCount: number;
  readonly bindFailedCount: number;
  readonly completedSyncCount: number;
  readonly inProgressSyncCount: number;
  readonly partialSyncCount: number;
  readonly failedSyncCount: number;
  readonly totalRecordsAcquired: number;
  readonly totalRecordsPersisted: number;
}

export function summarizeAccountActivationOutcome(input: {
  readonly platformName: string;
  readonly selectedCount?: number;
  readonly activatedCount: number;
  readonly bindFailedCount: number;
  readonly syncTriggered: readonly { readonly state: string; readonly recordsAcquired?: number | null; readonly recordsPersisted?: number | null }[];
  readonly syncFailedCount: number;
}): TruthfulSyncOverview {
  const selectedCount = input.selectedCount ?? (input.activatedCount + input.bindFailedCount);
  let completedSyncCount = 0; let inProgressSyncCount = 0; let partialSyncCount = 0;
  let failedSyncCount = input.syncFailedCount; let totalRecordsAcquired = 0; let totalRecordsPersisted = 0;
  for (const job of input.syncTriggered) {
    if (typeof job.recordsAcquired === 'number') totalRecordsAcquired += job.recordsAcquired;
    if (typeof job.recordsPersisted === 'number') totalRecordsPersisted += job.recordsPersisted;
    const st = String(job.state || '').toUpperCase();
    if (st === 'COMPLETED') completedSyncCount += 1;
    else if (st === 'PARTIAL') partialSyncCount += 1;
    else if (st === 'REQUESTED' || st === 'QUEUED' || st === 'RUNNING') inProgressSyncCount += 1;
    else if (st === 'FAILED' || st === 'RETRY_SCHEDULED' || st === 'REAUTHORIZATION_REQUIRED' || st === 'PAUSED') failedSyncCount += 1;
    else inProgressSyncCount += 1;
  }
  const base = { selectedCount, activatedCount: input.activatedCount, bindFailedCount: input.bindFailedCount, completedSyncCount, inProgressSyncCount, partialSyncCount, failedSyncCount, totalRecordsAcquired, totalRecordsPersisted };
  if (input.activatedCount === 0) return { ...base, overallPhase: 'failed', headline: `Chưa thể kích hoạt nguồn dữ liệu ${input.platformName}` };
  if (input.syncTriggered.length === 0 && failedSyncCount === 0) return { ...base, overallPhase: 'bound_only', headline: `Đã gắn ${input.activatedCount} nguồn ${input.platformName} — chờ khởi chạy đồng bộ` };
  if (inProgressSyncCount > 0) return { ...base, overallPhase: 'in_progress', headline: `Đã gắn ${input.activatedCount} nguồn ${input.platformName} · Đang đồng bộ (${completedSyncCount}/${input.activatedCount} xong)` };
  if (partialSyncCount > 0 || failedSyncCount > 0 || input.bindFailedCount > 0) {
    return {
      ...base,
      overallPhase: completedSyncCount === 0 && partialSyncCount === 0 ? 'failed' : 'partial',
      headline: completedSyncCount === 0 && partialSyncCount === 0
        ? `Đã gắn ${input.activatedCount} nguồn ${input.platformName} nhưng đồng bộ chưa thành công`
        : `Đồng bộ một phần ${input.platformName} (${completedSyncCount} hoàn tất, ${partialSyncCount} một phần, ${failedSyncCount + input.bindFailedCount} cần xử lý)`,
    };
  }
  return { ...base, overallPhase: 'completed', headline: `Đã kết nối & hoàn tất đồng bộ ${input.platformName}` };
}
