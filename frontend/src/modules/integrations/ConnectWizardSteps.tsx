import { useState } from 'react';
import { BookOpen, Check, CheckCircle2, ChevronDown, ExternalLink, HelpCircle, Lock, RefreshCw } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { PlatformLogo } from '@/components/PlatformLogo';
import type { ProviderCatalogEntry } from './ProviderCatalog';
import {
  destinationRouteByModule,
  syncStateLabel,
  type DirectConnectResult,
  type IntegrationSyncResult,
} from './connect-wizard-helpers';
import {
  EPX_PROVIDER_CAPABILITIES,
  EPX_SYNC_WINDOWS,
  formatSyncOutcomeSummary,
  type EpxBusinessCapability,
} from './epx-profiles';
import { EpxInlineAppConfig, resolveOAuthAppFamily } from './EpxInlineAppConfig';

export const PLATFORM_COPY: Readonly<Record<string, { readonly name: string; readonly subtitle: string; readonly steps: readonly string[] }>> = {
  'meta-ads-oauth': {
    name: 'Meta Ads',
    subtitle: 'Đồng bộ chiến dịch, chi phí và chuyển đổi từ Tài khoản quảng cáo Meta.',
    steps: [
      'Chuẩn bị tài khoản Meta Business Manager có quyền đọc Tài khoản quảng cáo.',
      'Quản trị viên lưu thông tin ứng dụng Meta (App ID & App Secret) nếu chưa cấu hình.',
      'Đăng nhập tài khoản Meta, chọn Tài khoản quảng cáo và bắt đầu đồng bộ chỉ đọc.',
    ],
  },
  'meta-lead-ads-oauth': {
    name: 'Meta Lead Forms',
    subtitle: 'Tiếp nhận hồ sơ khách tiềm năng từ biểu mẫu Facebook & Instagram.',
    steps: [
      'Chuẩn bị quyền quản trị Trang Facebook có chứa biểu mẫu Lead Ads.',
      'Quản trị viên lưu thông tin ứng dụng Meta nếu chưa cấu hình.',
      'Đăng nhập tài khoản Meta, chọn Trang mục tiêu và bật đồng bộ chỉ đọc.',
    ],
  },
  'meta-system-user-token': {
    name: 'Meta Ads',
    subtitle: 'Kết nối trực tiếp bằng System User Token chỉ đọc từ Meta Business Manager.',
    steps: [
      'Tạo System User Token có quyền ads_read trong Meta Business Settings.',
      'Nhập mã Tài khoản quảng cáo (act_...) và mã truy cập.',
      'Kiểm tra kết nối và chạy lượt đồng bộ đầu tiên.',
    ],
  },
  'meta-ads-mcp': {
    name: 'Meta Ads',
    subtitle: 'Kết nối Meta Ads MCP chính thức bằng System User Token chỉ đọc — không cần tạo Meta App.',
    steps: [
      'Tạo Employee System User Token có quyền ads_read trong Meta Business Settings.',
      'Dán mã truy cập, tải danh sách Tài khoản quảng cáo và chọn tài khoản mục tiêu.',
      'Xác nhận kết nối và bắt đầu đồng bộ dữ liệu chiến dịch.',
    ],
  },
  'tiktok-ads-mcp': {
    name: 'TikTok Ads',
    subtitle: 'Theo dõi hiệu suất chiến dịch và nhóm quảng cáo từ TikTok for Business.',
    steps: [
      'Chuẩn bị tài khoản TikTok for Business có quyền đọc Advertiser mục tiêu.',
      'Nhấn Tiếp tục với TikTok để xác nhận cấp quyền chỉ đọc trong 1 chạm.',
      'Chọn tài khoản Advertiser cần theo dõi và bắt đầu đồng bộ.',
    ],
  },
  'tiktok-ads-oauth': {
    name: 'TikTok Ads',
    subtitle: 'Kết nối tài khoản quảng cáo TikTok qua ứng dụng doanh nghiệp.',
    steps: [
      'Lưu thông tin ứng dụng TikTok Business (Client ID & Client Secret).',
      'Đăng nhập tài khoản TikTok for Business và chọn Advertiser.',
      'Bắt đầu đồng bộ dữ liệu chiến dịch chỉ đọc.',
    ],
  },
  'google-ads-oauth': {
    name: 'Google Ads',
    subtitle: 'Đồng bộ báo cáo hiệu suất tài khoản và chiến dịch Google Ads.',
    steps: [
      'Chuẩn bị tài khoản Google Ads hoặc MCC và dự án Google Cloud đã được cấp quyền API.',
      'Quản trị viên lưu thông tin ứng dụng Google nếu chưa cấu hình.',
      'Đăng nhập tài khoản Google Ads, chọn tài khoản và bắt đầu đồng bộ.',
    ],
  },
  'google-ads-mcp': {
    name: 'Google Ads',
    subtitle: 'Kết nối dịch vụ Google Ads MCP do doanh nghiệp tự triển khai.',
    steps: [
      'Chuẩn bị địa chỉ HTTPS của dịch vụ Google Ads MCP tự triển khai.',
      'Nhập mã truy cập chỉ đọc và Customer ID (10 chữ số).',
      'Kiểm tra kết nối và bắt đầu đồng bộ dữ liệu.',
    ],
  },
  'pancake-page-token-api': {
    name: 'Pancake Chat',
    subtitle: 'Đồng bộ hội thoại Fanpage và khách hàng vào Hộp thư đa kênh.',
    steps: [
      'Mở trang quản trị Pancake để lấy Page Access Token (hoặc Account Token chỉ đọc).',
      'Dán mã truy cập, chọn Trang cần đồng bộ (hoặc nhập Page ID).',
      'Nhấn Kiểm tra kết nối để xác minh và bắt đầu đồng bộ hội thoại.',
    ],
  },
  'pancake-remote-mcp': {
    name: 'Pancake Chat',
    subtitle: 'Đồng bộ hội thoại Fanpage thông qua dịch vụ Pancake Remote MCP (mcp.pancake.biz/mcp).',
    steps: [
      'Lấy mã truy cập Trang chỉ đọc từ quản trị Pancake.',
      'Dán mã truy cập, chọn Trang cần đồng bộ và kích hoạt kết nối.',
    ],
  },
  'pancake-pos-api': {
    name: 'Pancake POS',
    subtitle: 'Nhập ngữ cảnh đơn hàng và thanh toán cửa hàng vào Khách hàng 360.',
    steps: [
      'Lấy API Key cửa hàng và Shop ID trong trang quản trị Pancake POS.',
      'Nhập thông tin vào biểu mẫu và nhấn Kiểm tra kết nối.',
      'Bắt đầu đồng bộ ngữ cảnh đơn hàng chỉ đọc.',
    ],
  },
  'zalo-oa-oauth': {
    name: 'Zalo OA',
    subtitle: 'Đồng bộ hội thoại khách hàng từ Zalo Official Account doanh nghiệp.',
    steps: [
      'Chuẩn bị Zalo OA đã xác thực doanh nghiệp và kích hoạt API hội thoại.',
      'Lưu thông tin ứng dụng Zalo, đăng nhập và chọn OA cần đồng bộ.',
    ],
  },
  'zalo-personal-companion': {
    name: 'Zalo cá nhân',
    subtitle: 'Thu thập hội thoại cục bộ qua máy trạm được phê duyệt riêng.',
    steps: [
      'Đảm bảo đã có phê duyệt ngoại lệ chính sách cho tài khoản cá nhân.',
      'Cài đặt ứng dụng cục bộ trên máy trạm được cấp phép; không lưu mật khẩu trên máy chủ.',
    ],
  },
  'hubspot-private-app': {
    name: 'HubSpot CRM',
    subtitle: 'Di trú hoặc đối chiếu dữ liệu từ HubSpot CRM (tùy chọn).',
    steps: [
      'Tạo Private App chỉ đọc trong cài đặt HubSpot.',
      'Nhập Portal ID và Private App Token để đối chiếu dữ liệu.',
    ],
  },
};

