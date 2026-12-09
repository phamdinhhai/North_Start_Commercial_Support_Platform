import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ArrowRight, CheckCircle2, ShieldAlert } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorNotice, useRemote } from '@/app/shared';
import { NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import { ConnectWizard } from './ConnectWizard';
import { IntegrationAppConfigDrawer } from './IntegrationAppConfigDrawer';

export type ProviderAvailabilityStatus =
  | 'NOT_IMPLEMENTED'
  | 'CONFIGURATION_REQUIRED'
  | 'PROVIDER_APPROVAL_REQUIRED'
  | 'AVAILABLE'
  | 'AUTHORIZATION_REQUIRED'
  | 'TEMPORARILY_UNAVAILABLE'
  | 'RESTRICTED';

export type AuthStrategyType =
  | 'oauth2-auth-code'
  | 'oauth2-pkce'
  | 'api-key'
  | 'page-access-token'
  | 'system-user-token'
  | 'service-account'
  | 'developer-token-bundle'
  | 'private-app-token'
  | 'unofficial-session'
  | 'mcp-token';

export type ExecutionMechanism =
  | 'rest-api'
  | 'graph-api'
  | 'official-sdk'
  | 'community-sdk'
  | 'remote-mcp'
  | 'local-mcp'
  | 'browser-companion'
  | 'webhook';

export interface ConnectorFieldOption {
  readonly value: string;
  readonly label: string;
}

export interface ConnectorFieldSchema {
  readonly name: string;
  readonly label: string;
  readonly type: 'text' | 'secret' | 'url' | 'select';
  readonly required: boolean;
  readonly placeholder: string;
  readonly helperText: string;
  readonly options?: readonly ConnectorFieldOption[];
}

export interface ProviderCapabilities {
  readonly authMethod: 'oauth2' | 'provider-api-key' | 'unofficial-session';
  readonly accountDiscovery: boolean;
  readonly resourceDiscovery: boolean;
  readonly initialSync: boolean;
  readonly incrementalSync: boolean;
  readonly webhooks: boolean;
  readonly historicalBackfill: boolean;
  readonly read: boolean;
  readonly write: boolean;
  readonly reauthorization: boolean;
  readonly disconnection: boolean;
  readonly credentialRefresh: boolean;
}

export type ConnectorBlockerClass =
  | 'ENGINEERING_INCOMPLETE'
  | 'CONFIGURATION_REQUIRED'
  | 'PROVIDER_APPROVAL_REQUIRED'
  | 'OWNER_AUTHORIZATION_REQUIRED'
  | 'LIVE_VERIFICATION_REQUIRED'
  | 'OPERATIONALLY_READY';

export interface ConnectorManifest {
  readonly connectorId: string;
  readonly providerId: string;
  readonly displayName: string;
  readonly version: string;
  readonly official: boolean;
  readonly authStrategies: readonly AuthStrategyType[];
  readonly executionMechanisms: readonly ExecutionMechanism[];
  readonly runtimeLocation: 'server' | 'local-companion';
  readonly fields: readonly ConnectorFieldSchema[];
  readonly status: ProviderAvailabilityStatus;
  readonly implemented: boolean;
  readonly syntheticVerified: boolean;
  readonly liveVerified: boolean;
  readonly capabilities: ProviderCapabilities;
  readonly prerequisites: readonly string[];
  readonly blockerClass?: ConnectorBlockerClass;
  readonly lifecycleStage?: string;
  readonly productDestination?: string;
  readonly connectEndpoint?: string | null;
  readonly syncExecutable?: boolean;
  readonly officialAdminUrl?: string;
}

export interface ProviderCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly scopeSummary: string;
  readonly status: ProviderAvailabilityStatus;
  readonly liveConnectable: boolean;
  readonly syntheticVerified: boolean;
  readonly activeConnectionCount: number;
  readonly destinationModules: readonly string[];
  readonly requirementsSummary: string;
  readonly missingPrerequisites: readonly string[];
  readonly nextAction: string;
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
  CONFIGURATION_REQUIRED: 'Cần cấu hình hệ thống',
  PROVIDER_APPROVAL_REQUIRED: 'Cần ứng dụng & xét duyệt nền tảng',
  AVAILABLE: 'Sẵn sàng kết nối',
  AUTHORIZATION_REQUIRED: 'Cần cấp quyền tài khoản',
  TEMPORARILY_UNAVAILABLE: 'Tạm thời không khả dụng',
  RESTRICTED: 'Bị giới hạn chính sách',
};

