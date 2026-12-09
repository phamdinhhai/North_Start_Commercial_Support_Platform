import { ArrowRight, BookOpen, CheckCircle2, ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PlatformLogo } from '@/components/PlatformLogo';
import { DisclosureSection, StatusChip } from '@/design-system/components';
import {
  authStrategyLabels,
  classifyConnectorMethod,
  executionMechanismLabels,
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
    permissions: 'Chỉ đọc báo cáo quảng cáo (ads_read) hoặc tiếp nhận biểu mẫu Lead Forms (leads_retrieval, pages_read_engagement). Không yêu cầu quyền gửi tin nhắn.',
    appRegistration: 'Kết nối tài khoản (OAuth) cần cấu hình ứng dụng Meta của doanh nghiệp; System User Token không cần tạo ứng dụng OAuth mới.',
    revocation: 'Thu hồi trực tiếp kết nối tại Trung tâm tích hợp và thu hồi token / ứng dụng trong Meta Business Settings.',
    docsUrl: 'https://developers.facebook.com/docs/marketing-apis/overview/authentication',
    docsLabel: 'Tài liệu Meta Marketing API',
  },
  pancake: {
    accountType: 'Quản trị viên Trang Pancake Chat hoặc chủ cửa hàng Pancake POS mục tiêu.',
    permissions: 'Chỉ đọc hội thoại, danh sách Trang hoặc đơn hàng & sản phẩm POS. North Start không tự động gửi tin nhắn hay sửa đơn hàng.',
    appRegistration: 'Không cần tạo ứng dụng OAuth. Dùng mã truy cập Trang (Page Token), POS API Key hoặc dịch vụ Remote MCP chính thức của Pancake.',
    revocation: 'Thu hồi kết nối tại Trung tâm tích hợp và xoay vòng / vô hiệu hóa Page Token hoặc API Key trên trang quản trị Pancake.',
    docsUrl: 'https://developer.pancake.biz/',
    docsLabel: 'Tài liệu Pancake Developers',
  },
  'google-ads': {
    accountType: 'Tài khoản Google Ads (10 chữ số) hoặc tài khoản quản lý MCC cùng Google Ads Developer Token.',
    permissions: 'Chỉ đọc chiến dịch và nhóm quảng cáo. Lưu ý: Google Ads MCP chạy theo mô hình Self-hosted Sidecar do doanh nghiệp tự triển khai, không phải dịch vụ Remote MCP do Google lưu trữ.',
    appRegistration: 'Kết nối tài khoản cần cấu hình ứng dụng Google Cloud OAuth + Developer Token; Service Account hoặc Self-hosted Sidecar dùng thông tin xác thực riêng.',
    revocation: 'Thu hồi kết nối tại Trung tâm tích hợp và thu hồi quyền trong Google Account Security hoặc API Center.',
    docsUrl: 'https://developers.google.com/google-ads/api/docs/oauth/overview',
    docsLabel: 'Tài liệu Google Ads API',
  },
  tiktok: {
    accountType: 'Tài khoản TikTok for Business có quyền đọc dữ liệu Advertiser mục tiêu.',
    permissions: 'Chỉ đọc báo cáo chiến dịch, nhóm quảng cáo và hiệu suất quảng cáo.',
    appRegistration: 'TikTok Ads Remote MCP hỗ trợ đăng nhập tự động không cần tạo ứng dụng thủ công; kết nối Marketing API truyền thống cần đăng ký TikTok Business App.',
    revocation: 'Thu hồi kết nối tại Trung tâm tích hợp và ngắt quyền ứng dụng tại TikTok for Business Portal.',
    docsUrl: 'https://business-api.tiktok.com/portal/docs',
    docsLabel: 'Tài liệu TikTok Marketing API',
  },
  'zalo-oa': {
    accountType: 'Zalo Official Account đã xác thực doanh nghiệp và kích hoạt gói hỗ trợ API hội thoại.',
    permissions: 'Chỉ đọc hồ sơ OA và danh sách hội thoại theo phạm vi phê duyệt của Zalo.',
    appRegistration: 'Kết nối tài khoản cần Zalo App đã cấu hình URL gọi lại HTTPS; hỗ trợ dự phòng nhập OA Access Token trực tiếp.',
    revocation: 'Thu hồi kết nối tại Trung tâm tích hợp và vô hiệu hóa quyền ứng dụng trong Zalo Developers Console.',
    docsUrl: 'https://developers.zalo.me/docs/official-account',
    docsLabel: 'Tài liệu Zalo Official Account',
  },
  'zalo-personal': {
    accountType: 'Tài khoản Zalo cá nhân thử nghiệm đã được chủ sở hữu phê duyệt ngoại lệ rủi ro bằng văn bản.',
    permissions: 'Chỉ đọc hội thoại cục bộ qua Local Companion trên máy trạm được cấp phép; không lưu mật khẩu trên máy chủ North Start.',
    appRegistration: 'Không có API/OAuth chính thức từ Zalo. Yêu cầu cài đặt Local Companion và khóa ghép nối tối thiểu 16 ký tự.',
    revocation: 'Thu hồi kết nối tại Trung tâm tích hợp, dừng Local Companion và đăng xuất phiên trên thiết bị.',
    docsUrl: 'https://oa.zalo.me/manage/',
    docsLabel: 'Khuyến nghị chuyển sang Zalo OA chính thức',
  },
  hubspot: {
    accountType: 'Cổng HubSpot (Portal ID) có quyền đọc Danh bạ, Công ty và Cơ hội (Deals) — chỉ cần khi di trú/đồng tồn tại CRM ngoài.',
    permissions: 'Chỉ đọc hồ sơ CRM phục vụ đối soát hoặc di trú; không ghi đè dữ liệu sang HubSpot.',
    appRegistration: 'Không cần tạo ứng dụng OAuth nếu dùng HubSpot Private App Token.',
    revocation: 'Thu hồi kết nối tại Trung tâm tích hợp và vô hiệu hóa Private App hoặc OAuth App trong HubSpot Settings.',
    docsUrl: 'https://developers.hubspot.com/docs/api/private-apps',
    docsLabel: 'Tài liệu HubSpot Private Apps',
  },
};

