import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ChevronDown, ChevronRight, ChevronUp, Info, Search } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { StatusChip } from '@/design-system/components';
import type { SemanticTone } from '@/design-system/terminology';
import { Input } from '@/components/ui/input';
import { ErrorNotice, useRemote } from '@/app/shared';
import { NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import type { ConnectionJobsSummary } from './ConnectionJobsPanel';
import { ConnectWizard } from './ConnectWizard';
import { IntegrationAppConfigDrawer } from './IntegrationAppConfigDrawer';
import { resolveEpxErrorRecovery } from './epx-profiles';
import { EpxErrorRecoveryCard } from './EpxInlineAppConfig';
import { IntegrationGuideDrawer, IntegrationGuideTrigger } from './IntegrationGuideDrawer';
import {
  CATALOG_SHOWCASE_ITEMS,
  normalizeProviderFamilyKey,
  resolveProviderActiveCount,
  resolveRecommendedConnectorId,
  type CatalogShowcaseItem,
  type IntegrationEligibilityResponse,
} from './epx-eligibility';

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
  CONFIGURATION_REQUIRED: 'Cần thiết lập',
  PROVIDER_APPROVAL_REQUIRED: 'Cần cấp quyền trên nền tảng',
  AVAILABLE: 'Sẵn sàng',
  AUTHORIZATION_REQUIRED: 'Cần đăng nhập',
  TEMPORARILY_UNAVAILABLE: 'Tạm thời chưa khả dụng',
  RESTRICTED: 'Giới hạn chính sách',
};

export const authStrategyLabels: Readonly<Record<AuthStrategyType, string>> = {
  'oauth2-auth-code': 'Kết nối tài khoản',
  'oauth2-pkce': 'Kết nối tài khoản',
  'api-key': 'Mã truy cập',
  'page-access-token': 'Mã truy cập Trang',
  'system-user-token': 'System User Token',
  'service-account': 'Tài khoản dịch vụ',
  'developer-token-bundle': 'Mã nhà phát triển',
  'private-app-token': 'Private App Token',
  'unofficial-session': 'Ứng dụng cục bộ',
  'mcp-token': 'Dịch vụ kết nối chính thức',
};

export const executionMechanismLabels: Readonly<Record<ExecutionMechanism, string>> = {
  'rest-api': 'API trực tiếp',
  'graph-api': 'Graph API',
  'official-sdk': 'Bộ tích hợp chính thức',
  'community-sdk': 'Bộ tích hợp cộng đồng',
  'remote-mcp': 'Dịch vụ đám mây chính thức',
  'local-mcp': 'Dịch vụ tự triển khai',
  'browser-companion': 'Ứng dụng cục bộ',
  webhook: 'Sự kiện tự động',
};

export interface ConnectorMethodSummary {
  readonly headline: string;
  readonly hostingLabel: string;
  readonly hostingTone: SemanticTone;
}

export function classifyConnectorMethod(connector: ConnectorManifest): ConnectorMethodSummary {
  if (connector.connectorId === 'google-ads-mcp') {
    return { headline: 'Dịch vụ tự triển khai', hostingLabel: 'Tự triển khai (Quản trị viên)', hostingTone: 'warning' };
  }
  if (['tiktok-ads-mcp', 'meta-ads-mcp', 'pancake-remote-mcp', 'pancake-pos-mcp'].includes(connector.connectorId)) {
    return { headline: 'Kết nối tài khoản nền tảng', hostingLabel: 'Kết nối chính thức', hostingTone: 'info' };
  }
  if (connector.runtimeLocation === 'local-companion') {
    return { headline: 'Ứng dụng cục bộ trên máy trạm', hostingLabel: 'Giới hạn chính sách', hostingTone: 'danger' };
  }
  if (connector.authStrategies.some(s => s === 'oauth2-auth-code' || s === 'oauth2-pkce')) {
    return { headline: 'Đăng nhập tài khoản trực tiếp', hostingLabel: 'Ứng dụng OAuth', hostingTone: 'neutral' };
  }
  return { headline: 'Kết nối bằng mã truy cập', hostingLabel: 'Mã truy cập trực tiếp', hostingTone: 'success' };
}

