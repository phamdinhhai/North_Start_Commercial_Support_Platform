export const UNIVERSAL_MCP_CONNECTOR_IDS = [
  'meta-ads-mcp', 'tiktok-ads-mcp', 'google-ads-mcp', 'pancake-remote-mcp', 'pancake-pos-mcp',
] as const;

export type UniversalMcpConnectorId = (typeof UNIVERSAL_MCP_CONNECTOR_IDS)[number];
export type McpAuthHeaderMode = 'authorization-bearer' | 'x-api-key';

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
    { url: 'https://mcp.pancake.vn/mcp', label: 'Pancake Chat MCP (mcp.pancake.vn/mcp)', helper: 'Máy chủ Remote MCP hội thoại Pancake chính thức' },
    { url: 'https://mcp.pancake.vn/sse', label: 'Pancake Chat MCP · SSE (mcp.pancake.vn/sse)', helper: 'Đường dẫn SSE chính thức của Pancake Chat MCP' },
    { url: 'https://mcp-pancake.biz/mcp', label: 'Pancake Chat MCP Global (mcp-pancake.biz/mcp)', helper: 'Máy chủ Remote MCP quốc tế của Pancake' },
  ],
  'pancake-pos-mcp': [
    { url: 'https://mcp-pos.pancake.biz/mcp', label: 'Pancake POS MCP (mcp-pos.pancake.biz/mcp)', helper: 'Máy chủ Remote MCP đơn hàng & danh mục Pancake POS' },
    { url: 'https://pos.pages.fm/mcp', label: 'Pancake POS · pages.fm (pos.pages.fm/mcp)', helper: 'Đường dẫn dự phòng trong allowlist Pancake POS' },
  ],
};

export const MCP_CONNECTOR_META: Readonly<Record<UniversalMcpConnectorId, McpConnectorMeta>> = {
  'meta-ads-mcp': {
    connectorId: 'meta-ads-mcp', defaultAuthHeaderMode: 'authorization-bearer', supportsOAuth: true, supportsDcr: false, editableEndpoint: false,
    resourceLabel: 'Tài khoản quảng cáo Meta (Ad Account ID)', resourcePlaceholder: 'act_1000001',
    tokenLabel: 'Meta System User / MCP Bearer Token', tokenPlaceholder: 'EAAB...',
    helperSummary: 'Hỗ trợ OAuth 2.1 (từ Cấu hình ứng dụng không gian làm việc) hoặc System User Bearer Token chỉ đọc.',
  },
  'tiktok-ads-mcp': {
    connectorId: 'tiktok-ads-mcp', defaultAuthHeaderMode: 'authorization-bearer', supportsOAuth: true, supportsDcr: true, editableEndpoint: false,
    resourceLabel: 'TikTok Advertiser ID', resourcePlaceholder: '7000000001',
    tokenLabel: 'TikTok MCP Bearer Token (scope mcp:tt4b)', tokenPlaceholder: 'tt_mcp_...',
    helperSummary: 'Hỗ trợ kết nối 1 chạm qua OAuth 2.1 + Auto-DCR (không cần tạo App thủ công) hoặc Bearer Token chỉ đọc.',
  },
  'google-ads-mcp': {
    connectorId: 'google-ads-mcp', defaultAuthHeaderMode: 'authorization-bearer', supportsOAuth: false, supportsDcr: false, editableEndpoint: true,
    resourceLabel: 'Google Ads Customer ID (10 chữ số)', resourcePlaceholder: '1234567890',
    tokenLabel: 'Bearer Token của máy chủ Google Ads MCP tự lưu trữ', tokenPlaceholder: 'gads_mcp_...',
    helperSummary: 'Google Ads MCP chạy dưới dạng máy chủ tự lưu trữ (self-hosted FastMCP). Nhập URL HTTPS nội bộ và Bearer Token chỉ đọc.',
  },
  'pancake-remote-mcp': {
    connectorId: 'pancake-remote-mcp', defaultAuthHeaderMode: 'authorization-bearer', supportsOAuth: false, supportsDcr: false, editableEndpoint: false,
    resourceLabel: 'Trang Pancake (Page ID)', resourcePlaceholder: 'page-demo-1',
    tokenLabel: 'Pancake Chat MCP Bearer Token', tokenPlaceholder: 'mcp_tok_...',
    helperSummary: 'Khám phá danh sách Trang chỉ đọc qua Pancake Remote MCP, sau đó chọn Trang để kích hoạt kết nối.',
  },
  'pancake-pos-mcp': {
    connectorId: 'pancake-pos-mcp', defaultAuthHeaderMode: 'x-api-key', supportsOAuth: false, supportsDcr: false, editableEndpoint: false,
    resourceLabel: 'Cửa hàng Pancake POS (Shop ID)', resourcePlaceholder: 'shop-1001',
    tokenLabel: 'Pancake POS API Key (X-Api-Key)', tokenPlaceholder: 'pos_key_...',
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
