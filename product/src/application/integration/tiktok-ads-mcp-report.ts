import type { AuthContext } from '../../ports/auth';
import type { AdsConnectorDestinationBridge, AdsBridgePersistResult } from './ads-connector-destination.bridge';
import type { LiveAdsBindingRecorder } from './meta-system-user-connector.service';
import { UniversalMcpError, type DiscoveredMcpResource, type UniversalMcpDiscoverResult } from './universal-remote-mcp-helpers';

const TOOL = 'read_tiktok_campaign_report';
const MAX_PAGES = 4;
const PAGE_SIZE = 100;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const ID = /^[1-9]\d{0,23}$/u;

function payloadOf(value: Record<string, unknown>): Record<string, unknown> {
  const nested = value.structuredContent;
  return nested && typeof nested === 'object' && !Array.isArray(nested) ? nested as Record<string, unknown> : value;
}

function eligible(resource: DiscoveredMcpResource, advertiserId: string): boolean {
  return resource.resourceId === advertiserId && resource.metadata.isQueryable !== false;
}

function invalid(message: string): never { throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, message); }

export async function syncTikTokMcpCampaignReport(input: {
  readonly actor: AuthContext; readonly connectionId: string; readonly advertiserId: string;
  readonly mode: 'synthetic' | 'live'; readonly destination: AdsConnectorDestinationBridge;
  readonly binding: LiveAdsBindingRecorder; readonly credentialVersion: number;
  readonly now: () => Date; readonly discover: () => Promise<UniversalMcpDiscoverResult>;
  readonly requireSyncGrant: () => void;
  readonly call: (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}): Promise<{ recordsAcquired: number; toolName: string; report: { pages: number; persistence: AdsBridgePersistResult; credentialVersion: number } }> {
  const { actor, connectionId, advertiserId, mode, destination, credentialVersion } = input;
  if (!ID.test(advertiserId)) throw new UniversalMcpError('INPUT_INVALID', 400, 'Invalid TikTok advertiser ID');
  const key = { workspaceId: actor.workspaceId, connectionId, connectorId: 'tiktok-ads-mcp' as const, resourceScope: advertiserId };
  return destination.withCheckpointLease(key, 'tiktok-ads-mcp:' + actor.userId, 90_000, async checkpointLease => {
    const discovered = await input.discover();
    const resource = discovered.resources.find(item => eligible(item, advertiserId));
    if (!resource) throw new UniversalMcpError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403);
    if (!discovered.allowedReadOnlyTools.some(tool => tool.name === TOOL)) throw new UniversalMcpError('REPORTING_NOT_SUPPORTED', 501);
    const currency = typeof resource.metadata.currency === 'string' ? resource.metadata.currency : null;
    const timezone = typeof resource.metadata.timezoneName === 'string' ? resource.metadata.timezoneName : null;
    if (!currency || !/^[A-Z]{3}$/u.test(currency) || !timezone) invalid('TikTok advertiser reporting context is incomplete');
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(input.now().getTime() - 86_400_000));
    if (!DAY.test(day)) invalid('Invalid reporting day');
    const rows: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    for (; pages < MAX_PAGES; pages += 1) {
      input.requireSyncGrant();
      const reply = payloadOf(await input.call(TOOL, {
        advertiser_id: advertiserId, report_type: 'BASIC', service_type: 'AUCTION', data_level: 'AUCTION_CAMPAIGN',
        dimensions: ['campaign_id', 'stat_time_day'], metrics: ['impressions', 'clicks', 'spend'],
        start_date: day, end_date: day, page_size: PAGE_SIZE, ...(cursor ? { cursor } : {}),
      }));
      if (reply.error || reply.code !== undefined && reply.code !== 0) invalid('TikTok report returned an error');
      const raw = Array.isArray(reply.rows) ? reply.rows : Array.isArray(reply.data) ? reply.data : Array.isArray((reply.data as Record<string, unknown> | null)?.list) ? ((reply.data as Record<string, unknown>).list as unknown[]) : null;
      if (!raw || raw.length > PAGE_SIZE) invalid('TikTok report rows are invalid');
      for (const value of raw) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('TikTok report row is invalid');
        const row = value as Record<string, unknown>;
        const dimensions = row.dimensions && typeof row.dimensions === 'object' ? row.dimensions as Record<string, unknown> : row;
        const metrics = row.metrics && typeof row.metrics === 'object' ? row.metrics as Record<string, unknown> : row;
        const campaignId = String(dimensions.campaign_id ?? row.campaign_id ?? '');
        const reportDate = String(dimensions.stat_time_day ?? row.stat_time_day ?? '');
        if (!ID.test(campaignId) || reportDate !== day || seen.has(campaignId)) invalid('TikTok report scope or duplicate is invalid');
        const impressions = metrics.impressions; const clicks = metrics.clicks; const spend = metrics.spend;
        if (![impressions, clicks, spend].every(v => (typeof v === 'number' && Number.isFinite(v) && v >= 0) || (typeof v === 'string' && /^\d+(?:\.\d+)?$/u.test(v)))) invalid('TikTok report metrics are invalid');
        seen.add(campaignId);
        rows.push({ advertiser_id: advertiserId, campaign_id: campaignId, stat_time_day: day, currency, account_timezone: timezone,
          metrics: { impressions, clicks, spend }, dimensions: { advertiserId, campaignId, reportDate: day } });
      }
      const next = reply.next_cursor ?? (reply.pagination && typeof reply.pagination === 'object' ? (reply.pagination as Record<string, unknown>).next_cursor : undefined);
      if (next === undefined || next === null || next === '') break;
      if (typeof next !== 'string' || next.length > 1024 || next === cursor) invalid('TikTok report cursor is invalid');
      cursor = next;
    }
    if (pages >= MAX_PAGES) invalid('TikTok report exceeded bounded page limit');
    input.requireSyncGrant();
    await input.binding.bindReportingAccount(actor, { connectionId, provider: 'tiktok-ads', connectorId: 'tiktok-ads-mcp', accountScope: advertiserId, credentialVersion, executionMode: mode });
    const persistence = await destination.persistBatch({ workspaceId: actor.workspaceId, connectionId, connectorId: 'tiktok-ads-mcp', provider: 'tiktok-ads', advertiserScope: advertiserId, credentialVersion, executionMode: mode, rows, queryShape: 'tiktok_ads.mcp.campaign.daily', syncedAt: input.now().toISOString(), checkpointLease });
    return { recordsAcquired: rows.length, toolName: TOOL, report: { pages, persistence, credentialVersion } };
  });
}