export function ProviderCatalog({
  initialProviderId,
  initialConnectorId,
  initialParentAccountId,
  initialTargetResourceId,
  defaultExpandSecondary = false,
  focusSearchToken = 0,
  workspaceConnections,
  workspaceConnectionsLoaded = false,
  eligibility = null,
  eligibilityLoading = false,
  onRecheckEligibility,
  onInitialProviderHandled,
  onConnected,
}: {
  readonly initialProviderId?: string;
  readonly initialConnectorId?: string;
  readonly initialParentAccountId?: string;
  readonly initialTargetResourceId?: string;
  readonly defaultExpandSecondary?: boolean;
  readonly focusSearchToken?: number;
  readonly workspaceConnections?: readonly ConnectionJobsSummary[];
  readonly workspaceConnectionsLoaded?: boolean;
  readonly eligibility?: IntegrationEligibilityResponse | null;
  readonly eligibilityLoading?: boolean;
  readonly onRecheckEligibility?: () => void;
  readonly onInitialProviderHandled?: () => void;
  readonly onConnected?: () => void;
} = {}) {
  const { session } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const location = useLocation();
  const navigate = useNavigate();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const [showSecondary, setShowSecondary] = useState(defaultExpandSecondary);
  const [showGuideDrawer, setShowGuideDrawer] = useState(false);
  const [wizardState, setWizardState] = useState<{
    readonly providerId: string; readonly connectorId?: string; readonly oauthGrantId?: string; readonly parentAccountId?: string; readonly targetResourceId?: string;
  }>();
  const [pendingOAuthReturn, setPendingOAuthReturn] = useState<{ readonly grantId: string; readonly connectorId: string } | null>(null);
  const [oauthReturnError, setOAuthReturnError] = useState<{ readonly code?: string; readonly detail: string } | null>(null);
  const [revision, setRevision] = useState(0);

  const catalog = useRemote<IntegrationCatalogResponse>('/v1/integrations/catalog', revision);
  const verified = catalog.data?.workspaceId === session.context?.workspaceId ? catalog.data : undefined;
  const providers = verified?.providers ?? [];
  const providerById = useMemo(() => new Map(providers.map((p) => [p.id, p])), [providers]);
  const wizardProvider = wizardState ? providerById.get(wizardState.providerId) : undefined;

  useEffect(() => {
    if (defaultExpandSecondary) setShowSecondary(true);
  }, [defaultExpandSecondary]);

  useEffect(() => {
    if (focusSearchToken > 0) searchInputRef.current?.focus();
  }, [focusSearchToken]);

  useEffect(() => {
    if (!initialProviderId || providers.length === 0) return;
    const normalized = normalizeProviderFamilyKey(initialProviderId);
    const matched = providers.find((p) => normalizeProviderFamilyKey(p.id) === normalized);
    if (!matched) return;
    setWizardState({ providerId: matched.id, connectorId: initialConnectorId, parentAccountId: initialParentAccountId, targetResourceId: initialTargetResourceId });
    onInitialProviderHandled?.();
  }, [initialProviderId, initialConnectorId, initialParentAccountId, initialTargetResourceId, providers, onInitialProviderHandled]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const oauthGrant = (params.get('oauthGrant') ?? params.get('mcpGrant') ?? '').trim();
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
    const matched = providers.find((p) => (p.connectors ?? []).some((c) => c.connectorId === pendingOAuthReturn.connectorId));
    if (!matched) return;
    setWizardState({ providerId: matched.id, connectorId: pendingOAuthReturn.connectorId, oauthGrantId: pendingOAuthReturn.grantId });
    setPendingOAuthReturn(null);
  }, [pendingOAuthReturn, providers]);

  const normalizedQuery = query.trim().toLowerCase();
  const availableItems = useMemo(
    () => CATALOG_SHOWCASE_ITEMS.filter((item) => providerById.has(item.providerId)),
    [providerById],
  );
  const filteredItems = useMemo(() => {
    if (!normalizedQuery) return availableItems;
    return availableItems.filter(
      (item) =>
        item.name.toLowerCase().includes(normalizedQuery)
        || item.subtitle.toLowerCase().includes(normalizedQuery)
        || item.keywords.includes(normalizedQuery),
    );
  }, [availableItems, normalizedQuery]);

  const priorityItems = filteredItems.filter((item) => item.group === 'priority');
  const secondaryItems = filteredItems.filter((item) => item.group === 'secondary');
  const shouldShowSecondary = showSecondary || Boolean(normalizedQuery);

  function resolveShowcaseConnectorId(item: CatalogShowcaseItem): string {
    const provider = providerById.get(item.providerId);
    return resolveRecommendedConnectorId({
      showcaseKey: item.key,
      providerId: item.providerId,
      defaultConnectorId: item.connectorId,
      availableConnectorIds: provider?.connectors?.map((c) => c.connectorId),
      eligibility,
      environment: verified?.environment,
    }) ?? item.connectorId;
  }

  function openShowcaseItem(item: CatalogShowcaseItem) {
    const recommendedId = resolveShowcaseConnectorId(item);
    setWizardState((curr) =>
      curr?.providerId === item.providerId && curr?.connectorId === recommendedId && !curr.oauthGrantId
        ? undefined
        : { providerId: item.providerId, connectorId: recommendedId },
    );
  }

  function renderRow(item: CatalogShowcaseItem) {
    const recommendedId = resolveShowcaseConnectorId(item);
    const active = wizardState?.providerId === item.providerId && wizardState?.connectorId === recommendedId;
    const activeCount = resolveProviderActiveCount({
      showcaseKey: item.key,
      providerId: item.providerId,
      workspaceConnections,
      workspaceConnectionsLoaded,
      eligibility,
    });

    return (
      <li key={item.key}>
        <button
          type="button"
          aria-pressed={active}
          onClick={() => openShowcaseItem(item)}
          data-testid={`provider-card-${item.key}`}
          className={`flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-muted/35 ${
            active ? 'bg-primary/5' : ''
          }`}
        >
          <PlatformLogo platform={item.logoKey} size="md" framed className="shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-foreground">{item.name}</span>
              {activeCount > 0 && (
                <StatusChip label={`${activeCount} kết nối`} tone="success" />
              )}
              {item.badge && <StatusChip label={item.badge} tone={item.badgeTone ?? 'neutral'} dot={false} />}
            </div>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{item.subtitle}</p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary">
            Kết nối
            <ChevronRight className="size-4" aria-hidden="true" />
          </span>
        </button>
      </li>
    );
  }

  return (
    <section aria-labelledby="provider-catalog-title" className="space-y-4">
      <h2 id="provider-catalog-title" className="sr-only">Khám phá nền tảng</h2>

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
          {wizardProvider && verified ? (
            <ConnectWizard
              key={`${wizardProvider.id}:${wizardState?.connectorId ?? 'default'}:${wizardState?.oauthGrantId ?? 'none'}:${wizardState?.parentAccountId ?? 'new'}`}
              provider={wizardProvider}
              initialConnectorId={wizardState?.connectorId}
              initialOAuthGrantId={wizardState?.oauthGrantId ?? null}
              initialParentAccountId={wizardState?.parentAccountId ?? null}
              initialTargetResourceId={wizardState?.targetResourceId ?? null}
              environment={verified.environment}
              eligibility={eligibility}
              eligibilityLoading={eligibilityLoading}
              onRecheckEligibility={() => { setRevision((v) => v + 1); onRecheckEligibility?.(); }}
              onClose={() => setWizardState(undefined)}
              onConnected={() => { setRevision((v) => v + 1); onConnected?.(); }}
            />
          ) : (
            <div className="space-y-4">
              <div className="relative max-w-md">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  ref={searchInputRef}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm kiếm nền tảng (Meta, TikTok, Google, Pancake…)"
                  aria-label="Tìm kiếm nền tảng"
                  className="pl-9"
                />
              </div>

              <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
                {priorityItems.length > 0 && (
                  <ul className="divide-y divide-border/70" data-testid="primary-provider-grid">
                    {priorityItems.map(renderRow)}
                  </ul>
                )}

                {shouldShowSecondary && secondaryItems.length > 0 && (
                  <div className="border-t border-border/80" data-testid="secondary-provider-list">
                    <div className="flex items-center justify-between bg-muted/25 px-4 py-2 text-[11px] font-medium text-muted-foreground">
                      <span>Nền tảng mở rộng</span>
                      {secondaryItems.some((i) => i.key === 'hubspot') && (
                        <span className="inline-flex items-center gap-1">
                          <Info className="size-3" aria-hidden="true" />
                          North Start là CRM gốc — HubSpot chỉ dùng khi di trú
                        </span>
                      )}
                    </div>
                    <ul className="divide-y divide-border/70">
                      {secondaryItems.map(renderRow)}
                    </ul>
                  </div>
                )}

                {filteredItems.length === 0 && (
                  <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                    Không tìm thấy nền tảng phù hợp với “{query}”.
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/80 bg-muted/15 px-4 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-4">
                    {secondaryItems.length > 0 && !normalizedQuery && (
                      <button
                        type="button"
                        onClick={() => setShowSecondary((open) => !open)}
                        data-testid="toggle-all-platforms-btn"
                        className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                      >
                        {showSecondary ? (
                          <>Thu gọn danh sách <ChevronUp className="size-3.5" aria-hidden="true" /></>
                        ) : (
                          <>Khám phá tất cả nền tảng <ChevronDown className="size-3.5" aria-hidden="true" /></>
                        )}
                      </button>
                    )}
                    {isAdmin && verified && (
                      <IntegrationAppConfigDrawer
                        triggerVariant="quiet"
                        triggerLabel="Quản lý ứng dụng OAuth (Quản trị)"
                        onSaved={() => setRevision((v) => v + 1)}
                      />
                    )}
                  </div>
                  <IntegrationGuideTrigger onClick={() => setShowGuideDrawer(true)} />
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <IntegrationGuideDrawer open={showGuideDrawer} onOpenChange={setShowGuideDrawer} />
    </section>
  );
}
