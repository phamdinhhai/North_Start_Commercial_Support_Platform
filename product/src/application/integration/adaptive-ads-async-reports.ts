import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError, type DurableAdaptiveRoute } from '../../ports/adaptive-acquisition';
import type { CrossRouteReconcilerPort } from '../../ports/adaptive-runtime-ports';
import { assertTikTokVersionCompatibility, type TikTokApiVersion } from './tiktok-native-reporting';
import { redactPiiRecursive } from './pancake-native-customer-context';

export type AdsAsyncOperationGrant = 'get_read_only' | 'async_report_task' | 'lead_task_create' | 'reporting_subscription';

export type AsyncReportMeteredFetch = <T = unknown>(req: {
  readonly url: string;
  readonly method: 'GET' | 'POST';
  readonly dataCategory: 'ads_insights' | 'ads_lead_forms';
  readonly operation: string;
  readonly body?: Record<string, unknown>;
  readonly headers?: Record<string, string>;
}) => Promise<T>;

export interface AsyncReportOutcome {
  readonly provider: 'meta-ads' | 'tiktok-ads';
  readonly taskId: string;
  readonly status: 'COMPLETED' | 'EXPIRED' | 'FAILED' | 'PARTIAL_POLL_BOUNDED';
  readonly pollsUsed: number;
  readonly rowsAcquired: number;
  readonly rowsPersisted: number;
  readonly leadsCreated: 0;
}

function stableVer(prefix: string, payload: unknown): string {
  return `${prefix}:${createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex').slice(0, 16)}`;
}

/**
 * W03-08 Native Meta Async Insights lifecycle (`POST /{ver}/{act}/insights` -> poll `report_run_id`
 * -> paginate `GET /{ver}/{report_run_id}/insights`). Strictly refuses GET-only grants with `403 FORBIDDEN`.
 */
