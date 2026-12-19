import type { AuthContext } from '../../ports/auth';
import type { AdsConnectorDestinationBridge, AdsBridgePersistResult } from './ads-connector-destination.bridge';
import {
  isTikTokAuthErrorCode,
  isTikTokRateLimitErrorCode,
  splitIsoDateRangeIntoChunks,
} from './ads-protocol-helpers';
import { subtractIsoDays } from './connector-checkpoint-window';
import type { LiveAdsBindingRecorder } from './meta-system-user-connector.service';
import { enrichTikTokReportRowsWithCampaigns, indexTikTokCampaignMetadata, tiktokRowsNeedCampaignMetadata } from './tiktok-campaign-enrichment';
import {
  UniversalMcpError,
  extractMcpResultPayload,
  isRecord,
  type DiscoveredMcpResource,
  type UniversalMcpDiscoverResult,
} from './universal-remote-mcp-helpers';

export const TIKTOK_OFFICIAL_REPORT_TOOL = 'report_integrated_get';
export const TIKTOK_OFFICIAL_ADVERTISER_INFO_TOOL = 'advertiser_info_get';
export const TIKTOK_OFFICIAL_CAMPAIGN_GET_TOOL = 'campaign_get';

const DEFAULT_REPORT_METRICS: readonly string[] = Object.freeze(['campaign_name', 'impressions', 'clicks', 'spend']);
const MAX_PAGES = 20;
const PAGE_SIZE = 100;
const MAX_RATE_LIMIT_RETRIES = 2;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;
const STAT_DAY_RE = /^(\d{4}-\d{2}-\d{2})(?:[ T]00:00:00(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/u;
const ID_RE = /^[1-9]\d{0,23}$/u;
const INVALID_METRIC_RE = /Invalid metric fields?:\s*\[?([^\]\n.]+)\]?/i;

function invalid(message: string): never {
  throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, message);
}

