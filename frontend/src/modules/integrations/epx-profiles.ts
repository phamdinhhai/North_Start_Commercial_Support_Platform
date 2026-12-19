/**
 * Shared Provider-Profile-Driven EPX Metadata Contract (CONTROLLED-PILOT-03 §14–§27, §32–§33).
 * Pure TypeScript (zero React imports) so Integration Center, Dynamic Connection Wizard,
 * Connection Workspace, and unit tests all consume one authoritative capability & prerequisite model.
 */

export type PrerequisiteOwner =
  | 'platform_operator'
  | 'workspace_admin'
  | 'provider_account_owner'
  | 'system_managed';

export type PrerequisiteState =
  | 'satisfied'
  | 'resolvable_inline'
  | 'requires_external_provider'
  | 'requires_platform_operator'
  | 'policy_restricted'
  | 'unsupported';

export type ConnectionHealthState =
  | 'not_connected'
  | 'needs_setup'
  | 'authenticating'
  | 'needs_authorization'
  | 'authenticated'
  | 'not_synced'
  | 'local_config'
  | 'connected'
  | 'syncing'
  | 'paused'
  | 'pending_approval'
  | 'needs_reauthorization'
  | 'partial_sync'
  | 'incomplete_data'
  | 'connection_failed'
  | 'disconnected';

export interface EpxBusinessCapability {
  readonly id: string;
  readonly label: string;
  readonly summary: string;
  readonly connectorIds: readonly string[];
  readonly recommendedConnectorId: string;
  readonly destinationLabel: string;
  readonly destinationRoute: string;
}

export interface EpxPrerequisiteItem {
  readonly id: string;
  readonly title: string;
  readonly owner: PrerequisiteOwner;
  readonly state: PrerequisiteState;
  readonly reason: string;
  readonly nextAction: string;
  readonly inlineAction?: 'configure_oauth_app' | 'enter_direct_token' | 'open_mcp_setup';
}

export interface EpxErrorRecoveryGuide {
  readonly code: string;
  readonly title: string;
  readonly whatHappened: string;
  readonly dataAffected: string;
  readonly userCanResolve: boolean;
  readonly nextStep: string;
  readonly retrySafe: boolean;
}

export const PREREQUISITE_OWNER_LABELS: Readonly<Record<PrerequisiteOwner, string>> = {
  platform_operator: 'Quản trị hạ tầng',
  workspace_admin: 'Quản trị không gian làm việc',
  provider_account_owner: 'Chủ tài khoản nền tảng',
  system_managed: 'Hệ thống tự kiểm tra',
};

export const PREREQUISITE_STATE_LABELS: Readonly<Record<PrerequisiteState, string>> = {
  satisfied: 'Đã sẵn sàng',
  resolvable_inline: 'Hoàn tất ngay tại đây',
  requires_external_provider: 'Cần xác nhận trên nền tảng ngoài',
  requires_platform_operator: 'Cần Quản trị hạ tầng bật cấu hình',
  policy_restricted: 'Bị giới hạn chính sách',
  unsupported: 'Chưa hỗ trợ',
};

export const CONNECTION_HEALTH_LABELS: Readonly<Record<ConnectionHealthState, string>> = {
  not_connected: 'Chưa kết nối',
  needs_setup: 'Cần thiết lập',
  authenticating: 'Đang xác thực',
  needs_authorization: 'Cần cấp quyền',
  authenticated: 'Đã xác thực',
  not_synced: 'Đã xác thực · Chưa đồng bộ',
  local_config: 'Dữ liệu mẫu (Synthetic)',
  connected: 'Hoàn tất',
  syncing: 'Đang chạy',
  paused: 'Tạm dừng',
  pending_approval: 'Chờ phê duyệt',
  needs_reauthorization: 'Cần kết nối lại',
  partial_sync: 'Đồng bộ một phần · Có thể tiếp tục (PARTIAL)',
  incomplete_data: 'Dữ liệu chưa đầy đủ',
  connection_failed: 'Không thể kết nối',
  disconnected: 'Đã ngắt kết nối',
};

