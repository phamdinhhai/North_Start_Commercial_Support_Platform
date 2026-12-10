import { useEffect, useState } from 'react';
import { HttpError } from 'ra-core';
import { northStart } from '@/providers/north-start';
import type { ConnectionJobsSummary } from './ConnectionJobsPanel';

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
}

export interface IntegrationEligibilityResponse {
  readonly workspaceId: string;
  readonly providerExecutionMode: 'disabled' | 'synthetic' | 'live';
  readonly scopedPilotActive: boolean;
  readonly scopedPilotConnectors: readonly string[];
  readonly workspaceActiveConnectionCount: number;
  readonly workspaceSyntheticConnectionCount: number;
  readonly workspaceConnections: readonly WorkspaceEligibilityConnection[];
  readonly connectors: readonly ConnectorEligibilityEntry[];
  readonly completeness: 'UNKNOWN';
}

export interface IntegrationEligibilityState {
  readonly data: IntegrationEligibilityResponse | null;
  readonly loading: boolean;
  readonly available: boolean;
}

export function useIntegrationEligibility(
  enabled: boolean,
  revision: number,
  expectedWorkspaceId?: string,
): IntegrationEligibilityState {
  const [state, setState] = useState<IntegrationEligibilityState>({
    data: null,
    loading: enabled,
    available: false,
  });

  useEffect(() => {
    if (!enabled) {
      setState({ data: null, loading: false, available: false });
      return;
    }
    let alive = true;
    const controller = new AbortController();
    const ticket = northStart.generation;
    setState((prev) => ({ ...prev, loading: true }));
    northStart
      .request<IntegrationEligibilityResponse>('/v1/integrations/eligibility', {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then((res) => {
        if (!alive || ticket !== northStart.generation) return;
        if (expectedWorkspaceId && res.workspaceId && res.workspaceId !== expectedWorkspaceId) {
          setState({ data: null, loading: false, available: false });
          return;
        }
        setState({ data: res, loading: false, available: true });
      })
      .catch((cause) => {
        if (!alive || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        setState({ data: null, loading: false, available: false });
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [enabled, revision, expectedWorkspaceId]);

  return state;
}

export interface WorkspaceConnectionsState {
  readonly items: readonly ConnectionJobsSummary[];
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly error: string | null;
}

export function useWorkspaceConnections(
  isAdmin: boolean,
  revision: number,
): WorkspaceConnectionsState {
  const [state, setState] = useState<WorkspaceConnectionsState>({
    items: [],
    loaded: false,
    loading: isAdmin,
    error: null,
  });

  useEffect(() => {
    if (!isAdmin) {
      setState({ items: [], loaded: false, loading: false, error: null });
      return;
    }
    let alive = true;
    const controller = new AbortController();
    const ticket = northStart.generation;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    northStart
      .request<{ items?: readonly ConnectionJobsSummary[] }>('/v1/source-integrations/connections', {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then((res) => {
        if (!alive || ticket !== northStart.generation) return;
        setState({ items: res.items ?? [], loaded: true, loading: false, error: null });
      })
      .catch((cause) => {
        if (!alive || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        if (cause instanceof HttpError && (cause.status === 404 || cause.status === 403)) {
          setState({ items: [], loaded: true, loading: false, error: null });
          return;
        }
        setState({
          items: [],
          loaded: false,
          loading: false,
          error: cause instanceof Error ? cause.message : 'Không tải được danh sách kết nối.',
        });
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [isAdmin, revision]);

  return state;
}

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

export function toConnectionSummariesFromEligibility(
  eligibility: IntegrationEligibilityResponse | null,
): readonly ConnectionJobsSummary[] {
  if (!eligibility?.workspaceConnections?.length) return [];
  return eligibility.workspaceConnections.map((c) => ({
    id: c.connectionId,
    provider: c.provider,
    route: c.route,
    pageId: c.resourceId,
    status: c.status,
    delivery: { receiptCount: c.receiptCount, quarantineCount: 0, lastReceiptAt: c.lastReceiptAt },
  }));
}

export function resolveProviderActiveCount(params: {
  readonly showcaseKey?: string;
  readonly providerId: string;
  readonly workspaceConnections?: readonly ConnectionJobsSummary[];
  readonly workspaceConnectionsLoaded?: boolean;
  readonly eligibility?: IntegrationEligibilityResponse | null;
}): number {
  if (params.eligibility) {
    const includeSynthetic = params.eligibility.providerExecutionMode === 'synthetic';
    const eligibleRows = params.eligibility.workspaceConnections.filter(
      (c) => c.status === 'active' && (!c.isSynthetic || includeSynthetic),
    );
    if (params.showcaseKey) {
      return eligibleRows.filter((c) => classifyConnectionShowcaseKey(c) === params.showcaseKey).length;
    }
    const family = normalizeProviderFamilyKey(params.providerId);
    return eligibleRows.filter((c) => normalizeProviderFamilyKey(c.provider) === family).length;
  }
  if (params.workspaceConnectionsLoaded && params.workspaceConnections) {
    if (params.showcaseKey) {
      return params.workspaceConnections.filter(
        (c) => c.status === 'active' && classifyConnectionShowcaseKey(c) === params.showcaseKey,
      ).length;
    }
    const family = normalizeProviderFamilyKey(params.providerId);
    return params.workspaceConnections.filter(
      (c) => c.status === 'active' && normalizeProviderFamilyKey(c.provider) === family,
    ).length;
  }
  return 0;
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
    key: 'meta-ads', providerId: 'meta', connectorId: 'meta-ads-oauth',
    name: 'Meta Ads', subtitle: 'Đồng bộ chiến dịch, chi phí và chuyển đổi quảng cáo',
    logoKey: 'meta-ads-oauth', group: 'priority', keywords: 'meta facebook ads quang cao chien dich',
  },
  {
    key: 'tiktok-ads', providerId: 'tiktok', connectorId: 'tiktok-ads-mcp',
    name: 'TikTok Ads', subtitle: 'Theo dõi hiệu suất chiến dịch và nhóm quảng cáo TikTok',
    logoKey: 'tiktok-ads-mcp', group: 'priority', keywords: 'tiktok ads quang cao chien dich advertiser',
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
