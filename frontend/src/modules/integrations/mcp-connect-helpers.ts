export const UNIVERSAL_MCP_CONNECTOR_IDS = [
  'meta-ads-mcp', 'tiktok-ads-mcp', 'google-ads-mcp', 'pancake-remote-mcp', 'pancake-pos-mcp',
] as const;

export type UniversalMcpConnectorId = (typeof UNIVERSAL_MCP_CONNECTOR_IDS)[number];
export type McpAuthHeaderMode = 'authorization-bearer' | 'x-api-key' | 'x-pancake-page-access-token' | 'x-pancake-user-access-token';

export interface McpEndpointPreset { readonly url: string; readonly label: string; readonly helper: string; }

export interface McpConnectorProfile {
  readonly connectorId: string; readonly providerFamily: string; readonly displayName: string;
  readonly canonicalEndpoints: readonly string[]; readonly supportsOAuth: boolean;
  readonly supportsDcr: boolean; readonly supportsDirectToken: boolean;
  readonly authHeaderModes: readonly McpAuthHeaderMode[]; readonly readOnlyToolCount: number;
  readonly configured: boolean; readonly source: string;
}

export interface McpConnectorMeta {
  readonly connectorId: UniversalMcpConnectorId; readonly defaultAuthHeaderMode: McpAuthHeaderMode;
  readonly supportsOAuth: boolean; readonly supportsDcr: boolean; readonly editableEndpoint: boolean;
  readonly resourceLabel: string; readonly resourcePlaceholder: string;
  readonly tokenLabel: string; readonly tokenPlaceholder: string; readonly helperSummary: string;
}

const UNIVERSAL_MCP_SET: ReadonlySet<string> = new Set(UNIVERSAL_MCP_CONNECTOR_IDS);

export function isUniversalMcpConnector(connectorId?: string): connectorId is UniversalMcpConnectorId {
  return Boolean(connectorId && UNIVERSAL_MCP_SET.has(connectorId));
}

export const MCP_AUTH_HEADER_LABELS: Readonly<Record<McpAuthHeaderMode, string>> = {
  'authorization-bearer': 'Authorization: Bearer Token',
  'x-api-key': 'Header X-Api-Key',
  'x-pancake-page-access-token': 'Header X-Pancake-Page-Access-Token',
  'x-pancake-user-access-token': 'Header X-Pancake-User-Access-Token',
};