export const EPX_PROVIDER_CAPABILITIES: Readonly<Record<string, readonly EpxBusinessCapability[]>> = {
  pancake: [
    {
      id: 'pancake-conversations',
      label: 'Đồng bộ hội thoại & ngữ cảnh khách hàng',
      summary: 'Đưa hội thoại Fanpage/Zalo trên Pancake vào Hộp thư đa kênh và liên kết Khách hàng 360 (chỉ đọc).',
      connectorIds: ['pancake-page-token-api', 'pancake-remote-mcp'],
      recommendedConnectorId: 'pancake-page-token-api',
      destinationLabel: 'Hộp thư đa kênh',
      destinationRoute: '/inbox',
    },
    {
      id: 'pancake-pos',
      label: 'Nhập ngữ cảnh đơn hàng POS',
      summary: 'Hiển thị quan sát đơn hàng, thanh toán và hoàn tiền POS trong Khách hàng 360 (không tự cộng doanh thu xác thực).',
      connectorIds: ['pancake-pos-api', 'pancake-pos-mcp'],
      recommendedConnectorId: 'pancake-pos-api',
      destinationLabel: 'Khách hàng 360',
      destinationRoute: '/customers',
    },
  ],
  meta: [
    {
      id: 'meta-ads',
      label: 'Báo cáo hiệu suất quảng cáo Meta',
      summary: 'Đồng bộ chiến dịch, chi phí và chuyển đổi từ Tài khoản quảng cáo Meta vào màn hình Quảng cáo.',
      connectorIds: ['meta-ads-mcp', 'meta-system-user-token', 'meta-ads-oauth'],
      recommendedConnectorId: 'meta-ads-mcp',
      destinationLabel: 'Quảng cáo & Chiến dịch',
      destinationRoute: '/ads',
    },
    {
      id: 'meta-leads',
      label: 'Tiếp nhận biểu mẫu Lead Forms',
      summary: 'Thu thập hồ sơ từ Meta Lead Ads vào luồng xác thực khách tiềm năng và cảnh báo trùng lặp.',
      connectorIds: ['meta-lead-ads-oauth'],
      recommendedConnectorId: 'meta-lead-ads-oauth',
      destinationLabel: 'Khách tiềm năng',
      destinationRoute: '/leads',
    },
  ],
  'google-ads': [
    {
      id: 'google-ads-reporting',
      label: 'Báo cáo hiệu suất chiến dịch Google Ads',
      summary: 'Khám phá tài khoản MCC/khách hàng và nhập báo cáo chiến dịch có kiểm soát chỉ đọc.',
      connectorIds: ['google-ads-oauth', 'google-ads-service-account', 'google-ads-mcp'],
      recommendedConnectorId: 'google-ads-oauth',
      destinationLabel: 'Quảng cáo & Chiến dịch',
      destinationRoute: '/ads',
    },
  ],
  'tiktok-ads': [
    {
      id: 'tiktok-ads-reporting',
      label: 'Báo cáo chiến dịch & nhóm quảng cáo TikTok',
      summary: 'Kết nối tài khoản nhà quảng cáo TikTok for Business để tự động khám phá và theo dõi hiệu suất.',
      connectorIds: ['tiktok-ads-mcp', 'tiktok-ads-oauth'],
      recommendedConnectorId: 'tiktok-ads-mcp',
      destinationLabel: 'Quảng cáo & Chiến dịch',
      destinationRoute: '/ads',
    },
  ],
  'zalo-oa': [
    {
      id: 'zalo-oa-conversations',
      label: 'Đồng bộ hội thoại Zalo Official Account',
      summary: 'Tiếp nhận hội thoại khách hàng từ Zalo OA doanh nghiệp vào Hộp thư đa kênh.',
      connectorIds: ['zalo-oa-oauth'],
      recommendedConnectorId: 'zalo-oa-oauth',
      destinationLabel: 'Hộp thư đa kênh',
      destinationRoute: '/inbox',
    },
  ],
  'zalo-personal': [
    {
      id: 'zalo-personal-companion',
      label: 'Hội thoại tài khoản cá nhân được phê duyệt riêng',
      summary: 'Thu thập qua Local Companion cài trên máy trạm được cấp phép; không lưu mật khẩu trên máy chủ.',
      connectorIds: ['zalo-personal-companion'],
      recommendedConnectorId: 'zalo-personal-companion',
      destinationLabel: 'Hộp thư đa kênh',
      destinationRoute: '/inbox',
    },
  ],
  hubspot: [
    {
      id: 'hubspot-interoperability',
      label: 'Tương tác / Di trú CRM ngoài (Tùy chọn · Hoãn)',
      summary: 'North Start là CRM gốc; chỉ dùng khi doanh nghiệp có nhu cầu di trú hoặc đối chiếu dữ liệu từ HubSpot.',
      connectorIds: ['hubspot-private-app', 'hubspot-oauth'],
      recommendedConnectorId: 'hubspot-private-app',
      destinationLabel: 'Khách tiềm năng',
      destinationRoute: '/leads',
    },
  ],
};

