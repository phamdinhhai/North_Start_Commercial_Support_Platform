export type ConnectorRuntimeLocation = 'server' | 'local-companion';

export interface ConnectionJobsSummary {
  readonly id: string;
  readonly provider: string;
  readonly route: string;
  readonly pageId: string;
  readonly status: 'active' | 'revoked';
  readonly displayName?: string | null;
  readonly resourceName?: string | null;
  readonly pageName?: string | null;
  readonly nativeChannel?: string | null;
  readonly pagePlatform?: string | null;
  readonly pageAvatarUrl?: string | null;
  readonly dataOrigin?: 'live' | 'synthetic';
  readonly activeRouteCount?: number;
  readonly credentialVersion?: number | null;
  readonly credentialExpiresAt?: string | null;
  readonly selectedDatasets?: readonly string[];
  readonly webhookRegistered?: boolean;
  readonly runtimeLocation?: ConnectorRuntimeLocation;
  readonly dateCoverage?: {
    readonly historyMode?: string;
    readonly effectiveSince?: string;
    readonly effectiveUntil?: string;
    readonly effectiveWindowDays?: number;
    readonly boundedByProviderLimit?: boolean;
  } | null;
  readonly typedCounts?: {
    readonly pagesOrAccounts?: number | null;
    readonly conversations?: number | null;
    readonly messages?: number | null;
    readonly adRecords?: number | null;
    readonly receipts?: number | null;
  };
  readonly delivery?: {
    readonly receiptCount: number;
    readonly quarantineCount: number;
    readonly lastReceiptAt: string | null;
  };
}

import { formatNativeChannelLabel } from './integration-onboarding-helpers.ts';

export type ConnectionDataOrigin = 'live' | 'synthetic';

const PROVIDER_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  pancake: 'Pancake Chat',
  'pancake-chat': 'Pancake Chat',
  'pancake-pos': 'Pancake POS',
  meta: 'Meta Ads',
  'meta-ads': 'Meta Ads',
  'meta-page': 'Meta Messenger',
  'meta-lead-ads': 'Meta Lead Forms',
  'tiktok-ads': 'TikTok Ads',
  tiktok: 'TikTok Ads',
  'google-ads': 'Google Ads',
  'zalo-oa': 'Zalo OA',
  'zalo-personal': 'Zalo cá nhân',
  hubspot: 'HubSpot CRM',
};

export function friendlyProviderLabel(provider: string): string {
  const key = (provider ?? '').trim().toLowerCase();
  return PROVIDER_DISPLAY_NAMES[key] ?? provider;
}

export function resolveConnectionDataOrigin(connection: Pick<ConnectionJobsSummary, 'dataOrigin' | 'route'>): ConnectionDataOrigin {
  if (connection.dataOrigin === 'synthetic' || connection.dataOrigin === 'live') {
    return connection.dataOrigin;
  }
  return (connection.route ?? '').toLowerCase().includes('synthetic') ? 'synthetic' : 'live';
}

export function resolveConnectionDisplayName(
  connection: Pick<ConnectionJobsSummary, 'resourceName' | 'displayName' | 'pageName' | 'provider' | 'pageId'>,
  fallbackIndex?: number,
): string {
  const logical = connection.resourceName?.trim() || connection.displayName?.trim() || connection.pageName?.trim();
  if (logical) return logical;
  const rawId = (connection.pageId ?? '').trim();
  const isOpaqueTechnicalId = /^(ttm_|ig_|pzl_|zalo_|wa_|web_|lc_)[-A-Za-z0-9_]{8,}$/.test(rawId) || rawId.length > 24;
  if (isOpaqueTechnicalId) {
    const isPancake = isPancakeProvider(connection.provider);
    if (typeof fallbackIndex === 'number' && fallbackIndex >= 0) {
      const seq = String(fallbackIndex + 1).padStart(2, '0');
      return isPancake ? `Page ${seq} (chưa có tên gốc)` : `${friendlyProviderLabel(connection.provider)} ${seq}`;
    }
    const suffix = rawId.slice(-4);
    return isPancake ? `Page · ${suffix}` : `${friendlyProviderLabel(connection.provider)} · ${suffix}`;
  }
  return `${friendlyProviderLabel(connection.provider)} (${rawId})`;
}

export function resolveConnectionNativeChannel(
  connection: Pick<ConnectionJobsSummary, 'nativeChannel' | 'pagePlatform' | 'provider'> & { readonly pageId?: string | null },
): string {
  const explicit = connection.nativeChannel?.trim() || connection.pagePlatform?.trim();
  if (explicit) return formatNativeChannelLabel(explicit);
  const p = connection.provider.toLowerCase();
  const pid = (connection.pageId ?? '').trim();
  if (p === 'pancake' || p === 'pancake-chat') {
    if (pid.startsWith('ttm_')) return 'TikTok Business Messaging';
    if (pid.startsWith('ig_')) return 'Instagram';
    if (pid.startsWith('zalo_') || pid.startsWith('pzl_')) return 'Zalo OA';
    if (pid.startsWith('wa_')) return 'WhatsApp';
    if (pid.startsWith('web_') || pid.startsWith('lc_')) return 'Live Chat';
    if (/^\d{8,}$/.test(pid)) return 'Facebook Messenger';
    return 'Pancake đa kênh';
  }
  if (p === 'meta-ads' || p === 'meta-lead-ads' || p === 'meta-page') return 'Facebook / Meta';
  if (p === 'tiktok-ads' || p === 'tiktok') return 'TikTok';
  if (p === 'google-ads') return 'Google Ads';
  if (p === 'zalo-oa') return 'Zalo OA';
  if (p === 'zalo-personal') return 'Zalo cá nhân';
  if (p === 'pancake-pos') return 'Pancake POS';
  return friendlyProviderLabel(connection.provider);
}

