import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ArrowRight, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { DisclosureSection, StatusChip } from '@/design-system/components';
import type { SemanticTone } from '@/design-system/terminology';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorNotice, useRemote } from '@/app/shared';
import { NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import { ConnectWizard } from './ConnectWizard';
import { IntegrationAppConfigDrawer } from './IntegrationAppConfigDrawer';

export type ProviderAvailabilityStatus =
  | 'NOT_IMPLEMENTED' | 'CONFIGURATION_REQUIRED' | 'PROVIDER_APPROVAL_REQUIRED'
  | 'AVAILABLE' | 'AUTHORIZATION_REQUIRED' | 'TEMPORARILY_UNAVAILABLE' | 'RESTRICTED';

export type AuthStrategyType =
  | 'oauth2-auth-code' | 'oauth2-pkce' | 'api-key' | 'page-access-token'
  | 'system-user-token' | 'service-account' | 'developer-token-bundle'
  | 'private-app-token' | 'unofficial-session' | 'mcp-token';

export type ExecutionMechanism =
  | 'rest-api' | 'graph-api' | 'official-sdk' | 'community-sdk'
  | 'remote-mcp' | 'local-mcp' | 'browser-companion' | 'webhook';

export interface ConnectorFieldOption { readonly value: string; readonly label: string; }
export interface ConnectorFieldSchema {
  readonly name: string; readonly label: string; readonly type: 'text' | 'secret' | 'url' | 'select';
  readonly required: boolean; readonly placeholder: string; readonly helperText: string;
  readonly options?: readonly ConnectorFieldOption[];
}
export interface ProviderCapabilities {
  readonly authMethod: 'oauth2' | 'provider-api-key' | 'unofficial-session';
  readonly accountDiscovery: boolean; readonly resourceDiscovery: boolean;
  readonly initialSync: boolean; readonly incrementalSync: boolean; readonly webhooks: boolean;
  readonly historicalBackfill: boolean; readonly read: boolean; readonly write: boolean;
  readonly reauthorization: boolean; readonly disconnection: boolean; readonly credentialRefresh: boolean;
}
export type ConnectorBlockerClass =
  | 'ENGINEERING_INCOMPLETE' | 'CONFIGURATION_REQUIRED' | 'PROVIDER_APPROVAL_REQUIRED'
  | 'OWNER_AUTHORIZATION_REQUIRED' | 'LIVE_VERIFICATION_REQUIRED' | 'OPERATIONALLY_READY';

export interface ConnectorManifest {
  readonly connectorId: string; readonly providerId: string; readonly displayName: string;
  readonly version: string; readonly official: boolean;
  readonly authStrategies: readonly AuthStrategyType[];
  readonly executionMechanisms: readonly ExecutionMechanism[];
  readonly runtimeLocation: 'server' | 'local-companion';
  readonly fields: readonly ConnectorFieldSchema[];
  readonly status: ProviderAvailabilityStatus;
  readonly implemented: boolean; readonly syntheticVerified: boolean; readonly liveVerified: boolean;
  readonly capabilities: ProviderCapabilities; readonly prerequisites: readonly string[];
  readonly blockerClass?: ConnectorBlockerClass; readonly lifecycleStage?: string;
  readonly productDestination?: string; readonly connectEndpoint?: string | null;
  readonly syncExecutable?: boolean; readonly officialAdminUrl?: string;
}

export interface ProviderCatalogEntry {
  readonly id: string; readonly name: string; readonly scopeSummary: string;
  readonly status: ProviderAvailabilityStatus; readonly liveConnectable: boolean;
  readonly syntheticVerified: boolean; readonly activeConnectionCount: number;
  readonly destinationModules: readonly string[]; readonly requirementsSummary: string;
  readonly missingPrerequisites: readonly string[]; readonly nextAction: string;
  readonly connectors?: readonly ConnectorManifest[];
}

export interface IntegrationCatalogResponse {
  readonly workspaceId: string;
  readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly providers: readonly ProviderCatalogEntry[];
  readonly completeness: 'UNKNOWN';
}

export const statusLabels: Readonly<Record<ProviderAvailabilityStatus, string>> = {
  NOT_IMPLEMENTED: 'Chưa hỗ trợ',
  CONFIGURATION_REQUIRED: 'Cần cấu hình kết nối',
  PROVIDER_APPROVAL_REQUIRED: 'Cần cấp quyền & xét duyệt',
  AVAILABLE: 'Sẵn sàng kết nối',
  AUTHORIZATION_REQUIRED: 'Cần đăng nhập cấp quyền',
  TEMPORARILY_UNAVAILABLE: 'Tạm thời chưa khả dụng',
  RESTRICTED: 'Giới hạn chính sách',
};

const statusTones: Readonly<Record<ProviderAvailabilityStatus, SemanticTone>> = {
  NOT_IMPLEMENTED: 'neutral',
  CONFIGURATION_REQUIRED: 'info',
  PROVIDER_APPROVAL_REQUIRED: 'warning',
  AVAILABLE: 'success',
  AUTHORIZATION_REQUIRED: 'info',
  TEMPORARILY_UNAVAILABLE: 'warning',
  RESTRICTED: 'danger',
};

export const authStrategyLabels: Readonly<Record<AuthStrategyType, string>> = {
  'oauth2-auth-code': 'Kết nối tài khoản',
  'oauth2-pkce': 'Kết nối tài khoản bảo mật',
  'api-key': 'Kết nối bằng mã truy cập',
  'page-access-token': 'Kết nối bằng mã Trang',
  'system-user-token': 'Kết nối bằng mã System User',
  'service-account': 'Tài khoản dịch vụ doanh nghiệp',
  'developer-token-bundle': 'Mã nhà phát triển',
  'private-app-token': 'Mã ứng dụng nội bộ',
  'unofficial-session': 'Phiên cục bộ (không chính thức)',
  'mcp-token': 'Kết nối qua dịch vụ MCP',
};

export const executionMechanismLabels: Readonly<Record<ExecutionMechanism, string>> = {
  'rest-api': 'Kết nối API trực tiếp',
  'graph-api': 'Kết nối Graph API',
  'official-sdk': 'Bộ tích hợp chính thức',
  'community-sdk': 'Bộ tích hợp cộng đồng',
  'remote-mcp': 'Dịch vụ Remote MCP chính thức',
  'local-mcp': 'Dịch vụ MCP tự triển khai',
  'browser-companion': 'Tiện ích máy trạm cục bộ',
  webhook: 'Nhận sự kiện tự động',
};

const PROVIDER_OUTCOME_BULLETS: Readonly<Record<string, string>> = {
  meta: 'Tiếp nhận Lead Forms · Báo cáo quảng cáo Meta',
  pancake: 'Đồng bộ hội thoại đa kênh · Ngữ cảnh đơn hàng POS',
  'google-ads': 'Báo cáo hiệu suất chiến dịch & nhóm quảng cáo',
  tiktok: 'Báo cáo chiến dịch & nhóm quảng cáo TikTok',
  'zalo-oa': 'Đồng bộ hội thoại Official Account doanh nghiệp',
  'zalo-personal': 'Hội thoại tài khoản cá nhân (cần phê duyệt rủi ro)',
  hubspot: 'Di trú & đối soát danh bạ, công ty, cơ hội CRM ngoài',
};

const PROVIDER_DISPLAY_ORDER: Readonly<Record<string, number>> = {
  meta: 1, pancake: 2, 'google-ads': 3, tiktok: 4, 'zalo-oa': 5, 'zalo-personal': 6,
};

export interface ConnectorMethodSummary {
  readonly headline: string;
  readonly hostingLabel: string;
  readonly hostingTone: SemanticTone;
}

export function classifyConnectorMethod(connector: ConnectorManifest): ConnectorMethodSummary {
  if (connector.connectorId === 'google-ads-mcp') {
    return {
      headline: 'Kết nối qua dịch vụ MCP tự triển khai',
      hostingLabel: 'Self-hosted MCP Sidecar (tự triển khai)',
      hostingTone: 'warning',
    };
  }
  if (['tiktok-ads-mcp', 'meta-ads-mcp', 'pancake-remote-mcp', 'pancake-pos-mcp'].includes(connector.connectorId)) {
    return {
      headline: connector.connectorId === 'tiktok-ads-mcp'
        ? 'Kết nối qua dịch vụ MCP (hỗ trợ đăng nhập tự động)'
        : 'Kết nối qua dịch vụ MCP',
      hostingLabel: 'Remote MCP chính thức (nhà cung cấp vận hành)',
      hostingTone: 'info',
    };
  }
  if (connector.runtimeLocation === 'local-companion') {
    return {
      headline: 'Kết nối qua ứng dụng cục bộ trên máy trạm',
      hostingLabel: 'Local Companion (không chính thức)',
      hostingTone: 'danger',
    };
  }
  if (connector.authStrategies.some(s => s === 'oauth2-auth-code' || s === 'oauth2-pkce')) {
    return {
      headline: 'Kết nối tài khoản trực tiếp',
      hostingLabel: 'Ứng dụng OAuth do doanh nghiệp quản lý',
      hostingTone: 'neutral',
    };
  }
  return {
    headline: 'Kết nối bằng mã truy cập',
    hostingLabel: 'Mã truy cập trực tiếp (không cần tạo App)',
    hostingTone: 'success',
  };
}

export function ProviderCatalog({ onConnected }: { readonly onConnected?: () => void } = {}) {
  const { session } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const location = useLocation();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string>();
  const [wizardState, setWizardState] = useState<{
    readonly providerId: string; readonly connectorId?: string; readonly oauthGrantId?: string;
  }>();
  const [pendingOAuthReturn, setPendingOAuthReturn] = useState<{ readonly grantId: string; readonly connectorId: string } | null>(null);
  const [oauthReturnError, setOAuthReturnError] = useState('');
  const [revision, setRevision] = useState(0);
  const catalog = useRemote<IntegrationCatalogResponse>('/v1/integrations/catalog', revision);
  const verified = catalog.data?.workspaceId === session.context?.workspaceId ? catalog.data : undefined;
  const providers = verified?.providers ?? [];
  const primaryProviders = providers
    .filter(p => p.id !== 'hubspot')
    .sort((a, b) => (PROVIDER_DISPLAY_ORDER[a.id] ?? 99) - (PROVIDER_DISPLAY_ORDER[b.id] ?? 99));
  const deferredCrmProviders = providers.filter(p => p.id === 'hubspot');
  const wizardProvider = providers.find(item => item.id === wizardState?.providerId);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const oauthGrant = params.get('oauthGrant')?.trim() ?? '';
    const oauthError = params.get('oauthError')?.trim() ?? '';
    const connectorId = params.get('connectorId')?.trim() ?? '';
    if (!oauthGrant && !oauthError) return;
    navigate(location.pathname, { replace: true });
    if (oauthError) {
      setOAuthReturnError(`Cấp quyền tài khoản chưa hoàn tất (${oauthError}${connectorId ? ` · ${connectorId}` : ''}).`);
      return;
    }
    if (oauthGrant && connectorId) {
      setOAuthReturnError('');
      setPendingOAuthReturn({ grantId: oauthGrant, connectorId });
    }
  }, [location.pathname, location.search, navigate]);

  useEffect(() => {
    if (!pendingOAuthReturn || providers.length === 0) return;
    const matched = providers.find(p => (p.connectors ?? []).some(c => c.connectorId === pendingOAuthReturn.connectorId));
    if (!matched) return;
    setSelected(matched.id);
    setWizardState({ providerId: matched.id, connectorId: pendingOAuthReturn.connectorId, oauthGrantId: pendingOAuthReturn.grantId });
    setPendingOAuthReturn(null);
  }, [pendingOAuthReturn, providers]);

  function renderProviderCard(provider: ProviderCatalogEntry) {
    const isSelected = selected === provider.id;
    const connectors = provider.connectors ?? [];
    const outcomeLine = PROVIDER_OUTCOME_BULLETS[provider.id] ?? provider.scopeSummary;
    return (
      <li key={provider.id}>
        <button
          type="button"
          aria-pressed={isSelected}
          aria-controls={isSelected ? 'selected-provider-detail' : undefined}
          onClick={() => setSelected(current => (current === provider.id ? undefined : provider.id))}
          className="flex w-full items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-panel transition-colors hover:border-primary aria-pressed:border-primary aria-pressed:bg-accent/60"
        >
          <PlatformLogo platform={provider.id} size="md" framed className="mt-0.5" />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-foreground">{provider.name}</span>
              {provider.activeConnectionCount > 0 && (
                <StatusChip label={`${provider.activeConnectionCount} đang hoạt động`} tone="success" />
              )}
            </span>
            <span className="mt-1 block text-xs font-medium leading-5 text-foreground/90">{outcomeLine}</span>
            <span className="mt-2 flex flex-wrap items-center gap-2">
              <StatusChip label={statusLabels[provider.status]} tone={statusTones[provider.status]} />
              {connectors.length > 0 && (
                <span className="text-[11px] text-muted-foreground">{connectors.length} cách kết nối</span>
              )}
            </span>
          </span>
          <ArrowRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" />
        </button>
        {isSelected && (
          <section
            id="selected-provider-detail"
            aria-labelledby="selected-provider-title"
            aria-live="polite"
            className="mt-2 rounded-xl border bg-card p-4 shadow-panel"
          >
            <div className="flex flex-wrap items-center gap-2">
              <PlatformLogo platform={provider.id} size="sm" framed />
              <h3 id="selected-provider-title" className="font-semibold">{provider.name}</h3>
              <StatusChip label={statusLabels[provider.status]} tone={statusTones[provider.status]} />
            </div>
            <p className="mt-2 text-sm text-muted-foreground">{provider.requirementsSummary}</p>
            {provider.destinationModules.length > 0 && (
              <p className="mt-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Phân hệ sử dụng dữ liệu:</span>{' '}
                {provider.destinationModules.join(' · ')}
              </p>
            )}
            {connectors.length > 0 && (
              <div className="mt-3 space-y-2">
                <p className="text-xs font-medium text-foreground">Cách thức kết nối khả dụng ({connectors.length})</p>
                <ul className="space-y-2">
                  {connectors.map(connector => {
                    const method = classifyConnectorMethod(connector);
                    return (
                      <li key={connector.connectorId} className="rounded-lg border bg-muted/20 p-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                            <PlatformLogo platform={connector.connectorId} size="sm" />
                            <span>{connector.displayName}</span>
                          </span>
                          <div className="flex flex-wrap items-center gap-1">
                            <StatusChip label={method.hostingLabel} tone={method.hostingTone} dot={false} />
                            <Badge variant="outline">
                              {connector.liveVerified ? 'Đã xác minh live' : connector.syntheticVerified ? 'Kiểm chứng cách ly' : connector.implemented ? 'Đã triển khai' : 'Chưa triển khai'}
                            </Badge>
                          </div>
                        </div>
                        <p className="mt-1 text-muted-foreground">{method.headline} · {statusLabels[connector.status]}</p>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] text-muted-foreground">
                            {connector.official ? 'Chính thức' : 'Không chính thức'} · {connector.runtimeLocation === 'local-companion' ? 'Chạy trên máy trạm' : 'Chạy trên máy chủ'}
                          </span>
                          <Button type="button" size="sm" variant="outline" onClick={() => setWizardState({ providerId: provider.id, connectorId: connector.connectorId })}>
                            Chọn cách này
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {provider.missingPrerequisites.length > 0 && (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                <p className="flex items-center gap-1.5 font-semibold">
                  <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                  Điều kiện cần trước khi kết nối trực tiếp
                </p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  {provider.missingPrerequisites.map(item => <li key={item}>{item}</li>)}
                </ul>
              </div>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Bước tiếp theo:</span> {provider.nextAction}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" onClick={() => setWizardState({ providerId: provider.id, connectorId: connectors[0]?.connectorId })}>
                {provider.liveConnectable ? `Kết nối ${provider.name}` : `Mở hướng dẫn thiết lập ${provider.name}`}
              </Button>
              {provider.syntheticVerified && (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden="true" />
                  Đã kiểm chứng kỹ thuật trong môi trường cách ly
                </span>
              )}
            </div>
          </section>
        )}
      </li>
    );
  }

  return (
    <section aria-labelledby="provider-catalog-title" className="mb-7 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="provider-catalog-title" className="text-base font-semibold text-foreground">
            Nền tảng kết nối chính
          </h2>
          <p className="text-xs text-muted-foreground">Kênh hội thoại, Quảng cáo &amp; Đơn hàng — đồng bộ chỉ đọc vào Hộp thư, CRM và Báo cáo.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && verified && <IntegrationAppConfigDrawer onSaved={() => setRevision(v => v + 1)} />}
          {verified && (
            <StatusChip
              label={verified.environment === 'production' ? 'Môi trường vận hành' : verified.environment === 'pilot' ? 'Môi trường pilot' : 'Môi trường cách ly · Chưa bật kết nối live'}
              tone={verified.environment === 'production' ? 'success' : 'info'}
            />
          )}
        </div>
      </div>

      {oauthReturnError && <ErrorNotice message={oauthReturnError} />}
      {catalog.error ? (
        <ErrorNotice message={catalog.error} />
      ) : catalog.loading && !verified ? (
        <p role="status" className="text-sm text-muted-foreground">Đang tải danh mục nền tảng…</p>
      ) : (
        <>
          <ul className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="primary-provider-grid">
            {primaryProviders.map(renderProviderCard)}
          </ul>

          {deferredCrmProviders.length > 0 && (
            <DisclosureSection
              title="Tương tác & Di trú CRM ngoài (Tùy chọn)"
              summary="Hoãn ưu tiên · Không bắt buộc với CRM gốc North Start"
              testId="deferred-crm-interop-section"
            >
              <div className="mb-3 flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <Info className="mt-0.5 size-4 shrink-0 text-slate-500" aria-hidden="true" />
                <p className="leading-5">
                  <strong>North Start là hệ thống CRM gốc</strong> và vận hành đầy đủ Lead, Khách hàng 360, Pipeline mà không cần kết nối HubSpot. Chỉ mở mục này khi doanh nghiệp có nhu cầu di trú dữ liệu hoặc đồng tồn tại với HubSpot CRM.
                </p>
              </div>
              <ul className="grid items-start gap-3 sm:grid-cols-2">
                {deferredCrmProviders.map(renderProviderCard)}
              </ul>
            </DisclosureSection>
          )}

          {wizardProvider && verified && (
            <ConnectWizard
              key={`${wizardProvider.id}:${wizardState?.connectorId ?? 'default'}:${wizardState?.oauthGrantId ?? 'none'}`}
              provider={wizardProvider}
              initialConnectorId={wizardState?.connectorId}
              initialOAuthGrantId={wizardState?.oauthGrantId ?? null}
              environment={verified.environment}
              onClose={() => setWizardState(undefined)}
              onConnected={() => { setRevision(v => v + 1); onConnected?.(); }}
            />
          )}
        </>
      )}
    </section>
  );
}
