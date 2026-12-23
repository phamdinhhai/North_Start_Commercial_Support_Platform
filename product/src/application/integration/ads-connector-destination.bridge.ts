/**
 * Ads Destination Convergence Bridge (§4-§6, §8 / W8-B3).
 *
 * Bridges all 6 UIF Ads Connectors to the canonical `AdsReportingStore` with:
 * - Strict discovery preview vs valid reporting observation vs malformed/quarantined row accounting
 * - Stable `dimensions: { entityLevel, nativeResourceId }` decoupled from display metadata
 * - Append-only metric revision & context conflict recording via `store.revise`
 * - Post-persistence checkpoint advancement ONLY when `invalidReportingRows === 0 && failedRecords === 0 && quarantinedRows === 0`
 * - Incremental window lookup & optimistic checkpoint lease fencing
 */

import { isDeepStrictEqual } from 'node:util';
import type { AdsEntityMetadataInput, AdsMetadataEntityLevel, AdsReportingProvider, AdsReportingStore } from '../../ports/ads-reporting';
import type {
  ConnectorCheckpointKey,
  ConnectorCheckpointLease,
  ConnectorCheckpointStorePort,
} from '../../ports/connector-destination';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import { classifyAdsRow, type ParsedReportingRow } from './ads-reporting-row-parser';
import {
  readIncrementalWindow,
  withCheckpointLease,
  type IncrementalWindow,
} from './connector-checkpoint-window';
import { canAdvanceSyncCheckpoint, classifyConnectorSyncOutcome, type ConnectorSyncOutcome } from './connector-sync-outcome';

export type SupportedAdsConnectorId =
  | 'meta-ads-mcp'
  | 'meta-ads-oauth'
  | 'meta-system-user-token'
  | 'google-ads-oauth'
  | 'google-ads-mcp'
  | 'google-ads-service-account'
  | 'tiktok-ads-oauth'
  | 'tiktok-ads-mcp';

export interface AdsBridgePersistInput {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly connectorId: SupportedAdsConnectorId;
  readonly provider: AdsReportingProvider;
  readonly advertiserScope: string;
  readonly credentialVersion: number;
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly rows: readonly unknown[];
  readonly accountCurrency?: string | null;
  readonly accountTimezone?: string | null;
  readonly attributionContext?: string | Record<string, unknown> | null;
  readonly queryShape: string;
  readonly syncedAt: string;
  readonly truncated?: boolean;
  readonly checkpointLease?: ConnectorCheckpointLease | null;
}

export interface AdsBridgePersistResult {
  readonly recordsFetched: number;
  readonly reportingRowsDetected: number;
  readonly validReportingRows: number;
  readonly invalidReportingRows: number;
  readonly quarantinedRows: number;
  readonly recordsPersisted: number;
  readonly newlyAdmitted: number;
  readonly duplicates: number;
  readonly revisedObservations: number;
  readonly contextConflicts: number;
  readonly failedRecords: number;
  readonly syncOutcome: ConnectorSyncOutcome;
  readonly cursorWatermark: string | null;
  readonly checkpointAdvanced: boolean;
  readonly destinationConfigured: boolean;
  readonly mode: 'reporting_observations' | 'campaign_discovery_preview' | 'unconfigured_destination' | 'empty';
}

function isAuthFenceError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return msg.includes('CREDENTIAL_FENCE_CONFLICT') || msg.includes('BINDING_NOT_FOUND') || msg.includes('CREDENTIAL_REVOKED');
}

function emptyResult(
  recordsFetched: number,
  syncOutcome: ConnectorSyncOutcome,
  cursorWatermark: string | null,
  destinationConfigured: boolean,
  mode: AdsBridgePersistResult['mode'],
): AdsBridgePersistResult {
  return {
    recordsFetched,
    reportingRowsDetected: 0,
    validReportingRows: 0,
    invalidReportingRows: 0,
    quarantinedRows: 0,
    recordsPersisted: 0,
    newlyAdmitted: 0,
    duplicates: 0,
    revisedObservations: 0,
    contextConflicts: 0,
    failedRecords: 0,
    syncOutcome,
    cursorWatermark,
    checkpointAdvanced: false,
    destinationConfigured,
    mode,
  };
}

export class AdsConnectorDestinationBridge {
  constructor(
    private readonly store: AdsReportingStore | null = null,
    private readonly checkpoints: ConnectorCheckpointStorePort | null = null,
  ) {}

