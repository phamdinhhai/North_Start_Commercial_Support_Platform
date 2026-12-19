import { DurableAdaptiveError, type DurableAdaptiveRoute } from '../../ports/adaptive-acquisition';
import { OFFICIAL_LIVE_PROVIDER_ORIGINS } from './adaptive-connector-dispatcher.service';

export function resolveAdaptiveOrigin(
  provider: DurableAdaptiveRoute['provider'],
  rawUrl: string | undefined,
  mode: 'offline_fixture' | 'live_authorized',
): string {
  if (mode === 'offline_fixture') {
    let parsed: URL;
    try { parsed = new URL((rawUrl ?? '').trim()); } catch { throw new DurableAdaptiveError('BOUNDARY_URL_INVALID', 400); }
    if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1') {
      throw new DurableAdaptiveError('SYNTHETIC_BOUNDARY_MUST_BE_LOOPBACK', 403);
    }
    return parsed.origin;
  }
  if (provider !== 'pancake' && provider !== 'meta-ads' && provider !== 'tiktok-ads') {
    throw new DurableAdaptiveError('UNSUPPORTED_LIVE_PROVIDER', 400);
  }
  const official = OFFICIAL_LIVE_PROVIDER_ORIGINS[provider];
  const supplied = (rawUrl ?? '').trim();
  if (supplied) {
    let parsed: URL;
    try { parsed = new URL(supplied); } catch { throw new DurableAdaptiveError('BOUNDARY_URL_INVALID', 400); }
    if (parsed.protocol !== 'https:' || parsed.origin !== official || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new DurableAdaptiveError('LIVE_ORIGIN_NOT_ALLOWLISTED', 403);
    }
  }
  return official;
}

export type AdsAsyncOperationGrant = 'get_read_only' | 'async_report_task' | 'lead_task_create' | 'reporting_subscription';
export type MetaAsyncReportLevel = 'account' | 'campaign' | 'adset' | 'ad';
export type TikTokAsyncReportGrain = 'campaign' | 'adgroup' | 'ad';
export type NormalizedAsyncReportGrain = 'account' | 'campaign' | 'ad_set' | 'adgroup' | 'ad';

export type AsyncReportMeteredFetch = <T = unknown>(req: {
  readonly url: string;
  readonly method: 'GET' | 'POST';
  readonly dataCategory: 'ads_insights' | 'ads_lead_forms';
  readonly operation: string;
  readonly body?: Record<string, unknown>;
  readonly headers?: Record<string, string>;
}) => Promise<T>;

export interface AsyncInsightProjectedRow {
  readonly provider: 'meta-ads' | 'tiktok-ads';
  readonly accountOrResource: string;
  readonly reportGrain: NormalizedAsyncReportGrain;
  readonly accountTimezone: string;
  readonly entityId: string;
  readonly campaignId: string | null;
  readonly dateStart: string;
  readonly dateEnd: string;
  readonly currency: string;
  readonly spend: string | null;
  readonly impressions: string | null;
  readonly clicks: string | null;
  readonly conversions: string | null;
  readonly rawRow: Record<string, unknown>;
}

export interface AsyncReportOutcome {
  readonly provider: 'meta-ads' | 'tiktok-ads';
  readonly taskId: string;
  readonly status: 'COMPLETED' | 'EXPIRED' | 'FAILED' | 'PARTIAL_POLL_BOUNDED' | 'PARTIAL_PAGE_BOUNDED';
  readonly pollsUsed: number;
  readonly pagesFetched: number;
  readonly nextAfterCursor: string | null;
  readonly resumedExistingTask: boolean;
  readonly rowsAcquired: number;
  readonly rowsPersisted: number;
  readonly leadsCreated: 0;
}

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function assertIsoDate(raw: unknown, code: string, label: string): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!ISO_DAY_RE.test(s)) {
    throw new DurableAdaptiveError(code, 400, `${label} must be an explicit YYYY-MM-DD date`);
  }
  const parsed = Date.parse(`${s}T00:00:00.000Z`);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== s) {
    throw new DurableAdaptiveError(code, 400, `${label} is not a valid calendar date: ${s}`);
  }
  return s;
}

export function assertValidIanaTimezone(raw: unknown): string {
  const tz = typeof raw === 'string' ? raw.trim() : '';
  if (!tz) {
    throw new DurableAdaptiveError(
      'ASYNC_REPORT_TIMEZONE_REQUIRED',
      400,
      'Explicit accountTimezone (IANA) is required; implicit UTC defaults are forbidden',
    );
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date(0));
  } catch {
    throw new DurableAdaptiveError('ASYNC_REPORT_TIMEZONE_INVALID', 400, `Invalid IANA accountTimezone: ${tz}`);
  }
  return tz;
}

export function normalizeMetaAsyncLevel(
  raw: unknown,
): { readonly apiLevel: MetaAsyncReportLevel; readonly canonicalGrain: NormalizedAsyncReportGrain } {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (v === 'account') return { apiLevel: 'account', canonicalGrain: 'account' };
  if (v === 'campaign') return { apiLevel: 'campaign', canonicalGrain: 'campaign' };
  if (v === 'adset' || v === 'ad_set') return { apiLevel: 'adset', canonicalGrain: 'ad_set' };
  if (v === 'ad') return { apiLevel: 'ad', canonicalGrain: 'ad' };
  throw new DurableAdaptiveError('ASYNC_REPORT_GRAIN_REQUIRED', 400, 'Explicit Meta reportGrain/level (account|campaign|ad_set|ad) is required');
}

export function normalizeTikTokAsyncGrain(raw: unknown): {
  readonly canonicalGrain: TikTokAsyncReportGrain;
  readonly dataLevel: 'AUCTION_CAMPAIGN' | 'AUCTION_ADGROUP' | 'AUCTION_AD';
  readonly idDim: 'campaign_id' | 'adgroup_id' | 'ad_id';
} {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (v === 'campaign') return { canonicalGrain: 'campaign', dataLevel: 'AUCTION_CAMPAIGN', idDim: 'campaign_id' };
  if (v === 'adgroup' || v === 'ad_group' || v === 'ad_set') {
    return { canonicalGrain: 'adgroup', dataLevel: 'AUCTION_ADGROUP', idDim: 'adgroup_id' };
  }
  if (v === 'ad') return { canonicalGrain: 'ad', dataLevel: 'AUCTION_AD', idDim: 'ad_id' };
  throw new DurableAdaptiveError('ASYNC_REPORT_GRAIN_REQUIRED', 400, 'Explicit TikTok reportGrain (campaign|adgroup|ad) is required');
}

export function asyncGrainResourceSegment(grain: NormalizedAsyncReportGrain): string {
  if (grain === 'account') return 'accounts';
  if (grain === 'ad_set') return 'adsets';
  if (grain === 'adgroup') return 'adgroups';
  if (grain === 'ad') return 'ads';
  return 'campaigns';
}
