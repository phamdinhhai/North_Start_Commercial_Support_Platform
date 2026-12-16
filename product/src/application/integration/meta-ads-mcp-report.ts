import type { AuthContext } from '../../ports/auth';
import type { AdsBridgePersistResult, AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import type { LiveAdsBindingRecorder } from './meta-system-user-connector.service';
import { subtractIsoDays } from './connector-checkpoint-window';
import {
  buildMetaAdsMcpToolArgs, extractMcpResultPayload, generateMetaClientConversationId, isRecord, parseMaybeJson,
  UniversalMcpError, type DiscoveredMcpResource, type UniversalMcpDiscoverResult,
} from './universal-remote-mcp-helpers';

const TOOL_NAME = 'ads_get_ad_entities';
const PAGE_LIMIT = 100;
const MAX_PAGES = 20;

export function isEligibleMetaAccount(resource: DiscoveredMcpResource, accountId: string): boolean {
  if (resource.resourceId !== accountId) return false;
  if (resource.isQueryable === false || resource.metadata.isQueryable === false) return false;
  if (resource.metadata.isAdsMcpEnabled === false && resource.metadata.graphApiFallbackAvailable !== true) {
    return false;
  }
  return true;
}

export async function readMetaMcpCampaignDay(
  account: DiscoveredMcpResource,
  now: Date,
  call: (toolName: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
): Promise<{
  rows: readonly Record<string, unknown>[];
  pages: number;
  syncStatus: 'COMPLETE' | 'PARTIAL';
  truncated: boolean;
  continuationCursor: string | null;
}> {
  const { currency, timezoneName: timezone } = account.metadata;
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || typeof timezone !== 'string') {
    throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'Meta Ads account reporting requires provider currency and timezone');
  }
  let date: Intl.DateTimeFormat;
  try {
    date = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch {
    throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'Meta Ads returned an invalid account timezone');
  }
  const parts = date.formatToParts(now);
  const day = subtractIsoDays(['year', 'month', 'day'].map((type) => parts.find((part) => part.type === type)?.value).join('-'), 1);
  const conversationId = generateMetaClientConversationId();
  const rows: Record<string, unknown>[] = [];
  const seenCursors = new Set<string>();
  const seenCampaigns = new Set<string>();
  let cursor: string | undefined;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const reply = await call(TOOL_NAME, buildMetaAdsMcpToolArgs(TOOL_NAME, {
      ad_account_id: account.resourceId,
      level: 'campaign',
      time_range: JSON.stringify({ since: day, until: day }),
      time_increment: '1',
      fields: ['name', 'amount_spent', 'impressions', 'clicks', 'reach'],
      limit: PAGE_LIMIT,
      ...(cursor ? { cursor } : {}),
    }, conversationId));
    if (reply.isError === true) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'Meta Ads report request failed');
    const payload = extractMcpResultPayload(reply);
    if (!isRecord(payload) || payload.error || (payload.code !== undefined && payload.code !== 0)) invalidReport();
    const entities = parseMaybeJson(payload.ad_entities);
    if (!Array.isArray(entities) || entities.length > PAGE_LIMIT) invalidReport();
    for (const entity of entities) {
      if (!isRecord(entity)) invalidReport();
      const campaignId = entity.id ?? entity.campaign_id;
      const returnedAccount = entity.ad_account_id ?? entity.account_id;
      const accountDigits = account.resourceId.replace(/^act_/, '');
      if (typeof campaignId !== 'string' || !/^\d+$/.test(campaignId) || seenCampaigns.has(campaignId)
        || entity.date_start !== day || (entity.date_stop !== undefined && entity.date_stop !== day)
        || (returnedAccount !== undefined && String(returnedAccount).replace(/^act_/, '') !== accountDigits)
        || (entity.currency !== undefined && entity.currency !== currency)
        || (entity.account_currency !== undefined && entity.account_currency !== currency)) invalidReport();
      const amount = entity.amount_spent;
      if (isRecord(amount) && amount.unit !== undefined && amount.unit !== currency) invalidReport();
      const unwrapMetric = (raw: unknown): unknown => (isRecord(raw) && 'value' in raw ? raw.value : raw);
      const candidates = {
        spend: unwrapMetric(amount),
        impressions: unwrapMetric(entity.impressions),
        clicks: unwrapMetric(entity.clicks),
        reach: unwrapMetric(entity.reach),
      };
      const metrics: Record<string, number | null> = {};
      let hasObservedMetric = false;
      for (const [key, val] of Object.entries(candidates)) {
        if (val == null || val === '') {
          metrics[key] = null;
          continue;
        }
        if ((typeof val !== 'number' && (typeof val !== 'string' || !/^\d+(\.\d+)?$/.test(val)))
          || !Number.isFinite(Number(val)) || Number(val) < 0) invalidReport();
        metrics[key] = Number(val);
        hasObservedMetric = true;
      }
      if (!hasObservedMetric && typeof entity.name !== 'string') invalidReport();
      seenCampaigns.add(campaignId);
      rows.push({
        campaign_id: campaignId, campaign_name: entity.name, date_start: day, date_stop: day,
        account_currency: currency, account_timezone: timezone, metrics,
      });
    }
    const pagination = payload.pagination;
    const nextCursor = (isRecord(pagination) ? pagination.next_cursor : undefined) ?? payload.next_cursor;
    if (nextCursor === undefined || nextCursor === null || nextCursor === '') {
      return { rows, pages: page, syncStatus: 'COMPLETE', truncated: false, continuationCursor: null };
    }
    if (typeof nextCursor !== 'string' || nextCursor.length > 1024 || seenCursors.has(nextCursor)) invalidReport();
    if (page === MAX_PAGES) {
      return { rows, pages: page, syncStatus: 'PARTIAL', truncated: true, continuationCursor: nextCursor };
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
  return { rows, pages: MAX_PAGES, syncStatus: 'PARTIAL', truncated: true, continuationCursor: cursor ?? null };
}

