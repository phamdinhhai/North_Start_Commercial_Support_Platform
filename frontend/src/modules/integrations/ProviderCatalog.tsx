import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ArrowRight, Info } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { DisclosureSection, StatusChip } from '@/design-system/components';
import type { SemanticTone } from '@/design-system/terminology';
import { ErrorNotice, useRemote } from '@/app/shared';
import { NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import { ConnectWizard } from './ConnectWizard';
import { IntegrationAppConfigDrawer } from './IntegrationAppConfigDrawer';
import { resolveProviderCapabilities } from './ConnectWizardSteps';
import { resolveEpxErrorRecovery } from './epx-profiles';
import { EpxErrorRecoveryCard } from './EpxInlineAppConfig';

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
  CONFIGURATION_REQUIRED: 'Cần thiết lập tại trình hướng dẫn',
  PROVIDER_APPROVAL_REQUIRED: 'Cần cấp quyền trên nền tảng',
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
  meta: 'Báo cáo hiệu suất quảng cáo Meta · Tiếp nhận Lead Forms',
  pancake: 'Đồng bộ hội thoại đa kênh · Ngữ cảnh đơn hàng POS',
  'google-ads': 'Báo cáo hiệu suất chiến dịch & nhóm quảng cáo',
  tiktok: 'Báo cáo chiến dịch & nhóm quảng cáo TikTok',
  'zalo-oa': 'Đồng bộ hội thoại Official Account doanh nghiệp',
  'zalo-personal': 'Hội thoại tài khoản cá nhân (cần phê duyệt rủi ro)',
  hubspot: 'Di trú & đối chiếu danh bạ, công ty, cơ hội CRM ngoài',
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
      hostingLabel: 'Self-hosted MCP Sidecar',
      hostingTone: 'warning',
    };
  }
  if (['tiktok-ads-mcp', 'meta-ads-mcp', 'pancake-remote-mcp', 'pancake-pos-mcp'].includes(connector.connectorId)) {
    return {
      headline: connector.connectorId === 'tiktok-ads-mcp'
        ? 'Kết nối qua dịch vụ MCP (hỗ trợ đăng ký tự động)'
        : 'Kết nối qua dịch vụ MCP',
      hostingLabel: 'Remote MCP chính thức',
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
      headline: 'Đăng nhập tài khoản trực tiếp',
      hostingLabel: 'Ứng dụng OAuth của không gian làm việc',
      hostingTone: 'neutral',
    };
  }
  return {
    headline: 'Kết nối bằng mã truy cập',
    hostingLabel: 'Mã truy cập trực tiếp (không cần tạo App)',
    hostingTone: 'success',
  };
}

function normalizeProviderLookup(raw?: string): string | undefined {
  if (!raw) return undefined;
  if (raw === 'meta-ads' || raw === 'meta-page' || raw === 'meta-lead-ads') return 'meta';
  if (raw === 'tiktok-ads') return 'tiktok';
  return raw;
}

