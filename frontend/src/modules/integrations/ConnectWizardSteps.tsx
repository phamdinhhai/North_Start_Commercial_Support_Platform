import { useState } from 'react';
import { BookOpen, CheckCircle2, ChevronDown, ChevronUp, ExternalLink, RefreshCw } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PlatformLogo } from '@/components/PlatformLogo';
import { DisclosureSection, StatusChip } from '@/design-system/components';
import {
  classifyConnectorMethod,
  statusLabels,
  type ConnectorManifest,
  type ProviderCatalogEntry,
} from './ProviderCatalog';
import {
  destinationRouteByModule,
  executionModeLabel,
  syncStateLabel,
  type DirectConnectResult,
  type IntegrationSyncResult,
} from './connect-wizard-helpers';
import {
  EPX_METHOD_BUSINESS_LABELS,
  EPX_PROVIDER_CAPABILITIES,
  EPX_SYNC_WINDOWS,
  formatSyncOutcomeSummary,
  type EpxBusinessCapability,
} from './epx-profiles';

interface ProviderSetupGuide {
  readonly accountType: string;
  readonly permissions: string;
  readonly appRegistration: string;
  readonly revocation: string;
  readonly docsUrl: string;
  readonly docsLabel: string;
}

const PROVIDER_SETUP_GUIDES: Readonly<Record<string, ProviderSetupGuide>> = {
  meta: {
    accountType: 'Meta Business Manager có quyền quản trị Tài khoản quảng cáo (Ad Account) hoặc Trang Facebook.',
    permissions: 'Chỉ đọc báo cáo quảng cáo (ads_read) hoặc tiếp nhận biểu mẫu Lead Forms (leads_retrieval, pages_read_engagement).',
    appRegistration: 'Đăng nhập tài khoản (OAuth) dùng ứng dụng Meta cấu hình ngay tại đây; System User Token không cần tạo ứng dụng OAuth.',
    revocation: 'Ngắt kết nối tại Trung tâm tích hợp và thu hồi token / ứng dụng trong Meta Business Settings.',
    docsUrl: 'https://developers.facebook.com/docs/marketing-apis/overview/authentication',
    docsLabel: 'Tài liệu Meta Marketing API',
  },
  pancake: {
    accountType: 'Quản trị viên Trang Pancake Chat hoặc chủ cửa hàng Pancake POS mục tiêu.',
    permissions: 'Chỉ đọc hội thoại, danh sách Trang hoặc đơn hàng POS. Không tự động gửi tin nhắn hay sửa đơn hàng.',
    appRegistration: 'Không cần tạo ứng dụng OAuth. Dùng Page Token, POS API Key hoặc dịch vụ Remote MCP chính thức của Pancake.',
    revocation: 'Ngắt kết nối tại Trung tâm tích hợp và xoay vòng Page Token / API Key trên quản trị Pancake.',
    docsUrl: 'https://developer.pancake.biz/',
    docsLabel: 'Tài liệu Pancake Developers',
  },
  'google-ads': {
    accountType: 'Tài khoản Google Ads (10 chữ số) hoặc MCC cùng Google Ads Developer Token.',
    permissions: 'Chỉ đọc chiến dịch và nhóm quảng cáo. Google Ads MCP là Self-hosted Sidecar do tổ chức tự triển khai.',
    appRegistration: 'Đăng nhập tài khoản dùng Google Cloud OAuth cấu hình ngay tại đây; Service Account hoặc Self-hosted Sidecar dùng mã riêng.',
    revocation: 'Ngắt kết nối tại Trung tâm tích hợp và thu hồi quyền trong Google Account Security / API Center.',
    docsUrl: 'https://developers.google.com/google-ads/api/docs/oauth/overview',
    docsLabel: 'Tài liệu Google Ads API',
  },
  tiktok: {
    accountType: 'Tài khoản TikTok for Business có quyền đọc dữ liệu Advertiser mục tiêu.',
    permissions: 'Chỉ đọc báo cáo chiến dịch, nhóm quảng cáo và hiệu suất quảng cáo.',
    appRegistration: 'TikTok Ads Remote MCP hỗ trợ đăng ký tự động không cần tạo App; Marketing API OAuth dùng TikTok Business App.',
    revocation: 'Ngắt kết nối tại Trung tâm tích hợp và ngắt quyền ứng dụng tại TikTok for Business Portal.',
    docsUrl: 'https://business-api.tiktok.com/portal/docs',
    docsLabel: 'Tài liệu TikTok Marketing API',
  },
  'zalo-oa': {
    accountType: 'Zalo Official Account đã xác thực doanh nghiệp và kích hoạt gói API hội thoại.',
    permissions: 'Chỉ đọc hồ sơ OA và danh sách hội thoại theo phạm vi phê duyệt của Zalo.',
    appRegistration: 'Đăng nhập OAuth dùng Zalo App cấu hình ngay tại đây; hỗ trợ dự phòng nhập OA Access Token trực tiếp.',
    revocation: 'Ngắt kết nối tại Trung tâm tích hợp và vô hiệu hóa quyền ứng dụng trong Zalo Developers Console.',
    docsUrl: 'https://developers.zalo.me/docs/official-account',
    docsLabel: 'Tài liệu Zalo Official Account',
  },
  'zalo-personal': {
    accountType: 'Tài khoản Zalo cá nhân đã được chủ sở hữu phê duyệt ngoại lệ rủi ro bằng văn bản.',
    permissions: 'Chỉ đọc hội thoại cục bộ qua Local Companion trên máy trạm được cấp phép; không lưu mật khẩu trên máy chủ.',
    appRegistration: 'Không có API/OAuth chính thức từ Zalo. Yêu cầu cài đặt Local Companion và khóa ghép nối tối thiểu 16 ký tự.',
    revocation: 'Ngắt kết nối tại Trung tâm tích hợp, dừng Local Companion và đăng xuất phiên trên thiết bị.',
    docsUrl: 'https://oa.zalo.me/manage/',
    docsLabel: 'Khuyến nghị chuyển sang Zalo OA chính thức',
  },
  hubspot: {
    accountType: 'Cổng HubSpot (Portal ID) có quyền đọc Danh bạ, Công ty và Cơ hội — chỉ dùng khi di trú/đối chiếu CRM ngoài.',
    permissions: 'Chỉ đọc hồ sơ CRM phục vụ đối soát hoặc di trú; không ghi đè dữ liệu sang HubSpot.',
    appRegistration: 'Không cần tạo ứng dụng OAuth nếu dùng HubSpot Private App Token.',
    revocation: 'Ngắt kết nối tại Trung tâm tích hợp và vô hiệu hóa Private App hoặc OAuth App trong HubSpot Settings.',
    docsUrl: 'https://developers.hubspot.com/docs/api/private-apps',
    docsLabel: 'Tài liệu HubSpot Private Apps',
  },
};