export const authStrategyLabels: Readonly<Record<AuthStrategyType, string>> = {
  'oauth2-auth-code': 'OAuth 2.0 (Auth Code)',
  'oauth2-pkce': 'OAuth 2.0 (PKCE)',
  'api-key': 'API Key',
  'page-access-token': 'Page Access Token',
  'system-user-token': 'System User Token',
  'service-account': 'Service Account',
  'developer-token-bundle': 'Developer Token',
  'private-app-token': 'Private App Token',
  'unofficial-session': 'Phiên không chính thức',
  'mcp-token': 'MCP Token',
};

export const executionMechanismLabels: Readonly<Record<ExecutionMechanism, string>> = {
  'rest-api': 'REST API',
  'graph-api': 'Graph API',
  'official-sdk': 'Official SDK',
  'community-sdk': 'Community SDK',
  'remote-mcp': 'Remote MCP',
  'local-mcp': 'Local MCP',
  'browser-companion': 'Browser Companion',
  webhook: 'Webhook',
};

export function ProviderCatalog({ onConnected }: { readonly onConnected?: () => void } = {}) {
  const { session } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const location = useLocation();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string>();
  const [wizardState, setWizardState] = useState<{
    readonly providerId: string;
    readonly connectorId?: string;
    readonly oauthGrantId?: string;
  }>();
  const [pendingOAuthReturn, setPendingOAuthReturn] = useState<{
    readonly grantId: string;
    readonly connectorId: string;
  } | null>(null);
  const [oauthReturnError, setOAuthReturnError] = useState('');
  const [revision, setRevision] = useState(0);
  const catalog = useRemote<IntegrationCatalogResponse>('/v1/integrations/catalog', revision);
  const verified = catalog.data?.workspaceId === session.context?.workspaceId ? catalog.data : undefined;
  const providers = verified?.providers ?? [];
  const wizardProvider = providers.find(item => item.id === wizardState?.providerId);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const oauthGrant = params.get('oauthGrant')?.trim() ?? '';
    const oauthError = params.get('oauthError')?.trim() ?? '';
    const connectorId = params.get('connectorId')?.trim() ?? '';
    if (!oauthGrant && !oauthError) return;
    // Immediately scrub OAuth callback query parameters from the browser URL.
    navigate(location.pathname, { replace: true });
    if (oauthError) {
      setOAuthReturnError(`Ủy quyền OAuth chưa hoàn tất (${oauthError}${connectorId ? ` · ${connectorId}` : ''}).`);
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
    setWizardState({
      providerId: matched.id,
      connectorId: pendingOAuthReturn.connectorId,
      oauthGrantId: pendingOAuthReturn.grantId,
    });
    setPendingOAuthReturn(null);
  }, [pendingOAuthReturn, providers]);

  return (
    <section aria-labelledby="provider-catalog-title" className="mb-7">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="provider-catalog-title" className="text-base font-semibold">Khám phá nền tảng</h2>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && verified && (
            <IntegrationAppConfigDrawer onSaved={() => setRevision(v => v + 1)} />
          )}
          {verified && (
            <Badge variant="outline">
              {verified.environment === 'production'
                ? 'Môi trường vận hành'
                : verified.environment === 'pilot'
                  ? 'Môi trường pilot'
                  : 'Môi trường cách ly · Chưa bật kết nối live'}
            </Badge>
          )}
        </div>
      </div>
      {oauthReturnError && <div className="mb-3"><ErrorNotice message={oauthReturnError} /></div>}
      {catalog.error ? (
        <ErrorNotice message={catalog.error} />
      ) : catalog.loading && !verified ? (
        <p role="status" className="text-sm text-muted-foreground">Đang tải danh mục nền tảng…</p>
      ) : (
        <>
          <ul className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {providers.map(provider => {
              const isSelected = selected === provider.id;
              const connectors = provider.connectors ?? [];
              return (
                <li key={provider.id}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    aria-controls={isSelected ? 'selected-provider-detail' : undefined}
                    onClick={() => setSelected(current => (current === provider.id ? undefined : provider.id))}
                    className="flex w-full items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-panel hover:border-primary aria-pressed:border-primary aria-pressed:bg-accent"
                  >
                    <PlatformLogo platform={provider.id} size="md" framed className="mt-0.5" />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{provider.name}</span>
                        {provider.activeConnectionCount > 0 && (
                          <Badge variant="secondary">{provider.activeConnectionCount} kết nối</Badge>
                        )}
                        {connectors.length > 1 && (
                          <Badge variant="outline">{connectors.length} phương thức</Badge>
                        )}
                      </span>
                      <span className="mt-1 block text-sm leading-5 text-muted-foreground">{provider.scopeSummary}</span>
                      <span className="mt-2 block text-xs text-muted-foreground">
                        {statusLabels[provider.status]}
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
                        <Badge variant="outline">{statusLabels[provider.status]}</Badge>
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
                          <p className="text-xs font-medium text-foreground">
                            Phương thức tích hợp khả dụng ({connectors.length})
                          </p>
                          <ul className="space-y-2">
                            {connectors.map(connector => (
                              <li
                                key={connector.connectorId}
                                className="rounded-lg border bg-muted/20 p-2.5 text-xs"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                                    <PlatformLogo platform={connector.connectorId} size="sm" />
                                    <span>{connector.displayName}</span>
                                  </span>
                                  <div className="flex flex-wrap items-center gap-1">
                                    <Badge variant={connector.official ? 'secondary' : 'outline'}>
                                      {connector.official ? 'Chính thức' : 'Không chính thức'}
                                    </Badge>
                                    <Badge variant="outline">
                                      {connector.liveVerified
                                        ? 'Đã xác minh live'
                                        : connector.syntheticVerified
                                          ? 'Đã kiểm chứng cách ly'
                                          : connector.implemented
                                            ? 'Đã triển khai'
                                            : 'Chưa triển khai'}
                                    </Badge>
                                  </div>
                                </div>
                                <p className="mt-1 text-muted-foreground">
                                  Xác thực: {connector.authStrategies.map(s => authStrategyLabels[s]).join(' + ')}
                                  {' · '}Cơ chế: {connector.executionMechanisms.map(m => executionMechanismLabels[m]).join(' · ')}
                                  {' · '}Vị trí: {connector.runtimeLocation === 'local-companion' ? 'Local Companion' : 'Máy chủ'}
                                </p>
                                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-muted-foreground">{statusLabels[connector.status]}</span>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setWizardState({
                                      providerId: provider.id,
                                      connectorId: connector.connectorId,
                                    })}
                                  >
                                    Chọn phương thức này
                                  </Button>
                                </div>
                              </li>
                            ))}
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
                            {provider.missingPrerequisites.map(item => (
                              <li key={item}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <p className="mt-3 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">Bước tiếp theo:</span> {provider.nextAction}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => setWizardState({
                            providerId: provider.id,
                            connectorId: connectors[0]?.connectorId,
                          })}
                        >
                          {provider.liveConnectable
                            ? `Kết nối ${provider.name}`
                            : `Mở hướng dẫn thiết lập ${provider.name}`}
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
            })}
          </ul>
          {wizardProvider && verified && (
            <ConnectWizard
              key={`${wizardProvider.id}:${wizardState?.connectorId ?? 'default'}:${wizardState?.oauthGrantId ?? 'none'}`}
              provider={wizardProvider}
              initialConnectorId={wizardState?.connectorId}
              initialOAuthGrantId={wizardState?.oauthGrantId ?? null}
              environment={verified.environment}
              onClose={() => setWizardState(undefined)}
              onConnected={() => {
                setRevision(v => v + 1);
                onConnected?.();
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