export function ConnectWizardPrerequisitesStep({
  provider,
  connectors,
  selectedConnector,
  activePrerequisites,
  isAdmin,
  connectorLiveReady,
  connectorLiveConfigurable,
  canCreateSyntheticConnection,
  onSelectConnector,
  onContinue,
}: {
  readonly provider: ProviderCatalogEntry;
  readonly connectors: readonly ConnectorManifest[];
  readonly selectedConnector: ConnectorManifest | undefined;
  readonly activePrerequisites: readonly string[];
  readonly isAdmin: boolean;
  readonly connectorLiveReady: boolean;
  readonly connectorLiveConfigurable: boolean;
  readonly canCreateSyntheticConnection: boolean;
  readonly onSelectConnector: (connector: ConnectorManifest) => void;
  readonly onContinue: () => void;
}) {
  const guide = PROVIDER_SETUP_GUIDES[provider.id];
  const selectedMethod = selectedConnector ? classifyConnectorMethod(selectedConnector) : null;

  return (
    <div className="mt-4 space-y-4 text-sm">
      {connectors.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-foreground">
            {connectors.length > 1 ? 'Chọn cách kết nối phù hợp' : 'Cách kết nối khả dụng'}
          </p>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Cách kết nối">
            {connectors.map(connector => {
              const active = connector.connectorId === selectedConnector?.connectorId;
              const method = classifyConnectorMethod(connector);
              return (
                <button
                  key={connector.connectorId}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onSelectConnector(connector)}
                  className={`rounded-lg border p-3 text-left text-xs transition ${
                    active ? 'border-primary bg-accent/60' : 'bg-background hover:border-primary/60'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                      <PlatformLogo platform={connector.connectorId} size="sm" />
                      <span>{connector.displayName}</span>
                    </span>
                    <Badge variant={connector.official ? 'secondary' : 'outline'}>
                      {connector.official ? 'Chính thức' : 'Không chính thức'}
                    </Badge>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <StatusChip label={method.hostingLabel} tone={method.hostingTone} dot={false} />
                  </div>
                  <p className="mt-1.5 text-muted-foreground">{method.headline}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {statusLabels[connector.status]} ·{' '}
                    {connector.liveVerified
                      ? 'Đã xác minh live'
                      : connector.syntheticVerified
                        ? 'Đã kiểm chứng cách ly'
                        : connector.implemented
                          ? 'Đã triển khai'
                          : 'Chưa triển khai'}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {selectedConnector?.connectorId === 'google-ads-mcp' && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950" data-testid="google-ads-mcp-selfhosted-notice">
          <p className="font-semibold">Lưu ý triển khai · Self-hosted MCP Sidecar (tự triển khai)</p>
          <p className="mt-1 leading-5">
            Google Ads MCP không phải dịch vụ Remote MCP do Google lưu trữ. Doanh nghiệp cần tự vận hành dịch vụ MCP Sidecar nội bộ qua HTTPS và cung cấp URL cùng mã truy cập chỉ đọc ở bước tiếp theo.
          </p>
        </div>
      )}

      {guide && (
        <div className="rounded-lg border bg-muted/20 p-3.5 text-xs" data-testid="provider-setup-guide">
          <p className="flex items-center gap-1.5 font-semibold text-foreground">
            <BookOpen className="size-3.5 text-primary" aria-hidden="true" />
            Hướng dẫn chuẩn bị cho {provider.name}
          </p>
          <dl className="mt-2 grid gap-2 text-muted-foreground sm:grid-cols-2">
            <div><dt className="font-medium text-foreground">Tài khoản cần có</dt><dd className="mt-0.5 leading-5">{guide.accountType}</dd></div>
            <div><dt className="font-medium text-foreground">Phạm vi quyền (chỉ đọc)</dt><dd className="mt-0.5 leading-5">{guide.permissions}</dd></div>
            <div><dt className="font-medium text-foreground">Yêu cầu tạo ứng dụng</dt><dd className="mt-0.5 leading-5">{guide.appRegistration}</dd></div>
            <div><dt className="font-medium text-foreground">Thu hồi quyền</dt><dd className="mt-0.5 leading-5">{guide.revocation}</dd></div>
          </dl>
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
            <a
              href={selectedConnector?.officialAdminUrl || guide.docsUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              {guide.docsLabel} <ExternalLink className="size-3" aria-hidden="true" />
            </a>
            {selectedConnector && selectedMethod && (
              <span className="text-[11px] text-muted-foreground">Phương thức đang chọn: {selectedMethod.headline}</span>
            )}
          </div>
        </div>
      )}

      {selectedConnector && (
        <DisclosureSection title="Chi tiết kỹ thuật giao thức" summary={selectedConnector.connectorId}>
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Chiến lược xác thực:</span>{' '}
            {selectedConnector.authStrategies.map(s => authStrategyLabels[s]).join(' + ')}
            {' · '}
            <span className="font-medium text-foreground">Cơ chế:</span>{' '}
            {selectedConnector.executionMechanisms.map(m => executionMechanismLabels[m]).join(' · ')}
            {' · '}
            <span className="font-medium text-foreground">Vị trí chạy:</span>{' '}
            {selectedConnector.runtimeLocation === 'local-companion' ? 'Máy trạm cục bộ (Local Companion)' : 'Máy chủ North Start'}
          </p>
        </DisclosureSection>
      )}

      {activePrerequisites.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
          <p className="flex items-center gap-1.5 font-semibold">
            <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
            {selectedConnector && !selectedConnector.implemented
              ? 'Phương thức này chưa sẵn sàng thực thi trong môi trường hiện tại'
              : 'Điều kiện cần trước khi kích hoạt kết nối thực tế'}
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {activePrerequisites.map(item => <li key={item}>{item}</li>)}
          </ul>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Bước tiếp theo khuyến nghị:</span> {provider.nextAction}
      </p>

      <div className="flex flex-wrap items-center gap-2 pt-2">
        {connectorLiveReady ? (
          <Button type="button" size="sm" onClick={onContinue}>
            Tiếp tục kết nối trực tiếp <ArrowRight className="ml-1 size-4" />
          </Button>
        ) : connectorLiveConfigurable ? (
          <Button type="button" size="sm" onClick={onContinue}>
            Tiếp tục thiết lập xác thực <ArrowRight className="ml-1 size-4" />
          </Button>
        ) : canCreateSyntheticConnection ? (
          <Button type="button" size="sm" onClick={onContinue}>
            Tiếp tục thiết lập thử nghiệm (môi trường cách ly) <ArrowRight className="ml-1 size-4" />
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">
            {!isAdmin
              ? 'Cần quyền Quản trị viên (Admin) của không gian làm việc để thiết lập kết nối.'
              : selectedConnector && !selectedConnector.implemented
                ? 'Phương thức đã chọn chưa sẵn sàng thực thi. Hãy chọn phương thức khác ở trên hoặc liên hệ quản trị hạ tầng.'
                : 'Cần cấu hình ứng dụng OAuth hoặc bật chế độ kết nối phù hợp trước khi tiếp tục.'}
          </p>
        )}
      </div>
    </div>
  );
}

export function ConnectWizardSyncStep({
  createdConnectionId,
  validatedConnection,
  resourceLabel,
  validatedResourceId,
  pending,
  hasError,
  onTriggerSync,
}: {
  readonly createdConnectionId: string | null;
  readonly validatedConnection: DirectConnectResult | null;
  readonly resourceLabel: string;
  readonly validatedResourceId: string;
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
  syncResult,
  onClose,
}: {
  readonly provider: ProviderCatalogEntry;
  readonly syncResult: IntegrationSyncResult | null;
  readonly onClose: () => void;
}) {
  return (
    <div className="mt-4 space-y-3 text-sm">
      <p className="flex items-center gap-2 font-medium text-emerald-700">
        <CheckCircle2 className="size-4" aria-hidden="true" />
        Kết nối đã sẵn sàng trong Trung tâm tích hợp.
      </p>
      {syncResult && (
        <dl className="grid gap-2 rounded-lg border bg-muted/30 p-3 text-xs sm:grid-cols-2">
          <div><dt className="text-muted-foreground">Trạng thái tác vụ</dt><dd className="font-semibold text-foreground">{syncStateLabel[syncResult.state]}</dd></div>
          <div><dt className="text-muted-foreground">Chế độ thực thi</dt><dd className="font-semibold text-foreground">{executionModeLabel[syncResult.executionMode]}</dd></div>
          <div><dt className="text-muted-foreground">Bản ghi đã ghi nhận</dt><dd className="font-semibold text-foreground">{syncResult.recordsAcquired === null ? 'Chưa xác định' : syncResult.recordsAcquired} · Độ đầy đủ: Chưa xác định ({syncResult.completeness})</dd></div>
          <div><dt className="text-muted-foreground">Mã tác vụ</dt><dd className="font-mono text-[11px] text-foreground">{syncResult.syncJobId}</dd></div>
          <div className="sm:col-span-2"><dt className="text-muted-foreground">Bước tiếp theo</dt><dd className="text-foreground">{syncResult.nextAction}</dd></div>
        </dl>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        {provider.destinationModules.map(mod => {
          const route = destinationRouteByModule[mod];
          if (!route) return null;
          return (
            <Link key={mod} to={route} className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent">
              Mở {mod} <ExternalLink className="size-3.5" aria-hidden="true" />
            </Link>
          );
        })}
        <Button type="button" variant="outline" size="sm" onClick={onClose}>Hoàn tất</Button>
      </div>
    </div>
  );
}
