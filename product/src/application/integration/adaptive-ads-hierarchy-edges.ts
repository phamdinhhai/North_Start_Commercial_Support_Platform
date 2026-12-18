import { DurableAdaptiveError, type RevisionFieldValue } from '../../ports/adaptive-acquisition';
import {
  AdsCursorLoopError, CursorLoopGuard, META_HIERARCHY_FIELDS, validateTikTokPageInfo,
  type MetaHierarchyEdge,
} from './ads-read-contract';
import { parseTikTokEnvelope, type TikTokApiVersion } from './tiktok-native-reporting';
import {
  cleanText, isRecord, requireSafeId, validateSameOriginNext,
  type NativeAdsContinuationStatus, type NativeAdsJobCheckpoint, type NativeAdsMeteredFetch,
} from './adaptive-ads-native-helpers';

export type RequestedHierarchyEdge = 'adsets' | 'ads' | 'adcreatives' | 'leadgen_forms' | 'adgroups';

export interface HierarchyEdgeRunnerResult {
  readonly checkpoint: NativeAdsJobCheckpoint;
  readonly pagesConsumed: number;
  readonly pauseStatus: NativeAdsContinuationStatus | null;
  readonly pauseReason: string | null;
}

export function requestedEdgesForProvider(
  provider: 'meta-ads' | 'tiktok-ads',
  edges: readonly RequestedHierarchyEdge[] | undefined,
): readonly RequestedHierarchyEdge[] {
  if (!edges?.length) return [];
  const allowed = provider === 'meta-ads'
    ? new Set<RequestedHierarchyEdge>(['adsets', 'ads', 'adcreatives', 'leadgen_forms'])
    : new Set<RequestedHierarchyEdge>(['adgroups', 'ads']);
  return [...new Set(edges.filter((e) => allowed.has(e)))];
}

export function allRequestedEdgesCompleted(
  provider: 'meta-ads' | 'tiktok-ads',
  edges: readonly RequestedHierarchyEdge[] | undefined,
  completedEdges: readonly string[] | undefined,
): boolean {
  const needed = requestedEdgesForProvider(provider, edges);
  if (needed.length === 0) return true;
  const done = new Set(completedEdges ?? []);
  return needed.every((e) => done.has(e));
}

/**
 * §4 Bounded resumable multi-page cursor pagination for Meta hierarchy edges
 * (`adsets`, `ads`, `adcreatives`, `leadgen_forms`) with per-edge checkpoints and CursorLoopGuard.
 */
