import { META_INSIGHTS_FIELDS, resolveMetaGraphApiVersion } from './ads-protocol-helpers';

export const DEFAULT_META_INSIGHTS_MAX_PAGES = 10;
export const MAX_META_INSIGHTS_PAGES = 20;

export interface MetaCampaignMetadata {
  readonly id: string;
  readonly name: string | null;
  readonly status: string | null;
  readonly effectiveStatus: string | null;
  readonly objective: string | null;
}

export interface MetaPaginatedInsightsResult {
  readonly rows: readonly Record<string, unknown>[];
  readonly pagesProcessed: number;
  readonly truncated: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function safeMetaText(v: unknown, maxLen = 128): string | null {
  if (typeof v !== 'string') return null;
  const cleaned = v.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : null;
}

function resolveSameOriginNextUrl(baseUrl: string, rawNext: unknown): string | null {
  if (typeof rawNext !== 'string' || !rawNext.trim()) return null;
  try {
    const base = new URL(baseUrl);
    const next = new URL(rawNext.trim());
    if (next.origin !== base.origin || next.username || next.password) return null;
    return next.toString();
  } catch {
    return null;
  }
}

/**
 * META-01: Bounded multi-page Meta Insights reader with explicit `paging.next` loop,
 * same-origin validation, repeated-cursor loop detection, and truthful `truncated` reporting.
 */
export async function fetchMetaPaginatedInsights(input: {
  readonly baseUrl: string;
  readonly adAccountId: string;
  readonly limit: number;
  readonly maxPages?: number;
  readonly executeGet: (url: string) => Promise<unknown>;
}): Promise<MetaPaginatedInsightsResult> {
  const maxPages = Math.min(
    Math.max(1, Math.trunc(input.maxPages ?? DEFAULT_META_INSIGHTS_MAX_PAGES)),
    MAX_META_INSIGHTS_PAGES,
  );
  const firstUrl = new URL(`/${resolveMetaGraphApiVersion()}/${encodeURIComponent(input.adAccountId)}/insights`, input.baseUrl);
  firstUrl.searchParams.set('level', 'campaign');
  firstUrl.searchParams.set('time_increment', '1');
  firstUrl.searchParams.set('fields', META_INSIGHTS_FIELDS);
  firstUrl.searchParams.set('limit', String(input.limit));

  const rows: Record<string, unknown>[] = [];
  const seenUrls = new Set<string>();
  let nextUrl: string | null = firstUrl.toString();
  let pagesProcessed = 0;
  let truncated = false;

  while (nextUrl && pagesProcessed < maxPages) {
    if (seenUrls.has(nextUrl)) {
      truncated = true;
      break;
    }
    seenUrls.add(nextUrl);
    const payload = await input.executeGet(nextUrl);
    if (!isRecord(payload) || !Array.isArray(payload.data)) {
      throw new Error('META_INSIGHTS_INVALID');
    }
    pagesProcessed += 1;
    for (const item of payload.data) {
      if (isRecord(item)) rows.push(item);
    }
    const paging = isRecord(payload.paging) ? payload.paging : null;
    const candidateNext = resolveSameOriginNextUrl(input.baseUrl, paging?.next);
    if (!candidateNext) {
      nextUrl = null;
      break;
    }
    if (pagesProcessed >= maxPages) {
      truncated = true;
      break;
    }
    nextUrl = candidateNext;
  }

  return { rows, pagesProcessed, truncated };
}

/**
 * Indexes `/campaigns` metadata by `campaign.id` so Insights rows always receive
 * canonical `campaign_name`, `campaign_status`, and `objective` without fabricating names.
 */
export function indexMetaCampaignMetadata(rawCampaigns: readonly unknown[]): ReadonlyMap<string, MetaCampaignMetadata> {
  const map = new Map<string, MetaCampaignMetadata>();
  for (const item of rawCampaigns) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === 'string' || typeof item.id === 'number' ? String(item.id).trim() : '';
    if (!id) continue;
    map.set(id, {
      id,
      name: safeMetaText(item.name, 128),
      status: safeMetaText(item.status, 32),
      effectiveStatus: safeMetaText(item.effective_status, 32),
      objective: safeMetaText(item.objective, 64),
    });
  }
  return map;
}

/**
 * META-02: Enriches Insights rows with independently fetched `/campaigns` metadata.
 * Preserves existing row fields and NEVER fabricates a campaign name when both sources omit it.
 */
export function enrichMetaInsightsWithCampaigns(
  insightRows: readonly Record<string, unknown>[],
  campaignIndex: ReadonlyMap<string, MetaCampaignMetadata>,
): Record<string, unknown>[] {
  return insightRows.map((row) => {
    const campaignId =
      typeof row.campaign_id === 'string' || typeof row.campaign_id === 'number'
        ? String(row.campaign_id).trim()
        : '';
    const meta = campaignId ? campaignIndex.get(campaignId) : undefined;
    if (!meta) return row;
    return {
      ...row,
      ...(safeMetaText(row.campaign_name, 128) === null && meta.name ? { campaign_name: meta.name } : {}),
      ...(safeMetaText(row.campaign_status ?? row.effective_status, 32) === null && (meta.effectiveStatus ?? meta.status)
        ? { campaign_status: meta.effectiveStatus ?? meta.status }
        : {}),
      ...(safeMetaText(row.objective, 64) === null && meta.objective ? { objective: meta.objective } : {}),
    };
  });
}