export interface TypedCountChip {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

export function buildConnectionTypedCounts(
  connection: ConnectionJobsSummary,
  streamReceiptCount?: number | null,
): readonly TypedCountChip[] {
  const tc = connection.typedCounts;
  const receipts = tc?.receipts ?? connection.delivery?.receiptCount ?? streamReceiptCount ?? null;
  const pagesOrAccounts = tc?.pagesOrAccounts ?? 1;
  const isAds = ['meta-ads', 'tiktok-ads', 'google-ads'].includes(connection.provider.toLowerCase());
  const isMessaging = ['pancake', 'pancake-chat', 'zalo-oa', 'zalo-personal', 'meta-page'].includes(connection.provider.toLowerCase());

  const chips: TypedCountChip[] = [
    { key: 'resources', label: isAds ? 'Số tài khoản' : 'Số trang/tài khoản', value: String(pagesOrAccounts) },
  ];

  if (isMessaging) {
    const conv = tc?.conversations;
    const msg = tc?.messages;
    const labelVal = conv != null || msg != null
      ? `${conv ?? 'Chưa rõ'} hội thoại / ${msg ?? 'Chưa rõ'} tin nhắn`
      : 'Chưa đồng bộ số liệu';
    chips.push({ key: 'conversations', label: 'Số hội thoại / tin nhắn', value: labelVal });
  } else if (isAds) {
    chips.push({
      key: 'ad_records',
      label: 'Số bản ghi quảng cáo',
      value: tc?.adRecords != null ? String(tc.adRecords) : 'Chưa xác định',
    });
  }

  chips.push({
    key: 'receipts',
    label: 'Số biên nhận',
    value: receipts != null ? String(receipts) : 'Chưa xác định',
  });
  return chips;
}

export interface RouteBindingSummary {
  readonly id: string;
  readonly family: 'REST API' | 'MCP' | 'Webhook' | 'Export';
  readonly title: string;
  readonly active: boolean;
  readonly toggleDisclosure: string;
}

export function buildConnectionRouteBindings(connection: ConnectionJobsSummary): readonly RouteBindingSummary[] {
  const route = (connection.route ?? '').toLowerCase();
  const provider = connection.provider.toLowerCase();
  const isMcpRoute = route.includes('mcp');
  const isPancake = provider === 'pancake' || provider === 'pancake-chat';
  const isAds = ['meta-ads', 'tiktok-ads', 'google-ads'].includes(provider);

  const bindings: RouteBindingSummary[] = [
    {
      id: 'rest',
      family: 'REST API',
      title: isPancake ? 'Pancake Page REST API (pages.fm)' : `${friendlyProviderLabel(connection.provider)} REST API`,
      active: !isMcpRoute && connection.status === 'active',
      toggleDisclosure: 'Bật/tắt độc lập tuyến đọc định kỳ không ảnh hưởng dữ liệu lịch sử.',
    },
    {
      id: 'mcp',
      family: 'MCP',
      title: isPancake ? 'Pancake Remote MCP (mcp.pancake.biz)' : `${friendlyProviderLabel(connection.provider)} Remote MCP`,
      active: isMcpRoute && connection.status === 'active',
      toggleDisclosure: 'Có thể bật độc lập làm tuyến dự phòng hoặc đối soát chỉ đọc.',
    },
    {
      id: 'webhook',
      family: 'Webhook',
      title: isPancake ? 'Pancake Webhook Push (IP 203.171.22.6 · 1 slot bổ sung/Trang)' : 'Sự kiện Webhook đẩy thời gian thực',
      active: Boolean(connection.webhookRegistered),
      toggleDisclosure: isPancake
        ? 'Bật/tắt độc lập trong tab Webhook & Sự kiện; không tự ghi đè callback n8n/chatbot.'
        : 'Tùy thuộc hỗ trợ webhook công khai của nền tảng.',
    },
  ];

  if (isAds) {
    bindings.push({
      id: 'export',
      family: 'Export',
      title: 'Đối soát tệp CSV xuất gốc nền tảng',
      active: true,
      toggleDisclosure: 'Luôn khả dụng để đối soát độc lập khi API trả thiếu phân vùng.',
    });
  }
  return bindings;
}

export function isPancakeProvider(provider: string): boolean {
  const p = (provider ?? '').toLowerCase();
  return p === 'pancake' || p === 'pancake-chat';
}
