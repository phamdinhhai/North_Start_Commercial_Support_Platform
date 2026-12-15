import { useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, Layers } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ConnectorManifest } from './ProviderCatalog';
import { EpxInlineAppConfig, requiresWorkspaceOAuthApp } from './EpxInlineAppConfig';
import type { ConnectorBlockerSummary } from './epx-recommendation';

export interface PreparationMethodOption {
  readonly connectorId: string;
  readonly label: string;
  readonly badge?: string;
  readonly needsOAuthApp: boolean;
}

const GOOGLE_ADS_CONNECTORS = new Set([
  'google-ads-oauth',
  'google-ads-service-account',
  'google-ads-mcp',
]);

export function ConnectPreparationPanel({
  platformName,
  connectorId,
  workspaceId,
  appConfigRevision,
  primaryBlocker,
  allMethods = [],
  selectedFields = [],
  onSwitchMethod,
  onAppConfigSaved,
  onOpenGuide,
}: {
  readonly platformName: string;
  readonly connectorId?: string;
  readonly workspaceId?: string;
  readonly appConfigRevision: number;
  readonly primaryBlocker?: ConnectorBlockerSummary | null;
  readonly allMethods?: readonly PreparationMethodOption[];
  readonly selectedFields?: ConnectorManifest['fields'];
  readonly onSwitchMethod?: (connectorId: string) => void;
  readonly onAppConfigSaved: () => void;
  readonly onOpenGuide: () => void;
}) {
  const [copiedWorkspace, setCopiedWorkspace] = useState(false);
  const needsOAuthApp = requiresWorkspaceOAuthApp(connectorId);
  const isGoogleAds = Boolean(connectorId && GOOGLE_ADS_CONNECTORS.has(connectorId));
  const isTikTokMcp = connectorId === 'tiktok-ads-mcp';
  const isMetaLeadAds = connectorId === 'meta-lead-ads-oauth';

  const visibleFields = selectedFields.filter((f) => !(f.name === 'baseUrl' && !f.required));

  async function copyWorkspaceId() {
    if (!workspaceId) return;
    try {
      await navigator.clipboard.writeText(workspaceId);
      setCopiedWorkspace(true);
      window.setTimeout(() => setCopiedWorkspace(false), 1800);
    } catch {
      setCopiedWorkspace(false);
    }
  }

  return (
    <div className="space-y-3 text-left text-xs" data-testid="epx-method-readiness-panel">
      {(primaryBlocker?.code || workspaceId) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50/80 px-3 py-2">
          <div className="min-w-0 space-y-0.5">
            {primaryBlocker?.code && (
              <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-700">
                <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-800">
                  {primaryBlocker.code}
                </span>
                {primaryBlocker.titleVi && <span className="font-medium text-slate-900">{primaryBlocker.titleVi}</span>}
              </p>
            )}
            {workspaceId && (
              <p className="text-[11px] text-muted-foreground">
                Mã không gian: <span className="font-mono font-medium text-foreground">{workspaceId}</span>
              </p>
            )}
          </div>
          {workspaceId && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void copyWorkspaceId()}
              data-testid="epx-copy-workspace-id"
              className="h-7 px-2 text-[11px]"
            >
              {copiedWorkspace ? <Check className="mr-1 size-3 text-emerald-600" /> : <Copy className="mr-1 size-3" />}
              {copiedWorkspace ? 'Đã sao chép' : 'Sao chép mã'}
            </Button>
          )}
        </div>
      )}

      {allMethods.length > 1 && onSwitchMethod && (
        <div className="space-y-1.5" data-testid="epx-method-switcher">
          <p className="flex items-center gap-1.5 font-semibold text-foreground">
            <Layers className="size-3.5 text-primary" aria-hidden="true" />
            So sánh &amp; chọn phương thức kết nối
          </p>
          <div className="grid gap-1.5">
            {allMethods.map((method) => {
              const active = method.connectorId === connectorId;
              return (
                <button
                  key={method.connectorId}
                  type="button"
                  onClick={() => onSwitchMethod(method.connectorId)}
                  aria-pressed={active}
                  data-testid={`epx-method-option-${method.connectorId}`}
                  className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-left transition-colors ${
                    active
                      ? 'border-primary/50 bg-primary/5 text-foreground'
                      : 'border-border/70 bg-background text-muted-foreground hover:bg-muted/35 hover:text-foreground'
                  }`}
                >
                  <span className="min-w-0 font-medium">{method.label}</span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      method.needsOAuthApp
                        ? 'bg-amber-100/80 text-amber-900'
                        : 'bg-emerald-100/80 text-emerald-900'
                    }`}
                  >
                    {method.needsOAuthApp ? 'Cần App OAuth' : 'Không cần App OAuth'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {isGoogleAds && (
        <p className="rounded-md border border-sky-200/80 bg-sky-50/70 px-3 py-2 text-[11px] leading-4 text-sky-950">
          Google Ads (từ 09/2026): không còn bắt buộc Developer Token; cấp truy cập (Test/Explorer/Basic/Standard) gắn trực tiếp với Google Cloud Project.
        </p>
      )}

      {isTikTokMcp && (
        <p className="rounded-md border border-sky-200/80 bg-sky-50/70 px-3 py-2 text-[11px] leading-4 text-sky-950">
          TikTok Ads MCP hỗ trợ 2 chế độ dịch vụ chính thức: Layered (mặc định, gọn nhẹ) và Flat (đầy đủ) — kết nối trực tiếp mà không cần đăng ký ứng dụng trước.
        </p>
      )}

      {isMetaLeadAds && (
        <p className="rounded-md border border-sky-200/80 bg-sky-50/70 px-3 py-2 text-[11px] leading-4 text-sky-950">
          Hỗ trợ cả đăng nhập OAuth và mã truy cập Trang trực tiếp (quyền leads_retrieval &amp; pages_read_engagement; Development Mode hoạt động ngay cho quản trị viên).
        </p>
      )}

      {needsOAuthApp && connectorId ? (
        <EpxInlineAppConfig
          connectorId={connectorId}
          revision={appConfigRevision}
          compact
          onSaved={onAppConfigSaved}
        />
      ) : (
        <div className="space-y-2 rounded-md border border-border/80 bg-muted/15 p-3" data-testid="epx-direct-readiness-checklist">
          <p className="flex items-center gap-1.5 font-semibold text-foreground">
            <KeyRound className="size-3.5 text-emerald-700" aria-hidden="true" />
            Không cần tạo ứng dụng OAuth cho phương thức này
          </p>
          <p className="leading-5 text-muted-foreground">
            Bạn có thể chuẩn bị sẵn các thông tin dưới đây cho {platformName} và nhập trực tiếp ngay sau khi không gian làm việc được phép kết nối chỉ đọc:
          </p>
          {visibleFields.length > 0 && (
            <ul className="list-disc space-y-1 pl-4 text-foreground/90">
              {visibleFields.map((field) => (
                <li key={field.name} className="leading-4">
                  <span className="font-medium">{field.label}</span>
                  {field.required ? ' (bắt buộc)' : ' (tùy chọn)'}
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={onOpenGuide}
            className="inline-flex items-center gap-1 pt-0.5 font-medium text-primary hover:underline"
          >
            Xem hướng dẫn lấy mã truy cập <ExternalLink className="size-3" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