export function resolveProviderCapabilities(providerId: string): readonly EpxBusinessCapability[] {
  if (EPX_PROVIDER_CAPABILITIES[providerId]) return EPX_PROVIDER_CAPABILITIES[providerId];
  if (providerId === 'tiktok') return EPX_PROVIDER_CAPABILITIES['tiktok-ads'] ?? [];
  return [];
}

export function EpxCapabilityAndMethodSelector({
  provider,
  capabilities,
  selectedCapability,
  compatibleConnectors,
  selectedConnector,
  onSelectCapability,
  onSelectConnector,
}: {
  readonly provider: ProviderCatalogEntry;
  readonly capabilities: readonly EpxBusinessCapability[];
  readonly selectedCapability: EpxBusinessCapability | undefined;
  readonly compatibleConnectors: readonly ConnectorManifest[];
  readonly selectedConnector: ConnectorManifest | undefined;
  readonly onSelectCapability: (capability: EpxBusinessCapability) => void;
  readonly onSelectConnector: (connector: ConnectorManifest) => void;
}) {
  const [showAlternatives, setShowAlternatives] = useState(false);
  const guide = PROVIDER_SETUP_GUIDES[provider.id];
  const recommendedId = selectedCapability?.recommendedConnectorId ?? compatibleConnectors[0]?.connectorId;
  const recommended = compatibleConnectors.find((c) => c.connectorId === recommendedId) ?? compatibleConnectors[0];
  const alternatives = compatibleConnectors.filter((c) => c.connectorId !== recommended?.connectorId);
  const selectedIsAlternative = Boolean(selectedConnector && recommended && selectedConnector.connectorId !== recommended.connectorId);
  const visibleConnectors = showAlternatives || selectedIsAlternative ? compatibleConnectors : recommended ? [recommended] : compatibleConnectors;

  return (
    <div className="space-y-3.5 text-xs">
      {capabilities.length > 0 && (
        <div className="space-y-2" data-testid="epx-capability-selector">
          <p className="font-semibold text-foreground">
            1. Bạn muốn kết nối {provider.name} để làm gì?
          </p>
          <div className={`grid gap-2 ${capabilities.length > 1 ? 'sm:grid-cols-2' : ''}`} role="radiogroup" aria-label="Mục tiêu nghiệp vụ">
            {capabilities.map((cap) => {
              const active = cap.id === selectedCapability?.id;
              return (
                <button
                  key={cap.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onSelectCapability(cap)}
                  className={`rounded-lg border p-3 text-left transition ${
                    active ? 'border-primary bg-accent/60' : 'bg-background hover:border-primary/60'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-semibold text-foreground">{cap.label}</span>
                    <Badge variant={active ? 'secondary' : 'outline'}>Đích: {cap.destinationLabel}</Badge>
                  </div>
                  <p className="mt-1 leading-5 text-muted-foreground">{cap.summary}</p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {compatibleConnectors.length > 0 && (
        <div className="space-y-2" data-testid="epx-method-selector">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-foreground">
              2. Phương thức kết nối {compatibleConnectors.length > 1 ? `(${compatibleConnectors.length} tùy chọn)` : ''}
            </p>
            {alternatives.length > 0 && !selectedIsAlternative && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => setShowAlternatives((open) => !open)}
              >
                {showAlternatives ? (
                  <>Ẩn phương thức thay thế <ChevronUp className="ml-1 size-3.5" /></>
                ) : (
                  <>Xem {alternatives.length} phương thức thay thế <ChevronDown className="ml-1 size-3.5" /></>
                )}
              </Button>
            )}
          </div>
          <div className={`grid gap-2 ${visibleConnectors.length > 1 ? 'sm:grid-cols-2' : ''}`} role="radiogroup" aria-label="Phương thức kết nối">
            {visibleConnectors.map((connector) => {
              const active = connector.connectorId === selectedConnector?.connectorId;
              const businessMeta = EPX_METHOD_BUSINESS_LABELS[connector.connectorId];
              const hosting = classifyConnectorMethod(connector);
              const isRec = connector.connectorId === recommended?.connectorId;
              return (
                <button
                  key={connector.connectorId}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onSelectConnector(connector)}
                  className={`rounded-lg border p-3 text-left transition ${
                    active ? 'border-primary bg-accent/60' : 'bg-background hover:border-primary/60'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                      <PlatformLogo platform={connector.connectorId} size="sm" />
                      <span>{businessMeta?.label ?? connector.displayName}</span>
                    </span>
                    <StatusChip
                      label={businessMeta?.badge ?? (isRec ? 'Khuyến nghị' : hosting.hostingLabel)}
                      tone={connector.connectorId === 'google-ads-mcp' ? 'warning' : isRec ? 'success' : hosting.hostingTone}
                      dot={false}
                    />
                  </div>
                  <p className="mt-1 leading-5 text-muted-foreground">{businessMeta?.summary ?? hosting.headline}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {hosting.hostingLabel} · {statusLabels[connector.status]}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {guide && (
        <DisclosureSection title={`Hướng dẫn nhanh cho ${provider.name}`} summary={guide.docsLabel}>
          <dl className="grid gap-2 text-muted-foreground sm:grid-cols-2">
            <div><dt className="font-medium text-foreground">Tài khoản cần có</dt><dd className="mt-0.5 leading-5">{guide.accountType}</dd></div>
            <div><dt className="font-medium text-foreground">Phạm vi chỉ đọc</dt><dd className="mt-0.5 leading-5">{guide.permissions}</dd></div>
            <div><dt className="font-medium text-foreground">Ứng dụng OAuth</dt><dd className="mt-0.5 leading-5">{guide.appRegistration}</dd></div>
            <div><dt className="font-medium text-foreground">Thu hồi quyền</dt><dd className="mt-0.5 leading-5">{guide.revocation}</dd></div>
          </dl>
          <a
            href={selectedConnector?.officialAdminUrl || guide.docsUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="mt-2 inline-flex items-center gap-1 font-medium text-primary hover:underline"
          >
            <BookOpen className="size-3" aria-hidden="true" />
            {guide.docsLabel} <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        </DisclosureSection>
      )}
    </div>
  );
}

export function ConnectWizardSyncStep({
  createdConnectionId,
  validatedConnection,
  resourceLabel,
  validatedResourceId,
  syncWindowDays,
  onSyncWindowChange,
  pending,
  hasError,
  onTriggerSync,
}: {
  readonly createdConnectionId: string | null;
  readonly validatedConnection: DirectConnectResult | null;
  readonly resourceLabel: string;
  readonly validatedResourceId: string;
  readonly syncWindowDays: number;
  readonly onSyncWindowChange: (days: number) => void;
  readonly pending: boolean;
  readonly hasError: boolean;
  readonly onTriggerSync: () => void;
}) {
  return (
    <div className="mt-4 space-y-3 text-sm">
      <p className="flex items-center gap-2 font-medium text-emerald-700">
        <CheckCircle2 className="size-4" aria-hidden="true" />
        Đã tạo kết nối thành công {createdConnectionId ? `(#${createdConnectionId.slice(0, 8)})` : ''}.
      </p>
      {validatedConnection && (
        <p className="text-xs text-muted-foreground">
          Đã xác thực quyền chỉ đọc cho {resourceLabel} <strong>{validatedResourceId}</strong> (phiên bản bí mật v{validatedConnection.credentialVersion} · chế độ {executionModeLabel[validatedConnection.executionMode]}).
        </p>
      )}
      <div className="max-w-md space-y-1">
        <label htmlFor="wizard-sync-window" className="block text-xs font-medium text-foreground">
          Khung thời gian đồng bộ ban đầu (có giới hạn)
        </label>
        <select
          id="wizard-sync-window"
          value={syncWindowDays}
          disabled={pending}
          onChange={(e) => onSyncWindowChange(Number(e.target.value))}
          className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {EPX_SYNC_WINDOWS.map((win) => (
            <option key={win.value} value={win.value}>{win.label}</option>
          ))}
        </select>
      </div>
      <p className="text-xs text-muted-foreground">
        Kết nối chưa được coi là đã đồng bộ cho đến khi máy chủ chạy lượt đồng bộ đầu tiên và ghi nhận dữ liệu từ nguồn.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={pending} onClick={onTriggerSync}>
          <RefreshCw className="mr-1 size-4" />
          {pending ? 'Đang đồng bộ từ nguồn…' : hasError ? 'Thử khởi tạo đồng bộ lại' : 'Khởi tạo đồng bộ'}
        </Button>
      </div>
    </div>
  );
}

export function ConnectWizardDoneStep({
  provider,
  selectedCapability,
  syncResult,
  onClose,
}: {
  readonly provider: ProviderCatalogEntry;
  readonly selectedCapability?: EpxBusinessCapability;
  readonly syncResult: IntegrationSyncResult | null;
  readonly onClose: () => void;
}) {
  const outcomeSummary = syncResult
    ? formatSyncOutcomeSummary({
        fetched: syncResult.recordsAcquired ?? 0,
        persisted: syncResult.recordsAcquired ?? 0,
      })
    : null;

  const destinationLinks = new Map<string, string>();
  if (selectedCapability) {
    destinationLinks.set(selectedCapability.destinationRoute, `Mở ${selectedCapability.destinationLabel}`);
  }
  for (const mod of provider.destinationModules) {
    const route = destinationRouteByModule[mod];
    if (route && !destinationLinks.has(route)) {
      destinationLinks.set(route, `Mở ${mod}`);
    }
  }

  return (
    <div className="mt-4 space-y-3 text-sm" data-testid="epx-wizard-done-step">
      <p className="flex items-center gap-2 font-medium text-emerald-700">
        <CheckCircle2 className="size-4" aria-hidden="true" />
        Kết nối {provider.name} đã hoàn tất và sẵn sàng sử dụng.
      </p>
      {outcomeSummary && (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs font-medium text-emerald-950" data-testid="epx-sync-outcome-summary">
          {outcomeSummary}
        </p>
      )}
      {syncResult && (
        <dl className="grid gap-2 rounded-lg border bg-muted/30 p-3 text-xs sm:grid-cols-2">
          <div><dt className="text-muted-foreground">Trạng thái tác vụ</dt><dd className="font-semibold text-foreground">{syncStateLabel[syncResult.state]}</dd></div>
          <div><dt className="text-muted-foreground">Chế độ thực thi</dt><dd className="font-semibold text-foreground">{executionModeLabel[syncResult.executionMode]}</dd></div>
          <div><dt className="text-muted-foreground">Bản ghi đã ghi nhận</dt><dd className="font-semibold text-foreground">{syncResult.recordsAcquired === null ? 'Chưa xác định' : syncResult.recordsAcquired} · Độ đầy đủ: Chưa xác định ({syncResult.completeness})</dd></div>
          <div><dt className="text-muted-foreground">Mã tác vụ</dt><dd className="break-all font-mono text-[11px] text-foreground">{syncResult.syncJobId}</dd></div>
          <div className="sm:col-span-2"><dt className="text-muted-foreground">Bước tiếp theo</dt><dd className="text-foreground">{syncResult.nextAction}</dd></div>
        </dl>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        {Array.from(destinationLinks.entries()).map(([route, label]) => (
          <Link key={route} to={route} className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90">
            {label} <ExternalLink className="size-3.5" aria-hidden="true" />
          </Link>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={onClose}>Hoàn tất &amp; Đóng</Button>
      </div>
    </div>
  );
}