export const EPX_METHOD_BUSINESS_LABELS: Readonly<Record<string, { readonly label: string; readonly badge: string; readonly summary: string }>> = {
  'pancake-page-token-api': { label: 'Pancake Page REST API — pages.fm', badge: 'Khuyến nghị · Chỉ đọc', summary: 'Kết nối trực tiếp Pancake Page REST API tại pages.fm bằng User/Page Access Token để khám phá và đồng bộ nhiều Trang cùng lúc.' },
  'pancake-remote-mcp': { label: 'Pancake Remote MCP — mcp.pancake.biz', badge: 'MCP chính thức · Không hỗ trợ DCR', summary: 'Kết nối Pancake Remote MCP tại mcp.pancake.biz (OAuth cấu hình sẵn hoặc mã truy cập chỉ đọc) để đọc hội thoại Fanpage.' },
  'pancake-pos-api': { label: 'Pancake POS REST API (API Key)', badge: 'Khuyến nghị · Chỉ đọc', summary: 'Nhập API Key cửa hàng để khám phá và đồng bộ quan sát đơn hàng Pancake POS.' },
  'pancake-pos-mcp': { label: 'Pancake POS Remote MCP — mcp-pos.pancake.biz', badge: 'MCP chính thức', summary: 'Đọc dữ liệu đơn hàng qua giao thức Pancake POS Remote MCP chính thức.' },
  'meta-ads-oauth': { label: 'Meta Ads OAuth (Ứng dụng doanh nghiệp)', badge: 'Ứng dụng OAuth doanh nghiệp', summary: 'Cấp quyền qua Meta App doanh nghiệp và chọn nhiều tài khoản quảng cáo cần đồng bộ.' },
  'meta-system-user-token': { label: 'Meta Graph API trực tiếp — System User Token', badge: 'Khuyến nghị · System User Graph trực tiếp', summary: 'Dùng System User Token từ Meta Business Manager để gọi trực tiếp Meta Graph API, tự động khám phá và đồng bộ Tài khoản quảng cáo.' },
  'meta-lead-ads-oauth': { label: 'Đăng nhập Meta (Lead Forms)', badge: 'Khuyến nghị', summary: 'Cấp quyền đọc biểu mẫu Lead Ads để đưa khách tiềm năng vào CRM.' },
  'meta-ads-mcp': { label: 'Meta Ads MCP chính thức — qua mcp.facebook.com/ads', badge: 'MCP chính thức · Chỉ đọc', summary: 'Kết nối qua Meta Ads MCP chính thức tại mcp.facebook.com/ads (không phải Graph API trực tiếp bằng System User Token).' },
  'google-ads-oauth': { label: 'Đăng nhập tài khoản Google Ads', badge: 'Khuyến nghị · Không cần Developer Token', summary: 'Cấp quyền đọc tài khoản Google Ads và khám phá danh sách tài khoản trực thuộc.' },
  'google-ads-service-account': { label: 'Kết nối tài khoản dịch vụ (Service Account)', badge: 'Không cần App OAuth', summary: 'Sử dụng Service Account GCP được cấp quyền trên Google Ads Manager.' },
  'google-ads-mcp': { label: 'Dịch vụ Google Ads tự triển khai', badge: 'Tự triển khai (Quản trị viên)', summary: 'Kết nối dịch vụ Google Ads do tổ chức tự triển khai qua HTTPS nội bộ được phê duyệt.' },
  'tiktok-ads-mcp': { label: 'TikTok Ads MCP (Official Remote MCP OAuth)', badge: 'Khuyến nghị · OAuth 1 chạm', summary: 'Kết nối qua TikTok Official Remote MCP OAuth để tự động khám phá và chọn nhiều tài khoản Advertiser.' },
  'tiktok-ads-oauth': { label: 'TikTok Business API v1.3 (OAuth App)', badge: 'Business API v1.3', summary: 'Ủy quyền qua ứng dụng TikTok Business API v1.3 của doanh nghiệp (Client ID & Client Secret) để đọc báo cáo Advertiser.' },
  'zalo-oa-oauth': { label: 'Đăng nhập Zalo Official Account', badge: 'Khuyến nghị', summary: 'Cấp quyền đọc hội thoại và sự kiện từ Zalo OA doanh nghiệp.' },
  'zalo-personal-companion': { label: 'Ghép nối ứng dụng cục bộ trên máy trạm', badge: 'Giới hạn chính sách', summary: 'Chạy trên máy trạm được phê duyệt riêng; không thu thập mật khẩu cá nhân.' },
  'hubspot-private-app': { label: 'Sử dụng Private App Token', badge: 'Tùy chọn · Hoãn', summary: 'Kết nối một chiều để đối chiếu hoặc di trú dữ liệu từ HubSpot.' },
  'hubspot-oauth': { label: 'Đăng nhập tài khoản HubSpot', badge: 'Tùy chọn · Hoãn', summary: 'Ủy quyền OAuth cho kịch bản di trú dữ liệu tùy chọn.' },
};

