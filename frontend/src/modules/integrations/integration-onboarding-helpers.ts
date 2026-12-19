import type { ProviderCatalogEntry } from './ProviderCatalog';
import { EPX_PROVIDER_CAPABILITIES, type EpxBusinessCapability } from './epx-profiles.ts';
import type { SelectableExternalResource } from './MultiResourcePicker';

export const STRATEGIC_OAUTH_CONNECTOR_IDS: ReadonlySet<string> = new Set([
  'meta-ads-oauth', 'meta-lead-ads-oauth', 'google-ads-oauth', 'tiktok-ads-oauth', 'zalo-oa-oauth',
]);

export const ACCOUNT_FIRST_DIRECT_TOKEN_CONNECTORS: ReadonlySet<string> = new Set([
  'meta-ads-mcp', 'meta-system-user-token', 'pancake-page-token-api', 'pancake-remote-mcp',
  'pancake-pos-api', 'pancake-pos-mcp', 'tiktok-ads-mcp', 'google-ads-mcp',
]);

export const isStrategicOAuthConnector = (id?: string) => Boolean(id && STRATEGIC_OAUTH_CONNECTOR_IDS.has(id));
export const isAccountFirstDirectTokenConnector = (id?: string) => Boolean(id && ACCOUNT_FIRST_DIRECT_TOKEN_CONNECTORS.has(id));

export const NATIVE_OAUTH_CTA: Readonly<Record<string, string>> = {
  'meta-ads-oauth': 'Tiếp tục với Meta',
  'meta-lead-ads-oauth': 'Tiếp tục với Meta',
  'google-ads-oauth': 'Tiếp tục với Google Ads',
  'tiktok-ads-oauth': 'Tiếp tục với TikTok',
  'zalo-oa-oauth': 'Tiếp tục với Zalo OA',
};

export function resolveTokenCopy(connectorId: string) {
  if (connectorId === 'meta-system-user-token') {
    return {
      subtitle: 'Dán System User Token từ Meta Business Manager để gọi trực tiếp Meta Graph API và tự động khám phá danh sách Tài khoản quảng cáo.',
      label: 'Meta System User Token — Graph API trực tiếp (chỉ đọc)',
      placeholder: 'Dán Employee System User Token từ Meta Business Manager',
      submitLabel: 'Tiếp tục & Khám phá tài khoản',
    };
  }
  if (connectorId === 'meta-ads-mcp') {
    return {
      subtitle: 'Dán mã truy cập hợp lệ cho Meta Ads MCP chính thức tại mcp.facebook.com/ads (nếu dùng System User Token gọi Graph trực tiếp, hãy chọn Meta Graph API trực tiếp).',
      label: 'Meta Ads MCP Access Token — mcp.facebook.com/ads (chỉ đọc)',
      placeholder: 'Dán mã truy cập chỉ đọc cho mcp.facebook.com/ads',
      submitLabel: 'Tiếp tục & Khám phá tài khoản',
    };
  }
  if (connectorId === 'pancake-page-token-api') {
    return {
      subtitle: 'Dán User Access Token từ tài khoản Pancake để gọi Pancake Page REST API (pages.fm), tự động khám phá và chọn nhiều Trang cùng lúc.',
      label: 'Pancake Page REST API — User Access Token (pages.fm)',
      placeholder: 'Dán User Access Token chỉ đọc từ Pancake (pages.fm)',
      submitLabel: 'Tiếp tục & Khám phá Trang',
    };
  }
  if (connectorId === 'pancake-remote-mcp') {
    return {
      subtitle: 'Dán mã truy cập chỉ đọc cho Pancake Remote MCP tại mcp.pancake.biz (không hỗ trợ DCR; khác Pancake Page REST API tại pages.fm).',
      label: 'Pancake Remote MCP Access Token (mcp.pancake.biz)',
      placeholder: 'Dán mã truy cập chỉ đọc cho mcp.pancake.biz',
      submitLabel: 'Tiếp tục & Khám phá Trang',
    };
  }
  if (connectorId === 'pancake-pos-api' || connectorId === 'pancake-pos-mcp') {
    return {
      subtitle: 'Dán API Key cửa hàng Pancake POS để tự động khám phá và chọn các cửa hàng cần đồng bộ.',
      label: 'Pancake POS API Key (chỉ đọc)',
      placeholder: 'Dán API Key từ trang quản trị Pancake POS',
      submitLabel: 'Tiếp tục & Khám phá cửa hàng',
    };
  }
  if (connectorId === 'tiktok-ads-mcp') {
    return {
      subtitle: 'Dán mã truy cập chỉ đọc cho TikTok Ads Official Remote MCP (khác với TikTok Business API v1.3 OAuth App).',
      label: 'Mã truy cập TikTok Ads MCP (chỉ đọc)',
      placeholder: 'Dán mã truy cập chỉ đọc từ TikTok Ads MCP',
      submitLabel: 'Tiếp tục & Khám phá tài khoản',
    };
  }
  return {
    subtitle: 'Nhập thông tin xác thực chỉ đọc để tự động khám phá danh sách nguồn dữ liệu được cấp quyền.',
    label: 'Mã truy cập chỉ đọc',
    placeholder: 'Dán mã truy cập từ trang quản trị nền tảng',
    submitLabel: 'Tiếp tục & Khám phá tài khoản',
  };
}

