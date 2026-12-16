import type { AuthContext } from '../../ports/auth';
import type { AdsConnectorDestinationBridge, AdsBridgePersistResult } from './ads-connector-destination.bridge';
import type { LiveAdsBindingRecorder } from './meta-system-user-connector.service';
import {
  UniversalMcpError,
  extractMcpResultPayload,
  isRecord,
  type DiscoveredMcpResource,
  type UniversalMcpDiscoverResult,
} from './universal-remote-mcp-helpers';

export const TIKTOK_OFFICIAL_REPORT_TOOL = 'report_integrated_get';
export const TIKTOK_OFFICIAL_ADVERTISER_INFO_TOOL = 'advertiser_info_get';

const MAX_PAGES = 20;
const PAGE_SIZE = 100;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;
const STAT_DAY_RE = /^(\d{4}-\d{2}-\d{2})(?:[ T]00:00:00(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/u;
const ID_RE = /^[1-9]\d{0,23}$/u;

function invalid(message: string): never {
  throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, message);
}

function unwrapMcpObject(raw: Record<string, unknown>, context: string): Record<string, unknown> {
  if (raw.isError === true) invalid(`${context} returned MCP isError=true`);
  const extracted = extractMcpResultPayload(raw);
  if (!isRecord(extracted)) invalid(`${context} returned non-object payload`);
  if (extracted.error || (extracted.code !== undefined && extracted.code !== 0)) {
    invalid(`${context} returned a provider error`);
  }
  return extracted;
}

function eligible(resource: DiscoveredMcpResource, advertiserId: string): boolean {
  return resource.resourceId === advertiserId && resource.metadata.isQueryable !== false;
}

function extractListRows(reply: Record<string, unknown>): unknown[] | null {
  if (Array.isArray(reply.rows)) return reply.rows;
  if (Array.isArray(reply.list)) return reply.list;
  if (Array.isArray(reply.data)) return reply.data;
  if (isRecord(reply.data) && Array.isArray(reply.data.list)) return reply.data.list;
  return null;
}

function extractTotalPages(reply: Record<string, unknown>): number | null {
  const pageInfo = isRecord(reply.data) && isRecord(reply.data.page_info)
    ? reply.data.page_info
    : isRecord(reply.page_info)
      ? reply.page_info
      : isRecord(reply.pagination)
        ? reply.pagination
        : null;
  if (!pageInfo || pageInfo.total_page === undefined) return null;
  const parsed = Number(pageInfo.total_page);
  if (!Number.isInteger(parsed) || parsed < 0) invalid('TikTok report page_info.total_page is invalid');
  return parsed;
}

async function resolveAdvertiserContext(
  resource: DiscoveredMcpResource,
  advertiserId: string,
  discovered: UniversalMcpDiscoverResult,
  requireSyncGrant: () => void,
  call: (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
): Promise<{ readonly currency: string; readonly timezone: string }> {
  let currency = typeof resource.metadata.currency === 'string' ? resource.metadata.currency.trim().toUpperCase() : null;
  let timezone = typeof resource.metadata.timezoneName === 'string' ? resource.metadata.timezoneName.trim() : null;

  if ((!currency || !timezone) && discovered.allowedReadOnlyTools.some((t) => t.name === TIKTOK_OFFICIAL_ADVERTISER_INFO_TOOL)) {
    requireSyncGrant();
    const infoReply = unwrapMcpObject(
      await call(TIKTOK_OFFICIAL_ADVERTISER_INFO_TOOL, {
        advertiser_ids: [advertiserId],
        fields: ['advertiser_id', 'currency', 'timezone'],
      }),
      'TikTok advertiser info',
    );
    const list = extractListRows(infoReply) ?? [];
    const match = list.find(
      (entry) => isRecord(entry) && String(entry.advertiser_id ?? entry.id ?? '') === advertiserId,
    ) as Record<string, unknown> | undefined;
    if (match) {
      if (!currency && typeof match.currency === 'string') currency = match.currency.trim().toUpperCase();
      const tz = match.timezone ?? match.timezone_name ?? match.timezoneName;
      if (!timezone && typeof tz === 'string') timezone = tz.trim();
    }
  }

  if (!currency || !/^[A-Z]{3}$/u.test(currency) || !timezone) {
    invalid('TikTok advertiser reporting context (currency/timezone) is incomplete');
  }
  return { currency, timezone };
}

function formatReportingDay(now: Date, timezone: string): string {
  try {
    const day = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(now.getTime() - 86_400_000));
    if (!DAY_RE.test(day)) invalid('Invalid reporting day');
    return day;
  } catch {
    invalid('Invalid TikTok advertiser timezone');
  }
}

export async function syncTikTokMcpCampaignReport(input: {
  readonly actor: AuthContext;
  readonly connectionId: string;
  readonly advertiserId: string;
  readonly mode: 'synthetic' | 'live';
  readonly destination: AdsConnectorDestinationBridge;
  readonly binding: LiveAdsBindingRecorder;
  readonly credentialVersion: number;
  readonly now: () => Date;
  readonly discover: () => Promise<UniversalMcpDiscoverResult>;
  readonly requireSyncGrant: () => void;
  readonly call: (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}): Promise<{
  recordsAcquired: number;
  toolName: string;
  report: {
    pages: number;
    persistence: AdsBridgePersistResult;
    credentialVersion: number;
    syncStatus: 'COMPLETE' | 'PARTIAL';
    truncated: boolean;
    continuationCursor: string | null;
  };
}> {
  const { actor, connectionId, advertiserId, mode, destination, credentialVersion } = input;
  if (!ID_RE.test(advertiserId)) throw new UniversalMcpError('INPUT_INVALID', 400, 'Invalid TikTok advertiser ID');
  const key = {
    workspaceId: actor.workspaceId,
    connectionId,
    connectorId: 'tiktok-ads-mcp' as const,
    resourceScope: advertiserId,
  };

  return destination.withCheckpointLease(key, `tiktok-ads-mcp:${actor.userId}`, 90_000, async (checkpointLease) => {
    const discovered = await input.discover();
    const resource = discovered.resources.find((item) => eligible(item, advertiserId));
    if (!resource) throw new UniversalMcpError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403);
    if (!discovered.allowedReadOnlyTools.some((tool) => tool.name === TIKTOK_OFFICIAL_REPORT_TOOL)) {
      throw new UniversalMcpError('REPORTING_NOT_SUPPORTED', 501);
    }

    const { currency, timezone } = await resolveAdvertiserContext(
      resource,
      advertiserId,
      discovered,
      input.requireSyncGrant,
      input.call,
    );
    const day = formatReportingDay(input.now(), timezone);

    const rows: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    let pagesFetched = 0;
    let truncated = false;
    let continuationCursor: string | null = null;

    for (let page = 1; page <= MAX_PAGES; page += 1) {
      input.requireSyncGrant();
      const reply = unwrapMcpObject(
        await input.call(TIKTOK_OFFICIAL_REPORT_TOOL, {
          advertiser_id: advertiserId,
          report_type: 'BASIC',
          service_type: 'AUCTION',
          data_level: 'AUCTION_CAMPAIGN',
          dimensions: ['campaign_id', 'stat_time_day'],
          metrics: ['impressions', 'clicks', 'spend'],
          start_date: day,
          end_date: day,
          page,
          page_size: PAGE_SIZE,
        }),
        'TikTok report',
      );
      pagesFetched = page;

      const raw = extractListRows(reply);
      if (!raw || raw.length > PAGE_SIZE) invalid('TikTok report rows are invalid');

      for (const value of raw) {
        if (!isRecord(value)) invalid('TikTok report row is invalid');
        const dimensions = isRecord(value.dimensions) ? value.dimensions : value;
        const metrics = isRecord(value.metrics) ? value.metrics : value;
        const campaignId = String(dimensions.campaign_id ?? value.campaign_id ?? '').trim();
        const rawDate = String(dimensions.stat_time_day ?? value.stat_time_day ?? '').trim();
        const dateMatch = STAT_DAY_RE.exec(rawDate);
        const reportDate = dateMatch ? dateMatch[1] : '';
        if (!ID_RE.test(campaignId) || reportDate !== day || seen.has(campaignId)) {
          invalid('TikTok report scope or duplicate is invalid');
        }
        const impressions = metrics.impressions ?? null;
        const clicks = metrics.clicks ?? null;
        const spend = metrics.spend ?? null;
        const validMetrics = [impressions, clicks, spend].every(
          (v) => v === null
            || (typeof v === 'number' && Number.isFinite(v) && v >= 0)
            || (typeof v === 'string' && /^\d+(?:\.\d+)?$/u.test(v)),
        );
        if (!validMetrics) invalid('TikTok report metrics are invalid');
        seen.add(campaignId);
        rows.push({
          advertiser_id: advertiserId,
          campaign_id: campaignId,
          stat_time_day: day,
          currency,
          account_timezone: timezone,
          metrics: { impressions, clicks, spend },
          dimensions: { advertiserId, campaignId, reportDate: day },
        });
      }

      const totalPages = extractTotalPages(reply);
      if (totalPages !== null) {
        if (page >= totalPages || totalPages === 0) break;
        if (page === MAX_PAGES && totalPages > MAX_PAGES) {
          truncated = true;
          continuationCursor = `page:${page + 1}/${totalPages}`;
          break;
        }
      } else {
        break;
      }
    }

    input.requireSyncGrant();
    await input.binding.bindReportingAccount(actor, {
      connectionId,
      provider: 'tiktok-ads',
      connectorId: 'tiktok-ads-mcp',
      accountScope: advertiserId,
      credentialVersion,
      executionMode: mode,
    });
    const persistence = await destination.persistBatch({
      workspaceId: actor.workspaceId,
      connectionId,
      connectorId: 'tiktok-ads-mcp',
      provider: 'tiktok-ads',
      advertiserScope: advertiserId,
      credentialVersion,
      executionMode: mode,
      rows,
      queryShape: 'tiktok_ads.mcp.campaign.daily',
      syncedAt: input.now().toISOString(),
      checkpointLease,
    });
    return {
      recordsAcquired: rows.length,
      toolName: TIKTOK_OFFICIAL_REPORT_TOOL,
      report: {
        pages: pagesFetched,
        persistence,
        credentialVersion,
        syncStatus: truncated ? 'PARTIAL' : 'COMPLETE',
        truncated,
        continuationCursor,
      },
    };
  });
}