export async function executeMetaAsyncInsightsReport(params: {
  readonly actor: AuthContext;
  readonly route: DurableAdaptiveRoute;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly baseOrigin: string;
  readonly metaApiVersion?: string;
  readonly grantedOperations: readonly AdsAsyncOperationGrant[];
  readonly partitionStart: string;
  readonly partitionEnd: string;
  readonly level?: 'account' | 'campaign' | 'adset' | 'ad';
  readonly maxPolls?: number;
  readonly maxPages?: number;
  readonly headers?: Record<string, string>;
  readonly meteredFetch: AsyncReportMeteredFetch;
}): Promise<AsyncReportOutcome> {
  if (!params.grantedOperations.includes('async_report_task')) {
    throw new DurableAdaptiveError('FORBIDDEN', 403, 'Meta async insights POST refused under GET-only grant');
  }
  const ver = params.metaApiVersion ?? 'v25.0';
  const adAccountId = params.route.accountOrResource;
  const maxPolls = Math.max(1, Math.min(20, Math.trunc(params.maxPolls ?? 5)));
  const maxPages = Math.max(1, Math.min(25, Math.trunc(params.maxPages ?? 10)));

  const createRes = await params.meteredFetch<{ readonly report_run_id?: string }>({
    url: `${params.baseOrigin}/${ver}/${encodeURIComponent(adAccountId)}/insights`,
    method: 'POST',
    dataCategory: 'ads_insights',
    operation: 'async_report_task',
    headers: params.headers,
    body: {
      level: params.level ?? 'campaign',
      time_range: { since: params.partitionStart, until: params.partitionEnd },
      time_increment: 1,
    },
  });
  const reportRunId = typeof createRes.report_run_id === 'string' && createRes.report_run_id.trim() ? createRes.report_run_id.trim() : null;
  if (!reportRunId) {
    throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'Meta async insights create did not return report_run_id');
  }

  let pollsUsed = 0;
  let completed = false;
  for (let i = 0; i < maxPolls; i += 1) {
    pollsUsed += 1;
    const pollRes = await params.meteredFetch<{ readonly async_status?: string; readonly async_percent_completion?: number }>({
      url: `${params.baseOrigin}/${ver}/${encodeURIComponent(reportRunId)}`,
      method: 'GET',
      dataCategory: 'ads_insights',
      operation: 'async_report_task',
      headers: params.headers,
    });
    const st = String(pollRes.async_status ?? '');
    if (st === 'Job Completed') { completed = true; break; }
    if (st === 'Job Failed' || st === 'Job Skipped') {
      return Object.freeze({ provider: 'meta-ads', taskId: reportRunId, status: 'FAILED', pollsUsed, rowsAcquired: 0, rowsPersisted: 0, leadsCreated: 0 });
    }
    if (st === 'Job Expired') {
      return Object.freeze({ provider: 'meta-ads', taskId: reportRunId, status: 'EXPIRED', pollsUsed, rowsAcquired: 0, rowsPersisted: 0, leadsCreated: 0 });
    }
  }
  if (!completed) {
    return Object.freeze({ provider: 'meta-ads', taskId: reportRunId, status: 'PARTIAL_POLL_BOUNDED', pollsUsed, rowsAcquired: 0, rowsPersisted: 0, leadsCreated: 0 });
  }

  const nowIso = new Date().toISOString();
  let rowsAcquired = 0;
  let rowsPersisted = 0;
  let after: string | null = null;
  for (let p = 0; p < maxPages; p += 1) {
    const u = new URL(`/${ver}/${encodeURIComponent(reportRunId)}/insights`, params.baseOrigin);
    if (after) u.searchParams.set('after', after);
    const pageRes = await params.meteredFetch<{ readonly data?: readonly Record<string, unknown>[]; readonly paging?: { readonly cursors?: { readonly after?: string } } }>({
      url: u.toString(),
      method: 'GET',
      dataCategory: 'ads_insights',
      operation: 'async_report_task',
      headers: params.headers,
    });
    const rows = Array.isArray(pageRes.data) ? pageRes.data : [];
    for (const row of rows) {
      rowsAcquired += 1;
      const cid = String(row.campaign_id ?? row.adset_id ?? row.ad_id ?? 'unknown');
      const day = String(row.date_start ?? params.partitionStart).slice(0, 10);
      const fields = {
        asyncReportRunId: reportRunId,
        entityId: cid,
        campaignId: String(row.campaign_id ?? cid),
        currency: String(row.account_currency ?? row.currency ?? 'USD'),
        spend: row.spend != null ? String(row.spend) : null,
        impressions: row.impressions != null ? String(row.impressions) : null,
        clicks: row.clicks != null ? String(row.clicks) : null,
        conversions: row.conversions != null ? String(row.conversions) : null,
      };
      await params.reconciler.ingest(params.actor, {
        routeId: params.route.routeId, routeFamily: 'native_bulk_scheduled_export', authorityPrecedence: 95,
        provider: 'meta-ads', accountOrResource: adAccountId, objectType: 'ads_reporting_observation',
        nativeKey: `async:${reportRunId}:${cid}:${day}`, partitionDay: day,
        occurredAt: `${day}T00:00:00.000Z`, effectiveAt: nowIso,
        sourceVersion: stableVer('meta-async', fields), lifecycleAction: 'upsert',
        fields, rawPayload: row,
      });
      rowsPersisted += 1;
    }
    const nextAfter = pageRes.paging?.cursors?.after ?? null;
    if (!nextAfter || nextAfter === after) break;
    after = nextAfter;
  }
  return Object.freeze({ provider: 'meta-ads', taskId: reportRunId, status: 'COMPLETED', pollsUsed, rowsAcquired, rowsPersisted, leadsCreated: 0 });
}

/**
 * W04-08 Native TikTok Async Report lifecycle (`POST /open_api/{ver}/report/task/create/`
 * -> poll `/report/task/check/` -> download). Refuses GET-only grants with `403 FORBIDDEN`.
 */