export const MIN_SYNC_WINDOW_DAYS = 1;
export const MAX_SYNC_WINDOW_DAYS = 365;

export type EpxHistoryMode =
  | 'preset_7d'
  | 'preset_30d'
  | 'preset_90d'
  | 'preset_365d'
  | 'custom_range'
  | 'all_available';

export const EPX_SYNC_WINDOWS = [
  { value: 7, mode: 'preset_7d' as const, shortLabel: '7 ngày', label: '7 ngày gần nhất (Nhanh · Khuyến nghị thử nghiệm)' },
  { value: 30, mode: 'preset_30d' as const, shortLabel: '30 ngày', label: '30 ngày gần nhất (Tiêu chuẩn)' },
  { value: 90, mode: 'preset_90d' as const, shortLabel: '90 ngày', label: '90 ngày gần nhất (Quý gần nhất)' },
  { value: 365, mode: 'preset_365d' as const, shortLabel: '365 ngày', label: '365 ngày gần nhất (12 tháng · Chia lô tự động)' },
] as const;

export function normalizeSyncWindowDays(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) return null;
  if (raw < MIN_SYNC_WINDOW_DAYS || raw > MAX_SYNC_WINDOW_DAYS) return null;
  return raw;
}

export function validateCustomDateRange(sinceDate: string, untilDate: string): { readonly ok: true; readonly spanDays: number } | { readonly ok: false; readonly message: string } {
  const isoRe = /^\d{4}-\d{2}-\d{2}$/;
  if (!isoRe.test(sinceDate) || !isoRe.test(untilDate)) {
    return { ok: false, message: 'Vui lòng chọn đầy đủ ngày bắt đầu và ngày kết thúc (YYYY-MM-DD).' };
  }
  const startMs = Date.parse(`${sinceDate}T00:00:00.000Z`);
  const endMs = Date.parse(`${untilDate}T00:00:00.000Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    return { ok: false, message: 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.' };
  }
  const spanDays = Math.floor((endMs - startMs) / 86_400_000) + 1;
  if (spanDays > MAX_SYNC_WINDOW_DAYS) {
    return { ok: false, message: `Khoảng ngày tùy chỉnh tối đa ${MAX_SYNC_WINDOW_DAYS} ngày mỗi lượt đồng bộ.` };
  }
  return { ok: true, spanDays };
}

export function formatSyncOutcomeSummary(stats: {
  readonly fetched?: number | null;
  readonly persisted?: number | null;
  readonly revised?: number;
  readonly duplicates?: number | null;
  readonly quarantined?: number;
  readonly failed?: number;
}): string {
  const fetched = stats.fetched == null ? 'Chưa xác định số bản ghi nhận được' : `Đã nhận ${stats.fetched} bản ghi`;
  const parts: string[] = [stats.persisted == null ? 'chưa xác định số bản ghi mới' : `${stats.persisted} bản ghi mới`];
  if ((stats.revised ?? 0) > 0) parts.push(`${stats.revised} bản ghi cập nhật`);
  if ((stats.duplicates ?? 0) > 0) parts.push(`${stats.duplicates} bản ghi đã tồn tại`);
  const needsCheck = (stats.quarantined ?? 0) + (stats.failed ?? 0);
  if (needsCheck > 0) parts.push(`${needsCheck} bản ghi cần kiểm tra`);
  return `${fetched}: ${parts.join(', ')}.`;
}

export function resolveEpxErrorRecovery(code?: string | null, fallbackMessage?: string): EpxErrorRecoveryGuide {
  const normalized = (code ?? '').trim().toUpperCase();
  if (normalized.includes('OAUTH_APP_NOT_CONFIGURED') || normalized.includes('NOT_CONFIGURED')) {
    return {
      code: normalized || 'APP_CONFIG_REQUIRED',
      title: 'Chưa cấu hình ứng dụng OAuth cho không gian làm việc',
      whatHappened: 'Phương thức đăng nhập OAuth cần Client ID & Client Secret của ứng dụng nhà cung cấp.',
      dataAffected: 'Không. Dữ liệu CRM hiện có hoàn toàn không bị ảnh hưởng.',
      userCanResolve: true,
      nextStep: 'Nhập thông tin ứng dụng ngay trong bước thiết lập hiện tại hoặc chuyển sang phương thức mã truy cập trực tiếp.',
      retrySafe: true,
    };
  }
  if (normalized.includes('PROVIDER_EXECUTION_DISABLED') || normalized.includes('DISABLED')) {
    return {
      code: normalized || 'PROVIDER_EXECUTION_DISABLED',
      title: 'Kết nối chưa được bật cho không gian này',
      whatHappened: 'Quản trị viên hệ thống cần cho phép kết nối nền tảng bên ngoài trước khi bạn tiếp tục.',
      dataAffected: 'Dữ liệu hiện có không bị ảnh hưởng.',
      userCanResolve: false,
      nextStep: 'Xem hướng dẫn thiết lập hoặc chuẩn bị sẵn thông tin ứng dụng rồi liên hệ quản trị viên hệ thống.',
      retrySafe: true,
    };
  }
  if (normalized.includes('PUBLIC_BASE_URL') || normalized.includes('REDIRECT')) {
    return {
      code: normalized || 'CALLBACK_ORIGIN_MISSING',
      title: 'Hệ thống chưa thiết lập địa chỉ gọi lại công khai',
      whatHappened: 'Quản trị viên hệ thống cần cấu hình tên miền triển khai trước khi sử dụng đăng nhập trình duyệt.',
      dataAffected: 'Dữ liệu hiện có không bị ảnh hưởng.',
      userCanResolve: false,
      nextStep: 'Liên hệ quản trị viên hệ thống hoặc chọn cách kết nối khác bằng mã truy cập.',
      retrySafe: true,
    };
  }
  if (normalized.includes('DISCOVERY_FAILED_RETRYABLE')) {
    return {
      code: normalized,
      title: 'Tài khoản đã xác thực nhưng chưa tải được danh sách nguồn dữ liệu',
      whatHappened: 'Phiên đăng nhập nền tảng đã được lưu an toàn, nhưng yêu cầu lấy danh sách tài khoản/Trang tạm thời thất bại.',
      dataAffected: 'Không. Phiên xác thực của bạn vẫn được giữ nguyên — không cần đăng nhập lại.',
      userCanResolve: true,
      nextStep: 'Nhấn "Tải lại danh sách nguồn" để thử khám phá lại ngay.',
      retrySafe: true,
    };
  }
  if (normalized.includes('TOKEN_VALIDATION_FAILED') || normalized.includes('MCP_BINDING_REVOKED')) {
    return {
      code: normalized,
      title: 'Nhà cung cấp từ chối mã truy cập hoặc quyền đọc',
      whatHappened: fallbackMessage || 'Mã truy cập không hợp lệ, đã hết hạn hoặc thiếu quyền đọc tài nguyên mục tiêu.',
      dataAffected: 'Không. Phiên đăng nhập North Start và dữ liệu CRM của bạn vẫn hoạt động bình thường.',
      userCanResolve: true,
      nextStep: 'Kiểm tra lại đúng loại token (Account Token / Page Token / System User Token) và quyền chỉ đọc rồi thử lại.',
      retrySafe: true,
    };
  }
  if (normalized.includes('RATE_LIMIT') || normalized === '429') {
    return {
      code: normalized,
      title: 'Nền tảng bên ngoài đang giới hạn tần suất gọi',
      whatHappened: 'Số lượng yêu cầu vượt hạn mức tạm thời của nhà cung cấp.',
      dataAffected: 'Không. Điểm đồng bộ trước đó đã được bảo toàn an toàn.',
      userCanResolve: true,
      nextStep: 'Chờ vài phút và nhấn Thử đồng bộ lại — hệ thống sẽ tiếp tục đúng điểm dừng trước đó.',
      retrySafe: true,
    };
  }
  return {
    code: normalized || 'CONNECTION_ERROR',
    title: 'Không thể hoàn tất bước kết nối',
    whatHappened: fallbackMessage || 'Yêu cầu xác thực hoặc đồng bộ chưa thành công.',
    dataAffected: 'Không. Dữ liệu CRM và lịch sử đã đồng bộ trước đó vẫn được giữ nguyên.',
    userCanResolve: true,
    nextStep: 'Kiểm tra lại mã truy cập, phạm vi quyền đã cấp hoặc thử lại bước này mà không cần tạo lại kết nối từ đầu.',
    retrySafe: true,
  };
}
