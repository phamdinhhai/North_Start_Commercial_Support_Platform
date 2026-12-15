export type ConnectorEligibilityState =
  | 'enabled_live'
  | 'scoped_read_pilot'
  | 'synthetic_only'
  | 'disabled_by_operator'
  | 'restricted_policy';

export interface WorkspaceEligibilityConnection {
  readonly connectionId: string;
  readonly workspaceId: string;
  readonly provider: string;
  readonly platformFamily: string;
  readonly route: string;
  readonly resourceId: string;
  readonly status: 'active' | 'revoked';
  readonly isSynthetic: boolean;
  readonly authority: 'synthetic_fixture' | 'live_unverified';
  readonly liveEvidenceClass: 'SYNTHETIC_ONLY' | 'NOT_LIVE_VERIFIED';
  readonly receiptCount: number;
  readonly lastReceiptAt: string | null;
}

export interface ConnectorBlockerSummary {
  readonly code: string;
  readonly owner?: string;
  readonly titleVi?: string;
  readonly messageVi?: string;
  readonly safeCanPrepare?: boolean;
  readonly docsAnchor?: string;
}

export interface ConnectorEligibilityEntry {
  readonly connectorId: string;
  readonly platformFamily: string;
  readonly capabilityId: string;
  readonly eligibility: ConnectorEligibilityState;
  readonly setup: 'configured' | 'not_configured' | 'not_required';
  readonly authentication: 'connected' | 'not_authenticated';
  readonly resourceBinding: 'bound' | 'unbound';
  readonly sync: 'active' | 'idle' | 'blocked';
  readonly dataAvailability: 'available_unverified' | 'none' | 'unknown';
  readonly workspaceActiveConnectionCount: number;
  readonly workspaceSyntheticConnectionCount: number;
  readonly requiresWorkspaceOAuthApp?: boolean;
  readonly operatorSidecarConfigured?: boolean;
  readonly primaryBlocker?: ConnectorBlockerSummary | null;
}

export interface ProviderEligibilitySummary {
  readonly id: string;
  readonly providerId?: string;
  readonly eligible: boolean;
  readonly liveConnectable?: boolean;
  readonly activeConnectionCount?: number;
  readonly syntheticConnectionCount?: number;
  readonly recommendedConnectorId?: string | null;
  readonly operatorSidecarConfigured?: boolean;
}

export interface IntegrationEligibilityResponse {
  readonly workspaceId: string;
  readonly providerExecutionMode: 'disabled' | 'synthetic' | 'live';
  readonly scopedPilotActive: boolean;
  readonly scopedPilotConnectors: readonly string[];
  readonly workspaceActiveConnectionCount: number;
  readonly workspaceSyntheticConnectionCount: number;
  readonly workspaceConnections: readonly WorkspaceEligibilityConnection[];
  readonly providers?: readonly ProviderEligibilitySummary[];
  readonly connectors: readonly ConnectorEligibilityEntry[];
  readonly recommendedConnectors?: Readonly<Record<string, string>>;
  readonly operatorSidecarConfigured?: boolean;
  readonly completeness: 'UNKNOWN';
}

export interface CatalogShowcaseItem {
  readonly key: string;
  readonly providerId: string;
  readonly connectorId: string;
  readonly name: string;
  readonly subtitle: string;
  readonly logoKey: string;
  readonly group: 'priority' | 'secondary';
  readonly badge?: string;
  readonly badgeTone?: 'neutral' | 'warning' | 'danger';
  readonly keywords: string;
}