export async function executeTikTokAsyncReportTask(params: {
  readonly actor: AuthContext;
  readonly route: DurableAdaptiveRoute;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly baseOrigin: string;
  readonly apiVersion?: TikTokApiVersion;
  readonly grantedOperations: readonly AdsAsyncOperationGrant[];
  readonly partitionStart: string;
  readonly partitionEnd: string;
  readonly maxPolls?: number;
  readonly headers?: Record<string, string>;
  readonly meteredFetch: AsyncReportMeteredFetch;
}): Promise<AsyncReportOutcome> {
  if (!params.grantedOperations.includes('async_report_task')) {
    throw new DurableAdaptiveError('FORBIDDEN', 403, 'TikTok async report task POST refused under GET-only grant');
  }
  const apiVersion = params.apiVersion ?? 'v1.3';
  const caps = assertTikTokVersionCompatibility(apiVersion, 'async_report_task');
  const advertiserId = params.route.accountOrResource;
  const maxPolls = Math.max(1, Math.min(20, Math.trunc(params.maxPolls ?? 5)));

  const createRes = await params.meteredFetch<{ readonly code?: number; readonly data?: { readonly task_id?: string } }>({
    url: `${params.baseOrigin}${caps.asyncTaskCreatePath}`,
    method: 'POST',
    dataCategory: 'ads_insights',
    operation: 'async_report_task',
    headers: params.headers,
    body: {
      advertiser_id: advertiserId,
      report_type: 'BASIC',
      start_date: params.partitionStart,
      end_date: params.partitionEnd,
    },
  });
  const taskId = typeof createRes.data?.task_id === 'string' && createRes.data.task_id.trim() ? createRes.data.task_id.trim() : null;
  if (createRes.code !== 0 || !taskId) {
    throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'TikTok async report create did not return task_id');
  }

  let pollsUsed = 0;
  let downloadRows: readonly Record<string, unknown>[] = [];
  let completed = false;
  for (let i = 0; i < maxPolls; i += 1) {
    pollsUsed += 1;
    const u = new URL(caps.asyncTaskCheckPath, params.baseOrigin);
    u.searchParams.set('advertiser_id', advertiserId);
    u.searchParams.set('task_id', taskId);
    const pollRes = await params.meteredFetch<{ readonly code?: number; readonly data?: { readonly status?: string; readonly list?: readonly Record<string, unknown>[] } }>({
      url: u.toString(),
      method: 'GET',
      dataCategory: 'ads_insights',
      operation: 'async_report_task',
      headers: params.headers,
    });
    if (pollRes.code !== 0) {
      throw new DurableAdaptiveError('PROVIDER_API_ERROR', 502, `TikTok async report check returned non-zero code ${String(pollRes.code)}`);
    }
    const st = String(pollRes.data?.status ?? '');
    if (st === 'SUCCESS') {
      completed = true;
      downloadRows = Array.isArray(pollRes.data?.list) ? pollRes.data!.list! : [];
      break;
    }
    if (st === 'FAILED') {
      return Object.freeze({ provider: 'tiktok-ads', taskId, status: 'FAILED', pollsUsed, rowsAcquired: 0, rowsPersisted: 0, leadsCreated: 0 });
    }
    if (st === 'EXPIRED') {
      return Object.freeze({ provider: 'tiktok-ads', taskId, status: 'EXPIRED', pollsUsed, rowsAcquired: 0, rowsPersisted: 0, leadsCreated: 0 });
    }
  }
  if (!completed) {
    return Object.freeze({ provider: 'tiktok-ads', taskId, status: 'PARTIAL_POLL_BOUNDED', pollsUsed, rowsAcquired: 0, rowsPersisted: 0, leadsCreated: 0 });
  }

  const nowIso = new Date().toISOString();
  let rowsPersisted = 0;
  for (const row of downloadRows) {
    const dims = (row.dimensions && typeof row.dimensions === 'object' ? row.dimensions : row) as Record<string, unknown>;
    const metrics = (row.metrics && typeof row.metrics === 'object' ? row.metrics : row) as Record<string, unknown>;
    const cid = String(dims.campaign_id ?? 'unknown');
    const day = String(dims.stat_time_day ?? params.partitionStart).slice(0, 10);
    const fields = {
      asyncTaskId: taskId,
      entityId: cid,
      campaignId: cid,
      currency: String(metrics.currency ?? 'VND'),
      spend: metrics.spend != null ? String(metrics.spend) : null,
      impressions: metrics.impressions != null ? String(metrics.impressions) : null,
      clicks: metrics.clicks != null ? String(metrics.clicks) : null,
      conversions: metrics.conversion != null ? String(metrics.conversion) : null,
    };
    await params.reconciler.ingest(params.actor, {
      routeId: params.route.routeId, routeFamily: 'native_bulk_scheduled_export', authorityPrecedence: 95,
      provider: 'tiktok-ads', accountOrResource: advertiserId, objectType: 'ads_reporting_observation',
      nativeKey: `async:${taskId}:${cid}:${day}`, partitionDay: day,
      occurredAt: `${day}T00:00:00.000Z`, effectiveAt: nowIso,
      sourceVersion: stableVer('tt-async', fields), lifecycleAction: 'upsert',
      fields, rawPayload: row,
    });
    rowsPersisted += 1;
  }
  return Object.freeze({ provider: 'tiktok-ads', taskId, status: 'COMPLETED', pollsUsed, rowsAcquired: downloadRows.length, rowsPersisted, leadsCreated: 0 });
}