export type DatasetGateTag = 'pii_gated' | 'extra_credential' | 'binary_gated' | 'approval_required';

export interface DatasetOption {
  readonly id: string;
  readonly label: string;
  readonly group: 'core' | 'extended';
  readonly defaultSelected: boolean;
  readonly retentionNote: string;
  readonly requirementNote?: string;
  readonly gateTag?: DatasetGateTag;
}

export const DATASET_GATE_LABELS: Readonly<Record<DatasetGateTag, string>> = {
  pii_gated: 'Cổng PII',
  extra_credential: 'Cần quyền riêng',
  binary_gated: 'Cổng tệp nhị phân (chỉ metadata)',
  approval_required: 'Cần phê duyệt / Bật riêng',
};

const PROVIDER_DATASETS: Readonly<Record<string, readonly DatasetOption[]>> = {
  meta: [
    { id: 'campaigns', label: 'Chiến dịch, Nhóm & Quảng cáo', group: 'core', defaultSelected: true, retentionNote: 'Lưu siêu dữ liệu cấu trúc chiến dịch theo kỳ đối soát.' },
    { id: 'daily_insights', label: 'Hiệu suất quảng cáo theo ngày', group: 'core', defaultSelected: true, retentionNote: 'Lưu bền vững theo tiền tệ & múi giờ gốc (tối đa 365 ngày/lượt).' },
    { id: 'creatives_metadata', label: 'Siêu dữ liệu sáng tạo (Creatives)', group: 'extended', defaultSelected: false, retentionNote: 'Chỉ lưu văn bản & URL tham chiếu; không tự tải/ghi tệp media nhị phân.', requirementNote: 'Mở rộng · không tự sao lưu tệp nhị phân.', gateTag: 'binary_gated' },
    { id: 'lead_forms', label: 'Biểu mẫu Lead Forms', group: 'extended', defaultSelected: false, retentionNote: 'Lưu hồ sơ qua cổng xác thực Lead & chống trùng lặp.', requirementNote: 'Cần quyền leads_retrieval riêng trên Trang Facebook & phê duyệt.', gateTag: 'pii_gated' },
  ],
  'meta-lead-ads-oauth': [
    { id: 'lead_forms', label: 'Danh sách biểu mẫu Lead', group: 'core', defaultSelected: true, retentionNote: 'Đồng bộ cấu trúc biểu mẫu chỉ đọc theo Trang đã cấp quyền.' },
    { id: 'leads', label: 'Hồ sơ khách tiềm năng (Lead Ads)', group: 'core', defaultSelected: true, retentionNote: 'Kiểm soát PII, lưu dấu mốc nguồn, tách biệt Khách hàng & Lead (I-01).' },
    { id: 'lead_attachments', label: 'Tệp đính kèm mở rộng (nếu có)', group: 'extended', defaultSelected: false, retentionNote: 'Chỉ lưu tham chiếu, không tự tải tệp nhị phân.', requirementNote: 'Cần phê duyệt chính sách bảo mật dữ liệu riêng.', gateTag: 'binary_gated' },
  ],
  tiktok: [
    { id: 'campaigns', label: 'Chiến dịch & Nhóm quảng cáo', group: 'core', defaultSelected: true, retentionNote: 'Lưu siêu dữ liệu chiến dịch & adgroup từ Advertiser được chọn.' },
    { id: 'daily_insights', label: 'Hiệu suất quảng cáo theo ngày', group: 'core', defaultSelected: true, retentionNote: 'Lưu bền vững theo tiền tệ gốc, không cộng gộp Reach/Tần suất nhiều ngày.' },
    { id: 'creatives_metadata', label: 'Chi tiết quảng cáo & sáng tạo', group: 'extended', defaultSelected: false, retentionNote: 'Chỉ metadata mô tả quảng cáo; không tự tải video nhị phân.', requirementNote: 'Có thể tăng số lượt gọi API trên tài khoản lớn.', gateTag: 'binary_gated' },
    { id: 'lead_forms', label: 'Biểu mẫu Instant Form / Lead', group: 'extended', defaultSelected: false, retentionNote: 'Qua cổng PII & kiểm duyệt trước khi tạo Lead.', requirementNote: 'Cần quyền Lead Generation riêng trên TikTok Business.', gateTag: 'pii_gated' },
  ],
  'google-ads': [
    { id: 'campaigns', label: 'Chiến dịch & Nhóm quảng cáo', group: 'core', defaultSelected: true, retentionNote: 'Lưu cấu trúc chiến dịch từ tài khoản con (không truy vấn trực tiếp MCC).' },
    { id: 'daily_insights', label: 'Hiệu suất quảng cáo theo ngày', group: 'core', defaultSelected: true, retentionNote: 'Lưu bền vững theo đơn vị gốc (cost_micros/tiền tệ) và múi giờ tài khoản.' },
    { id: 'conversion_actions', label: 'Hành động chuyển đổi mở rộng', group: 'extended', defaultSelected: false, retentionNote: 'Đối soát chuyển đổi tách biệt khỏi Doanh thu xác thực CRM.', requirementNote: 'Cần quyền đọc chuyển đổi trên tài khoản Google Ads.', gateTag: 'extra_credential' },
    { id: 'lead_forms', label: 'Tiện ích biểu mẫu Lead Form', group: 'extended', defaultSelected: false, retentionNote: 'Chỉ giữ dữ liệu đã duyệt qua cổng PII.', requirementNote: 'Cần bật quyền đọc Lead Form Asset riêng.', gateTag: 'pii_gated' },
  ],
  pancake: [
    { id: 'conversations', label: 'Hội thoại & Tin nhắn (chỉ đọc)', group: 'core', defaultSelected: true, retentionNote: 'Lưu dấu mốc thời gian nguồn, chỉ đọc — không tự gửi tin nhắn.' },
    { id: 'customers', label: 'Khách hàng & Thẻ phân loại Trang', group: 'core', defaultSelected: true, retentionNote: 'Ánh xạ vào Khách hàng 360 tách biệt Lead (I-01).' },
    { id: 'attachments_metadata', label: 'Siêu dữ liệu ảnh & tệp đính kèm', group: 'extended', defaultSelected: false, retentionNote: 'Chỉ lưu metadata/liên kết nguồn; không tự ghi hay tải hàng loạt tệp nhị phân.', requirementNote: 'Liên kết tệp từ nền tảng có thể hết hạn theo chính sách Pancake.', gateTag: 'binary_gated' },
    { id: 'realtime_webhook', label: 'Sự kiện Webhook thời gian thực', group: 'extended', defaultSelected: false, retentionNote: 'Đẩy hội thoại mới tức thì (IP nguồn 203.171.22.6).', requirementNote: 'Dùng 1 slot bổ sung/Trang — cần HTTPS công khai & bật riêng trong tab Webhook.', gateTag: 'approval_required' },
  ],
  'pancake-pos': [
    { id: 'shops', label: 'Danh sách cửa hàng POS', group: 'core', defaultSelected: true, retentionNote: 'Lưu định danh cửa hàng và cấu hình tiền tệ gốc.' },
    { id: 'orders', label: 'Quan sát đơn hàng POS', group: 'core', defaultSelected: true, retentionNote: 'Hiển thị quan sát đơn hàng/thanh toán/hoàn tiền (không tự cộng doanh thu xác thực).' },
    { id: 'customers', label: 'Khách hàng POS', group: 'core', defaultSelected: true, retentionNote: 'Liên kết tham chiếu Khách hàng 360 không tự gộp trùng.' },
    { id: 'products_inventory', label: 'Danh mục sản phẩm & biến thể', group: 'extended', defaultSelected: false, retentionNote: 'Tải lớn — chỉ bật khi cần đối chiếu biến thể SKU.', requirementNote: 'Cần quyền đọc sản phẩm trên API Key cửa hàng.', gateTag: 'extra_credential' },
  ],
  'zalo-oa': [
    { id: 'conversations', label: 'Hội thoại & Tin nhắn Zalo OA', group: 'core', defaultSelected: true, retentionNote: 'Đồng bộ chỉ đọc theo giới hạn lưu lịch sử của Zalo OA.' },
    { id: 'customers', label: 'Khách hàng quan tâm OA', group: 'core', defaultSelected: true, retentionNote: 'Ánh xạ vào Khách hàng 360 tách biệt Lead (I-01).' },
    { id: 'attachments_metadata', label: 'Siêu dữ liệu tệp đính kèm', group: 'extended', defaultSelected: false, retentionNote: 'Chỉ lưu metadata/URL tham chiếu; không tải tệp nhị phân tự động.', requirementNote: 'Cần phê duyệt phạm vi media trên Zalo OA.', gateTag: 'binary_gated' },
  ],
};

