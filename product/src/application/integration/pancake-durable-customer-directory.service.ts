import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError, type DurableAdaptiveRoute } from '../../ports/adaptive-acquisition';
import type {
  AdaptiveAcquisitionStorePort,
  AdaptiveConnectorDispatchResult,
  CrossRouteReconcilerPort,
} from '../../ports/adaptive-runtime-ports';
import {
  fetchPancakeCustomerDirectory,
  PANCAKE_PAGE_CUSTOMERS_MAX_PAGE_SIZE,
  type PancakeCustomerDirectoryRecord,
} from './pancake-native-customer-context';
import type { ResolvedPancakeGrantScope } from './adaptive-grant-scope';

export interface PancakeCustomerDirectoryCheckpoint {
  readonly version: 1;
  readonly nextPageNumber: number;
  readonly pagesCompleted: number;
  readonly reportedTotal: number | null;
  readonly cumulativeAcquired: number;
  readonly cumulativePersisted: number;
  readonly cumulativeQuarantined: number;
  readonly sinceSec: number;
  readonly untilSec: number;
  readonly completed: boolean;
}

export type CanonicalCustomerProjector = (
  actor: AuthContext,
  record: PancakeCustomerDirectoryRecord,
) => Promise<{ readonly customerId: string; readonly created: boolean }>;

function parseCustomerCheckpoint(raw: string | null, sinceSec: number, untilSec: number): PancakeCustomerDirectoryCheckpoint {
  if (raw) {
    try {
      const p = JSON.parse(raw) as Partial<PancakeCustomerDirectoryCheckpoint>;
      if (p && p.version === 1 && typeof p.nextPageNumber === 'number' && p.nextPageNumber >= 1) {
        return {
          version: 1,
          nextPageNumber: Math.trunc(p.nextPageNumber),
          pagesCompleted: Math.max(0, Math.trunc(p.pagesCompleted ?? 0)),
          reportedTotal: typeof p.reportedTotal === 'number' ? p.reportedTotal : null,
          cumulativeAcquired: Math.max(0, Math.trunc(p.cumulativeAcquired ?? 0)),
          cumulativePersisted: Math.max(0, Math.trunc(p.cumulativePersisted ?? 0)),
          cumulativeQuarantined: Math.max(0, Math.trunc(p.cumulativeQuarantined ?? 0)),
          sinceSec: typeof p.sinceSec === 'number' ? p.sinceSec : sinceSec,
          untilSec: typeof p.untilSec === 'number' ? p.untilSec : untilSec,
          completed: p.completed === true,
        };
      }
    } catch { /* start fresh */ }
  }
  return {
    version: 1, nextPageNumber: 1, pagesCompleted: 0, reportedTotal: null,
    cumulativeAcquired: 0, cumulativePersisted: 0, cumulativeQuarantined: 0,
    sinceSec, untilSec, completed: false,
  };
}

/**
 * §1 Separate Durable Pancake Customer Directory Stream (`objectType = 'customer_profile'`).
 * Preserves the 4-page enrichment ceiling inside bounded conversation qualification while giving
 * full Customer Directory crawls persistent PG16 `adaptive_acquisition_job` continuation across
 * restarts, distinct provider-ID reconciliation (I-06 no auto-merge), grant-gated recursive PII
 * masking, optional canonical CRM customer projection, and ZERO fabricated Leads (I-01).
 */