export function ProviderCatalog({
  initialProviderId,
  onInitialProviderHandled,
  onConnected,
}: {
  readonly initialProviderId?: string;
  readonly onInitialProviderHandled?: () => void;
  readonly onConnected?: () => void;
} = {}) {
  const { session } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const location = useLocation();
  const navigate = useNavigate();
  const [wizardState, setWizardState] = useState<{
    readonly providerId: string; readonly connectorId?: string; readonly oauthGrantId?: string;
  }>();
  const [pendingOAuthReturn, setPendingOAuthReturn] = useState<{ readonly grantId: string; readonly connectorId: string } | null>(null);
  const [oauthReturnError, setOAuthReturnError] = useState<{ readonly code?: string; readonly detail: string } | null>(null);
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
    const normalized = normalizeProviderLookup(initialProviderId);
    if (!normalized || providers.length === 0) return;
    const matched = providers.find(p => p.id === normalized);
    if (!matched) return;
    setWizardState({ providerId: matched.id });
    onInitialProviderHandled?.();
  }, [initialProviderId, providers, onInitialProviderHandled]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const oauthGrant = params.get('oauthGrant')?.trim() ?? '';
    const oauthError = params.get('oauthError')?.trim() ?? '';
    const connectorId = params.get('connectorId')?.trim() ?? '';
    if (!oauthGrant && !oauthError) return;
    navigate(location.pathname, { replace: true });
    if (oauthError) {
      setOAuthReturnError({
        code: oauthError,
        detail: `Cấp quyền tài khoản chưa hoàn tất (${oauthError}${connectorId ? ` · ${connectorId}` : ''}).`,
      });
      return;
    }
    if (oauthGrant && connectorId) {
      setOAuthReturnError(null);
      setPendingOAuthReturn({ grantId: oauthGrant, connectorId });
    }
  }, [location.pathname, location.search, navigate]);

  useEffect(() => {
    if (!pendingOAuthReturn || providers.length === 0) return;
    const matched = providers.find(p => (p.connectors ?? []).some(c => c.connectorId === pendingOAuthReturn.connectorId));
    if (!matched) return;
    setWizardState({ providerId: matched.id, connectorId: pendingOAuthReturn.connectorId, oauthGrantId: pendingOAuthReturn.grantId });
    setPendingOAuthReturn(null);
  }, [pendingOAuthReturn, providers]);

  function openGuidedFlow(provider: ProviderCatalogEntry) {
    setWizardState((curr) => (curr?.providerId === provider.id && !curr.oauthGrantId ? undefined : { providerId: provider.id }));
  }

  function renderProviderCard(provider: ProviderCatalogEntry) {
    const isActive = wizardState?.providerId === provider.id;
    const connectors = provider.connectors ?? [];
    const caps = resolveProviderCapabilities(provider.id);
    const outcomeLine = PROVIDER_OUTCOME_BULLETS[provider.id] ?? provider.scopeSummary;
    return (
      <li key={provider.id} className="min-w-0">
        <button
          type="button"
          aria-pressed={isActive}
          onClick={() => openGuidedFlow(provider)}
          data-testid={`provider-card-${provider.id}`}
          className={`flex h-full w-full items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-panel transition-colors hover:border-primary ${
            isActive ? 'border-primary bg-accent/60 ring-1 ring-primary/30' : ''
          }`}
        >
          <PlatformLogo platform={provider.id} size="md" framed className="mt-0.5 shrink-0" />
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
              <span className="text-[11px] text-muted-foreground">
                {caps.length > 1 ? `${caps.length} mục tiêu` : `${connectors.length} phương thức`}
              </span>
            </span>
          </span>
          <ArrowRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" />
        </button>
      </li>
    );
  }

  return (
    <section aria-labelledby="provider-catalog-title" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 id="provider-catalog-title" className="text-base font-semibold text-foreground">
            Khám phá nền tảng kết nối
          </h2>
          <p className="text-xs text-muted-foreground">
            Chọn một nền tảng để mở ngay quy trình kết nối liền mạch (chọn mục tiêu · phương thức · xác thực &amp; đồng bộ chỉ đọc).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && verified && <IntegrationAppConfigDrawer onSaved={() => setRevision(v => v + 1)} />}
          {verified && (
            <StatusChip
              label={verified.environment === 'production' ? 'Môi trường vận hành' : verified.environment === 'pilot' ? 'Môi trường pilot' : 'Môi trường cách ly'}
              tone={verified.environment === 'production' ? 'success' : 'info'}
            />
          )}
        </div>
      </div>

      {oauthReturnError && (
        <EpxErrorRecoveryCard
          guide={resolveEpxErrorRecovery(oauthReturnError.code, oauthReturnError.detail)}
          rawDetail={oauthReturnError.detail}
        />
      )}
      {catalog.error ? (
        <ErrorNotice message={catalog.error} />
      ) : catalog.loading && !verified ? (
        <p role="status" className="text-sm text-muted-foreground">Đang tải danh mục nền tảng…</p>
      ) : (
        <>
          <ul className="grid items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="primary-provider-grid">
            {primaryProviders.map(renderProviderCard)}
          </ul>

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

          {deferredCrmProviders.length > 0 && (
            <DisclosureSection
              title="Tương tác & Di trú CRM ngoài (Tùy chọn)"
              summary="Hoãn ưu tiên · Không bắt buộc với CRM gốc North Start"
              testId="deferred-crm-interop-section"
            >
              <div className="mb-3 flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <Info className="mt-0.5 size-4 shrink-0 text-slate-500" aria-hidden="true" />
                <p className="leading-5">
                  <strong>North Start là hệ thống CRM gốc</strong> và vận hành đầy đủ Lead, Khách hàng 360, Pipeline mà không cần kết nối HubSpot. Chỉ mở mục này khi doanh nghiệp có nhu cầu di trú hoặc đối chiếu dữ liệu với HubSpot CRM.
                </p>
              </div>
              <ul className="grid items-stretch gap-3 sm:grid-cols-2">
                {deferredCrmProviders.map(renderProviderCard)}
              </ul>
            </DisclosureSection>
          )}
        </>
      )}
    </section>
  );
}
