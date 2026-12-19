import type { AuthContext } from '../../ports/auth';
import type { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import {
  enrichTikTokReportRowsWithCampaigns,
  indexTikTokCampaignMetadata,
  tiktokRowsNeedCampaignMetadata,
} from './tiktok-campaign-enrichment';
import { isRecord, type UniversalMcpDiscoverResult } from './universal-remote-mcp-helpers';

const MAX_SUB_METADATA_PAGES = 10;
const SUB_PAGE_SIZE = 100;
const STAT_DAY_RE = /^(\d{4}-\d{2}-\d{2})(?:[ T]00:00:00(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/u;
const ID_RE = /^[1-9]\d{0,23}$/u;

export type InspectMcpPayloadFn = (
  raw: Record<string, unknown>,
  label: string,
) => { readonly ok: true; readonly payload: Record<string, unknown> } | { readonly ok: false; readonly code?: number | null; readonly message: string };

export interface EnrichTikTokCampaignNamesParams {
  readonly rows: Record<string, unknown>[];
  readonly advertiserId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly discovered: UniversalMcpDiscoverResult;
  readonly layeredTool: 'call_tool' | 'execute_tool' | null;
  readonly campaignGetTool: string;
  readonly reportTool: string;
  readonly fetchCampaigns?: (advertiserId: string) => Promise<readonly unknown[]>;
  readonly requireSyncGrant: () => void;
  readonly call: (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  readonly invokeWithLayeredDispatch: (
    call: (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
    toolName: string,
    args: Record<string, unknown>,
    layeredTool: 'call_tool' | 'execute_tool' | null,
  ) => Promise<Record<string, unknown>>;
  readonly inspectMcpPayload: InspectMcpPayloadFn;
  readonly extractListRows: (payload: Record<string, unknown>) => unknown[] | null;
  readonly extractTotalPages: (payload: Record<string, unknown>) => number | null;
}

export async function enrichTikTokCampaignNamesFromMcp(
  params: EnrichTikTokCampaignNamesParams,
): Promise<Record<string, unknown>[]> {
  let rows = params.rows;
  if (rows.length === 0 || !tiktokRowsNeedCampaignMetadata(rows)) return rows;
  try {
    const campaignRows: unknown[] = [];
    if (params.fetchCampaigns) {
      campaignRows.push(...(await params.fetchCampaigns(params.advertiserId)));
    } else {
      const flatNames = new Set(params.discovered.allowedReadOnlyTools.map((t) => t.name));
      for (const tool of [params.campaignGetTool, 'smart_plus_campaign_get']) {
        const hasFlat = flatNames.has(tool);
        if (!hasFlat && !params.layeredTool) continue;
        const dispatchLayered = hasFlat ? null : params.layeredTool;
        for (let campPage = 1; campPage <= MAX_SUB_METADATA_PAGES; campPage += 1) {
          try {
            params.requireSyncGrant();
            const rawCamp = await params.invokeWithLayeredDispatch(
              params.call,
              tool,
              { advertiser_id: params.advertiserId, page: campPage, page_size: SUB_PAGE_SIZE },
              dispatchLayered,
            );
            const inspectedCamp = params.inspectMcpPayload(rawCamp, `TikTok ${tool}`);
            if (!inspectedCamp.ok) break;
            const pageList = params.extractListRows(inspectedCamp.payload) ?? [];
            campaignRows.push(...pageList);
            const campTotalPages = params.extractTotalPages(inspectedCamp.payload);
            if (campTotalPages !== null) {
              if (campPage >= campTotalPages || campTotalPages === 0) break;
            } else if (pageList.length < SUB_PAGE_SIZE) {
              break;
            }
          } catch {
            break;
          }
        }
      }
    }
    if (campaignRows.length > 0) {
      rows = enrichTikTokReportRowsWithCampaigns(rows, indexTikTokCampaignMetadata(campaignRows)) as Record<string, unknown>[];
    }
  } catch {
    /* non-fatal campaign name enrichment */
  }

  if (rows.length > 0 && tiktokRowsNeedCampaignMetadata(rows)) {
    try {
      const rollupNames: unknown[] = [];
      for (let rPage = 1; rPage <= MAX_SUB_METADATA_PAGES; rPage += 1) {
        params.requireSyncGrant();
        const rawRollup = await params.invokeWithLayeredDispatch(
          params.call,
          params.reportTool,
          {
            advertiser_id: params.advertiserId,
            report_type: 'BASIC',
            service_type: 'AUCTION',
            data_level: 'AUCTION_CAMPAIGN',
            dimensions: ['campaign_id'],
            metrics: ['campaign_name', 'spend'],
            start_date: params.startDate,
            end_date: params.endDate,
            page: rPage,
            page_size: SUB_PAGE_SIZE,
          },
          params.layeredTool,
        );
        const inspectedRollup = params.inspectMcpPayload(rawRollup, 'TikTok campaign_name rollup');
        if (!inspectedRollup.ok) break;
        const rList = params.extractListRows(inspectedRollup.payload) ?? [];
        for (const item of rList) {
          if (!isRecord(item)) continue;
          const d = isRecord(item.dimensions) ? item.dimensions : item;
          const m = isRecord(item.metrics) ? item.metrics : item;
          const cid = d.campaign_id ?? item.campaign_id;
          const cname = m.campaign_name ?? d.campaign_name ?? item.campaign_name;
          if (cid && typeof cname === 'string' && cname.trim()) {
            rollupNames.push({ campaign_id: cid, campaign_name: cname.trim() });
          }
        }
        const rTotalPages = params.extractTotalPages(inspectedRollup.payload);
        if (rTotalPages !== null) {
          if (rPage >= rTotalPages || rTotalPages === 0) break;
        } else if (rList.length < SUB_PAGE_SIZE) {
          break;
        }
      }
      if (rollupNames.length > 0) {
        rows = enrichTikTokReportRowsWithCampaigns(rows, indexTikTokCampaignMetadata(rollupNames)) as Record<string, unknown>[];
      }
    } catch {
      /* non-fatal secondary campaign_name enrichment */
    }
  }
  return rows;
}

export interface SyncTikTokSubLevelsParams {
  readonly actor: AuthContext;
  readonly connectionId: string;
  readonly advertiserId: string;
  readonly mode: 'synthetic' | 'live';
  readonly destination: AdsConnectorDestinationBridge;
  readonly credentialVersion: number;
  readonly now: () => Date;
  readonly discovered: UniversalMcpDiscoverResult;
  readonly layeredTool: 'call_tool' | 'execute_tool' | null;
  readonly chunks: readonly { readonly startDate: string; readonly endDate: string }[];
  readonly currency: string;
  readonly timezone: string;
  readonly reportTool: string;
  readonly optionalMetrics: readonly string[];
  readonly requireSyncGrant: () => void;
  readonly call: (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  readonly invokeWithLayeredDispatch: (
    call: (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
    toolName: string,
    args: Record<string, unknown>,
    layeredTool: 'call_tool' | 'execute_tool' | null,
  ) => Promise<Record<string, unknown>>;
  readonly inspectMcpPayload: InspectMcpPayloadFn;
  readonly extractListRows: (payload: Record<string, unknown>) => unknown[] | null;
  readonly extractTotalPages: (payload: Record<string, unknown>) => number | null;
  readonly parseInvalidMetricFields: (message: string) => readonly string[];
}

const SUB_LEVELS = [
  {
    dataLevel: 'AUCTION_ADGROUP',
    entityLevel: 'adgroup',
    idField: 'adgroup_id',
    nameField: 'adgroup_name',
    parentField: 'campaign_id',
    metaTools: ['adgroup_get', 'smart_plus_adgroup_get'],
    queryShape: 'tiktok_ads.mcp.adgroup.daily',
  },
  {
    dataLevel: 'AUCTION_AD',
    entityLevel: 'ad',
    idField: 'ad_id',
    nameField: 'ad_name',
    parentField: 'adgroup_id',
    metaTools: ['ad_get', 'smart_plus_ad_get'],
    queryShape: 'tiktok_ads.mcp.ad.daily',
  },
] as const;

/**
 * Non-fatal child-grain sync (AdGroup & Ad) for live TikTok Ads MCP accounts.
 * Persists daily observations and entity metadata independently of campaign-level results.
 */
export async function syncTikTokMcpSubLevels(params: SyncTikTokSubLevelsParams): Promise<void> {
  const {
    actor, connectionId, advertiserId, mode, destination, credentialVersion, now, discovered,
    layeredTool, chunks, currency, timezone, reportTool, optionalMetrics, requireSyncGrant,
    call, invokeWithLayeredDispatch, inspectMcpPayload, extractListRows, extractTotalPages,
    parseInvalidMetricFields,
  } = params;
  const flatNames = new Set(discovered.allowedReadOnlyTools.map((t) => t.name));

  for (const sub of SUB_LEVELS) {
    try {
      const metaIndex = new Map<string, { name: string | null; parentId: string | null; campaignId: string | null; status: string | null }>();
      for (const mTool of sub.metaTools) {
        const hasFlat = flatNames.has(mTool);
        if (!hasFlat && !layeredTool) continue;
        const dispatchLayered = hasFlat ? null : layeredTool;
        for (let mPage = 1; mPage <= MAX_SUB_METADATA_PAGES; mPage += 1) {
          try {
            requireSyncGrant();
            const rawMeta = await invokeWithLayeredDispatch(
              call, mTool, { advertiser_id: advertiserId, page: mPage, page_size: SUB_PAGE_SIZE }, dispatchLayered,
            );
            const inspectedMeta = inspectMcpPayload(rawMeta, `TikTok ${mTool}`);
            if (!inspectedMeta.ok) break;
            const mList = extractListRows(inspectedMeta.payload) ?? [];
            for (const item of mList) {
              if (!isRecord(item)) continue;
              const eid = String(item[sub.idField] ?? '').trim();
              if (!eid) continue;
              const rawMetaName = item[sub.nameField];
              const eName = typeof rawMetaName === 'string' && rawMetaName.trim() ? rawMetaName.trim() : null;
              const pId = item[sub.parentField] ? String(item[sub.parentField]).trim() : null;
              const cId = item.campaign_id ? String(item.campaign_id).trim() : null;
              const st = typeof item.operation_status === 'string' ? item.operation_status.trim() : null;
              metaIndex.set(eid, { name: eName, parentId: pId ?? cId, campaignId: cId, status: st });
            }
            const mTotal = extractTotalPages(inspectedMeta.payload);
            if (mTotal !== null) {
              if (mPage >= mTotal || mTotal === 0) break;
            } else if (mList.length < SUB_PAGE_SIZE) {
              break;
            }
          } catch {
            break;
          }
        }
      }

      let subMetrics = [
        sub.nameField, 'impressions', 'clicks', 'spend', 'reach', 'frequency',
        'conversion', 'cost_per_conversion', 'total_complete_payment_value',
      ];
      const subRows: Record<string, unknown>[] = [];
      const subSeen = new Set<string>();
      for (const chunk of chunks) {
        for (let page = 1; page <= 10; page += 1) {
          let subReply: Record<string, unknown> | null = null;
          for (let attempt = 0; attempt <= 3; attempt += 1) {
            requireSyncGrant();
            const rawSub = await invokeWithLayeredDispatch(
              call,
              reportTool,
              {
                advertiser_id: advertiserId,
                report_type: 'BASIC',
                service_type: 'AUCTION',
                data_level: sub.dataLevel,
                dimensions: [sub.idField, 'stat_time_day'],
                metrics: subMetrics,
                start_date: chunk.startDate,
                end_date: chunk.endDate,
                page,
                page_size: SUB_PAGE_SIZE,
              },
              layeredTool,
            );
            const inspectedSub = inspectMcpPayload(rawSub, `TikTok ${sub.dataLevel}`);
            if (inspectedSub.ok) {
              subReply = inspectedSub.payload;
              break;
            }
            const badSub = parseInvalidMetricFields(inspectedSub.message);
            if (badSub.length > 0) {
              const badSet = new Set(badSub);
              const pruned = subMetrics.filter((m) => !badSet.has(m));
              if (pruned.length > 0 && pruned.length < subMetrics.length) {
                subMetrics = pruned;
                continue;
              }
            }
            break;
          }
          if (!subReply) break;
          const rawList = extractListRows(subReply) ?? [];
          for (const value of rawList) {
            if (!isRecord(value)) continue;
            const d = isRecord(value.dimensions) ? value.dimensions : value;
            const m = isRecord(value.metrics) ? value.metrics : value;
            const eid = String(d[sub.idField] ?? value[sub.idField] ?? '').trim();
            const dm = STAT_DAY_RE.exec(String(d.stat_time_day ?? value.stat_time_day ?? '').trim());
            const reportDate = dm ? dm[1] : '';
            if (!ID_RE.test(eid) || !reportDate) continue;
            const dk = `${eid}:${reportDate}`;
            if (subSeen.has(dk)) continue;
            subSeen.add(dk);
            const meta = metaIndex.get(eid);
            const rawName = d[sub.nameField] ?? m[sub.nameField] ?? value[sub.nameField] ?? meta?.name;
            const entityName = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : null;
            const normMetrics: Record<string, unknown> = {
              impressions: m.impressions ?? null,
              clicks: m.clicks ?? null,
              spend: m.spend ?? null,
            };
            for (const optKey of optionalMetrics) {
              const rv = m[optKey];
              if (rv === null || rv === undefined || rv === '') continue;
              if ((typeof rv === 'number' && Number.isFinite(rv) && rv >= 0)
                || (typeof rv === 'string' && /^\d+(?:\.\d+)?$/u.test(rv))) {
                normMetrics[optKey] = rv;
              }
            }
            subRows.push({
              advertiser_id: advertiserId,
              entityLevel: sub.entityLevel,
              [sub.idField]: eid,
              ...(entityName ? { [sub.nameField]: entityName } : {}),
              ...(meta?.parentId ? { parentEntityId: meta.parentId } : {}),
              ...(meta?.campaignId ? { campaign_id: meta.campaignId } : {}),
              ...(meta?.status ? { campaign_status: meta.status } : {}),
              stat_time_day: reportDate,
              currency,
              account_timezone: timezone,
              metrics: normMetrics,
              dimensions: {
                advertiserId,
                entityLevel: sub.entityLevel,
                [sub.idField]: eid,
                ...(entityName ? { [sub.nameField]: entityName } : {}),
                ...(meta?.parentId ? { parentEntityId: meta.parentId } : {}),
                ...(meta?.campaignId ? { campaign_id: meta.campaignId } : {}),
                reportDate,
              },
            });
          }
          const subTotal = extractTotalPages(subReply);
          if (subTotal !== null) {
            if (page >= subTotal || subTotal === 0) break;
          } else {
            break;
          }
        }
      }
      if (subRows.length > 0) {
        await destination.persistBatch({
          workspaceId: actor.workspaceId,
          connectionId,
          connectorId: 'tiktok-ads-mcp',
          provider: 'tiktok-ads',
          advertiserScope: advertiserId,
          credentialVersion,
          executionMode: mode,
          rows: subRows,
          queryShape: sub.queryShape,
          syncedAt: now().toISOString(),
        });
      }
    } catch {
      // Non-fatal sub-level sync; preserve complete campaign-level reporting.
    }
  }
}
