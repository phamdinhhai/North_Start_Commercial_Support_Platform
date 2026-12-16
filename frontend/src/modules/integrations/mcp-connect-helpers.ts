export const UNIVERSAL_MCP_CONNECTOR_IDS = [
  'meta-ads-mcp', 'tiktok-ads-mcp', 'google-ads-mcp', 'pancake-remote-mcp', 'pancake-pos-mcp',
] as const;

export type UniversalMcpConnectorId = (typeof UNIVERSAL_MCP_CONNECTOR_IDS)[number];
export type McpAuthHeaderMode = 'authorization-bearer' | 'x-api-key' | 'x-pancake-page-access-token' | 'x-pancake-user-access-token';

export interface McpEndpointPreset { readonly url: string; readonly label: string; readonly helper: string; }

export interface McpConnectorProfile {
  readonly connectorId: string; readonly providerFamily?: string; readonly providerId?: string;
  readonly displayName: string; readonly canonicalEndpoints: readonly string[];
  readonly supportsOAuth: boolean; readonly supportsDcr: boolean; readonly supportsDirectToken: boolean;
  readonly authHeaderModes: readonly McpAuthHeaderMode[]; readonly readOnlyToolCount: number;
  readonly configured: boolean; readonly oauthConfigured?: boolean; readonly source: string;
}

export interface McpConnectorMeta {
  readonly connectorId: UniversalMcpConnectorId; readonly defaultAuthHeaderMode: McpAuthHeaderMode;
  readonly supportsOAuth: boolean; readonly supportsDcr: boolean; readonly editableEndpoint: boolean;
  readonly oauthButtonLabel: string;
  readonly resourceLabel: string; readonly resourcePlaceholder: string;
  readonly tokenLabel: string; readonly tokenPlaceholder: string; readonly helperSummary: string;
}

const UNIVERSAL_MCP_SET: ReadonlySet<string> = new Set(UNIVERSAL_MCP_CONNECTOR_IDS);

export function isUniversalMcpConnector(connectorId?: string): connectorId is UniversalMcpConnectorId {
  return Boolean(connectorId && UNIVERSAL_MCP_SET.has(connectorId));
}

export const MCP_AUTH_HEADER_LABELS: Readonly<Record<McpAuthHeaderMode, string>> = {
  'authorization-bearer': 'Mã truy cập tiêu chuẩn',
  'x-api-key': 'Mã khóa API cửa hàng',
  'x-pancake-page-access-token': 'Mã truy cập Trang Pancake',
  'x-pancake-user-access-token': 'Mã tài khoản Pancake',
};