export function resolvePlatformCopy(connectorId: string | undefined, provider: ProviderCatalogEntry) {
  if (connectorId && PLATFORM_COPY[connectorId]) return PLATFORM_COPY[connectorId];
  return {
    name: provider.name,
    subtitle: provider.scopeSummary || `Kết nối dữ liệu chỉ đọc từ ${provider.name}.`,
    steps: [
      `Chuẩn bị tài khoản có quyền đọc dữ liệu trên ${provider.name}.`,
      'Hoàn tất xác thực và chọn nguồn dữ liệu cần đồng bộ.',
      'Kiểm tra kết nối và bắt đầu đồng bộ chỉ đọc.',
    ],
  };
}

export function resolveProviderCapabilities(providerId: string): readonly EpxBusinessCapability[] {
  if (EPX_PROVIDER_CAPABILITIES[providerId]) return EPX_PROVIDER_CAPABILITIES[providerId];
  if (providerId === 'tiktok') return EPX_PROVIDER_CAPABILITIES['tiktok-ads'] ?? [];
  return [];
}

const WIZARD_STAGES = [
  { stage: 1, title: '1. Kết nối', subtitle: 'Đăng nhập hoặc nhập mã truy cập' },
  { stage: 2, title: '2. Chọn dữ liệu', subtitle: 'Tài khoản, Trang hoặc nguồn dữ liệu' },
  { stage: 3, title: '3. Hoàn tất', subtitle: 'Kiểm tra và bắt đầu đồng bộ' },
] as const;

