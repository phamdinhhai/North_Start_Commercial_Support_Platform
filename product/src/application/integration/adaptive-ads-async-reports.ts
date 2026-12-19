import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError, type DurableAdaptiveRoute } from '../../ports/adaptive-acquisition';
import type { CrossRouteReconcilerPort } from '../../ports/adaptive-runtime-ports';
import { assertTikTokVersionCompatibility, type TikTokApiVersion } from './tiktok-native-reporting';
import { META_INSIGHTS_FIELDS } from './ads-protocol-helpers';
import { redactPiiRecursive } from './pancake-native-customer-context';
import { normalizeTimestamp } from './pancake-token-normalize';

import {
  assertIsoDate,
  assertValidIanaTimezone,
  normalizeMetaAsyncLevel,
  normalizeTikTokAsyncGrain,
  type AdsAsyncOperationGrant,
  type AsyncInsightProjectedRow,
  type AsyncReportMeteredFetch,
  type AsyncReportOutcome,
  type MetaAsyncReportLevel,
  type NormalizedAsyncReportGrain,
  type TikTokAsyncReportGrain,
} from './adaptive-ads-async-scope';
export {
  assertIsoDate,
  assertValidIanaTimezone,
  normalizeMetaAsyncLevel,
  normalizeTikTokAsyncGrain,
  type AdsAsyncOperationGrant,
  type AsyncInsightProjectedRow,
  type AsyncReportMeteredFetch,
  type AsyncReportOutcome,
  type MetaAsyncReportLevel,
  type NormalizedAsyncReportGrain,
  type TikTokAsyncReportGrain,
};

function stableVer(prefix: string, payload: unknown): string {
  return `${prefix}:${createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex').slice(0, 16)}`;
}