export const MCP_ENDPOINT_PRESETS: Readonly<Record<UniversalMcpConnectorId, readonly McpEndpointPreset[]>> = {
  'meta-ads-mcp': [
    { url: 'https://mcp.facebook.com/ads', label: 'Meta Ads MCP chính thức (mcp.facebook.com/ads)', helper: 'Streamable HTTP · Chỉ đọc chiến dịch & báo cáo Meta Ads' },
  ],
  'tiktok-ads-mcp': [
    { url: 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer', label: 'TikTok Ads MCP · Layered (khuyến nghị)', helper: 'Streamable HTTP · Nhóm công cụ phân lớp' },
    { url: 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat', label: 'TikTok Ads MCP · Flat', helper: 'Streamable HTTP · Danh sách công cụ phẳng' },
  ],
  'google-ads-mcp': [],
  'pancake-remote-mcp': [
    { url: 'https://mcp.pancake.biz/mcp', label: 'Pancake Chat MCP chính thức (mcp.pancake.biz/mcp)', helper: 'Máy chủ Remote MCP hội thoại Pancake chính thức' },
  ],
  'pancake-pos-mcp': [
    { url: 'https://mcp-pos.pancake.biz/mcp', label: 'Pancake POS MCP (mcp-pos.pancake.biz/mcp)', helper: 'Máy chủ Remote MCP đơn hàng & danh mục Pancake POS' },
    { url: 'https://pos.pages.fm/mcp', label: 'Pancake POS · pages.fm (pos.pages.fm/mcp)', helper: 'Đường dẫn dự phòng trong allowlist Pancake POS' },
  ],
};

export const MCP_CONNECTOR_META: Readonly<Record<UniversalMcpConnectorId, McpConnectorMeta>> = {
  'meta-ads-mcp': {
    connectorId: 'meta-ads-mcp', defaultAuthHeaderMode: 'authorization-bearer', supportsOAuth: true, supportsDcr: false, editableEndpoint: false,
    resourceLabel: 'Tài khoản quảng cáo Meta (Ad Account ID)', resourcePlaceholder: 'Nhập mã tài khoản quảng cáo (act_...)',
    tokenLabel: 'Meta System User Token (chỉ đọc)', tokenPlaceholder: 'Nhập Employee System User Token từ Meta Business',
    helperSummary: 'Kết nối trực tiếp Meta Ads MCP bằng Employee System User Token chỉ đọc mà không cần tạo ứng dụng OAuth.',
  },
  'tiktok-ads-mcp': {
    connectorId: 'tiktok-ads-mcp', defaultAuthHeaderMode: 'authorization-bearer', supportsOAuth: true, supportsDcr: true, editableEndpoint: false,
    resourceLabel: 'TikTok Advertiser ID', resourcePlaceholder: 'Nhập mã Advertiser TikTok',
    tokenLabel: 'Mã truy cập TikTok Ads (chỉ đọc)', tokenPlaceholder: 'Nhập Bearer Token chỉ đọc từ TikTok Ads',
    helperSummary: 'Kết nối trực tiếp tài khoản TikTok Ads trong 1 chạm mà không cần tạo ứng dụng thủ công.',
  },
  'google-ads-mcp': {
    connectorId: 'google-ads-mcp', defaultAuthHeaderMode: 'authorization-bearer', supportsOAuth: false, supportsDcr: false, editableEndpoint: true,
    resourceLabel: 'Google Ads Customer ID (10 chữ số)', resourcePlaceholder: 'Nhập Customer ID 10 chữ số',
    tokenLabel: 'Bearer Token của máy chủ Google Ads MCP tự triển khai', tokenPlaceholder: 'Nhập Bearer Token từ dịch vụ MCP nội bộ',
    helperSummary: 'Dịch vụ Google Ads MCP do hạ tầng vận hành. Nhập URL HTTPS và mã truy cập chỉ đọc.',
  },
  'pancake-remote-mcp': {
    connectorId: 'pancake-remote-mcp', defaultAuthHeaderMode: 'x-pancake-page-access-token', supportsOAuth: false, supportsDcr: false, editableEndpoint: false,
    resourceLabel: 'Trang Pancake (Page ID)', resourcePlaceholder: 'Nhập mã Trang Pancake',
    tokenLabel: 'Mã truy cập Trang Pancake (X-Pancake-Page-Access-Token)', tokenPlaceholder: 'Nhập mã truy cập từ Pancake',
    helperSummary: 'Khám phá danh sách Trang chỉ đọc qua Pancake Remote MCP (mcp.pancake.biz/mcp) bằng header X-Pancake-Page-Access-Token.',
  },
  'pancake-pos-mcp': {
    connectorId: 'pancake-pos-mcp', defaultAuthHeaderMode: 'x-api-key', supportsOAuth: false, supportsDcr: false, editableEndpoint: false,
    resourceLabel: 'Cửa hàng Pancake POS (Shop ID)', resourcePlaceholder: 'Nhập mã cửa hàng Pancake POS',
    tokenLabel: 'Pancake POS API Key (X-Api-Key)', tokenPlaceholder: 'Nhập API Key cửa hàng Pancake POS',
    helperSummary: 'Khám phá danh sách Cửa hàng chỉ đọc bằng header X-Api-Key qua Pancake POS MCP.',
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
    merged.push(byUrl.get(url) ?? { url, label: url, helper: 'Endpoint thuộc allowlist do máy chủ cung cấp' });
    byUrl.delete(url);
  }
  return [...merged, ...byUrl.values()];
}

export function getDefaultMcpEndpointUrl(connectorId: UniversalMcpConnectorId, profileEndpoints?: readonly string[]): string {
  return buildMcpEndpointOptions(connectorId, profileEndpoints)[0]?.url ?? '';
}