export const MCP_ENDPOINT_PRESETS: Readonly<Record<UniversalMcpConnectorId, readonly McpEndpointPreset[]>> = {
  'meta-ads-mcp': [
    { url: 'https://mcp.facebook.com/ads', label: 'Meta Ads chính thức', helper: 'Kết nối chỉ đọc chiến dịch & báo cáo Meta Ads' },
  ],
  'tiktok-ads-mcp': [
    { url: 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat', label: 'TikTok Ads · Tiêu chuẩn (khuyến nghị)', helper: 'Kết nối chỉ đọc ổn định cho báo cáo chiến dịch' },
    { url: 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer', label: 'TikTok Ads · Phân lớp', helper: 'Kết nối chỉ đọc theo nhóm tài nguyên' },
  ],
  'google-ads-mcp': [],
  'pancake-remote-mcp': [
    { url: 'https://mcp.pancake.biz/mcp', label: 'Pancake Chat chính thức', helper: 'Dịch vụ đồng bộ hội thoại Pancake chính thức' },
  ],
  'pancake-pos-mcp': [
    { url: 'https://mcp-pos.pancake.biz/mcp', label: 'Pancake POS chính thức', helper: 'Dịch vụ đồng bộ đơn hàng & danh mục Pancake POS' },
    { url: 'https://pos.pages.fm/mcp', label: 'Pancake POS · Dự phòng', helper: 'Đường dẫn dự phòng trong danh sách cho phép' },
  ],
};

export const MCP_CONNECTOR_META: Readonly<Record<UniversalMcpConnectorId, McpConnectorMeta>> = {
  'meta-ads-mcp': {
    connectorId: 'meta-ads-mcp', defaultAuthHeaderMode: 'authorization-bearer', supportsOAuth: true, supportsDcr: false, editableEndpoint: false,
    oauthButtonLabel: 'Tiếp tục với Meta',
    resourceLabel: 'Tài khoản quảng cáo Meta', resourcePlaceholder: 'Tự động phát hiện sau khi xác thực',
    tokenLabel: 'Meta System User Token (chỉ đọc)', tokenPlaceholder: 'Dán Employee System User Token từ Meta Business',
    helperSummary: 'Nhập System User Token chỉ đọc từ Meta Business để tự động khám phá và chọn nhiều Tài khoản quảng cáo.',
  },
  'tiktok-ads-mcp': {
    connectorId: 'tiktok-ads-mcp', defaultAuthHeaderMode: 'authorization-bearer', supportsOAuth: true, supportsDcr: true, editableEndpoint: false,
    oauthButtonLabel: 'Tiếp tục với TikTok',
    resourceLabel: 'Tài khoản quảng cáo TikTok', resourcePlaceholder: 'Tự động phát hiện sau khi đăng nhập TikTok',
    tokenLabel: 'Mã truy cập TikTok Ads (chỉ đọc)', tokenPlaceholder: 'Dán mã truy cập chỉ đọc từ TikTok Ads',
    helperSummary: 'Kết nối tài khoản TikTok for Business trong 1 chạm, tự động khám phá và chọn nhiều tài khoản quảng cáo cùng lúc.',
  },
  'google-ads-mcp': {
    connectorId: 'google-ads-mcp', defaultAuthHeaderMode: 'authorization-bearer', supportsOAuth: false, supportsDcr: false, editableEndpoint: true,
    oauthButtonLabel: 'Tiếp tục với Google Ads',
    resourceLabel: 'Tài khoản Google Ads', resourcePlaceholder: 'Tự động phát hiện sau khi xác thực',
    tokenLabel: 'Mã truy cập dịch vụ Google Ads nội bộ', tokenPlaceholder: 'Dán mã truy cập chỉ đọc từ quản trị viên',
    helperSummary: 'Dịch vụ Google Ads do doanh nghiệp tự triển khai. Nhập địa chỉ HTTPS nội bộ và mã truy cập chỉ đọc.',
  },
  'pancake-remote-mcp': {
    connectorId: 'pancake-remote-mcp', defaultAuthHeaderMode: 'authorization-bearer', supportsOAuth: true, supportsDcr: true, editableEndpoint: false,
    oauthButtonLabel: 'Tiếp tục với Pancake',
    resourceLabel: 'Trang Pancake', resourcePlaceholder: 'Tự động phát hiện sau khi xác thực Pancake',
    tokenLabel: 'Mã tài khoản Pancake (User Access Token)', tokenPlaceholder: 'Dán User Access Token chỉ đọc từ Pancake',
    helperSummary: 'Xác thực tài khoản Pancake để tự động khám phá và chọn nhiều Trang cùng lúc.',
  },
  'pancake-pos-mcp': {
    connectorId: 'pancake-pos-mcp', defaultAuthHeaderMode: 'x-api-key', supportsOAuth: false, supportsDcr: false, editableEndpoint: false,
    oauthButtonLabel: 'Tiếp tục với Pancake POS',
    resourceLabel: 'Cửa hàng Pancake POS', resourcePlaceholder: 'Tự động phát hiện sau khi xác thực',
    tokenLabel: 'Pancake POS API Key', tokenPlaceholder: 'Dán API Key cửa hàng Pancake POS',
    helperSummary: 'Nhập API Key để tự động khám phá và chọn các cửa hàng Pancake POS cần đồng bộ.',
  },
};

export function getDefaultMcpAuthHeaderMode(connectorId: UniversalMcpConnectorId): McpAuthHeaderMode {
  return MCP_CONNECTOR_META[connectorId].defaultAuthHeaderMode;
}

export function buildMcpEndpointOptions(
  connectorId: UniversalMcpConnectorId,
  profileEndpoints?: readonly string[],
): readonly McpEndpointPreset[] {
  const presets = MCP_ENDPOINT_PRESETS[connectorId];
  if (!profileEndpoints?.length) return presets;
  const byUrl = new Map(presets.map((p) => [p.url, p]));
  const merged: McpEndpointPreset[] = [];
  for (const raw of profileEndpoints) {
    const url = raw.trim();
    if (!url) continue;
    merged.push(byUrl.get(url) ?? { url, label: url, helper: 'Địa chỉ thuộc danh sách cho phép của hệ thống' });
    byUrl.delete(url);
  }
  return [...merged, ...byUrl.values()];
}

export function getDefaultMcpEndpointUrl(connectorId: UniversalMcpConnectorId, profileEndpoints?: readonly string[]): string {
  return buildMcpEndpointOptions(connectorId, profileEndpoints)[0]?.url ?? '';
}