export const CATALOG_SHOWCASE_ITEMS: readonly CatalogShowcaseItem[] = [
  {
    key: 'meta-ads', providerId: 'meta', connectorId: 'meta-ads-mcp',
    name: 'Meta Ads', subtitle: 'Đồng bộ chiến dịch, chi phí và chuyển đổi quảng cáo',
    logoKey: 'meta-ads-mcp', group: 'priority', keywords: 'meta facebook ads quang cao chien dich mcp',
  },
  {
    key: 'tiktok-ads', providerId: 'tiktok', connectorId: 'tiktok-ads-mcp',
    name: 'TikTok Ads', subtitle: 'Theo dõi hiệu suất chiến dịch và nhóm quảng cáo TikTok',
    logoKey: 'tiktok-ads-mcp', group: 'priority', keywords: 'tiktok ads quang cao chien dich advertiser mcp',
  },
  {
    key: 'google-ads', providerId: 'google-ads', connectorId: 'google-ads-oauth',
    name: 'Google Ads', subtitle: 'Báo cáo hiệu suất tài khoản và chiến dịch Google Ads',
    logoKey: 'google-ads-oauth', group: 'priority', keywords: 'google ads mcc quang cao chien dich',
  },
  {
    key: 'pancake-chat', providerId: 'pancake', connectorId: 'pancake-page-token-api',
    name: 'Pancake Chat', subtitle: 'Đồng bộ hội thoại Fanpage và khách hàng vào Hộp thư đa kênh',
    logoKey: 'pancake-page-token-api', group: 'priority', keywords: 'pancake chat hoi thoai fanpage tin nhan inbox',
  },
  {
    key: 'meta-leads', providerId: 'meta', connectorId: 'meta-lead-ads-oauth',
    name: 'Meta Lead Forms', subtitle: 'Tiếp nhận biểu mẫu khách tiềm năng từ Facebook & Instagram',
    logoKey: 'meta-lead-ads-oauth', group: 'secondary', keywords: 'meta facebook lead forms bieu mau khach tiem nang',
  },
  {
    key: 'pancake-pos', providerId: 'pancake', connectorId: 'pancake-pos-api',
    name: 'Pancake POS', subtitle: 'Nhập ngữ cảnh đơn hàng và thanh toán vào Khách hàng 360',
    logoKey: 'pancake-pos-api', group: 'secondary', keywords: 'pancake pos don hang cua hang thanh toan',
  },
  {
    key: 'zalo-oa', providerId: 'zalo-oa', connectorId: 'zalo-oa-oauth',
    name: 'Zalo OA', subtitle: 'Đồng bộ hội thoại từ Official Account doanh nghiệp',
    logoKey: 'zalo-oa-oauth', group: 'secondary', keywords: 'zalo oa official account hoi thoai doanh nghiep',
  },
  {
    key: 'zalo-personal', providerId: 'zalo-personal', connectorId: 'zalo-personal-companion',
    name: 'Zalo cá nhân', subtitle: 'Thu thập cục bộ trên máy trạm được phê duyệt riêng',
    logoKey: 'zalo-personal-companion', group: 'secondary', badge: 'Giới hạn chính sách', badgeTone: 'danger',
    keywords: 'zalo ca nhan personal companion cuc bo',
  },
  {
    key: 'hubspot', providerId: 'hubspot', connectorId: 'hubspot-private-app',
    name: 'HubSpot CRM', subtitle: 'Di trú hoặc đối chiếu dữ liệu CRM ngoài (không bắt buộc)',
    logoKey: 'hubspot-private-app', group: 'secondary', badge: 'Tùy chọn · Hoãn', badgeTone: 'neutral',
    keywords: 'hubspot crm di tru doi chieu ngoai',
  },
];

export function normalizeProviderFamilyKey(raw?: string | null): string {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'meta-ads' || value === 'meta-page' || value === 'meta-lead-ads' || value === 'meta') return 'meta';
  if (value === 'tiktok-ads' || value === 'tiktok') return 'tiktok';
  if (value === 'google-ads' || value === 'google') return 'google-ads';
  if (value === 'pancake' || value === 'pancake-chat' || value === 'pancake-pos') return 'pancake';
  if (value === 'zalo-oa') return 'zalo-oa';
  if (value === 'zalo-personal') return 'zalo-personal';
  if (value === 'hubspot' || value === 'hubspot-crm') return 'hubspot';
  return value;
}