export async function executePancakeDurableCustomerDirectoryJob(params: {
  readonly actor: AuthContext;
  readonly route: DurableAdaptiveRoute;
  readonly workerId: string;
  readonly executionMode: 'offline_fixture' | 'live_authorized';
  readonly grantScope: ResolvedPancakeGrantScope | null;
  readonly partitionStart: string | null;
  readonly partitionEnd: string | null;
  readonly pageSize?: number;
  readonly maxPagesPerRun?: number;
  readonly existingJobId?: string;
  readonly idempotencySalt?: string;
  readonly stats: { requests: number; bytes: number };
  readonly acquisition: AdaptiveAcquisitionStorePort;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly fetchPage: (req: {
    readonly pageId: string; readonly sinceSec: number; readonly untilSec: number;
    readonly pageNumber: number; readonly pageSize: number;
  }) => Promise<{ readonly customers?: readonly Record<string, unknown>[]; readonly total?: number | null }>;
  readonly projectCanonicalCustomer?: CanonicalCustomerProjector;
}): Promise<AdaptiveConnectorDispatchResult & { readonly checkpoint: PancakeCustomerDirectoryCheckpoint }> {
  if (params.grantScope?.allowCustomerDirectory === false) {
    throw new DurableAdaptiveError('GRANT_DATA_CATEGORY_DENIED', 403, 'Grant does not authorize customer_directory acquisition');
  }
  const pageId = params.route.accountOrResource;
  const nowSec = Math.floor(Date.now() / 1000);
  const sinceSec = params.grantScope?.sinceSec ?? (nowSec - 14 * 86400);
  const untilSec = params.grantScope?.untilSec ?? nowSec;
  const pageSize = Math.max(1, Math.min(PANCAKE_PAGE_CUSTOMERS_MAX_PAGE_SIZE, Math.trunc(params.pageSize ?? 100)));
  const maxPagesPerRun = Math.max(1, Math.min(50, Math.trunc(params.maxPagesPerRun ?? 10)));
  const allowContactPii = params.grantScope?.allowContactPii === true;

  const jobId = params.existingJobId
    ? params.existingJobId
    : (await params.acquisition.enqueueJob(params.actor, {
        routeId: params.route.routeId, mode: 'backfill', requiredScopes: ['customers.read'],
        executionMode: params.executionMode, requestedBy: 'human_operator',
        partitionStart: params.partitionStart, partitionEnd: params.partitionEnd,
        maxRetries: 10, idempotencySalt: params.idempotencySalt,
        operation: 'backfill', dataCategory: 'customer_directory',
      })).job.jobId;
  const leased = await params.acquisition.claimLease(params.actor, jobId, params.workerId, {
    executionMode: params.executionMode, requiredScopes: ['customers.read'],
    operation: 'backfill', dataCategory: 'customer_directory',
  });

  let cp = parseCustomerCheckpoint(leased.checkpointCursor, sinceSec, untilSec);
  if (!cp.completed) {
    const dir = await fetchPancakeCustomerDirectory({
      workspaceId: params.actor.workspaceId, accountId: pageId, pageId,
      sinceSec: cp.sinceSec, untilSec: cp.untilSec,
      pageSize, startPage: cp.nextPageNumber, maxPages: maxPagesPerRun,
      priorAcquiredCount: cp.cumulativeAcquired,
      allowContactPii, fetchPage: params.fetchPage,
    });
    const nowIso = new Date().toISOString();
    let persistedThisRun = 0;
    for (const rec of dir.records) {
      const nativeKey = rec.identity.pageCustomerId ?? rec.identity.psid ?? rec.identity.globalCustomerId ?? 'unknown';
      const versionHash = createHash('sha256')
        .update(JSON.stringify({
          id: rec.identity,
          name: rec.name,
          gender: rec.gender,
          phoneNumbers: rec.phoneNumbers,
          emails: rec.emails,
          notes: rec.notes,
          tags: rec.tags,
          updatedAt: rec.updatedAt,
          insertedAt: rec.insertedAt,
          avatarUrl: rec.avatarUrl,
          allowUseDataForTrainingAi: rec.allowUseDataForTrainingAi,
        }), 'utf8')
        .digest('hex')
        .slice(0, 16);
      const sourceOccurredAt = rec.updatedAt ?? rec.insertedAt ?? null;
      const sourceOccurredAtAuthority = rec.updatedAt
        ? 'provider_updated_at'
        : rec.insertedAt
          ? 'provider_inserted_at'
          : 'observed_fallback_missing_source_time';
      const projected = params.projectCanonicalCustomer
        ? await params.projectCanonicalCustomer(params.actor, rec)
        : null;
      await params.reconciler.ingest(params.actor, {
        routeId: params.route.routeId, routeFamily: params.route.routeFamily, authorityPrecedence: params.route.authorityPrecedence,
        provider: 'pancake', accountOrResource: pageId, objectType: 'customer_profile',
        nativeKey: params.executionMode === 'live_authorized' ? `live:cust:${nativeKey}` : `cust:${nativeKey}`,
        partitionDay: (sourceOccurredAt ?? nowIso).slice(0, 10),
        occurredAt: sourceOccurredAt ?? nowIso, effectiveAt: nowIso,
        sourceVersion: `cust:${versionHash}`, lifecycleAction: 'upsert',
        fields: {
          pageCustomerId: rec.identity.pageCustomerId ?? '__UNKNOWN__',
          psid: rec.identity.psid ?? '__UNKNOWN__',
          globalCustomerId: rec.identity.globalCustomerId ?? '__UNKNOWN__',
          globalCustomerScopeVerification: rec.identity.globalCustomerScopeVerification,
          mergeAuthority: rec.identity.mergeAuthority,
          displayName: rec.name ?? '__UNKNOWN__',
          gender: rec.gender ?? '__UNKNOWN__',
          sourceOccurredAt: sourceOccurredAt ?? '__UNKNOWN__',
          sourceOccurredAtAuthority,
          notesCount: rec.notes.length,
          tagsCount: rec.tags.length,
          piiAuthorized: allowContactPii,
          aiTrainingAuthorized: false,
          ...(projected ? { canonicalCustomerId: projected.customerId } : {}),
          executionNamespace: params.executionMode,
        },
        rawPayload: { identity: rec.identity, name: rec.name, gender: rec.gender, notes: rec.notes, tags: rec.tags, phoneNumbers: rec.phoneNumbers, emails: rec.emails, avatarUrl: rec.avatarUrl, sourceOccurredAt, sourceOccurredAtAuthority },
      });
      persistedThisRun += 1;
    }

    const done = !dir.providerDriftDetected && (dir.exhausted || dir.nextPageNumber === null);
    const completeness = dir.providerDriftDetected
      ? 'PARTIAL_PROVIDER_DRIFT'
      : done
        ? 'COMPLETED'
        : 'PARTIAL_BUDGET_BOUNDED';
    cp = {
      version: 1,
      nextPageNumber: dir.nextPageNumber ?? (cp.nextPageNumber + dir.pagesFetched),
      pagesCompleted: cp.pagesCompleted + dir.pagesFetched,
      reportedTotal: dir.reportedTotal ?? cp.reportedTotal,
      cumulativeAcquired: cp.cumulativeAcquired + dir.records.length,
      cumulativePersisted: cp.cumulativePersisted + persistedThisRun,
      cumulativeQuarantined: cp.cumulativeQuarantined + dir.invalidRecordsQuarantined,
      sinceSec: cp.sinceSec,
      untilSec: cp.untilSec,
      completed: done,
    };
    await params.acquisition.advanceCheckpoint(params.actor, {
      jobId: leased.jobId, workerId: params.workerId, fencingToken: leased.fencingToken,
      cursor: JSON.stringify(cp), nextStatus: done ? 'completed' : 'partial',
      executionReceipt: {
        executionMode: params.executionMode, stream: 'pancake.customer_profiles',
        pagesCompleted: cp.pagesCompleted, nextPageNumber: done ? null : cp.nextPageNumber,
        reportedTotal: cp.reportedTotal, cumulativeAcquired: cp.cumulativeAcquired,
        cumulativePersisted: cp.cumulativePersisted, leadsCreated: 0,
        completeness, providerDriftDetected: dir.providerDriftDetected, driftReason: dir.driftReason,
      },
    });
    return {
      jobId: leased.jobId, routeId: params.route.routeId, provider: 'pancake', executionMode: params.executionMode,
      outboundRequestsCount: params.stats.requests, outboundBytesCount: params.stats.bytes,
      recordsAcquired: cp.cumulativeAcquired, recordsPersisted: cp.cumulativePersisted,
      leadsCreated: 0,
      historyCompleteness: completeness,
      checkpoint: cp,
    };
  }

  return {
    jobId: leased.jobId, routeId: params.route.routeId, provider: 'pancake', executionMode: params.executionMode,
    outboundRequestsCount: params.stats.requests, outboundBytesCount: params.stats.bytes,
    recordsAcquired: cp.cumulativeAcquired, recordsPersisted: cp.cumulativePersisted,
    leadsCreated: 0,
    historyCompleteness: cp.completed ? 'COMPLETED' : 'PARTIAL_BUDGET_BOUNDED',
    checkpoint: cp,
  };
}
