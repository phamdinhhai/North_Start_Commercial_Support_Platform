import { ArrowRightLeft, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { StatusChip } from '@/design-system/components';
import type { SemanticTone } from '@/design-system/terminology';
import { Button } from '@/components/ui/button';
import {
  EPX_METHOD_BUSINESS_LABELS,
  PREREQUISITE_OWNER_LABELS,
  PREREQUISITE_STATE_LABELS,
  type EpxPrerequisiteItem,
  type PrerequisiteState,
} from './epx-profiles';
import type { ConnectorManifest } from './ProviderCatalog';
import type { WorkspaceAppConfigSummary } from './EpxInlineAppConfig';

const STATE_TONES: Readonly<Record<PrerequisiteState, SemanticTone>> = {
  satisfied: 'success',
  resolvable_inline: 'info',
  requires_external_provider: 'warning',
  requires_platform_operator: 'warning',
  policy_restricted: 'danger',
  unsupported: 'neutral',
};

export interface BuildPrerequisitesInput {
  readonly connector: ConnectorManifest;
  readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly providerExecutionDisabled: boolean;
  readonly isAdmin: boolean;
  readonly isOAuthMethod: boolean;
  readonly isMcpMethod: boolean;
  readonly supportsDcr: boolean;
  readonly oauthAppConfig: WorkspaceAppConfigSummary | null;
}

export function buildConnectorPrerequisites({
  connector,
  environment,
  providerExecutionDisabled,
  isAdmin,
  isOAuthMethod,
  isMcpMethod,
  supportsDcr,
  oauthAppConfig,
}: BuildPrerequisitesInput): readonly EpxPrerequisiteItem[] {
  const items: EpxPrerequisiteItem[] = [];
  const isGoogleAdsMcp = connector.connectorId === 'google-ads-mcp';
  const isLocalCompanion = connector.runtimeLocation === 'local-companion';
  const needsWorkspaceOAuthApp = isOAuthMethod || connector.connectorId === 'meta-ads-mcp';
  const missingCallbackOrigin = Boolean(
    needsWorkspaceOAuthApp && oauthAppConfig && !oauthAppConfig.redirectBaseUrl && Object.keys(oauthAppConfig.callbackUrls).length === 0,
  );

  // 1. Platform Operator
  if (providerExecutionDisabled) {
    items.push({
      id: 'platform-execution-mode',
      title: 'Chế độ thực thi kết nối nền tảng (PROVIDER_EXECUTION_MODE)',
      owner: 'platform_operator',
      state: 'requires_platform_operator',
      reason: 'Môi trường hiện tại đang khóa gọi ra nền tảng bên ngoài theo chính sách an toàn.',
      nextAction: 'Bạn vẫn có thể kiểm tra trường cần thiết và lưu sẵn ứng dụng OAuth; liên hệ Quản trị hạ tầng để bật chế độ kết nối khi sẵn sàng.',
    });
  } else if (missingCallbackOrigin) {
    items.push({
      id: 'platform-public-base-url',
      title: 'Địa chỉ triển khai công khai (PUBLIC_BASE_URL)',
      owner: 'platform_operator',
      state: 'requires_platform_operator',
      reason: 'Máy chủ chưa xác định được origin tin cậy để cấp URL gọi lại OAuth.',
      nextAction: 'Yêu cầu Quản trị hạ tầng cấu hình PUBLIC_BASE_URL hoặc chuyển sang mã truy cập trực tiếp / MCP.',
    });
  } else {
    items.push({
      id: 'platform-runtime-ready',
      title: 'Hạ tầng kết nối & ranh giới chỉ đọc',
      owner: 'platform_operator',
      state: 'satisfied',
      reason: environment === 'isolated-synthetic'
        ? 'Môi trường cách ly sẵn sàng kiểm chứng luồng kết nối an toàn.'
        : 'Ranh giới mã hóa AES-256-GCM và chính sách chỉ đọc trên máy chủ đã sẵn sàng.',
      nextAction: 'Không cần thao tác thêm từ Quản trị hạ tầng.',
    });
  }

  // 2. Workspace Admin
  if (!isAdmin) {
    items.push({
      id: 'workspace-admin-role',
      title: 'Quyền Quản trị không gian làm việc',
      owner: 'workspace_admin',
      state: 'policy_restricted',
      reason: 'Chỉ Quản trị viên (Admin) mới được phép tạo kết nối và lưu thông tin xác thực.',
      nextAction: 'Yêu cầu Quản trị viên của không gian làm việc thực hiện bước thiết lập này.',
    });
  } else if (needsWorkspaceOAuthApp) {
    items.push({
      id: 'workspace-oauth-app',
      title: 'Ứng dụng OAuth của không gian làm việc',
      owner: 'workspace_admin',
      state: oauthAppConfig?.configured ? 'satisfied' : 'resolvable_inline',
      reason: oauthAppConfig?.configured
        ? `Đang tái sử dụng ứng dụng đã cấu hình (${oauthAppConfig.clientIdPreview ?? 'Client ID đã lưu'}).`
        : 'Cần Client ID & Client Secret của ứng dụng nhà cung cấp để mở đăng nhập một chạm.',
      nextAction: oauthAppConfig?.configured
        ? 'Tiếp tục nhấn Đăng nhập tài khoản ngay bên dưới.'
        : 'Điền Client ID & Client Secret ngay trong khung thiết lập bên dưới mà không cần rời trình hướng dẫn.',
      inlineAction: oauthAppConfig?.configured ? undefined : 'configure_oauth_app',
    });
  } else if (supportsDcr) {
    items.push({
      id: 'workspace-mcp-dcr',
      title: 'Đăng ký tự động dịch vụ Remote MCP (Auto-DCR)',
      owner: 'workspace_admin',
      state: 'satisfied',
      reason: 'TikTok Ads Remote MCP hỗ trợ đăng ký ứng dụng tự động hoặc Bearer Token chỉ đọc.',
      nextAction: 'Nhấn Kết nối tài khoản ngay bên dưới hoặc nhập Bearer Token chỉ đọc.',
      inlineAction: 'open_mcp_setup',
    });
  } else {
    items.push({
      id: 'workspace-direct-credential',
      title: isGoogleAdsMcp ? 'URL & mã truy cập Self-hosted MCP Sidecar' : 'Mã truy cập chỉ đọc của nhà cung cấp',
      owner: 'workspace_admin',
      state: 'resolvable_inline',
      reason: isGoogleAdsMcp
        ? 'Google Ads MCP chạy dưới dạng Sidecar tự triển khai (Self-hosted), không phải dịch vụ do Google lưu trữ.'
        : 'Không cần tạo ứng dụng OAuth; nhập trực tiếp mã truy cập chỉ đọc và tài nguyên mục tiêu.',
      nextAction: 'Nhập thông tin ngay trong biểu mẫu bên dưới để xác thực chỉ đọc.',
      inlineAction: isMcpMethod ? 'open_mcp_setup' : 'enter_direct_token',
    });
  }

  // 3. Provider Account Owner
  items.push({
    id: 'provider-account-owner',
    title: 'Quyền trên tài khoản nền tảng mục tiêu',
    owner: 'provider_account_owner',
    state: isLocalCompanion ? 'policy_restricted' : 'requires_external_provider',
    reason: isLocalCompanion
      ? 'Tài khoản Zalo cá nhân không có API chính thức; cần phê duyệt ngoại lệ rủi ro và chạy Local Companion trên máy trạm riêng.'
      : isOAuthMethod || supportsDcr
        ? 'Cần tài khoản có quyền đọc Tài khoản quảng cáo / Trang / OA để xác nhận cấp quyền chỉ đọc trên trình duyệt.'
        : 'Cần tài khoản quản trị Trang / Cửa hàng / Tài khoản quảng cáo trên nền tảng để tạo mã truy cập chỉ đọc.',
    nextAction: isLocalCompanion
      ? 'Cài đặt Local Companion trên máy trạm được phê duyệt; không lưu mật khẩu trên máy chủ North Start.'
      : 'Chuẩn bị tài khoản quản trị hoặc mã truy cập tương ứng khi thực hiện bước xác thực bên dưới.',
  });

  // 4. System Managed
  items.push({
    id: 'system-managed-checks',
    title: 'Kiểm tra giao thức & danh sách công cụ chỉ đọc',
    owner: 'system_managed',
    state: connector.implemented ? 'satisfied' : 'unsupported',
    reason: !connector.implemented
      ? 'Phương thức này chưa sẵn sàng thực thi trong bản phát hành hiện tại.'
      : isMcpMethod
        ? 'Hệ thống tự khóa danh sách công cụ chỉ đọc (allowlist) và kiểm tra địa chỉ dịch vụ MCP trước khi lưu.'
        : 'Hệ thống tự xác minh quyền chỉ đọc, mã hóa bí mật và ngăn ghi đè dữ liệu ngược về nền tảng.',
    nextAction: connector.implemented
      ? 'Hệ thống sẽ tự động kiểm tra ngay khi bạn xác nhận kết nối.'
      : 'Chọn một phương thức thay thế đã hỗ trợ bên dưới.',
  });

  return items;
}

export function EpxPrerequisiteChecklist({
  items,
  alternativeConnectors,
  onSelectConnector,
}: {
  readonly items: readonly EpxPrerequisiteItem[];
  readonly alternativeConnectors: readonly ConnectorManifest[];
  readonly onSelectConnector: (connector: ConnectorManifest) => void;
}) {
  const hasBlockers = items.some((i) => i.state === 'requires_platform_operator' || i.state === 'policy_restricted' || i.state === 'unsupported');

  return (
    <div
      data-testid="epx-prerequisite-checklist"
      className="space-y-2.5 rounded-lg border bg-muted/15 p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-semibold text-foreground">
          {hasBlockers ? (
            <ShieldAlert className="size-3.5 text-amber-600" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden="true" />
          )}
          <span>Điều kiện chuẩn bị theo vai trò phụ trách</span>
        </p>
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <Info className="size-3" aria-hidden="true" />
          Minh bạch 4 nhóm trách nhiệm · Không tự động gửi tin / sửa dữ liệu
        </span>
      </div>

      <ul className="grid gap-2 sm:grid-cols-2">
        {items.map((item) => (
          <li key={item.id} className="min-w-0 rounded-md border bg-background p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="font-semibold text-foreground">{PREREQUISITE_OWNER_LABELS[item.owner]}</span>
              <StatusChip label={PREREQUISITE_STATE_LABELS[item.state]} tone={STATE_TONES[item.state]} />
            </div>
            <p className="mt-1 font-medium text-foreground/90">{item.title}</p>
            <p className="mt-0.5 leading-5 text-muted-foreground">{item.reason}</p>
            <p className="mt-1 text-[11px] text-foreground/85">
              <span className="font-medium">Tiếp theo:</span> {item.nextAction}
            </p>
          </li>
        ))}
      </ul>

      {alternativeConnectors.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <ArrowRightLeft className="size-3" aria-hidden="true" />
            Đổi nhanh sang phương thức khác cho cùng mục tiêu:
          </span>
          {alternativeConnectors.map((alt) => (
            <Button
              key={alt.connectorId}
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onSelectConnector(alt)}
            >
              {EPX_METHOD_BUSINESS_LABELS[alt.connectorId]?.label ?? alt.displayName}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