  async readCheckpointWatermark(
    workspaceId: string,
    connectionId: string,
    connectorId: SupportedAdsConnectorId,
    advertiserScope: string,
  ): Promise<string | null> {
    if (!this.checkpoints) return null;
    const cp = await this.checkpoints.getCheckpoint({ workspaceId, connectionId, connectorId, resourceScope: advertiserScope });
    return cp?.cursorWatermark ?? null;
  }

  async readIncrementalWindow(
    key: ConnectorCheckpointKey,
    options: { readonly now?: Date; readonly lookbackDays?: number } = {},
  ): Promise<IncrementalWindow> {
    return readIncrementalWindow(this.checkpoints, key, {
      strategy: 'reporting_window',
      ...(options.now ? { now: options.now } : {}),
      ...(options.lookbackDays !== undefined ? { lookbackDays: options.lookbackDays } : {}),
    });
  }

  async withCheckpointLease<T>(
    key: ConnectorCheckpointKey,
    owner: string,
    ttlMs: number,
    fn: (lease: ConnectorCheckpointLease | null) => Promise<T>,
    now?: Date,
  ): Promise<T> {
    return withCheckpointLease(this.checkpoints, key, owner, ttlMs, fn, now);
  }

  async persistBatch(ctx: AdsBridgePersistInput): Promise<AdsBridgePersistResult> {
    const recordsFetched = ctx.rows.length;

    if (!this.store) {
      return emptyResult(
        recordsFetched,
        classifyConnectorSyncOutcome({ state: 'COMPLETED', destinationConfigured: false, recordsFetched, recordsPersisted: 0, newlyAdmitted: 0 }),
        null,
        false,
        'unconfigured_destination',
      );
    }

    if (recordsFetched === 0) {
      const prior = await this.readCheckpointWatermark(ctx.workspaceId, ctx.connectionId, ctx.connectorId, ctx.advertiserScope);
      return emptyResult(0, 'empty_provider_result', prior, true, 'empty');
    }

    const parsedRows: ParsedReportingRow[] = [];
    let invalidReportingRows = 0;
    for (const row of ctx.rows) {
      const classified = classifyAdsRow(ctx, row);
      if (classified.kind === 'valid_reporting') {
        parsedRows.push(classified.parsed);
      } else if (classified.kind === 'malformed_reporting') {
        invalidReportingRows += 1;
      }
    }
    const quarantinedRows = invalidReportingRows;

    if (parsedRows.length === 0 && invalidReportingRows === 0) {
      return emptyResult(
        recordsFetched,
        classifyConnectorSyncOutcome({
          state: 'COMPLETED',
          destinationConfigured: true,
          previewOnly: true,
          recordsFetched,
          recordsPersisted: 0,
          newlyAdmitted: 0,
        }),
        null,
        true,
        'campaign_discovery_preview',
      );
    }

    let recordsPersisted = 0;
    let newlyAdmitted = 0;
    let duplicates = 0;
    let revisedObservations = 0;
    let contextConflicts = 0;
    let failedRecords = 0;
    let reauthRequired = false;
    let maxPeriodEnd: string | null = null;
    const metadataEntries = new Map<string, AdsEntityMetadataInput>();

    const collectMeta = (parsed: ParsedReportingRow) => {
      const p = parsed.provenance;
      const d = parsed.input.dimensions;
      const rawLevel = String(d.entityLevel ?? 'campaign').toLowerCase();
      const entityLevel: AdsMetadataEntityLevel = rawLevel === 'ad_set' || rawLevel === 'adset' ? 'ad_set'
        : rawLevel === 'adgroup' || rawLevel === 'ad_group' ? 'adgroup'
          : rawLevel === 'ad' ? 'ad' : rawLevel === 'account' ? 'account' : 'campaign';
      const entityId = parsed.input.nativeResourceId.split('/').pop() || parsed.input.nativeResourceId;
      const entityName = entityLevel === 'ad_set' || entityLevel === 'adgroup'
        ? (typeof p.adsetName === 'string' ? p.adsetName : null)
        : entityLevel === 'ad'
          ? (typeof p.adName === 'string' ? p.adName : null)
          : (typeof p.campaignName === 'string' ? p.campaignName : null);
      const status = typeof p.campaignStatus === 'string' ? p.campaignStatus : null;
      const objective = typeof p.objective === 'string' ? p.objective : null;
      const campaignType = typeof p.campaignType === 'string' ? p.campaignType : null;
      const parentEntityId = typeof d.parentEntityId === 'string' ? d.parentEntityId : (typeof p.parentEntityId === 'string' ? p.parentEntityId : null);
      const explicitCampaignId = typeof p.campaignId === 'string' ? p.campaignId : (typeof d.campaignId === 'string' ? d.campaignId : null);
      const resolvedCampaignId = entityLevel === 'campaign'
        ? entityId
        : (explicitCampaignId ?? (entityLevel === 'ad_set' || entityLevel === 'adgroup' ? parentEntityId : null));
      if (!entityName && !status && !objective && !campaignType && !parentEntityId) return;
      const key = `${parsed.input.provider}:${parsed.input.advertiserScope}:${entityLevel}:${entityId}`;
      metadataEntries.set(key, {
        workspaceId: parsed.input.workspaceId,
        provider: parsed.input.provider,
        advertiserScope: parsed.input.advertiserScope,
        entityLevel,
        entityId,
        nativeResourceId: parsed.input.nativeResourceId,
        parentEntityId,
        campaignId: resolvedCampaignId,
        entityName,
        status,
        objective,
        campaignType,
        currency: parsed.input.currency,
        accountTimezone: parsed.input.accountTimezone,
        sourceUpdatedAt: ctx.syncedAt,
      });
    };

    for (const parsed of parsedRows) {
      try {
        if (this.store.admitReportingRow) {
          const admission = await this.store.admitReportingRow(parsed.input, parsed.nativeDeliveryId, parsed.provenance);
          recordsPersisted += 1;
          if (admission.duplicate) duplicates += 1;
          else newlyAdmitted += 1;
          if (admission.revised) revisedObservations += 1;
          if (admission.contextConflict) contextConflicts += 1;
          if (maxPeriodEnd === null || parsed.input.periodEnd > maxPeriodEnd) maxPeriodEnd = parsed.input.periodEnd;
          collectMeta(parsed);
          continue;
        }
        const observation = await this.store.record(parsed.input);
        const delivery = await this.store.recordDelivery(observation.id, parsed.input.workspaceId, parsed.nativeDeliveryId, parsed.provenance);
        recordsPersisted += 1;
        if (delivery.duplicate) {
          duplicates += 1;
        } else {
          const metricsChanged = !isDeepStrictEqual(observation.metrics, parsed.input.metrics);
          const contextChanged = !isDeepStrictEqual(observation.contextDigest, parsed.input.contextDigest);
          if (metricsChanged || contextChanged) {
            const rev = await this.store.revise(observation.id, parsed.input.metrics, parsed.input.contextDigest);
            if (metricsChanged && rev.revision > 0) revisedObservations += 1;
            if (rev.conflict) contextConflicts += 1;
          }
          newlyAdmitted += 1;
        }
        if (maxPeriodEnd === null || parsed.input.periodEnd > maxPeriodEnd) maxPeriodEnd = parsed.input.periodEnd;
        collectMeta(parsed);
      } catch (error) {
        failedRecords += 1;
        if (isAuthFenceError(error)) reauthRequired = true;
      }
    }

    if (metadataEntries.size > 0 && typeof this.store.upsertEntityMetadata === 'function') {
      try {
        await this.store.upsertEntityMetadata([...metadataEntries.values()]);
      } catch {
        // Metadata cache upsert is best-effort and must not invalidate persisted canonical observations.
      }
    }

    const totalUnpersistedErrors = failedRecords + invalidReportingRows;
    const isTruncated = ctx.truncated === true;
    const syncOutcome = classifyConnectorSyncOutcome({
      state: reauthRequired
        ? 'REAUTHORIZATION_REQUIRED'
        : (isTruncated || (totalUnpersistedErrors > 0 && recordsPersisted > 0))
          ? 'PARTIAL'
          : 'COMPLETED',
      destinationConfigured: true,
      recordsFetched: parsedRows.length + invalidReportingRows,
      recordsPersisted,
      newlyAdmitted,
      duplicates,
      failedRecords: totalUnpersistedErrors,
    });

    let cursorWatermark: string | null = null;
    let checkpointAdvanced = false;
    // HARD INVARIANT (§8): NEVER advance completeness checkpoint when truncated or malformed/failed/quarantined rows exist.
    if (
      !isTruncated &&
      invalidReportingRows === 0 &&
      failedRecords === 0 &&
      quarantinedRows === 0 &&
      canAdvanceSyncCheckpoint(syncOutcome) &&
      maxPeriodEnd !== null
    ) {
      cursorWatermark = `${ctx.provider}:period:${maxPeriodEnd}`;
      if (this.checkpoints) {
        await this.checkpoints.advanceCheckpoint(
          { workspaceId: ctx.workspaceId, connectionId: ctx.connectionId, connectorId: ctx.connectorId, resourceScope: ctx.advertiserScope },
          {
            cursorWatermark,
            cursorStrategy: 'reporting_window',
            recordsPersistedDelta: newlyAdmitted,
            syncOutcome,
            leaseOwner: ctx.checkpointLease?.leaseOwner ?? null,
            leaseToken: ctx.checkpointLease?.leaseToken ?? null,
            updatedAt: ctx.syncedAt,
          },
        );
        checkpointAdvanced = true;
      }
    }

    return {
      recordsFetched,
      reportingRowsDetected: parsedRows.length,
      validReportingRows: parsedRows.length,
      invalidReportingRows,
      quarantinedRows,
      recordsPersisted,
      newlyAdmitted,
      duplicates,
      revisedObservations,
      contextConflicts,
      failedRecords,
      syncOutcome,
      cursorWatermark,
      checkpointAdvanced,
      destinationConfigured: true,
      mode: 'reporting_observations',
    };
  }
}