export function resolveDatasetsForConnector(connectorId: string, providerFamily: string): readonly DatasetOption[] {
  if (connectorId === 'meta-lead-ads-oauth') return PROVIDER_DATASETS['meta-lead-ads-oauth'];
  if (connectorId.includes('pos')) return PROVIDER_DATASETS['pancake-pos'];
  if (PROVIDER_DATASETS[providerFamily]) return PROVIDER_DATASETS[providerFamily];
  if (connectorId.startsWith('meta')) return PROVIDER_DATASETS.meta;
  if (connectorId.startsWith('tiktok')) return PROVIDER_DATASETS.tiktok;
  if (connectorId.startsWith('google')) return PROVIDER_DATASETS['google-ads'];
  if (connectorId.startsWith('pancake')) return PROVIDER_DATASETS.pancake;
  return [{ id: 'default_readonly', label: 'Dữ liệu chỉ đọc mặc định', group: 'core', defaultSelected: true, retentionNote: 'Đồng bộ chỉ đọc theo chính sách không gian làm việc.' }];
}

export function defaultSelectedDatasetIds(options: readonly DatasetOption[]): readonly string[] {
  const defaults = options.filter((d) => d.defaultSelected).map((d) => d.id);
  return defaults.length > 0 ? defaults : options.slice(0, 1).map((d) => d.id);
}