export function WizardStepper({ activeStage }: { readonly activeStage: 1 | 2 | 3 }) {
  return (
    <ol
      aria-label="Tiến trình thiết lập kết nối"
      data-testid="epx-wizard-stepper"
      className="grid gap-3 sm:grid-cols-3"
    >
      {WIZARD_STAGES.map((item) => {
        const done = activeStage > item.stage;
        const current = activeStage === item.stage;
        return (
          <li
            key={item.stage}
            aria-current={current ? 'step' : undefined}
            className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors ${
              current
                ? 'border-primary/40 bg-primary/5'
                : done
                  ? 'border-emerald-200/80 bg-emerald-50/40'
                  : 'border-border/60 bg-background'
            }`}
          >
            <span
              className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                done
                  ? 'bg-emerald-600 text-white'
                  : current
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground'
              }`}
            >
              {done ? <Check className="size-3" aria-hidden="true" /> : item.stage}
            </span>
            <div className="min-w-0">
              <p className={`text-xs font-semibold ${current || done ? 'text-foreground' : 'text-muted-foreground'}`}>
                {item.title}
              </p>
              <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{item.subtitle}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function CalmUnavailableView({
  platformName, logoKey, connectorId, setupSteps, isAdmin, appConfigRevision,
  eligibleAlternatives = [], onSwitchMethod, onRecheckEligibility, rechecking = false,
  onAppConfigSaved, onOpenGuide, onClose,
}: {
  readonly platformName: string; readonly logoKey: string; readonly connectorId?: string;
  readonly setupSteps: readonly string[]; readonly isAdmin: boolean; readonly appConfigRevision: number;
  readonly eligibleAlternatives?: readonly { readonly connectorId: string; readonly label: string }[];
  readonly onSwitchMethod?: (connectorId: string) => void;
  readonly onRecheckEligibility?: () => void;
  readonly rechecking?: boolean;
  readonly onAppConfigSaved: () => void; readonly onOpenGuide: () => void; readonly onClose: () => void;
}) {
  const [showSteps, setShowSteps] = useState(false);
  const supportsOAuthApp = Boolean(resolveOAuthAppFamily(connectorId));

  return (
    <div data-testid="epx-calm-unavailable-card" className="mx-auto max-w-lg space-y-4 py-4 text-center">
      <div className="flex flex-col items-center gap-2.5">
        <PlatformLogo platform={logoKey} size="lg" framed />
        <h4 className="text-lg font-semibold text-foreground">Kết nối {platformName}</h4>
      </div>

      <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/90 px-5 py-4 text-sm">
        <p className="font-semibold text-slate-900">Kết nối chưa được bật cho không gian này</p>
        <p className="text-xs leading-5 text-slate-600">
          Quản trị viên hệ thống cần cho phép kết nối {platformName} trước khi bạn tiếp tục.
        </p>
        <p className="text-xs text-slate-500">Dữ liệu hiện có không bị ảnh hưởng.</p>
      </div>

      {eligibleAlternatives.length > 0 && onSwitchMethod && (
        <div data-testid="epx-eligible-alternative-box" className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950">
          <p className="font-semibold">Phương thức khác cho {platformName} đang sẵn sàng</p>
          <div className="flex flex-wrap justify-center gap-2">
            {eligibleAlternatives.map((alt) => (
              <Button key={alt.connectorId} type="button" size="sm" onClick={() => onSwitchMethod(alt.connectorId)} data-testid={`epx-switch-eligible-${alt.connectorId}`}>
                Chuyển sang {alt.label}
              </Button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2">
        {onRecheckEligibility && (
          <Button type="button" variant="outline" size="sm" disabled={rechecking} onClick={onRecheckEligibility} data-testid="epx-recheck-eligibility-btn">
            <RefreshCw className={`mr-1.5 size-3.5 ${rechecking ? 'animate-spin' : ''}`} aria-hidden="true" />
            {rechecking ? 'Đang kiểm tra…' : 'Kiểm tra lại trạng thái'}
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" onClick={() => setShowSteps((v) => !v)}>
          <BookOpen className="mr-1.5 size-3.5" aria-hidden="true" />
          Xem hướng dẫn thiết lập
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>Đóng</Button>
      </div>

      {showSteps && (
        <div className="space-y-2 rounded-lg border bg-background p-4 text-left text-xs">
          <p className="font-semibold text-foreground">Các bước chuẩn bị cho {platformName}</p>
          <ol className="list-decimal space-y-1.5 pl-4 text-muted-foreground">
            {setupSteps.map((step) => (
              <li key={step} className="leading-5">{step}</li>
            ))}
          </ol>
          <button
            type="button"
            onClick={onOpenGuide}
            className="inline-flex items-center gap-1 pt-1 font-medium text-primary hover:underline"
          >
            Mở tài liệu hướng dẫn đầy đủ <ExternalLink className="size-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {isAdmin && (
        <details
          data-testid="admin-prepare-config-disclosure"
          className="group rounded-lg border border-border/80 bg-background text-left text-xs"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 font-medium text-muted-foreground select-none hover:text-foreground">
            <span>Chuẩn bị cấu hình trước (Quản trị viên)</span>
            <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="border-t border-border/70 p-3.5">
            {supportsOAuthApp && connectorId ? (
              <EpxInlineAppConfig
                connectorId={connectorId}
                revision={appConfigRevision}
                compact
                onSaved={onAppConfigSaved}
              />
            ) : (
              <div className="space-y-2 text-muted-foreground">
                <p className="leading-5">
                  {platformName} sử dụng mã truy cập trực tiếp nên không cần đăng ký ứng dụng OAuth. Bạn chỉ cần chuẩn bị mã truy cập chỉ đọc trước khi quản trị viên hệ thống bật kết nối.
                </p>
                <button
                  type="button"
                  onClick={onOpenGuide}
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                >
                  Xem hướng dẫn lấy mã truy cập <ExternalLink className="size-3" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </details>
      )}
    </div>
  );
}

export function ConnectWizardSyncStep({
  platformName, logoKey, createdConnectionId, validatedConnection, resourceLabel, validatedResourceId,
  syncWindowDays, onSyncWindowChange, pending, hasError, onTriggerSync,
}: {
  readonly platformName: string; readonly logoKey: string; readonly createdConnectionId: string | null;
  readonly validatedConnection: DirectConnectResult | null; readonly resourceLabel: string;
  readonly validatedResourceId: string; readonly syncWindowDays: number;
  readonly onSyncWindowChange: (days: number) => void; readonly pending: boolean;
  readonly hasError: boolean; readonly onTriggerSync: () => void;
}) {
  return (
    <div className="mx-auto max-w-md space-y-4 py-4 text-sm" data-testid="epx-wizard-sync-step">
      <div className="flex flex-col items-center gap-2 text-center">
        <PlatformLogo platform={logoKey} size="lg" framed />
        <h4 className="text-base font-semibold text-foreground">Chọn phạm vi đồng bộ cho {platformName}</h4>
        <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="size-4" aria-hidden="true" />
          Đã xác thực quyền chỉ đọc
          {validatedResourceId ? ` · ${resourceLabel} ${validatedResourceId}` : createdConnectionId ? ` (#${createdConnectionId.slice(0, 8)})` : ''}
        </p>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="wizard-sync-window" className="block text-xs font-medium text-foreground">
          Khoảng dữ liệu đồng bộ ban đầu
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
        {validatedConnection && (
          <p className="text-[11px] text-muted-foreground">
            Dữ liệu chỉ hiển thị sau khi lượt đồng bộ đầu tiên hoàn tất.
          </p>
        )}
      </div>

      <Button type="button" className="w-full" disabled={pending} onClick={onTriggerSync}>
        <RefreshCw className={`mr-1.5 size-4 ${pending ? 'animate-spin' : ''}`} aria-hidden="true" />
        {pending ? 'Đang bắt đầu đồng bộ…' : hasError ? 'Thử đồng bộ lại' : 'Bắt đầu đồng bộ'}
      </Button>
    </div>
  );
}

export function ConnectWizardDoneStep({
  platformName, logoKey, provider, selectedCapability, syncResult, onClose,
}: {
  readonly platformName: string; readonly logoKey: string; readonly provider: ProviderCatalogEntry;
  readonly selectedCapability?: EpxBusinessCapability; readonly syncResult: IntegrationSyncResult | null;
  readonly onClose: () => void;
}) {
  const outcomeSummary = syncResult
    ? formatSyncOutcomeSummary({
        fetched: syncResult.counts?.recordsAcquired ?? syncResult.recordsAcquired,
        persisted: syncResult.counts?.newlyAdmitted,
        duplicates: syncResult.counts?.duplicates,
        failed: syncResult.counts?.failedRecords,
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
    <div className="mx-auto max-w-md space-y-4 py-4 text-center text-sm" data-testid="epx-wizard-done-step">
      <div className="flex flex-col items-center gap-2">
        <PlatformLogo platform={logoKey} size="lg" framed />
        <p className="flex items-center gap-1.5 text-base font-semibold text-emerald-700">
          <CheckCircle2 className="size-5" aria-hidden="true" />
          Đã kết nối {platformName}
        </p>
      </div>

      {outcomeSummary && (
        <p className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${syncResult?.state === 'COMPLETED' ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950' : 'bg-muted/20'}`} data-testid="epx-sync-outcome-summary">
          {outcomeSummary}
        </p>
      )}

      {syncResult && (
        <div className="rounded-lg border bg-muted/20 px-3.5 py-2.5 text-left text-xs text-muted-foreground">
          <p><strong className="text-foreground">Trạng thái:</strong> {syncStateLabel[syncResult.state]}</p>
          <p className="mt-1"><strong className="text-foreground">Tiếp theo:</strong> {syncResult.nextAction}</p>
        </div>
      )}

      <div className="flex flex-wrap justify-center gap-2 pt-1">
        {Array.from(destinationLinks.entries()).map(([route, label]) => (
          <Link key={route} to={route} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90">
            {label} <ExternalLink className="size-3.5" aria-hidden="true" />
          </Link>
        ))}
        <Button type="button" variant="outline" size="sm" className="h-9" onClick={onClose}>
          Hoàn tất &amp; Đóng
        </Button>
      </div>
    </div>
  );
}

export function WizardFooter({ onOpenHelp }: { readonly onOpenHelp: () => void }) {
  return (
    <div className="mt-6 flex items-center justify-between border-t border-border/70 pt-3 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <Lock className="size-3.5 text-emerald-600" aria-hidden="true" />
        ✓ Đồng bộ chỉ đọc
      </span>
      <button
        type="button"
        onClick={onOpenHelp}
        className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
      >
        <HelpCircle className="size-3.5" aria-hidden="true" />
        Trợ giúp
      </button>
    </div>
  );
}