/**
 * W03-08 Native Meta Async Insights lifecycle (`POST /{ver}/{act}/insights` -> poll `report_run_id`
 * -> resumable cursor pagination `GET /{ver}/{report_run_id}/insights`).
 * Supports `existingTaskId` + `startAfterCursor` for crash/restart continuation without duplicate POSTs.
 * Refuses GET-only grants with `403 FORBIDDEN`.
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
  readonly accountTimezone: string;
  readonly accountCurrency?: string | null;
  readonly level: MetaAsyncReportLevel | 'ad_set';
  readonly existingTaskId?: string | null;
  readonly startAfterCursor?: string | null;
  readonly maxPolls?: number;
  readonly maxPages?: number;
  readonly headers?: Record<string, string>;
  readonly meteredFetch: AsyncReportMeteredFetch;
  readonly onInsightRow?: (row: AsyncInsightProjectedRow) => Promise<void>;
}): Promise<AsyncReportOutcome> {
  if (!params.grantedOperations.includes('async_report_task')) {
    throw new DurableAdaptiveError('FORBIDDEN', 403, 'Meta async insights POST refused under GET-only grant');
  }
  const partitionStart = assertIsoDate(params.partitionStart, 'ASYNC_REPORT_DATE_REQUIRED', 'partitionStart');
  const partitionEnd = assertIsoDate(params.partitionEnd, 'ASYNC_REPORT_DATE_REQUIRED', 'partitionEnd');
  if (partitionEnd < partitionStart) {
    throw new DurableAdaptiveError('ASYNC_REPORT_DATE_INVALID', 400, 'partitionEnd must be >= partitionStart');
  }
  const accountTimezone = assertValidIanaTimezone(params.accountTimezone);
  const { apiLevel, canonicalGrain } = normalizeMetaAsyncLevel(params.level);
  const ver = params.metaApiVersion ?? 'v25.0';
  const adAccountId = params.route.accountOrResource;
  const maxPolls = Math.max(1, Math.min(20, Math.trunc(params.maxPolls ?? 5)));
  const maxPages = Math.max(1, Math.min(25, Math.trunc(params.maxPages ?? 10)));
  let reportRunId = params.existingTaskId?.trim() || null;
  const resumedExistingTask = Boolean(reportRunId);
  if (!reportRunId) {
    const createRes = await params.meteredFetch<{ readonly report_run_id?: string }>({
      url: `${params.baseOrigin}/${ver}/${encodeURIComponent(adAccountId)}/insights`, method: 'POST', dataCategory: 'ads_insights', operation: 'async_report_task', headers: params.headers,
      body: { level: apiLevel, fields: META_INSIGHTS_FIELDS, time_range: { since: partitionStart, until: partitionEnd }, time_increment: 1 },
    });
    reportRunId = typeof createRes.report_run_id === 'string' && createRes.report_run_id.trim() ? createRes.report_run_id.trim() : null;
    if (!reportRunId) {
      throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'Meta async insights create did not return report_run_id');
    }
  }

  let pollsUsed = 0;
  let completed = Boolean(params.startAfterCursor);
  if (!completed) {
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
        return Object.freeze({ provider: 'meta-ads', taskId: reportRunId, status: 'FAILED', pollsUsed, pagesFetched: 0, nextAfterCursor: null, resumedExistingTask, rowsAcquired: 0, rowsPersisted: 0, leadsCreated: 0 });
      }
      if (st === 'Job Expired') {
        return Object.freeze({ provider: 'meta-ads', taskId: reportRunId, status: 'EXPIRED', pollsUsed, pagesFetched: 0, nextAfterCursor: null, resumedExistingTask, rowsAcquired: 0, rowsPersisted: 0, leadsCreated: 0 });
      }
    }
  }
  if (!completed) {
    return Object.freeze({ provider: 'meta-ads', taskId: reportRunId, status: 'PARTIAL_POLL_BOUNDED', pollsUsed, pagesFetched: 0, nextAfterCursor: null, resumedExistingTask, rowsAcquired: 0, rowsPersisted: 0, leadsCreated: 0 });
  }

  const nowIso = new Date().toISOString();
  let rowsAcquired = 0;
  let rowsPersisted = 0;
  let pagesFetched = 0;
  let after: string | null = params.startAfterCursor ?? null;
  let hasMore = false;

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
    pagesFetched += 1;
    const rows = Array.isArray(pageRes.data) ? pageRes.data : [];
    for (const row of rows) {
      rowsAcquired += 1;
      const rawEntityId = apiLevel === 'ad'
        ? row.ad_id
        : apiLevel === 'adset'
          ? row.adset_id
          : apiLevel === 'campaign'
            ? row.campaign_id
            : (row.account_id ?? adAccountId);
      const entityId = typeof rawEntityId === 'string' && rawEntityId.trim() ? rawEntityId.trim() : '';
      if (!entityId) {
        throw new DurableAdaptiveError('PROVIDER_ROW_ENTITY_MISSING', 502, `Meta async row missing native entity ID for level ${apiLevel}`);
      }
      const rawDateStart = typeof row.date_start === 'string' ? row.date_start.trim().slice(0, 10) : '';
      if (!rawDateStart) {
        throw new DurableAdaptiveError('PROVIDER_ROW_DATE_MISSING', 502, 'Meta async row missing native date_start; implicit partition fallback forbidden');
      }
      const dateStart = assertIsoDate(rawDateStart, 'PROVIDER_ROW_DATE_INVALID', 'row.date_start');
      const rawDateStop = typeof row.date_stop === 'string' && row.date_stop.trim() ? row.date_stop.trim().slice(0, 10) : dateStart;
      const dateEnd = assertIsoDate(rawDateStop, 'PROVIDER_ROW_DATE_INVALID', 'row.date_stop');
      const rawCurrency = String(row.account_currency ?? row.currency ?? params.accountCurrency ?? '').trim().toUpperCase();
      if (!rawCurrency) {
        throw new DurableAdaptiveError('PROVIDER_ROW_CURRENCY_MISSING', 502, 'Meta async row missing currency and no explicit accountCurrency provided');
      }
      const rowTz = typeof row.account_timezone === 'string' && row.account_timezone.trim()
        ? assertValidIanaTimezone(row.account_timezone)
        : accountTimezone;
      const campaignId = typeof row.campaign_id === 'string' && row.campaign_id.trim()
        ? row.campaign_id.trim()
        : (apiLevel === 'campaign' ? entityId : null);
      const spend = row.spend != null ? String(row.spend) : null;
      const impressions = row.impressions != null ? String(row.impressions) : null;
      const clicks = row.clicks != null ? String(row.clicks) : null;
      const conversions = row.conversions != null ? String(row.conversions) : null;
      const campaignName = typeof row.campaign_name === 'string' && row.campaign_name.trim() ? row.campaign_name.trim() : null;
      const adsetName = typeof row.adset_name === 'string' && row.adset_name.trim() ? row.adset_name.trim() : null;
      const adName = typeof row.ad_name === 'string' && row.ad_name.trim() ? row.ad_name.trim() : null;
      const fields = {
        asyncReportRunId: reportRunId, reportGrain: canonicalGrain, accountTimezone: rowTz,
        dateStart, dateEnd, entityId, campaignId, currency: rawCurrency, spend, impressions, clicks, conversions,
        ...(campaignName ? { campaignName } : {}), ...(adsetName ? { adsetName } : {}), ...(adName ? { adName } : {}),
      };
      await params.reconciler.ingest(params.actor, {
        routeId: params.route.routeId, routeFamily: 'native_bulk_scheduled_export', authorityPrecedence: 95,
        provider: 'meta-ads', accountOrResource: adAccountId, objectType: 'ads_reporting_observation',
        nativeKey: `async:${canonicalGrain}:${entityId}:${dateStart}:${dateEnd}`, partitionDay: dateStart,
        occurredAt: `${dateStart}T00:00:00.000Z`, effectiveAt: nowIso,
        sourceVersion: stableVer('meta-async', fields), lifecycleAction: 'upsert',
        fields, rawPayload: row,
      });
      if (params.onInsightRow) {
        await params.onInsightRow({
          provider: 'meta-ads', accountOrResource: adAccountId, reportGrain: canonicalGrain, accountTimezone: rowTz,
          entityId, campaignId, dateStart, dateEnd, currency: rawCurrency, spend, impressions, clicks, conversions, rawRow: row,
        });
      }
      rowsPersisted += 1;
    }
    const nextAfter = pageRes.paging?.cursors?.after ?? null;
    if (!nextAfter || nextAfter === after) {
      after = null;
      hasMore = false;
      break;
    }
    after = nextAfter;
    hasMore = true;
  }

  return Object.freeze({
    provider: 'meta-ads',
    taskId: reportRunId,
    status: hasMore ? 'PARTIAL_PAGE_BOUNDED' : 'COMPLETED',
    pollsUsed,
    pagesFetched,
    nextAfterCursor: hasMore ? after : null,
    resumedExistingTask,
    rowsAcquired,
    rowsPersisted,
    leadsCreated: 0,
  });
}

/**
 * W04-08 Native TikTok Async Report lifecycle (`POST /open_api/{ver}/report/task/create/`
 * -> resumable poll `/report/task/check/` -> download). Supports `existingTaskId` across restarts.
 * Refuses GET-only grants with `403 FORBIDDEN`.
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
  readonly accountTimezone: string;
  readonly accountCurrency?: string | null;
  readonly reportGrain: TikTokAsyncReportGrain | 'ad_set' | 'ad_group';
  readonly existingTaskId?: string | null;
  readonly maxPolls?: number;
  readonly headers?: Record<string, string>;
  readonly meteredFetch: AsyncReportMeteredFetch;
  readonly onInsightRow?: (row: AsyncInsightProjectedRow) => Promise<void>;
}): Promise<AsyncReportOutcome> {
  if (!params.grantedOperations.includes('async_report_task')) {
    throw new DurableAdaptiveError('FORBIDDEN', 403, 'TikTok async report task POST refused under GET-only grant');
  }
  const partitionStart = assertIsoDate(params.partitionStart, 'ASYNC_REPORT_DATE_REQUIRED', 'partitionStart');
  const partitionEnd = assertIsoDate(params.partitionEnd, 'ASYNC_REPORT_DATE_REQUIRED', 'partitionEnd');
  if (partitionEnd < partitionStart) {
    throw new DurableAdaptiveError('ASYNC_REPORT_DATE_INVALID', 400, 'partitionEnd must be >= partitionStart');
  }
  const accountTimezone = assertValidIanaTimezone(params.accountTimezone);
  const { canonicalGrain, dataLevel, idDim } = normalizeTikTokAsyncGrain(params.reportGrain);
  const apiVersion = params.apiVersion ?? 'v1.3';
  const caps = assertTikTokVersionCompatibility(apiVersion, 'async_report_task');
  const advertiserId = params.route.accountOrResource;
  const maxPolls = Math.max(1, Math.min(20, Math.trunc(params.maxPolls ?? 5)));

  let taskId = params.existingTaskId?.trim() || null;
  const resumedExistingTask = Boolean(taskId);
  if (!taskId) {
    const createRes = await params.meteredFetch<{ readonly code?: number; readonly data?: { readonly task_id?: string } }>({
      url: `${params.baseOrigin}${caps.asyncTaskCreatePath}`,
      method: 'POST',
      dataCategory: 'ads_insights',
      operation: 'async_report_task',
      headers: params.headers,
      body: {
        advertiser_id: advertiserId,
        report_type: 'BASIC',
        data_level: dataLevel,
        dimensions: [idDim, 'stat_time_day'],
        start_date: partitionStart,
        end_date: partitionEnd,
      },
    });
    taskId = typeof createRes.data?.task_id === 'string' && createRes.data.task_id.trim() ? createRes.data.task_id.trim() : null;
    if (createRes.code !== 0 || !taskId) {
      throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'TikTok async report create did not return task_id');
    }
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
      return Object.freeze({ provider: 'tiktok-ads', taskId, status: 'FAILED', pollsUsed, pagesFetched: 0, nextAfterCursor: null, resumedExistingTask, rowsAcquired: 0, rowsPersisted: 0, leadsCreated: 0 });
    }
    if (st === 'EXPIRED') {
      return Object.freeze({ provider: 'tiktok-ads', taskId, status: 'EXPIRED', pollsUsed, pagesFetched: 0, nextAfterCursor: null, resumedExistingTask, rowsAcquired: 0, rowsPersisted: 0, leadsCreated: 0 });
    }
  }
  if (!completed) {
    return Object.freeze({ provider: 'tiktok-ads', taskId, status: 'PARTIAL_POLL_BOUNDED', pollsUsed, pagesFetched: 0, nextAfterCursor: null, resumedExistingTask, rowsAcquired: 0, rowsPersisted: 0, leadsCreated: 0 });
  }

  const nowIso = new Date().toISOString();
  let rowsPersisted = 0;
  for (const row of downloadRows) {
    const dims = (row.dimensions && typeof row.dimensions === 'object' ? row.dimensions : row) as Record<string, unknown>;
    const metrics = (row.metrics && typeof row.metrics === 'object' ? row.metrics : row) as Record<string, unknown>;
    const rawEntityId = dims[idDim];
    const entityId = typeof rawEntityId === 'string' && rawEntityId.trim() ? rawEntityId.trim() : '';
    if (!entityId) {
      throw new DurableAdaptiveError('PROVIDER_ROW_ENTITY_MISSING', 502, `TikTok async row missing native ${idDim}`);
    }
    const rawDay = typeof dims.stat_time_day === 'string' ? dims.stat_time_day.trim().slice(0, 10) : '';
    if (!rawDay) {
      throw new DurableAdaptiveError('PROVIDER_ROW_DATE_MISSING', 502, 'TikTok async row missing native stat_time_day; implicit partition fallback forbidden');
    }
    const dateStart = assertIsoDate(rawDay, 'PROVIDER_ROW_DATE_INVALID', 'dimensions.stat_time_day');
    const currency = String(metrics.currency ?? dims.currency ?? params.accountCurrency ?? '').trim().toUpperCase();
    if (!currency) {
      throw new DurableAdaptiveError('PROVIDER_ROW_CURRENCY_MISSING', 502, 'TikTok async row missing currency and no explicit accountCurrency provided');
    }
    const rowTz = typeof dims.timezone === 'string' && dims.timezone.trim()
      ? assertValidIanaTimezone(dims.timezone)
      : accountTimezone;
    const campaignId = typeof dims.campaign_id === 'string' && dims.campaign_id.trim()
      ? dims.campaign_id.trim()
      : (canonicalGrain === 'campaign' ? entityId : null);
    const spend = metrics.spend != null ? String(metrics.spend) : null;
    const impressions = metrics.impressions != null ? String(metrics.impressions) : null;
    const clicks = metrics.clicks != null ? String(metrics.clicks) : null;
    const conversions = metrics.conversion != null ? String(metrics.conversion) : null;
    const rawCampName = dims.campaign_name ?? metrics.campaign_name ?? row.campaign_name;
    const rawAdgName = dims.adgroup_name ?? metrics.adgroup_name ?? row.adgroup_name;
    const rawAdName = dims.ad_name ?? metrics.ad_name ?? row.ad_name;
    const campaignName = typeof rawCampName === 'string' && rawCampName.trim() ? rawCampName.trim() : null;
    const adgroupName = typeof rawAdgName === 'string' && rawAdgName.trim() ? rawAdgName.trim() : null;
    const adName = typeof rawAdName === 'string' && rawAdName.trim() ? rawAdName.trim() : null;
    const fields = {
      asyncTaskId: taskId, reportGrain: canonicalGrain, accountTimezone: rowTz,
      dateStart, dateEnd: dateStart, entityId, campaignId, currency, spend, impressions, clicks, conversions,
      ...(campaignName ? { campaignName } : {}), ...(adgroupName ? { adgroupName } : {}), ...(adName ? { adName } : {}),
    };
    await params.reconciler.ingest(params.actor, {
      routeId: params.route.routeId, routeFamily: 'native_bulk_scheduled_export', authorityPrecedence: 95,
      provider: 'tiktok-ads', accountOrResource: advertiserId, objectType: 'ads_reporting_observation',
      nativeKey: `async:${canonicalGrain}:${entityId}:${dateStart}:${dateStart}`, partitionDay: dateStart,
      occurredAt: `${dateStart}T00:00:00.000Z`, effectiveAt: nowIso,
      sourceVersion: stableVer('tt-async', fields), lifecycleAction: 'upsert',
      fields, rawPayload: row,
    });
    if (params.onInsightRow) {
      await params.onInsightRow({
        provider: 'tiktok-ads', accountOrResource: advertiserId, reportGrain: canonicalGrain, accountTimezone: rowTz,
        entityId, campaignId, dateStart, dateEnd: dateStart, currency, spend, impressions, clicks, conversions, rawRow: row,
      });
    }
    rowsPersisted += 1;
  }
  return Object.freeze({ provider: 'tiktok-ads', taskId, status: 'COMPLETED', pollsUsed, pagesFetched: 1, nextAfterCursor: null, resumedExistingTask, rowsAcquired: downloadRows.length, rowsPersisted, leadsCreated: 0 });
}

function parseProviderTimestamp(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw >= 1e11 ? raw : raw * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d{10,13}$/.test(trimmed)) {
      const n = Number(trimmed);
      const ms = trimmed.length >= 13 ? n : n * 1000;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    return normalizeTimestamp(trimmed);
  }
  return null;
}

/**
 * W04-07 Native TikTok Instant Form Lead Task Create & Download (`POST /open_api/v1.3/page/lead/task/`
 * -> download). Strictly gated by `lead_task_create`, normalizes `row.create_time` (ISO or Unix epoch)
 * for truthful `occurredAt`, masks PII when `allowContactPii === false`, and creates ZERO commercial Leads (I-01).
 */