function invalidReport(): never {
  throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'Meta Ads returned an invalid or incomplete campaign report');
}
/** Canonical observation queryShape shared across MCP and Graph API fallback to prevent cross-route double counting (§10). */
export const META_CANONICAL_CAMPAIGN_DAILY_QUERY_SHAPE = 'meta_ads.campaign.daily';

export interface MetaMcpReportSyncResult {
  readonly pages: number;
  readonly persistence: AdsBridgePersistResult;
  readonly credentialVersion: number;
  readonly syncStatus: 'COMPLETE' | 'PARTIAL';
  readonly truncated: boolean;
  readonly continuationCursor: string | null;
  readonly acquisitionRoute?: 'mcp' | 'graph_v27_fallback';
}

export async function syncMetaMcpCampaignReport(input: {
  readonly actor: AuthContext;
  readonly connectionId: string;
  readonly accountId: string;
  readonly mode: 'synthetic' | 'live';
  readonly destination: AdsConnectorDestinationBridge;
  readonly binding: LiveAdsBindingRecorder;
  readonly credentialVersion: number;
  readonly now: () => Date;
  readonly syncWindowDays?: number;
  readonly discover: () => Promise<UniversalMcpDiscoverResult>;
  readonly requireSyncGrant: () => void;
  readonly call: (toolName: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  readonly graphFallback?: (
    accountId: string,
    syncWindowDays: number,
    account: DiscoveredMcpResource,
  ) => Promise<{ readonly rows: readonly Record<string, unknown>[]; readonly pages: number }>;
}): Promise<{ recordsAcquired: number; toolName: string; report: MetaMcpReportSyncResult }> {
  const { actor, connectionId, accountId, mode, destination, credentialVersion } = input;
  const connectorId = 'meta-ads-mcp';
  const key = { workspaceId: actor.workspaceId, connectionId, connectorId, resourceScope: accountId };
  return destination.withCheckpointLease(key, 'meta-ads-mcp:' + actor.userId, 90_000, async (checkpointLease) => {
    const discovered = await input.discover();
    const account = discovered.resources.find((resource) => isEligibleMetaAccount(resource, accountId));
    if (!account) throw new UniversalMcpError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403);
    const hasMcpTool = discovered.allowedReadOnlyTools.some((tool) => tool.name === TOOL_NAME);
    const mcpDisabledForAccount = account.metadata.isAdsMcpEnabled === false;
    if (!hasMcpTool && !input.graphFallback) {
      throw new UniversalMcpError('REPORTING_NOT_SUPPORTED', 501);
    }

    const now = input.now();
    const syncWindowDays = input.syncWindowDays ?? 30;
    let rows: readonly Record<string, unknown>[];
    let pages: number;
    let syncStatus: 'COMPLETE' | 'PARTIAL' = 'COMPLETE';
    let truncated = false;
    let continuationCursor: string | null = null;
    let toolName = TOOL_NAME;
    let acquisitionRoute: 'mcp' | 'graph_v27_fallback' = 'mcp';
    const queryShape = META_CANONICAL_CAMPAIGN_DAILY_QUERY_SHAPE;

    const runGraphFallback = async () => {
      if (!input.graphFallback) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'Meta Graph API v27.0 fallback not configured');
      if (account.metadata.graphApiFallbackAvailable === false) {
        throw new UniversalMcpError(
          'OAUTH_RESOURCE_NOT_AUTHORIZED',
          403,
          'Meta Graph API fallback denied: credential audience is not eligible for Graph API reporting',
        );
      }
      input.requireSyncGrant();
      const fb = await input.graphFallback(accountId, syncWindowDays, account);
      rows = fb.rows;
      pages = fb.pages;
      syncStatus = 'COMPLETE';
      truncated = false;
      continuationCursor = null;
      toolName = 'meta_graph_v27_insights_fallback';
      acquisitionRoute = 'graph_v27_fallback';
    };

    if (!hasMcpTool || mcpDisabledForAccount) {
      await runGraphFallback();
    } else {
      try {
        const res = await readMetaMcpCampaignDay(account, now, (name, args) => {
          input.requireSyncGrant();
          return input.call(name, args);
        });
        rows = res.rows;
        pages = res.pages;
        syncStatus = res.syncStatus;
        truncated = res.truncated;
        continuationCursor = res.continuationCursor;
      } catch (mcpErr) {
        if (input.graphFallback && mcpErr instanceof UniversalMcpError
          && (mcpErr.code === 'PROVIDER_UNAVAILABLE' || mcpErr.code === 'PROVIDER_RESPONSE_INVALID' || mcpErr.code === 'REPORTING_NOT_SUPPORTED')) {
          await runGraphFallback();
        } else {
          throw mcpErr;
        }
      }
    }

    input.requireSyncGrant();
    await input.binding.bindReportingAccount(actor, {
      connectionId, provider: 'meta-ads', connectorId, accountScope: accountId, credentialVersion, executionMode: mode,
    });
    const persistence = await destination.persistBatch({
      workspaceId: actor.workspaceId, connectionId, connectorId, provider: 'meta-ads',
      advertiserScope: accountId, credentialVersion, executionMode: mode, rows: rows!,
      accountCurrency: typeof account.metadata.currency === 'string' ? account.metadata.currency : (account.currency ?? null),
      accountTimezone: typeof account.metadata.timezoneName === 'string' ? account.metadata.timezoneName : (account.timezone ?? null),
      queryShape, syncedAt: now.toISOString(), checkpointLease,
    });
    return {
      recordsAcquired: rows!.length,
      toolName,
      report: { pages: pages!, persistence, credentialVersion, syncStatus, truncated, continuationCursor, acquisitionRoute },
    };
  });
}