/**
 * W04-07 Native TikTok Instant Form Lead Task Create & Download (`POST /open_api/v1.3/page/lead/task/`
 * -> download). Strictly gated by `lead_task_create`, masks PII when `allowContactPii === false`,
 * and creates ZERO commercial Leads directly (I-01/W05-02).
 */
export async function executeTikTokLeadTaskDownload(params: {
  readonly actor: AuthContext;
  readonly route: DurableAdaptiveRoute;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly baseOrigin: string;
  readonly pageId: string;
  readonly grantedOperations: readonly AdsAsyncOperationGrant[];
  readonly allowContactPii?: boolean;
  readonly headers?: Record<string, string>;
  readonly meteredFetch: AsyncReportMeteredFetch;
}): Promise<AsyncReportOutcome & { readonly maskedPiiPathsCount: number }> {
  if (!params.grantedOperations.includes('lead_task_create')) {
    throw new DurableAdaptiveError('FORBIDDEN', 403, 'TikTok lead task POST refused without explicit lead_task_create grant');
  }
  const advertiserId = params.route.accountOrResource;
  const createRes = await params.meteredFetch<{ readonly code?: number; readonly data?: { readonly task_id?: string } }>({
    url: `${params.baseOrigin}/open_api/v1.3/page/lead/task/`,
    method: 'POST',
    dataCategory: 'ads_lead_forms',
    operation: 'lead_task_create',
    headers: params.headers,
    body: { advertiser_id: advertiserId, page_id: params.pageId },
  });
  const taskId = typeof createRes.data?.task_id === 'string' && createRes.data.task_id.trim() ? createRes.data.task_id.trim() : null;
  if (createRes.code !== 0 || !taskId) {
    throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'TikTok lead task create did not return task_id');
  }
  const u = new URL('/open_api/v1.3/page/lead/task/download/', params.baseOrigin);
  u.searchParams.set('advertiser_id', advertiserId);
  u.searchParams.set('task_id', taskId);
  const dlRes = await params.meteredFetch<{ readonly code?: number; readonly data?: { readonly list?: readonly Record<string, unknown>[] } }>({
    url: u.toString(),
    method: 'GET',
    dataCategory: 'ads_lead_forms',
    operation: 'lead_task_create',
    headers: params.headers,
  });
  if (dlRes.code !== 0) {
    throw new DurableAdaptiveError('PROVIDER_API_ERROR', 502, `TikTok lead task download returned non-zero code ${String(dlRes.code)}`);
  }
  const rows = Array.isArray(dlRes.data?.list) ? dlRes.data!.list! : [];
  const allowPii = params.allowContactPii === true;
  const maskedPaths: string[] = [];
  const nowIso = new Date().toISOString();
  let rowsPersisted = 0;

  for (const row of rows) {
    const leadSubmissionId = String(row.lead_id ?? row.id ?? '').trim();
    if (!leadSubmissionId) continue;
    const safeRow = allowPii ? row : redactPiiRecursive(row, maskedPaths, `tt_lead.${leadSubmissionId}`);
    const day = String(row.create_time ?? nowIso).slice(0, 10);
    await params.reconciler.ingest(params.actor, {
      routeId: params.route.routeId, routeFamily: 'native_bulk_scheduled_export', authorityPrecedence: 95,
      provider: 'tiktok-ads', accountOrResource: advertiserId, objectType: 'lead_form_submission',
      nativeKey: `tt-lead:${params.pageId}:${leadSubmissionId}`, partitionDay: day,
      occurredAt: nowIso, effectiveAt: nowIso,
      sourceVersion: stableVer('tt-lead', { leadSubmissionId, safeRow }), lifecycleAction: 'upsert',
      fields: {
        stream: 'tiktok.lead_forms',
        taskId,
        pageId: params.pageId,
        leadSubmissionId,
        piiAuthorized: allowPii,
        aiTrainingAuthorized: false,
      },
      rawPayload: safeRow,
    });
    rowsPersisted += 1;
  }
  return Object.freeze({
    provider: 'tiktok-ads',
    taskId,
    status: 'COMPLETED',
    pollsUsed: 1,
    rowsAcquired: rows.length,
    rowsPersisted,
    leadsCreated: 0,
    maskedPiiPathsCount: maskedPaths.length,
  });
}