export async function executeTikTokLeadTaskDownload(params: {
  readonly actor: AuthContext;
  readonly route: DurableAdaptiveRoute;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly baseOrigin: string;
  readonly pageId: string;
  readonly grantedOperations: readonly AdsAsyncOperationGrant[];
  readonly existingTaskId?: string | null;
  readonly allowContactPii?: boolean;
  readonly headers?: Record<string, string>;
  readonly meteredFetch: AsyncReportMeteredFetch;
}): Promise<AsyncReportOutcome & { readonly maskedPiiPathsCount: number }> {
  if (!params.grantedOperations.includes('lead_task_create')) {
    throw new DurableAdaptiveError('FORBIDDEN', 403, 'TikTok lead task POST refused without explicit lead_task_create grant');
  }
  const advertiserId = params.route.accountOrResource;
  let taskId = params.existingTaskId?.trim() || null;
  const resumedExistingTask = Boolean(taskId);
  if (!taskId) {
    const createRes = await params.meteredFetch<{ readonly code?: number; readonly data?: { readonly task_id?: string } }>({
      url: `${params.baseOrigin}/open_api/v1.3/page/lead/task/`,
      method: 'POST',
      dataCategory: 'ads_lead_forms',
      operation: 'lead_task_create',
      headers: params.headers,
      body: { advertiser_id: advertiserId, page_id: params.pageId },
    });
    taskId = typeof createRes.data?.task_id === 'string' && createRes.data.task_id.trim() ? createRes.data.task_id.trim() : null;
    if (createRes.code !== 0 || !taskId) {
      throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'TikTok lead task create did not return task_id');
    }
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
    const sourceCreatedAt = parseProviderTimestamp(row.create_time ?? row.created_at);
    const occurredAt = sourceCreatedAt ?? nowIso;
    await params.reconciler.ingest(params.actor, {
      routeId: params.route.routeId, routeFamily: 'native_bulk_scheduled_export', authorityPrecedence: 95,
      provider: 'tiktok-ads', accountOrResource: advertiserId, objectType: 'lead_form_submission',
      nativeKey: `tt-lead:${params.pageId}:${leadSubmissionId}`, partitionDay: occurredAt.slice(0, 10),
      occurredAt, effectiveAt: nowIso,
      sourceVersion: stableVer('tt-lead', { leadSubmissionId, safeRow, sourceCreatedAt }), lifecycleAction: 'upsert',
      fields: {
        stream: 'tiktok.lead_forms',
        taskId,
        pageId: params.pageId,
        leadSubmissionId,
        sourceTimeAuthority: sourceCreatedAt ? 'provider_timestamp' : 'observed_fallback_missing_source_time',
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
    pagesFetched: 1,
    nextAfterCursor: null,
    resumedExistingTask,
    rowsAcquired: rows.length,
    rowsPersisted,
    leadsCreated: 0,
    maskedPiiPathsCount: maskedPaths.length,
  });
}