export function classifyConnectionShowcaseKey(connection: { readonly provider?: string; readonly route?: string }): string {
  const provider = (connection.provider ?? '').trim().toLowerCase();
  const route = (connection.route ?? '').trim().toLowerCase();
  if (provider === 'meta-lead-ads' || provider === 'meta-page' || (provider === 'meta' && route.includes('lead'))) return 'meta-leads';
  if (provider === 'meta-ads' || provider === 'meta') return 'meta-ads';
  if (provider === 'tiktok-ads' || provider === 'tiktok') return 'tiktok-ads';
  if (provider === 'google-ads' || provider === 'google') return 'google-ads';
  if (provider === 'pancake-pos' || (provider === 'pancake' && route.includes('pos'))) return 'pancake-pos';
  if (provider === 'pancake' || provider === 'pancake-chat') return 'pancake-chat';
  if (provider === 'zalo-oa') return 'zalo-oa';
  if (provider === 'zalo-personal') return 'zalo-personal';
  if (provider === 'hubspot' || provider === 'hubspot-crm') return 'hubspot';
  return provider;
}

export function isConnectorExecutionBlocked(params: {
  readonly connectorId?: string;
  readonly sessionExecutionMode?: string | null;
  readonly eligibility?: IntegrationEligibilityResponse | null;
  readonly environment?: 'isolated-synthetic' | 'pilot' | 'production';
}): boolean {
  const effectiveMode = params.eligibility?.providerExecutionMode ?? params.sessionExecutionMode;
  if (effectiveMode === 'synthetic') return false;
  if (params.eligibility) {
    if (params.connectorId) {
      const entry = params.eligibility.connectors?.find((c) => c.connectorId === params.connectorId);
      if (entry) {
        return entry.eligibility === 'disabled_by_operator'
          || entry.eligibility === 'restricted_policy';
      }
      if (params.eligibility.scopedPilotConnectors?.includes(params.connectorId)) return false;
    }
    return params.eligibility.providerExecutionMode === 'disabled';
  }
  if (params.environment === 'isolated-synthetic') return false;
  return params.sessionExecutionMode === 'disabled';
}

export function isGoogleAdsSidecarReady(
  eligibility?: IntegrationEligibilityResponse | null,
  environment?: 'isolated-synthetic' | 'pilot' | 'production',
): boolean {
  if (!eligibility) return false;
  if (isConnectorExecutionBlocked({ connectorId: 'google-ads-mcp', eligibility, environment })) return false;
  const connectorEntry = eligibility.connectors?.find((c) => c.connectorId === 'google-ads-mcp');
  const providerEntry = eligibility.providers?.find((p) => p.id === 'google-ads' || p.providerId === 'google-ads');
  if (connectorEntry?.primaryBlocker?.code === 'SIDECAR_URL_AND_TOKEN_REQUIRED') return false;
  if (typeof connectorEntry?.operatorSidecarConfigured === 'boolean') return connectorEntry.operatorSidecarConfigured;
  if (typeof providerEntry?.operatorSidecarConfigured === 'boolean') return providerEntry.operatorSidecarConfigured;
  if (typeof eligibility.operatorSidecarConfigured === 'boolean') return eligibility.operatorSidecarConfigured;
  if (connectorEntry?.setup === 'configured') return true;
  return providerEntry?.recommendedConnectorId === 'google-ads-mcp';
}

const SECONDARY_SHOWCASE_KEYS = new Set(['meta-leads', 'pancake-pos']);

