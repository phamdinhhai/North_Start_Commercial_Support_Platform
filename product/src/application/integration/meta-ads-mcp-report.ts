import type { AuthContext } from '../../ports/auth';
import type { IntegrationSyncDateCoverage } from '../../ports/integration-sync';
import type { AdsBridgePersistResult, AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import { splitIsoDateRangeIntoChunks } from './ads-protocol-helpers';
import type { LiveAdsBindingRecorder } from './meta-system-user-connector.service';
import { subtractIsoDays } from './connector-checkpoint-window';
import {
  buildMetaAdsMcpToolArgs, extractMcpResultPayload, generateMetaClientConversationId, isRecord, parseMaybeJson,
  UniversalMcpError, type DiscoveredMcpResource, type UniversalMcpDiscoverResult,
} from './universal-remote-mcp-helpers';

const TOOL_NAME = 'ads_get_ad_entities';
const PAGE_LIMIT = 100;
const MAX_PAGES = 20;
const MAX_META_MCP_DAYS_PER_CHUNK = 30;
const MAX_META_MCP_CHUNKS = 13;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;

export function isEligibleMetaAccount(resource: DiscoveredMcpResource, accountId: string): boolean {
  if (resource.resourceId !== accountId) return false;
  if (resource.isQueryable === false || resource.metadata.isQueryable === false) return false;
  if (resource.metadata.isAdsMcpEnabled === false && resource.metadata.graphApiFallbackAvailable !== true) {
    return false;
  }
  return true;
}

export interface ReadMetaMcpReportOptions {
  readonly syncWindowDays?: number;
  readonly sinceDate?: string;
  readonly untilDate?: string;
}

export async function readMetaMcpCampaignDay(
  account: DiscoveredMcpResource,
  now: Date,
  call: (toolName: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
  options?: ReadMetaMcpReportOptions,
): Promise<{
  rows: readonly Record<string, unknown>[];
  pages: number;
  syncStatus: 'COMPLETE' | 'PARTIAL';
  truncated: boolean;
  continuationCursor: string | null;
  effectiveSince: string;
  effectiveUntil: string;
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
  const yesterday = subtractIsoDays(['year', 'month', 'day'].map((type) => parts.find((part) => part.type === type)?.value).join('-'), 1);
  const requestedUntil = options?.untilDate && ISO_DAY_RE.test(options.untilDate) ? options.untilDate : yesterday;
  const windowDays = options?.syncWindowDays !== undefined
    ? Math.max(1, Math.min(365, Math.trunc(options.syncWindowDays)))
    : 1;
  const requestedSince = options?.sinceDate && ISO_DAY_RE.test(options.sinceDate)
    ? options.sinceDate
    : subtractIsoDays(requestedUntil, windowDays - 1);
  const effectiveSince = requestedSince <= requestedUntil ? requestedSince : requestedUntil;
  const effectiveUntil = requestedUntil;
  const chunks = splitIsoDateRangeIntoChunks(effectiveSince, effectiveUntil, MAX_META_MCP_DAYS_PER_CHUNK, MAX_META_MCP_CHUNKS);
  const conversationId = generateMetaClientConversationId();
  const rows: Record<string, unknown>[] = [];
  const seenCampaignDays = new Set<string>();
  let totalPages = 0;
  let truncated = false;
  let continuationCursor: string | null = null;

  const META_MCP_RICH_FIELDS = ['name', 'amount_spent', 'impressions', 'clicks', 'reach', 'frequency', 'inline_link_clicks', 'actions', 'action_values'];
  const META_MCP_CORE_FIELDS = ['name', 'amount_spent', 'impressions', 'clicks', 'reach'];
  let useCoreFieldsOnly = false;

  for (const chunk of chunks) {
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      totalPages += 1;
      const callMeta = (fields: readonly string[]) => call(TOOL_NAME, buildMetaAdsMcpToolArgs(TOOL_NAME, {
        ad_account_id: account.resourceId,
        level: 'campaign',
        time_range: JSON.stringify({ since: chunk.startDate, until: chunk.endDate }),
        time_increment: '1',
        fields,
        limit: PAGE_LIMIT,
        ...(cursor ? { cursor } : {}),
      }, conversationId));
      let reply = await callMeta(useCoreFieldsOnly ? META_MCP_CORE_FIELDS : META_MCP_RICH_FIELDS);
      if (reply.isError === true && !useCoreFieldsOnly) {
        useCoreFieldsOnly = true;
        reply = await callMeta(META_MCP_CORE_FIELDS);
      }
      if (reply.isError === true) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'Meta Ads report request failed');
      let payload = extractMcpResultPayload(reply);
      if ((!isRecord(payload) || payload.error || (payload.code !== undefined && payload.code !== 0)) && !useCoreFieldsOnly) {
        useCoreFieldsOnly = true;
        reply = await callMeta(META_MCP_CORE_FIELDS);
        if (reply.isError === true) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'Meta Ads report request failed');
        payload = extractMcpResultPayload(reply);
      }
      if (!isRecord(payload) || payload.error || (payload.code !== undefined && payload.code !== 0)) invalidReport();
      const entities = parseMaybeJson(payload.ad_entities);
      if (!Array.isArray(entities) || entities.length > PAGE_LIMIT) invalidReport();
      for (const entity of entities) {
        if (!isRecord(entity)) invalidReport();
        const campaignId = entity.id ?? entity.campaign_id;
        const returnedAccount = entity.ad_account_id ?? entity.account_id;
        const accountDigits = account.resourceId.replace(/^act_/, '');
        const dateStart = typeof entity.date_start === 'string' && ISO_DAY_RE.test(entity.date_start) ? entity.date_start : null;
        const dateStop = entity.date_stop !== undefined ? entity.date_stop : dateStart;
        const dedupKey = dateStart ? `${campaignId}|${dateStart}` : '';
        if (typeof campaignId !== 'string' || !/^\d+$/.test(campaignId) || !dateStart
          || dateStart < chunk.startDate || dateStart > chunk.endDate
          || (dateStop !== undefined && dateStop !== dateStart)
          || seenCampaignDays.has(dedupKey)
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
          frequency: unwrapMetric(entity.frequency),
          inline_link_clicks: unwrapMetric(entity.inline_link_clicks),
        };
        const metrics: Record<string, number | null> = {};
        let hasObservedMetric = false;
        for (const [key, val] of Object.entries(candidates)) {
          if (val == null || val === '') {
            if (key === 'spend' || key === 'impressions' || key === 'clicks' || key === 'reach') {
              metrics[key] = null;
            }
            continue;
          }
          if ((typeof val !== 'number' && (typeof val !== 'string' || !/^\d+(\.\d+)?$/.test(val)))
            || !Number.isFinite(Number(val)) || Number(val) < 0) invalidReport();
          metrics[key] = Number(val);
          hasObservedMetric = true;
        }
        if (!hasObservedMetric && typeof entity.name !== 'string') invalidReport();
        seenCampaignDays.add(dedupKey);
        const parsedActions = parseMaybeJson(entity.actions);
        const parsedActionValues = parseMaybeJson(entity.action_values);
        rows.push({
          campaign_id: campaignId, campaign_name: entity.name, date_start: dateStart, date_stop: dateStart,
          account_currency: currency, account_timezone: timezone, metrics,
          ...(Array.isArray(parsedActions) ? { actions: parsedActions } : {}),
          ...(Array.isArray(parsedActionValues) ? { action_values: parsedActionValues } : {}),
        });
      }
      const pagination = payload.pagination;
      const nextCursor = (isRecord(pagination) ? pagination.next_cursor : undefined) ?? payload.next_cursor;
      if (nextCursor === undefined || nextCursor === null || nextCursor === '') break;
      if (typeof nextCursor !== 'string' || nextCursor.length > 1024 || seenCursors.has(nextCursor)) invalidReport();
      if (page === MAX_PAGES) {
        truncated = true;
        continuationCursor = chunks.length > 1 ? `${chunk.startDate}..${chunk.endDate}:${nextCursor}` : nextCursor;
        break;
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }
    if (truncated) break;
  }
  return {
    rows, pages: totalPages, syncStatus: truncated ? 'PARTIAL' : 'COMPLETE',
    truncated, continuationCursor, effectiveSince, effectiveUntil,
  };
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
  readonly dateCoverage?: IntegrationSyncDateCoverage;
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
  readonly sinceDate?: string;
  readonly untilDate?: string;
  readonly includeSubLevels?: boolean;
  readonly discover: () => Promise<UniversalMcpDiscoverResult>;
  readonly requireSyncGrant: () => void;
  readonly call: (toolName: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  readonly graphFallback?: (
    accountId: string,
    syncWindowDays: number,
    account: DiscoveredMcpResource,
    range?: { readonly sinceDate?: string; readonly untilDate?: string; readonly level?: 'campaign' | 'adset' | 'ad' },
  ) => Promise<{
    readonly rows: readonly Record<string, unknown>[];
    readonly pages: number;
    readonly truncated?: boolean;
    readonly syncStatus?: 'COMPLETE' | 'PARTIAL';
    readonly continuationCursor?: string | null;
  }>;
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
    const todayIso = now.toISOString().slice(0, 10);
    const fallbackUntil = input.untilDate ?? subtractIsoDays(todayIso, 1);
    const fallbackSince = input.sinceDate ?? subtractIsoDays(fallbackUntil, Math.max(1, syncWindowDays) - 1);
    let rows: readonly Record<string, unknown>[];
    let pages: number;
    let syncStatus: 'COMPLETE' | 'PARTIAL' = 'COMPLETE';
    let truncated = false;
    let continuationCursor: string | null = null;
    let toolName = TOOL_NAME;
    let acquisitionRoute: 'mcp' | 'graph_v27_fallback' = 'mcp';
    let effectiveSince = fallbackSince;
    let effectiveUntil = fallbackUntil;
    const queryShape = META_CANONICAL_CAMPAIGN_DAILY_QUERY_SHAPE;

    const runGraphFallback = async () => {
      if (!input.graphFallback) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'Meta Graph API fallback not configured');
      if (account.metadata.graphApiFallbackAvailable === false) {
        throw new UniversalMcpError(
          'OAUTH_RESOURCE_NOT_AUTHORIZED',
          403,
          'Meta Graph API fallback denied: credential audience is not eligible for Graph API reporting',
        );
      }
      input.requireSyncGrant();
      const fb = await input.graphFallback(accountId, syncWindowDays, account, {
        ...(input.sinceDate ? { sinceDate: input.sinceDate } : {}),
        ...(input.untilDate ? { untilDate: input.untilDate } : {}),
      });
      rows = fb.rows;
      pages = fb.pages;
      truncated = fb.truncated === true || fb.syncStatus === 'PARTIAL';
      syncStatus = truncated ? 'PARTIAL' : 'COMPLETE';
      continuationCursor = fb.continuationCursor ?? null;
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
        }, {
          syncWindowDays: input.syncWindowDays,
          sinceDate: input.sinceDate,
          untilDate: input.untilDate,
        });
        rows = res.rows;
        pages = res.pages;
        syncStatus = res.syncStatus;
        truncated = res.truncated;
        continuationCursor = res.continuationCursor;
        effectiveSince = res.effectiveSince;
        effectiveUntil = res.effectiveUntil;

        // Meta Official Remote MCP frequently returns 200 OK with empty `ad_entities: []` for ad accounts
        // that have active spend in Meta Graph API v27.0. Automatically verify via Graph API fallback when empty.
        if (rows.length === 0 && input.graphFallback && account.metadata.graphApiFallbackAvailable !== false) {
          try {
            await runGraphFallback();
          } catch {
            // Non-fatal: preserve empty MCP result if Graph fallback is unavailable for this token/account.
          }
        }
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

    // Sync child hierarchy grains (AdSet & Ad) non-fatally in live mode when campaign data exists
    // so Ads Explorer tabs (Nhóm quảng cáo / Quảng cáo) and drill-down have real live observations.
    const shouldSyncSubLevels = input.includeSubLevels ?? (mode === 'live');
    if (shouldSyncSubLevels && rows!.length > 0 && input.graphFallback && account.metadata.graphApiFallbackAvailable !== false) {
      const currencyMeta = typeof account.metadata.currency === 'string' ? account.metadata.currency : (account.currency ?? null);
      const tzMeta = typeof account.metadata.timezoneName === 'string' ? account.metadata.timezoneName : (account.timezone ?? null);
      for (const sub of [
        { level: 'adset' as const, shape: 'meta_ads.adset.daily' },
        { level: 'ad' as const, shape: 'meta_ads.ad.daily' },
      ]) {
        try {
          input.requireSyncGrant();
          const subRes = await input.graphFallback(accountId, syncWindowDays, account, {
            sinceDate: effectiveSince,
            untilDate: effectiveUntil,
            level: sub.level,
          });
          if (subRes.rows.length > 0) {
            await destination.persistBatch({
              workspaceId: actor.workspaceId, connectionId, connectorId, provider: 'meta-ads',
              advertiserScope: accountId, credentialVersion, executionMode: mode, rows: subRes.rows,
              accountCurrency: currencyMeta, accountTimezone: tzMeta,
              queryShape: sub.shape, syncedAt: now.toISOString(),
            });
          }
        } catch {
          // Non-fatal: preserve complete campaign-level sync even if adset/ad insights fail.
        }
      }
    }
    const spanDays = Math.max(1, Math.floor((Date.parse(`${effectiveUntil}T00:00:00.000Z`) - Date.parse(`${effectiveSince}T00:00:00.000Z`)) / 86_400_000) + 1);
    const dateCoverage: IntegrationSyncDateCoverage = Object.freeze({
      historyMode: input.sinceDate || input.untilDate ? 'custom_range' : spanDays === 7 ? 'preset_7d' : spanDays === 90 ? 'preset_90d' : spanDays === 365 ? 'preset_365d' : 'preset_30d',
      requestedSince: input.sinceDate ?? effectiveSince,
      requestedUntil: input.untilDate ?? effectiveUntil,
      effectiveSince,
      effectiveUntil,
      effectiveWindowDays: spanDays,
      boundedByProviderLimit: truncated,
    });
    return {
      recordsAcquired: rows!.length,
      toolName,
      report: { pages: pages!, persistence, credentialVersion, syncStatus, truncated, continuationCursor, acquisitionRoute, dateCoverage },
    };
  });
}
