import type { ProviderCatalogEntry } from './ProviderCatalog';
import { EPX_PROVIDER_CAPABILITIES, type EpxBusinessCapability } from './epx-profiles';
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
  if (connectorId === 'meta-ads-mcp' || connectorId === 'meta-system-user-token') {
    return {
      subtitle: 'Dán System User Token chỉ đọc từ Meta Business để tự động khám phá danh sách Tài khoản quảng cáo.',
      label: 'Meta System User Token (chỉ đọc)',
      placeholder: 'Dán Employee System User Token từ Meta Business',
      submitLabel: 'Tiếp tục & Khám phá tài khoản',
    };
  }
  if (connectorId === 'pancake-page-token-api' || connectorId === 'pancake-remote-mcp') {
    return {
      subtitle: 'Dán User Access Token từ tài khoản Pancake để tự động khám phá và chọn nhiều Trang cùng lúc.',
      label: 'Tài khoản Pancake (User Access Token)',
      placeholder: 'Dán User Access Token chỉ đọc từ Pancake',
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
      subtitle: 'Dán mã truy cập chỉ đọc TikTok for Business để tự động khám phá danh sách Advertiser.',
      label: 'Mã truy cập TikTok Ads (chỉ đọc)',
      placeholder: 'Dán mã truy cập chỉ đọc từ TikTok Ads',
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

export interface DatasetOption { readonly id: string; readonly label: string; }

const PROVIDER_DATASETS: Readonly<Record<string, readonly DatasetOption[]>> = {
  meta: [{ id: 'campaigns', label: 'Chiến dịch & Nhóm quảng cáo' }, { id: 'daily_insights', label: 'Hiệu suất theo ngày' }],
  'meta-lead-ads-oauth': [{ id: 'lead_forms', label: 'Biểu mẫu Lead' }, { id: 'leads', label: 'Khách tiềm năng' }],
  tiktok: [{ id: 'campaigns', label: 'Chiến dịch & Nhóm quảng cáo' }, { id: 'daily_insights', label: 'Hiệu suất theo ngày' }],
  'google-ads': [{ id: 'campaigns', label: 'Chiến dịch & Nhóm quảng cáo' }, { id: 'daily_insights', label: 'Hiệu suất theo ngày' }],
  pancake: [{ id: 'conversations', label: 'Hội thoại & Tin nhắn' }, { id: 'customers', label: 'Khách hàng' }],
  'pancake-pos': [{ id: 'shops', label: 'Cửa hàng' }, { id: 'orders', label: 'Đơn hàng' }, { id: 'customers', label: 'Khách hàng' }],
  'zalo-oa': [{ id: 'conversations', label: 'Hội thoại & Tin nhắn' }, { id: 'customers', label: 'Khách hàng' }],
};

export function resolveDatasetsForConnector(connectorId: string, providerFamily: string): readonly DatasetOption[] {
  if (connectorId === 'meta-lead-ads-oauth') return PROVIDER_DATASETS['meta-lead-ads-oauth'];
  if (connectorId.includes('pos')) return PROVIDER_DATASETS['pancake-pos'];
  if (PROVIDER_DATASETS[providerFamily]) return PROVIDER_DATASETS[providerFamily];
  if (connectorId.startsWith('meta')) return PROVIDER_DATASETS.meta;
  if (connectorId.startsWith('tiktok')) return PROVIDER_DATASETS.tiktok;
  if (connectorId.startsWith('google')) return PROVIDER_DATASETS['google-ads'];
  if (connectorId.startsWith('pancake')) return PROVIDER_DATASETS.pancake;
  return [{ id: 'default_readonly', label: 'Dữ liệu chỉ đọc mặc định' }];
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
  const pickStr = (a: unknown, b: unknown, c?: unknown) => typeof a === 'string' ? a : typeof b === 'string' ? b : typeof c === 'string' ? c : null;
  return {
    resourceId: String(raw.resourceId ?? ''),
    displayName: String(raw.displayName ?? raw.resourceName ?? raw.resourceId ?? ''),
    resourceType: typeof raw.resourceType === 'string' ? raw.resourceType : undefined,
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
  'meta-ads-oauth': { name: 'Meta Ads', subtitle: 'Đồng bộ chiến dịch, chi phí và chuyển đổi từ nhiều Tài khoản quảng cáo Meta.', steps: ['Chuẩn bị tài khoản Meta Business Manager có quyền đọc Tài khoản quảng cáo.', 'Quản trị viên lưu thông tin ứng dụng Meta (App ID & App Secret) nếu chưa cấu hình.', 'Đăng nhập tài khoản Meta, chọn các Tài khoản quảng cáo cần đồng bộ và xác nhận.'] },
  'meta-lead-ads-oauth': { name: 'Meta Lead Forms', subtitle: 'Tiếp nhận hồ sơ khách tiềm năng từ biểu mẫu Facebook & Instagram.', steps: ['Chuẩn bị quyền quản trị Trang Facebook có chứa biểu mẫu Lead Ads.', 'Quản trị viên lưu thông tin ứng dụng Meta nếu chưa cấu hình.', 'Đăng nhập tài khoản Meta, chọn các Trang mục tiêu và bật đồng bộ chỉ đọc.'] },
  'meta-system-user-token': { name: 'Meta Ads', subtitle: 'Kết nối trực tiếp bằng System User Token chỉ đọc từ Meta Business Manager.', steps: ['Tạo Employee System User Token có quyền ads_read trong Meta Business Settings.', 'Dán mã truy cập để hệ thống tự động khám phá danh sách Tài khoản quảng cáo.', 'Chọn các Tài khoản quảng cáo cần theo dõi và bắt đầu đồng bộ.'] },
  'meta-ads-mcp': { name: 'Meta Ads', subtitle: 'Kết nối bằng System User Token chỉ đọc từ Meta Business để tự động khám phá và chọn nhiều Tài khoản quảng cáo.', steps: ['Tạo Employee System User Token có quyền ads_read trong Meta Business Settings.', 'Dán mã truy cập để hệ thống tự động tải toàn bộ Tài khoản quảng cáo được cấp quyền.', 'Chọn một hoặc nhiều Tài khoản quảng cáo và bắt đầu đồng bộ.'] },
  'tiktok-ads-mcp': { name: 'TikTok Ads', subtitle: 'Theo dõi hiệu suất chiến dịch và nhóm quảng cáo từ TikTok for Business.', steps: ['Chuẩn bị tài khoản TikTok for Business có quyền đọc Advertiser mục tiêu.', 'Nhấn Tiếp tục với TikTok để xác nhận cấp quyền chỉ đọc trong 1 chạm.', 'Chọn các tài khoản Advertiser cần theo dõi và bắt đầu đồng bộ.'] },
  'tiktok-ads-oauth': { name: 'TikTok Ads', subtitle: 'Kết nối tài khoản quảng cáo TikTok qua ứng dụng doanh nghiệp.', steps: ['Lưu thông tin ứng dụng TikTok Business (Client ID & Client Secret).', 'Đăng nhập tài khoản TikTok for Business và chọn các Advertiser cần đồng bộ.'] },
  'google-ads-oauth': { name: 'Google Ads', subtitle: 'Đồng bộ báo cáo hiệu suất tài khoản và chiến dịch Google Ads.', steps: ['Chuẩn bị tài khoản Google Ads hoặc MCC và dự án Google Cloud đã được cấp quyền API.', 'Quản trị viên lưu thông tin ứng dụng Google nếu chưa cấu hình.', 'Đăng nhập tài khoản Google Ads, chọn các tài khoản con cần theo dõi và bắt đầu đồng bộ.'] },
  'google-ads-mcp': { name: 'Google Ads', subtitle: 'Kết nối dịch vụ Google Ads nội bộ do doanh nghiệp tự triển khai.', steps: ['Chuẩn bị địa chỉ HTTPS của dịch vụ Google Ads nội bộ và mã truy cập chỉ đọc.', 'Xác thực để tự động khám phá danh sách tài khoản và chọn tài khoản cần đồng bộ.'] },
  'pancake-page-token-api': { name: 'Pancake Chat', subtitle: 'Xác thực tài khoản Pancake để tự động khám phá và chọn nhiều Trang đồng bộ vào Hộp thư đa kênh.', steps: ['Lấy User Access Token chỉ đọc từ tài khoản Pancake của bạn.', 'Dán mã truy cập để hệ thống tự động tải danh sách tất cả Trang được cấp quyền.', 'Chọn các Trang cần đồng bộ và bắt đầu thu thập hội thoại chỉ đọc.'] },
  'pancake-remote-mcp': { name: 'Pancake Chat', subtitle: 'Đồng bộ hội thoại Fanpage và khách hàng qua dịch vụ Pancake Chat chính thức.', steps: ['Lấy mã tài khoản Pancake chỉ đọc từ trang quản trị Pancake.', 'Dán mã truy cập để khám phá danh sách Trang và chọn các Trang cần đồng bộ.'] },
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
