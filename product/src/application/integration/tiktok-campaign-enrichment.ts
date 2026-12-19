export interface TikTokCampaignMetadata {
  readonly campaignId: string;
  readonly campaignName: string | null;
  readonly campaignStatus: string | null;
  readonly objective: string | null;
  readonly campaignType: string | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function safeText(v: unknown, maxLen = 128): string | null {
  if (typeof v !== 'string') return null;
  const cleaned = v.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Indexes TikTok `/campaign/get/` rows (including Smart+ and Spark campaign metadata)
 * by `campaign_id` so daily report observations receive human-readable campaign names
 * and objectives without fabricating missing metadata.
 */
export function indexTikTokCampaignMetadata(rawCampaigns: readonly unknown[]): ReadonlyMap<string, TikTokCampaignMetadata> {
  const index = new Map<string, TikTokCampaignMetadata>();
  for (const item of rawCampaigns) {
    if (!isRecord(item)) continue;
    const id =
      typeof item.campaign_id === 'string' || typeof item.campaign_id === 'number'
        ? String(item.campaign_id).trim()
        : '';
    if (!id) continue;
    const rawType = safeText(item.campaign_type ?? item.campaign_automation_type, 64);
    const campaignType = item.is_smart_performance_campaign === true ? (rawType ?? 'SMART_PLUS') : rawType;
    index.set(id, {
      campaignId: id,
      campaignName: safeText(item.campaign_name, 128),
      campaignStatus: safeText(item.operation_status ?? item.secondary_status ?? item.campaign_status, 32),
      objective: safeText(item.objective_type ?? item.objective, 64),
      campaignType,
    });
  }
  return index;
}

/**
 * TIK-02: Enriches TikTok daily report rows with campaign metadata while preserving
 * original metrics/dimensions and NEVER fabricating missing names.
 */
export function tiktokRowsNeedCampaignMetadata(reportRows: readonly unknown[]): boolean {
  return reportRows.some((row) => {
    if (!isRecord(row)) return false;
    const dims = isRecord(row.dimensions) ? row.dimensions : null;
    const metrics = isRecord(row.metrics) ? row.metrics : null;
    return !safeText(dims?.campaign_name ?? metrics?.campaign_name ?? row.campaign_name, 128);
  });
}

export function enrichTikTokReportRowsWithCampaigns(
  reportRows: readonly unknown[],
  campaignIndex: ReadonlyMap<string, TikTokCampaignMetadata>,
): unknown[] {
  if (campaignIndex.size === 0) return [...reportRows];
  return reportRows.map((row) => {
    if (!isRecord(row)) return row;
    const dims = isRecord(row.dimensions) ? row.dimensions : null;
    const rawId = dims?.campaign_id ?? dims?.campaignId ?? row.campaign_id ?? row.campaignId;
    const campaignId = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).trim() : '';
    const meta = campaignId ? campaignIndex.get(campaignId) : undefined;
    if (!meta) return row;

    const existingName =
      safeText(dims?.campaign_name, 128) ??
      safeText(isRecord(row.metrics) ? row.metrics.campaign_name : undefined, 128) ??
      safeText(row.campaign_name, 128);
    const existingStatus = safeText(dims?.campaign_status ?? row.campaign_status, 32);
    const existingObjective = safeText(dims?.objective ?? row.objective, 64);
    const existingType = safeText(dims?.campaign_type ?? row.campaign_type, 64);

    if (dims) {
      return {
        ...row,
        ...(!existingName && meta.campaignName ? { campaign_name: meta.campaignName } : {}),
        ...(!existingStatus && meta.campaignStatus ? { campaign_status: meta.campaignStatus } : {}),
        ...(!existingObjective && meta.objective ? { objective: meta.objective } : {}),
        ...(!existingType && meta.campaignType ? { campaign_type: meta.campaignType } : {}),
        dimensions: {
          ...dims,
          ...(!existingName && meta.campaignName ? { campaign_name: meta.campaignName } : {}),
          ...(!existingStatus && meta.campaignStatus ? { campaign_status: meta.campaignStatus } : {}),
          ...(!existingObjective && meta.objective ? { objective: meta.objective } : {}),
          ...(!existingType && meta.campaignType ? { campaign_type: meta.campaignType } : {}),
        },
      };
    }
    return {
      ...row,
      ...(!existingName && meta.campaignName ? { campaign_name: meta.campaignName } : {}),
      ...(!existingStatus && meta.campaignStatus ? { campaign_status: meta.campaignStatus } : {}),
      ...(!existingObjective && meta.objective ? { objective: meta.objective } : {}),
      ...(!existingType && meta.campaignType ? { campaign_type: meta.campaignType } : {}),
    };
  });
}