/** Extracts TikTok invalid metric field names from provider error messages like `Invalid metric fields: [foo, bar]`. */
export function parseInvalidTikTokMetricFields(message: string): readonly string[] {
  const match = INVALID_METRIC_RE.exec(message);
  if (!match) return [];
  return match[1]
    .split(/[,\s]+/)
    .map((s) => s.replace(/^['"`]+|['"`]+$/g, '').trim())
    .filter((s) => /^[a-zA-Z0-9_]+$/.test(s));
}

async function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function inspectMcpPayload(raw: Record<string, unknown>, context: string): {
  readonly ok: true;
  readonly payload: Record<string, unknown>;
} | {
  readonly ok: false;
  readonly code: number | null;
  readonly message: string;
} {
  if (raw.isError === true) invalid(`${context} returned MCP isError=true`);
  const extracted = extractMcpResultPayload(raw);
  if (!isRecord(extracted)) invalid(`${context} returned non-object payload`);
  const code = typeof extracted.code === 'number' ? extracted.code : null;
  const message = typeof extracted.message === 'string'
    ? extracted.message
    : (typeof extracted.error === 'string' ? extracted.error : `${context} returned a provider error`);
  if (extracted.error || (code !== null && code !== 0)) {
    return { ok: false, code, message };
  }
  return { ok: true, payload: extracted };
}

async function invokeWithLayeredDispatch(
  call: (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
  toolName: string,
  args: Record<string, unknown>,
  useLayered: 'call_tool' | 'execute_tool' | null,
): Promise<Record<string, unknown>> {
  if (useLayered) {
    return call(useLayered, { tool_name: toolName, arguments: args });
  }
  return call(toolName, args);
}

function eligible(resource: DiscoveredMcpResource, advertiserId: string): boolean {
  return resource.resourceId === advertiserId && resource.isQueryable !== false && resource.metadata.isQueryable !== false;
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
  layeredTool: 'call_tool' | 'execute_tool' | null,
  requireSyncGrant: () => void,
  call: (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
): Promise<{ readonly currency: string; readonly timezone: string }> {
  let currency = typeof resource.metadata.currency === 'string'
    ? resource.metadata.currency.trim().toUpperCase()
    : (typeof resource.currency === 'string' ? resource.currency.trim().toUpperCase() : null);
  let timezone = typeof resource.metadata.timezoneName === 'string'
    ? resource.metadata.timezoneName.trim()
    : (typeof resource.timezone === 'string' ? resource.timezone.trim() : null);

  const hasFlatInfo = discovered.allowedReadOnlyTools.some((t) => t.name === TIKTOK_OFFICIAL_ADVERTISER_INFO_TOOL);
  if ((!currency || !timezone) && (hasFlatInfo || layeredTool)) {
    requireSyncGrant();
    const rawInfo = await invokeWithLayeredDispatch(
      call,
      TIKTOK_OFFICIAL_ADVERTISER_INFO_TOOL,
      { advertiser_ids: [advertiserId], fields: ['advertiser_id', 'currency', 'timezone'] },
      hasFlatInfo ? null : layeredTool,
    );
    const inspected = inspectMcpPayload(rawInfo, 'TikTok advertiser info');
    if (!inspected.ok) {
      if (isTikTokAuthErrorCode(inspected.code)) {
        throw new UniversalMcpError('TOKEN_VALIDATION_FAILED', 422, inspected.message);
      }
      invalid(inspected.message);
    }
    const list = extractListRows(inspected.payload) ?? [];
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
  readonly syncWindowDays?: number;
  readonly metrics?: readonly string[];
  readonly retryDelayMs?: number;
  readonly discover: () => Promise<UniversalMcpDiscoverResult>;
  readonly requireSyncGrant: () => void;
  readonly call: (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  readonly fetchCampaigns?: (advertiserId: string) => Promise<readonly unknown[]>;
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
    const hasFlatReport = discovered.allowedReadOnlyTools.some((tool) => tool.name === TIKTOK_OFFICIAL_REPORT_TOOL);
    const layeredTool = hasFlatReport ? null : (discovered.layeredDispatchTool ?? null);
    if (!hasFlatReport && !layeredTool) {
      throw new UniversalMcpError('REPORTING_NOT_SUPPORTED', 501);
    }

    const { currency, timezone } = await resolveAdvertiserContext(
      resource, advertiserId, discovered, layeredTool, input.requireSyncGrant, input.call,
    );
    const endDate = formatReportingDay(input.now(), timezone);
    const windowDays = input.syncWindowDays && input.syncWindowDays > 1 ? Math.min(365, Math.trunc(input.syncWindowDays)) : 1;
    const startDate = windowDays > 1 ? subtractIsoDays(endDate, windowDays - 1) : endDate;
    const chunks = splitIsoDateRangeIntoChunks(startDate, endDate, 30, 13);
    const retryDelayMs = input.retryDelayMs ?? 250;

    let activeMetrics = [...(input.metrics?.length ? input.metrics : DEFAULT_REPORT_METRICS)];
    let rows: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    let pagesFetched = 0;
    let truncated = chunks.length > 0 && chunks[0].startDate > startDate;
    let continuationCursor: string | null = truncated ? `window:${chunks[0].startDate}` : null;

    for (const chunk of chunks) {
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        let reply: Record<string, unknown> | null = null;
        for (let attempt = 0; attempt <= MAX_RATE_LIMIT_RETRIES + 2; attempt += 1) {
          if (rows.length > 0 && tiktokRowsNeedCampaignMetadata(rows)) {
      try {
        const campaignRows: unknown[] = [];
        if (input.fetchCampaigns) {
          campaignRows.push(...(await input.fetchCampaigns(advertiserId)));
        } else {
          const campaignTools = [TIKTOK_OFFICIAL_CAMPAIGN_GET_TOOL, 'smart_plus_campaign_get'].filter((name) =>
            discovered.allowedReadOnlyTools.some((t) => t.name === name),
          );
          for (const tool of campaignTools) {
            input.requireSyncGrant();
            const rawCamp = await invokeWithLayeredDispatch(
              input.call,
              tool,
              { advertiser_id: advertiserId, page: 1, page_size: PAGE_SIZE },
              null,
            );
            const inspectedCamp = inspectMcpPayload(rawCamp, `TikTok ${tool}`);
            if (inspectedCamp.ok) {
              campaignRows.push(...(extractListRows(inspectedCamp.payload) ?? []));
            }
          }
        }
        if (campaignRows.length > 0) {
          rows = enrichTikTokReportRowsWithCampaigns(rows, indexTikTokCampaignMetadata(campaignRows)) as Record<string, unknown>[];
        }
      } catch {
        /* non-fatal campaign name enrichment */
      }
    }

    input.requireSyncGrant();
          const rawReply = await invokeWithLayeredDispatch(
            input.call,
            TIKTOK_OFFICIAL_REPORT_TOOL,
            {
              advertiser_id: advertiserId,
              report_type: 'BASIC',
              service_type: 'AUCTION',
              data_level: 'AUCTION_CAMPAIGN',
              dimensions: ['campaign_id', 'stat_time_day'],
              metrics: activeMetrics,
              start_date: chunk.startDate,
              end_date: chunk.endDate,
              page,
              page_size: PAGE_SIZE,
            },
            layeredTool,
          );
          const inspected = inspectMcpPayload(rawReply, 'TikTok report');
          if (inspected.ok) {
            reply = inspected.payload;
            break;
          }
          if (isTikTokAuthErrorCode(inspected.code)) {
            throw new UniversalMcpError('TOKEN_VALIDATION_FAILED', 422, inspected.message);
          }
          if (isTikTokRateLimitErrorCode(inspected.code) && attempt < MAX_RATE_LIMIT_RETRIES) {
            await sleepMs(retryDelayMs * (attempt + 1));
            continue;
          }
          const badFields = parseInvalidTikTokMetricFields(inspected.message);
          if (badFields.length > 0) {
            const badSet = new Set(badFields);
            const pruned = activeMetrics.filter((m) => !badSet.has(m));
            if (pruned.length > 0 && pruned.length < activeMetrics.length) {
              activeMetrics = pruned;
              continue;
            }
          }
          invalid(inspected.message);
        }
        if (!reply) invalid('TikTok report exhausted retries');
        pagesFetched += 1;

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
          const dedupKey = `${campaignId}:${reportDate}`;
          if (!ID_RE.test(campaignId) || !reportDate || reportDate < chunk.startDate || reportDate > chunk.endDate || seen.has(dedupKey)) {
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
          seen.add(dedupKey);
          const rawCampaignName = dimensions.campaign_name ?? metrics.campaign_name ?? value.campaign_name;
          const campaignName = typeof rawCampaignName === 'string' && rawCampaignName.trim() ? rawCampaignName.trim() : null;
          rows.push({
            advertiser_id: advertiserId,
            campaign_id: campaignId,
            ...(campaignName ? { campaign_name: campaignName } : {}),
            stat_time_day: reportDate,
            currency,
            account_timezone: timezone,
            metrics: { impressions, clicks, spend },
            dimensions: { advertiserId, campaignId, reportDate, ...(campaignName ? { campaign_name: campaignName } : {}) },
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
    }

    if (rows.length > 0 && tiktokRowsNeedCampaignMetadata(rows)) {
      try {
        const campaignRows: unknown[] = [];
        if (input.fetchCampaigns) {
          campaignRows.push(...(await input.fetchCampaigns(advertiserId)));
        } else {
          const campaignTools = [TIKTOK_OFFICIAL_CAMPAIGN_GET_TOOL, 'smart_plus_campaign_get'].filter((name) =>
            discovered.allowedReadOnlyTools.some((t) => t.name === name),
          );
          for (const tool of campaignTools) {
            input.requireSyncGrant();
            const rawCamp = await invokeWithLayeredDispatch(
              input.call,
              tool,
              { advertiser_id: advertiserId, page: 1, page_size: PAGE_SIZE },
              null,
            );
            const inspectedCamp = inspectMcpPayload(rawCamp, `TikTok ${tool}`);
            if (inspectedCamp.ok) {
              campaignRows.push(...(extractListRows(inspectedCamp.payload) ?? []));
            }
          }
        }
        if (campaignRows.length > 0) {
          rows = enrichTikTokReportRowsWithCampaigns(rows, indexTikTokCampaignMetadata(campaignRows)) as Record<string, unknown>[];
        }
      } catch {
        /* non-fatal campaign name enrichment */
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