const NATIVE_CHANNEL_LABELS: Readonly<Record<string, string>> = {
  facebook: 'Facebook',
  fb: 'Facebook',
  messenger: 'Facebook',
  instagram: 'Instagram',
  ig: 'Instagram',
  zalo_personal: 'Zalo cá nhân',
  personal_zalo: 'Zalo cá nhân',
  zalo_ca_nhan: 'Zalo cá nhân',
  zalo_oa: 'Zalo OA',
  zalo: 'Zalo OA',
  tiktok: 'TikTok',
  tiktok_shop: 'TikTok',
  shopee: 'Shopee',
  lazada: 'Lazada',
  whatsapp: 'WhatsApp',
  line: 'LINE',
  webchat: 'Webchat',
  google_ads: 'Google Ads',
  meta_ads: 'Meta Ads',
  tiktok_ads: 'TikTok Ads',
};

export function formatNativeChannelLabel(raw?: string | null): string {
  const key = (raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!key) return 'Kênh khác';
  if (NATIVE_CHANNEL_LABELS[key]) return NATIVE_CHANNEL_LABELS[key];
  if (key.includes('zalo') && (key.includes('personal') || key.includes('ca_nhan') || key.includes('user'))) return 'Zalo cá nhân';
  if (key.includes('zalo')) return 'Zalo OA';
  if (key.includes('facebook') || key.startsWith('fb_')) return 'Facebook';
  if (key.includes('tiktok')) return 'TikTok';
  if (key.includes('instagram')) return 'Instagram';
  return raw!.trim();
}