export function formatAdsSyncNextAction(connectorLabel: string, result: AdsBridgePersistResult): string {
  if (!result.destinationConfigured) {
    return `Chỉ đọc/đếm (chưa lưu vào kho đích AdsReportingStore, recordsPersisted=0/${result.recordsFetched}, outcome=${result.syncOutcome}): đã đọc ${result.recordsFetched} bản ghi ${connectorLabel} (phân bổ MM-1 giữ nguyên UNKNOWN); độ đầy đủ là UNKNOWN.`;
  }
  if (result.mode === 'campaign_discovery_preview') {
    return `Khám phá chiến dịch chỉ đọc (chưa có dữ liệu báo cáo kỳ/tiền tệ/chỉ số để lưu vào AdsReportingStore, recordsPersisted=0/${result.recordsFetched}, outcome=${result.syncOutcome}): đã đọc ${result.recordsFetched} chiến dịch ${connectorLabel} (phân bổ MM-1 giữ nguyên UNKNOWN); độ đầy đủ là UNKNOWN.`;
  }
  if (result.syncOutcome === 'persisted_new_records') {
    return `Đã đồng bộ bền vững ${result.newlyAdmitted} bản ghi báo cáo mới (${result.revisedObservations} cập nhật chỉ số, ${result.duplicates} trùng, recordsPersisted=${result.recordsPersisted}/${result.recordsFetched}, outcome=${result.syncOutcome}) từ ${connectorLabel} vào AdsReportingStore (phân bổ MM-1 giữ nguyên UNKNOWN); độ đầy đủ là UNKNOWN.`;
  }
  if (result.syncOutcome === 'replayed_no_new_records') {
    return `Không có bản ghi báo cáo mới (${result.duplicates} bản ghi trùng đã được đối chiếu, recordsPersisted=${result.recordsPersisted}/${result.recordsFetched}, outcome=${result.syncOutcome}) từ ${connectorLabel}; phân bổ MM-1 giữ nguyên UNKNOWN.`;
  }
  if (result.syncOutcome === 'empty_provider_result') {
    return `Đã hoàn tất truy vấn ${connectorLabel} nhưng nhà cung cấp chưa trả về dòng báo cáo nào (outcome=${result.syncOutcome}); phân bổ MM-1 giữ nguyên UNKNOWN.`;
  }
  const invalidDetail = result.invalidReportingRows > 0 ? `, invalid=${result.invalidReportingRows}, quarantined=${result.quarantinedRows}` : '';
  return `Đồng bộ ${connectorLabel} kết thúc với trạng thái ${result.syncOutcome} (recordsPersisted=${result.recordsPersisted}/${result.recordsFetched}, failed=${result.failedRecords}${invalidDetail}); phân bổ MM-1 giữ nguyên UNKNOWN.`;
}