export async function runMetaHierarchyEdges(params: {
  readonly accountId: string;
  readonly baseOrigin: string;
  readonly metaApiVersion: string;
  readonly pageSize: number;
  readonly maxPagesPerRun: number;
  readonly pagesUsedSoFar: number;
  readonly edges: readonly RequestedHierarchyEdge[];
  readonly leadFormPageId?: string;
  readonly headers: Record<string, string>;
  readonly secretToRedact?: string;
  readonly checkpoint: NativeAdsJobCheckpoint;
  readonly meteredFetch: NativeAdsMeteredFetch;
  readonly persistHierarchyRecord: (kind: string, entityId: string, fields: Record<string, RevisionFieldValue>, raw: Record<string, unknown>) => Promise<void>;
  readonly saveCheckpoint: (cp: NativeAdsJobCheckpoint) => Promise<void>;
}): Promise<HierarchyEdgeRunnerResult> {
  let cp = params.checkpoint;
  let pagesThisRun = params.pagesUsedSoFar;
  const completed = new Set<string>(cp.completedEdges ?? []);
  const edgeCursors: Record<string, string | null> = { ...(cp.edgeCursors ?? {}) };

  for (const edge of requestedEdgesForProvider('meta-ads', params.edges)) {
    if (completed.has(edge)) continue;
    const metaEdge = edge as Exclude<MetaHierarchyEdge, 'account' | 'campaigns' | 'insights'>;
    const guard = new CursorLoopGuard(edgeCursors[metaEdge] ?? null);

    while (!completed.has(metaEdge)) {
      if (pagesThisRun >= params.maxPagesPerRun) {
        return { checkpoint: cp, pagesConsumed: pagesThisRun, pauseStatus: 'PARTIAL_BUDGET_BOUNDED', pauseReason: 'MAX_PAGES_PER_RUN_REACHED' };
      }
      const edgePath = metaEdge === 'leadgen_forms'
        ? `/${params.metaApiVersion}/${encodeURIComponent(requireSafeId(params.leadFormPageId, 'leadgen_forms.pageId'))}/leadgen_forms`
        : `/${params.metaApiVersion}/${encodeURIComponent(params.accountId)}/${metaEdge}`;
      const eu = new URL(edgePath, params.baseOrigin);
      eu.searchParams.set('fields', META_HIERARCHY_FIELDS[metaEdge]);
      eu.searchParams.set('limit', String(params.pageSize));
      const cur = edgeCursors[metaEdge];
      if (cur) eu.searchParams.set('after', cur);

      const ep = await params.meteredFetch<unknown>({
        url: eu.toString(),
        dataCategory: metaEdge === 'leadgen_forms' ? 'ads_lead_forms' : 'ads_hierarchy_metadata',
        headers: params.headers,
        secretToRedact: params.secretToRedact,
      });
      if (!isRecord(ep) || !Array.isArray(ep.data)) {
        throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, `Meta ${metaEdge} missing data array`);
      }
      pagesThisRun += 1;
      for (const item of ep.data) {
        if (!isRecord(item)) continue;
        const eid = requireSafeId(item.id, `meta.${metaEdge}`);
        await params.persistHierarchyRecord(metaEdge, eid, {
          name: cleanText(item.name) ?? '__UNKNOWN__',
          status: cleanText(item.effective_status ?? item.status, 32) ?? '__UNKNOWN__',
          ...(item.campaign_id != null ? { campaignId: cleanText(String(item.campaign_id), 64) ?? '__UNKNOWN__' } : {}),
          ...(item.adset_id != null ? { adsetId: cleanText(String(item.adset_id), 64) ?? '__UNKNOWN__' } : {}),
        }, item);
        cp = { ...cp, hierarchyCount: cp.hierarchyCount + 1 };
      }

      const paging = isRecord(ep.paging) ? ep.paging : null;
      const cursors = isRecord(paging?.cursors) ? paging.cursors : null;
      const rawNext = typeof paging?.next === 'string' && paging.next.trim() ? paging.next.trim() : null;
      if (!rawNext) {
        edgeCursors[metaEdge] = null;
        completed.add(metaEdge);
      } else {
        const parsedNext = validateSameOriginNext(params.baseOrigin, rawNext);
        const afterToken = (typeof cursors?.after === 'string' && cursors.after.trim()) || parsedNext.searchParams.get('after') || parsedNext.toString();
        try { guard.acceptNext(afterToken); }
        catch (err) { if (err instanceof AdsCursorLoopError) throw new DurableAdaptiveError('CURSOR_LOOP_DETECTED', 502, err.message); throw err; }
        edgeCursors[metaEdge] = afterToken;
      }
      cp = { ...cp, edgeCursors: { ...edgeCursors }, completedEdges: [...completed] };
      await params.saveCheckpoint(cp);
    }
  }

  return { checkpoint: cp, pagesConsumed: pagesThisRun, pauseStatus: null, pauseReason: null };
}

/**
 * §4 Bounded resumable multi-page pagination for TikTok Business API v1.3 hierarchy edges
 * (`adgroup/get/` and `ad/get/`) with per-edge page checkpoints and truncation checks.
 */
