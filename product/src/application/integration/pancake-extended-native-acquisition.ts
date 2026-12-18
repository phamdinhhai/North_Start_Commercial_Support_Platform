import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError } from '../../ports/adaptive-acquisition';
import type { CrossRouteReconcilerPort } from '../../ports/adaptive-runtime-ports';
import {
  ingestPancakeCallLogsStream,
  ingestPancakePostsStream,
  ingestPancakeStaffPerformanceStream,
  ingestPancakeStatisticsStream,
  type PancakeExtendedStreamOutcome,
} from './pancake-extended-streams';

export const PANCAKE_POSTS_MAX_PAGE_SIZE = 30;
export const PANCAKE_SIP_CALL_LOGS_MAX_PAGE_SIZE = 30;
const ICT_OFFSET_SECONDS = 7 * 3600;

/**
 * Formats Unix seconds into Pancake's documented `date_range` format for
 * `GET /api/public_api/v1/pages/{page_id}/statistics/users` (`openapi.yaml:1542-1580`):
 * `DD/MM/YYYY HH:MM:SS - DD/MM/YYYY HH:MM:SS` in Page local timezone (default UTC+7 ICT).
 */
export function formatPancakeIctDateRange(sinceSec: number, untilSec: number, tzOffsetSec = ICT_OFFSET_SECONDS): string {
  if (!Number.isSafeInteger(sinceSec) || !Number.isSafeInteger(untilSec) || sinceSec <= 0 || untilSec < sinceSec) {
    throw new DurableAdaptiveError('PANCAKE_DATE_RANGE_INVALID', 400, 'sinceSec and untilSec must be valid Unix seconds with sinceSec <= untilSec');
  }
  const fmt = (epochSec: number) => {
    const d = new Date((epochSec + tzOffsetSec) * 1000);
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = String(d.getUTCFullYear()).padStart(4, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${mi}:${ss}`;
  };
  return `${fmt(sinceSec)} - ${fmt(untilSec)}`;
}

export type PancakeNativeMeteredJsonFetcher = <T>(url: string, dataCategory: string) => Promise<T>;

export interface PancakeExtendedNativeRequest {
  readonly actor: AuthContext;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly routeId: string;
  readonly pageId: string;
  readonly baseOrigin: string;
  readonly pageAccessToken: string;
  readonly sinceSec: number;
  readonly untilSec: number;
  readonly partitionDay: string;
  readonly allowContactPii?: boolean;
  readonly sipPackageId?: string;
  readonly maxPages?: number;
  readonly pageSize?: number;
  readonly meteredGetJson: PancakeNativeMeteredJsonFetcher;
}

/**
 * W02-08/10/11/12 Real metered native HTTP acquisition for Pancake extended streams pinned to `openapi.yaml`:
 * - `statistics`: `/statistics/pages` + `/statistics/tags` (`since`, `until` Unix UTC+0)
 * - `staff_performance`: `/statistics/users` (`date_range` = `DD/MM/YYYY HH:MM:SS - DD/MM/YYYY HH:MM:SS` UTC+7)
 * - `posts`: `/posts` (`since`, `until`, `page_number`, `page_size <= 30`)
 * - `call_logs`: `/sip_call_logs` (`id` SIP package ID, `since`, `until`, `page_number`, `page_size <= 30`; metadata-only)
 */
export async function acquirePancakeExtendedStreamNative(
  kind: 'statistics' | 'staff_performance' | 'posts' | 'call_logs',
  req: PancakeExtendedNativeRequest,
): Promise<PancakeExtendedStreamOutcome & { readonly pagesFetched: number }> {
  const maxPages = Math.max(1, Math.min(20, Math.trunc(req.maxPages ?? 5)));

  if (kind === 'statistics') {
    const pageUrl = new URL(`/api/public_api/v1/pages/${encodeURIComponent(req.pageId)}/statistics/pages`, req.baseOrigin);
    pageUrl.searchParams.set('page_access_token', req.pageAccessToken);
    pageUrl.searchParams.set('since', String(req.sinceSec));
    pageUrl.searchParams.set('until', String(req.untilSec));
    const pagePayload = await req.meteredGetJson<{ readonly data?: readonly Record<string, unknown>[]; readonly statistics?: readonly Record<string, unknown>[] }>(
      pageUrl.toString(),
      'page_statistics',
    );
    const tagUrl = new URL(`/api/public_api/v1/pages/${encodeURIComponent(req.pageId)}/statistics/tags`, req.baseOrigin);
    tagUrl.searchParams.set('page_access_token', req.pageAccessToken);
    tagUrl.searchParams.set('since', String(req.sinceSec));
    tagUrl.searchParams.set('until', String(req.untilSec));
    const tagPayload = await req.meteredGetJson<{ readonly data?: readonly Record<string, unknown>[]; readonly tags?: readonly Record<string, unknown>[] }>(
      tagUrl.toString(),
      'page_statistics',
    );
    const out = await ingestPancakeStatisticsStream({
      actor: req.actor,
      reconciler: req.reconciler,
      routeId: req.routeId,
      pageId: req.pageId,
      partitionDay: req.partitionDay,
      pageStatsRows: Array.isArray(pagePayload.data) ? pagePayload.data : (pagePayload.statistics ?? []),
      tagStatsRows: Array.isArray(tagPayload.data) ? tagPayload.data : (tagPayload.tags ?? []),
      allowContactPii: req.allowContactPii,
    });
    return Object.freeze({ ...out, pagesFetched: 2 });
  }

  if (kind === 'staff_performance') {
    const usersUrl = new URL(`/api/public_api/v1/pages/${encodeURIComponent(req.pageId)}/statistics/users`, req.baseOrigin);
    usersUrl.searchParams.set('page_access_token', req.pageAccessToken);
    usersUrl.searchParams.set('date_range', formatPancakeIctDateRange(req.sinceSec, req.untilSec));
    const payload = await req.meteredGetJson<{ readonly data?: readonly Record<string, unknown>[]; readonly users?: readonly Record<string, unknown>[] }>(
      usersUrl.toString(),
      'staff_performance',
    );
    const out = await ingestPancakeStaffPerformanceStream({
      actor: req.actor,
      reconciler: req.reconciler,
      routeId: req.routeId,
      pageId: req.pageId,
      partitionDay: req.partitionDay,
      staffRows: Array.isArray(payload.data) ? payload.data : (payload.users ?? []),
      allowContactPii: req.allowContactPii,
    });
    return Object.freeze({ ...out, pagesFetched: 1 });
  }

  if (kind === 'posts') {
    const pageSize = Math.max(1, Math.min(PANCAKE_POSTS_MAX_PAGE_SIZE, Math.trunc(req.pageSize ?? 30)));
    const posts: Record<string, unknown>[] = [];
    let pagesFetched = 0;
    for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
      const u = new URL(`/api/public_api/v1/pages/${encodeURIComponent(req.pageId)}/posts`, req.baseOrigin);
      u.searchParams.set('page_access_token', req.pageAccessToken);
      u.searchParams.set('since', String(req.sinceSec));
      u.searchParams.set('until', String(req.untilSec));
      u.searchParams.set('page_number', String(pageNumber));
      u.searchParams.set('page_size', String(pageSize));
      const payload = await req.meteredGetJson<{ readonly posts?: readonly Record<string, unknown>[]; readonly data?: readonly Record<string, unknown>[] }>(
        u.toString(),
        'page_posts',
      );
      pagesFetched += 1;
      const batch = Array.isArray(payload.posts) ? payload.posts : (payload.data ?? []);
      posts.push(...batch);
      if (batch.length < pageSize) break;
    }
    const out = await ingestPancakePostsStream({
      actor: req.actor,
      reconciler: req.reconciler,
      routeId: req.routeId,
      pageId: req.pageId,
      posts,
      allowContactPii: req.allowContactPii,
    });
    return Object.freeze({ ...out, pagesFetched });
  }

  // kind === 'call_logs'
  const sipPackageId = req.sipPackageId?.trim();
  if (!sipPackageId) {
    throw new DurableAdaptiveError('PANCAKE_SIP_PACKAGE_ID_REQUIRED', 400, 'sip_call_logs requires explicit SIP package id');
  }
  const pageSize = Math.max(1, Math.min(PANCAKE_SIP_CALL_LOGS_MAX_PAGE_SIZE, Math.trunc(req.pageSize ?? 30)));
  const callLogs: Record<string, unknown>[] = [];
  let pagesFetched = 0;
  for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
    const u = new URL(`/api/public_api/v1/pages/${encodeURIComponent(req.pageId)}/sip_call_logs`, req.baseOrigin);
    u.searchParams.set('page_access_token', req.pageAccessToken);
    u.searchParams.set('id', sipPackageId);
    u.searchParams.set('since', String(req.sinceSec));
    u.searchParams.set('until', String(req.untilSec));
    u.searchParams.set('page_number', String(pageNumber));
    u.searchParams.set('page_size', String(pageSize));
    const payload = await req.meteredGetJson<{ readonly data?: readonly Record<string, unknown>[]; readonly call_logs?: readonly Record<string, unknown>[] }>(
      u.toString(),
      'call_logs_metadata',
    );
    pagesFetched += 1;
    const batch = Array.isArray(payload.data) ? payload.data : (payload.call_logs ?? []);
    callLogs.push(...batch);
    if (batch.length < pageSize) break;
  }
  const out = await ingestPancakeCallLogsStream({
    actor: req.actor,
    reconciler: req.reconciler,
    routeId: req.routeId,
    pageId: req.pageId,
    sipPackageId,
    callLogs,
    allowContactPii: req.allowContactPii,
  });
  return Object.freeze({ ...out, pagesFetched });
}