export interface ResourceEligibilityBreakdown {
  readonly total: number;
  readonly eligibleCount: number;
  readonly unavailableCount: number;
  readonly unavailableByChannel: readonly { readonly channelLabel: string; readonly count: number }[];
  readonly summaryText: string;
}

export function summarizeResourceEligibility(
  resources: readonly SelectableExternalResource[],
  unitLabel = 'nguồn',
): ResourceEligibilityBreakdown {
  const total = resources.length;
  const eligibleCount = resources.filter((r) => r.isQueryable !== false).length;
  const unavailable = resources.filter((r) => r.isQueryable === false);
  const byChannel = new Map<string, number>();
  for (const r of unavailable) {
    const ch = formatNativeChannelLabel(r.nativeChannel ?? r.resourceType);
    byChannel.set(ch, (byChannel.get(ch) ?? 0) + 1);
  }
  const unavailableByChannel = [...byChannel.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi'))
    .map(([channelLabel, count]) => ({ channelLabel, count }));
  const breakdownStr = unavailableByChannel.map((x) => `${x.count} ${x.channelLabel}`).join(', ');
  const summaryText = unavailable.length === 0
    ? `${eligibleCount}/${total} ${unitLabel} khả dụng`
    : `${eligibleCount}/${total} ${unitLabel} khả dụng · ${unavailable.length} ${unitLabel} chưa kích hoạt / chưa đủ điều kiện${breakdownStr ? `: ${breakdownStr}` : ''}`;
  return { total, eligibleCount, unavailableCount: unavailable.length, unavailableByChannel, summaryText };
}

const CAPABILITY_LABELS: Readonly<Record<string, string>> = {
  campaigns: 'Chiến dịch', ad_sets: 'Chiến dịch', ad_groups: 'Chiến dịch', ads: 'Chiến dịch',
  insights: 'Hiệu suất theo ngày', daily_insights: 'Hiệu suất theo ngày', reporting: 'Hiệu suất theo ngày', performance: 'Hiệu suất theo ngày',
  conversations: 'Hội thoại & Tin nhắn', messages: 'Hội thoại & Tin nhắn',
  customers: 'Khách hàng', contacts: 'Khách hàng',
  lead_forms: 'Biểu mẫu Lead', leads: 'Biểu mẫu Lead', orders: 'Đơn hàng', shops: 'Cửa hàng',
};

export function formatResourceCapabilities(capabilities?: readonly string[], resourceType?: string): readonly string[] {
  const labels = new Set<string>();
  for (const cap of capabilities ?? []) {
    const mapped = CAPABILITY_LABELS[cap.trim().toLowerCase()];
    if (mapped) labels.add(mapped);
  }
  if (labels.size === 0 && resourceType) {
    if (resourceType.includes('ad_account') || resourceType.includes('advertiser') || resourceType.includes('customer')) {
      labels.add('Chiến dịch'); labels.add('Hiệu suất theo ngày');
    } else if (resourceType.includes('page') || resourceType.includes('oa')) {
      labels.add('Hội thoại & Tin nhắn'); labels.add('Khách hàng');
    } else if (resourceType.includes('lead')) labels.add('Biểu mẫu Lead');
  }
  return [...labels];
}

export function normalizeRawResource(raw: Record<string, unknown>): SelectableExternalResource {
  const meta = raw.metadata && typeof raw.metadata === 'object' ? (raw.metadata as Record<string, unknown>) : {};
  const isManager = meta.manager === true;
  const isQueryable = raw.isQueryable !== false && meta.isQueryable !== false && !isManager;
  const unavailableReason = typeof raw.unavailableReason === 'string'
    ? raw.unavailableReason
    : typeof meta.unavailableReason === 'string'
      ? meta.unavailableReason
      : isManager ? 'Tài khoản quản lý (MCC) không truy vấn trực tiếp; vui lòng chọn tài khoản con bên dưới.' : null;
  const pickStr = (a: unknown, b: unknown, c?: unknown, d?: unknown) =>
    typeof a === 'string' && a.trim() ? a.trim()
      : typeof b === 'string' && b.trim() ? b.trim()
        : typeof c === 'string' && c.trim() ? c.trim()
          : typeof d === 'string' && d.trim() ? d.trim() : null;
  const nativeChannel = pickStr(raw.nativeChannel, raw.platform, meta.platform, meta.channel ?? meta.pagePlatform);
  return {
    resourceId: String(raw.resourceId ?? ''),
    displayName: String(raw.displayName ?? raw.resourceName ?? raw.resourceId ?? ''),
    resourceType: typeof raw.resourceType === 'string' ? raw.resourceType : undefined,
    nativeChannel,
    parentOrgName: pickStr(raw.parentOrgName, meta.parentOrgName, meta.businessName),
    currency: pickStr(raw.currency, meta.currency),
    timezone: pickStr(raw.timezone, meta.timezone, meta.timezoneName),
    status: pickStr(raw.status, meta.status),
    isQueryable,
    unavailableReason,
    capabilities: Array.isArray(raw.capabilities) ? raw.capabilities.filter((c): c is string => typeof c === 'string') : Array.isArray(meta.capabilities) ? meta.capabilities.filter((c): c is string => typeof c === 'string') : undefined,
    alreadyBound: raw.alreadyBound === true,
    connectionId: typeof raw.connectionId === 'string' ? raw.connectionId : null,
  };
}

export function defaultSelectedIds(list: readonly SelectableExternalResource[]): readonly string[] {
  const bound = list.filter((r) => r.alreadyBound && r.isQueryable !== false).map((r) => r.resourceId);
  if (bound.length > 0) return bound;
  const queryable = list.filter((r) => r.isQueryable !== false);
  return queryable.length === 1 ? [queryable[0].resourceId] : [];
}

export const PLATFORM_COPY: Readonly<Record<string, { readonly name: string; readonly subtitle: string; readonly steps: readonly string[] }>> = {
  'meta-ads-oauth': { name: 'Meta Ads', subtitle: 'Đồng bộ chiến dịch, chi phí và chuyển đổi qua Meta OAuth App doanh nghiệp.', steps: ['Chuẩn bị tài khoản Meta Business Manager có quyền đọc Tài khoản quảng cáo.', 'Quản trị viên lưu thông tin ứng dụng Meta (App ID & App Secret) nếu chưa cấu hình.', 'Đăng nhập tài khoản Meta, chọn các Tài khoản quảng cáo cần đồng bộ và xác nhận.'] },
  'meta-lead-ads-oauth': { name: 'Meta Lead Forms', subtitle: 'Tiếp nhận hồ sơ khách tiềm năng từ biểu mẫu Facebook & Instagram.', steps: ['Chuẩn bị quyền quản trị Trang Facebook có chứa biểu mẫu Lead Ads.', 'Quản trị viên lưu thông tin ứng dụng Meta nếu chưa cấu hình.', 'Đăng nhập tài khoản Meta, chọn các Trang mục tiêu và bật đồng bộ chỉ đọc.'] },
  'meta-system-user-token': { name: 'Meta Graph API trực tiếp', subtitle: 'Khuyến nghị cho System User Token: gọi trực tiếp Meta Graph API để khám phá và đồng bộ Tài khoản quảng cáo.', steps: ['Tạo Employee System User Token có quyền ads_read trong Meta Business Settings.', 'Dán System User Token để gọi trực tiếp Meta Graph API và khám phá danh sách Tài khoản quảng cáo.', 'Chọn các Tài khoản quảng cáo, cấu hình gói dữ liệu chỉ đọc và bắt đầu đồng bộ.'] },
  'meta-ads-mcp': { name: 'Meta Ads MCP chính thức', subtitle: 'Kết nối qua Meta Ads MCP chính thức tại mcp.facebook.com/ads (không phải Graph API trực tiếp bằng System User Token).', steps: ['Chuẩn bị xác thực Meta Ads MCP (OAuth hoặc mã truy cập hợp lệ cho mcp.facebook.com/ads).', 'Xác thực để khám phá toàn bộ Tài khoản quảng cáo được cấp quyền trên mcp.facebook.com/ads.', 'Chọn một hoặc nhiều Tài khoản quảng cáo và bắt đầu đồng bộ chỉ đọc.'] },
  'tiktok-ads-mcp': { name: 'TikTok Ads MCP', subtitle: 'Official Remote MCP OAuth từ TikTok for Business để khám phá và đọc báo cáo Advertiser.', steps: ['Chuẩn bị tài khoản TikTok for Business có quyền đọc Advertiser mục tiêu.', 'Nhấn Tiếp tục với TikTok (Official Remote MCP OAuth) để cấp quyền chỉ đọc trong 1 chạm.', 'Chọn các tài khoản Advertiser cần theo dõi và bắt đầu đồng bộ.'] },
  'tiktok-ads-oauth': { name: 'TikTok Business API v1.3', subtitle: 'Kết nối qua ứng dụng TikTok Business API v1.3 OAuth của doanh nghiệp.', steps: ['Lưu thông tin ứng dụng TikTok Business API v1.3 (Client ID & Client Secret).', 'Đăng nhập tài khoản TikTok for Business và chọn các Advertiser cần đồng bộ.'] },
  'google-ads-oauth': { name: 'Google Ads', subtitle: 'Đồng bộ báo cáo hiệu suất tài khoản và chiến dịch Google Ads.', steps: ['Chuẩn bị tài khoản Google Ads hoặc MCC và dự án Google Cloud đã được cấp quyền API.', 'Quản trị viên lưu thông tin ứng dụng Google nếu chưa cấu hình.', 'Đăng nhập tài khoản Google Ads, chọn các tài khoản con cần theo dõi và bắt đầu đồng bộ.'] },
  'google-ads-mcp': { name: 'Google Ads', subtitle: 'Kết nối dịch vụ Google Ads nội bộ do doanh nghiệp tự triển khai.', steps: ['Chuẩn bị địa chỉ HTTPS của dịch vụ Google Ads nội bộ và mã truy cập chỉ đọc.', 'Xác thực để tự động khám phá danh sách tài khoản và chọn tài khoản cần đồng bộ.'] },
  'pancake-page-token-api': { name: 'Pancake Page REST API (pages.fm)', subtitle: 'Kết nối trực tiếp Pancake Page REST API tại pages.fm để khám phá và đồng bộ nhiều Trang vào Hộp thư đa kênh.', steps: ['Lấy User Access Token chỉ đọc từ tài khoản Pancake (pages.fm).', 'Dán mã truy cập để hệ thống tự động tải danh sách Trang cùng trạng thái khả dụng theo từng kênh.', 'Chọn các Trang khả dụng, cấu hình gói dữ liệu và bắt đầu thu thập hội thoại chỉ đọc.'] },
  'pancake-remote-mcp': { name: 'Pancake Remote MCP (mcp.pancake.biz)', subtitle: 'Đồng bộ hội thoại Fanpage qua Pancake Remote MCP tại mcp.pancake.biz (không hỗ trợ DCR; khác REST API pages.fm).', steps: ['Chuẩn bị OAuth cấu hình sẵn hoặc mã truy cập chỉ đọc cho mcp.pancake.biz.', 'Xác thực để khám phá danh sách Trang và chọn các Trang khả dụng cần đồng bộ.'] },
  'pancake-pos-api': { name: 'Pancake POS', subtitle: 'Nhập ngữ cảnh đơn hàng và thanh toán cửa hàng vào Khách hàng 360.', steps: ['Lấy API Key từ trang quản trị Pancake POS.', 'Dán API Key để khám phá danh sách cửa hàng và chọn cửa hàng cần đồng bộ.'] },
  'zalo-oa-oauth': { name: 'Zalo OA', subtitle: 'Đồng bộ hội thoại khách hàng từ Zalo Official Account doanh nghiệp.', steps: ['Chuẩn bị Zalo OA đã xác thực doanh nghiệp và kích hoạt API hội thoại.', 'Lưu thông tin ứng dụng Zalo, đăng nhập và chọn OA cần đồng bộ.'] },
  'zalo-personal-companion': { name: 'Zalo cá nhân', subtitle: 'Thu thập hội thoại cục bộ qua máy trạm được phê duyệt riêng.', steps: ['Đảm bảo đã có phê duyệt ngoại lệ chính sách cho tài khoản cá nhân.', 'Cài đặt ứng dụng cục bộ trên máy trạm được cấp phép; không lưu mật khẩu trên máy chủ.'] },
  'hubspot-private-app': { name: 'HubSpot CRM', subtitle: 'Di trú hoặc đối chiếu dữ liệu từ HubSpot CRM (tùy chọn).', steps: ['Tạo Private App chỉ đọc trong cài đặt HubSpot.', 'Nhập Portal ID và Private App Token để đối chiếu dữ liệu.'] },
};

export function resolvePlatformCopy(connectorId: string | undefined, provider: ProviderCatalogEntry) {
  if (connectorId && PLATFORM_COPY[connectorId]) return PLATFORM_COPY[connectorId];
  return {
    name: provider.name,
    subtitle: provider.scopeSummary || `Kết nối dữ liệu chỉ đọc từ ${provider.name}.`,
    steps: [`Chuẩn bị tài khoản có quyền đọc dữ liệu trên ${provider.name}.`, 'Hoàn tất xác thực và chọn nguồn dữ liệu cần đồng bộ.', 'Xác nhận và bắt đầu đồng bộ chỉ đọc.'],
  };
}

export function resolveProviderCapabilities(providerId: string): readonly EpxBusinessCapability[] {
  if (EPX_PROVIDER_CAPABILITIES[providerId]) return EPX_PROVIDER_CAPABILITIES[providerId];
  if (providerId === 'tiktok') return EPX_PROVIDER_CAPABILITIES['tiktok-ads'] ?? [];
  return [];
}