export async function runTikTokHierarchyEdges(params: {
  readonly advertiserId: string;
  readonly baseOrigin: string;
  readonly tiktokApiVersion: TikTokApiVersion;
  readonly pageSize: number;
  readonly maxPagesPerRun: number;
  readonly pagesUsedSoFar: number;
  readonly edges: readonly RequestedHierarchyEdge[];
  readonly headers: Record<string, string>;
  readonly secretToRedact?: string;
  readonly checkpoint: NativeAdsJobCheckpoint;
  readonly meteredFetch: NativeAdsMeteredFetch;
  readonly persistHierarchyRecord: (kind: string, entityId: string, fields: Record<string, RevisionFieldValue>, raw: Record<string, unknown>) => Promise<void>;
  readonly saveCheckpoint: (cp: NativeAdsJobCheckpoint) => Promise<void>;
}): Promise<HierarchyEdgeRunnerResult> {
  let cp = params.checkpoint;
  let pagesThisRun = params.pagesUsedSoFar;
  const completed = new Set<string>(cp.completedEdges ?? []);
  const edgePages: Record<string, number> = { ...(cp.edgePages ?? {}) };

  for (const edge of requestedEdgesForProvider('tiktok-ads', params.edges)) {
    if (completed.has(edge)) continue;
    const endpoint = edge === 'adgroups' ? 'adgroup/get/' : 'ad/get/';
    const idField = edge === 'adgroups' ? 'adgroup_id' : 'ad_id';
    const nameField = edge === 'adgroups' ? 'adgroup_name' : 'ad_name';
    let page = Math.max(1, edgePages[edge] ?? 1);

    while (!completed.has(edge)) {
      if (pagesThisRun >= params.maxPagesPerRun) {
        return { checkpoint: cp, pagesConsumed: pagesThisRun, pauseStatus: 'PARTIAL_BUDGET_BOUNDED', pauseReason: 'MAX_PAGES_PER_RUN_REACHED' };
      }
      const u = new URL(`/open_api/${params.tiktokApiVersion}/${endpoint}`, params.baseOrigin);
      u.searchParams.set('advertiser_id', params.advertiserId);
      u.searchParams.set('page', String(page));
      u.searchParams.set('page_size', String(params.pageSize));
      const env = parseTikTokEnvelope(await params.meteredFetch<unknown>({
        url: u.toString(), dataCategory: 'ads_hierarchy_metadata', headers: params.headers, secretToRedact: params.secretToRedact,
      }));
      pagesThisRun += 1;
      const v = validateTikTokPageInfo(env.pageInfo, page, params.pageSize, env.list.length);
      for (const item of env.list) {
        const eid = requireSafeId(item[idField] ?? item.id, `tiktok.${edge}`);
        await params.persistHierarchyRecord(edge, eid, {
          name: cleanText(item[nameField] ?? item.name) ?? '__UNKNOWN__',
          status: cleanText(item.operation_status ?? item.secondary_status ?? item.status, 32) ?? '__UNKNOWN__',
          ...(item.campaign_id != null ? { campaignId: cleanText(String(item.campaign_id), 64) ?? '__UNKNOWN__' } : {}),
          ...(item.adgroup_id != null ? { adgroupId: cleanText(String(item.adgroup_id), 64) ?? '__UNKNOWN__' } : {}),
        }, item);
        cp = { ...cp, hierarchyCount: cp.hierarchyCount + 1 };
      }
      if (v.truncated) {
        cp = { ...cp, edgePages: { ...edgePages, [edge]: page }, completedEdges: [...completed] };
        await params.saveCheckpoint(cp);
        return { checkpoint: cp, pagesConsumed: pagesThisRun, pauseStatus: 'TRUNCATED_REQUIRES_ASYNC', pauseReason: `TIKTOK_${edge.toUpperCase()}_TRUNCATED` };
      }
      if (!v.hasMore) {
        completed.add(edge);
      } else {
        page += 1;
      }
      edgePages[edge] = page;
      cp = { ...cp, edgePages: { ...edgePages }, completedEdges: [...completed] };
      await params.saveCheckpoint(cp);
    }
  }

  return { checkpoint: cp, pagesConsumed: pagesThisRun, pauseStatus: null, pauseReason: null };
}