function fallbackPriorityOrder(
  showcaseKey: string,
  providerId: string,
  eligibility?: IntegrationEligibilityResponse | null,
  environment?: 'isolated-synthetic' | 'pilot' | 'production',
  defaultConnectorId?: string,
): readonly string[] {
  if (showcaseKey === 'meta-leads') return ['meta-lead-ads-oauth'];
  if (showcaseKey === 'pancake-pos') return ['pancake-pos-api', 'pancake-pos-mcp'];
  if (showcaseKey === 'meta-ads' || providerId === 'meta') {
    return ['meta-ads-mcp', 'meta-system-user-token', 'meta-ads-oauth'];
  }
  if (showcaseKey === 'tiktok-ads' || providerId === 'tiktok' || providerId === 'tiktok-ads') {
    return ['tiktok-ads-mcp', 'tiktok-ads-oauth'];
  }
  if (showcaseKey === 'google-ads' || providerId === 'google-ads') {
    return isGoogleAdsSidecarReady(eligibility, environment)
      ? ['google-ads-mcp', 'google-ads-oauth', 'google-ads-service-account']
      : ['google-ads-oauth', 'google-ads-service-account', 'google-ads-mcp'];
  }
  if (showcaseKey === 'pancake-chat' || providerId === 'pancake') {
    return ['pancake-page-token-api', 'pancake-remote-mcp'];
  }
  return defaultConnectorId ? [defaultConnectorId] : [];
}

function isCandidateReady(
  connectorId: string,
  eligibility?: IntegrationEligibilityResponse | null,
  environment?: 'isolated-synthetic' | 'pilot' | 'production',
): boolean {
  if (isConnectorExecutionBlocked({ connectorId, eligibility, environment })) return false;
  if (connectorId === 'google-ads-mcp' && environment !== 'isolated-synthetic' && eligibility) {
    return isGoogleAdsSidecarReady(eligibility, environment);
  }
  return true;
}

export function resolveRecommendedConnectorId(params: {
  readonly showcaseKey?: string;
  readonly providerId: string;
  readonly defaultConnectorId?: string;
  readonly availableConnectorIds?: readonly string[];
  readonly eligibility?: IntegrationEligibilityResponse | null;
  readonly environment?: 'isolated-synthetic' | 'pilot' | 'production';
}): string | undefined {
  const key = params.showcaseKey ?? params.providerId;
  const available = params.availableConnectorIds?.length ? new Set(params.availableConnectorIds) : null;
  const allowed = (id?: string | null): id is string => Boolean(id && (!available || available.has(id)));

  const serverMapped = params.eligibility?.recommendedConnectors?.[key]
    ?? (!SECONDARY_SHOWCASE_KEYS.has(key) ? params.eligibility?.recommendedConnectors?.[params.providerId] : undefined);
  const providerRec = !SECONDARY_SHOWCASE_KEYS.has(key)
    ? params.eligibility?.providers?.find((p) => p.id === params.providerId || p.providerId === params.providerId)?.recommendedConnectorId
    : undefined;
  const serverRec = allowed(serverMapped) ? serverMapped : allowed(providerRec) ? providerRec : undefined;

  if (serverRec && isCandidateReady(serverRec, params.eligibility, params.environment)) {
    return serverRec;
  }

  const ordered = fallbackPriorityOrder(
    key,
    params.providerId,
    params.eligibility,
    params.environment,
    params.defaultConnectorId,
  ).filter((id) => allowed(id));

  const firstReady = ordered.find((id) => isCandidateReady(id, params.eligibility, params.environment));
  if (firstReady) return firstReady;
  if (serverRec) return serverRec;
  return ordered[0] ?? params.defaultConnectorId;
}

export function findEligibleAlternativeConnectors<T extends { readonly connectorId: string }>(params: {
  readonly selectedConnectorId?: string;
  readonly candidates: readonly T[];
  readonly sessionExecutionMode?: string | null;
  readonly eligibility?: IntegrationEligibilityResponse | null;
  readonly environment?: 'isolated-synthetic' | 'pilot' | 'production';
}): readonly T[] {
  return params.candidates.filter((item) => {
    if (item.connectorId === params.selectedConnectorId) return false;
    if (isConnectorExecutionBlocked({
      connectorId: item.connectorId,
      sessionExecutionMode: params.sessionExecutionMode,
      eligibility: params.eligibility,
      environment: params.environment,
    })) {
      return false;
    }
    if (item.connectorId === 'google-ads-mcp' && params.environment !== 'isolated-synthetic' && params.eligibility) {
      return isGoogleAdsSidecarReady(params.eligibility, params.environment);
    }
    return true;
  });
}
