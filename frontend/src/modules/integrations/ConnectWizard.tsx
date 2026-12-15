import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ExternalLink, ShieldAlert } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import type { DiscoveredPancakePage } from '@/api/crm-types';
import type { ConnectorManifest, ProviderCatalogEntry } from './ProviderCatalog';
import { clearSecretFieldValues, ConnectorFieldInput, initialFieldValues, resolveAccountId, sanitizeConnectorField, syntheticProfileByConnector, syntheticProfileByProvider } from './ConnectorFieldInput';
import {
  DIRECT_CREDENTIAL_CONNECTORS, formatConnectError, resolveValidatedResourceId,
  type DirectConnectResult, type IntegrationSyncResult,
} from './connect-wizard-helpers';
import { PancakePageDiscoveryPanel } from './PancakePageDiscoveryPanel';
import {
  CalmUnavailableView, ConnectWizardDoneStep, ConnectWizardSyncStep,
  resolvePlatformCopy, resolveProviderCapabilities, WizardFooter, WizardStepper,
} from './ConnectWizardSteps';
import { ConnectorCredentialForm } from './McpConnectStep';
import { isStrategicOAuthConnector, OAuthConnectStep } from './OAuthConnectStep';
import { isUniversalMcpConnector } from './mcp-connect-helpers';
import { UniversalMcpWizardPanel } from './UniversalMcpWizardPanel';
import { EPX_METHOD_BUSINESS_LABELS, EPX_SYNC_WINDOWS, MAX_SYNC_WINDOW_DAYS, MIN_SYNC_WINDOW_DAYS, normalizeSyncWindowDays, resolveEpxErrorRecovery } from './epx-profiles';
import { EpxErrorRecoveryCard, extractErrorCode, requiresWorkspaceOAuthApp, type WorkspaceAppConfigSummary } from './EpxInlineAppConfig';
import { findEligibleAlternativeConnectors, isConnectorExecutionBlocked, resolveRecommendedConnectorId, type IntegrationEligibilityResponse } from './epx-eligibility';
import { IntegrationGuideDrawer } from './IntegrationGuideDrawer';

const PANCAKE_PAGE_TOKEN_CONNECTOR_ID = 'pancake-page-token-api';
const PANCAKE_TOKEN_CONNECT_ENDPOINT = '/v1/integrations/connectors/pancake-token/connect';

function formatSyncError(cause: unknown): string {
  if (cause instanceof HttpError) {
    const code = typeof cause.body?.code === 'string' ? cause.body.code : '';
    if (cause.status === 403 && code === 'PROVIDER_EXECUTION_DISABLED') return 'Kết nối chưa được bật cho không gian này. Vui lòng liên hệ quản trị viên hệ thống.';
    if (cause.status === 409 && code === 'REAUTHORIZATION_REQUIRED') return 'Kết nối đã bị thu hồi hoặc hết hiệu lực. Vui lòng kết nối lại.';
    if (cause.status === 501 && code === 'SYNC_NOT_SUPPORTED') return '501 SYNC_NOT_SUPPORTED: Phương thức kết nối này chưa hỗ trợ đồng bộ trực tiếp.';
    return cause.message || 'Không thể khởi tạo đồng bộ.';
  }
  return cause instanceof Error ? cause.message : 'Lỗi mạng khi gọi đồng bộ. Vui lòng thử lại.';
}

type WizardStep = 'configure' | 'sync' | 'done';

export interface ConnectWizardProps {
  readonly provider: ProviderCatalogEntry; readonly initialConnectorId?: string;
  readonly initialOAuthGrantId?: string | null; readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly eligibility?: IntegrationEligibilityResponse | null;
  readonly eligibilityLoading?: boolean;
  readonly onRecheckEligibility?: () => void;
  readonly onClose: () => void; readonly onConnected: () => void;
}

export function ConnectWizard({
  provider, initialConnectorId, initialOAuthGrantId = null, environment, eligibility = null,
  eligibilityLoading = false, onRecheckEligibility, onClose, onConnected,
}: ConnectWizardProps) {
  const { session } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const connectors = provider.connectors ?? [];
  const capabilities = useMemo(() => resolveProviderCapabilities(provider.id), [provider.id]);

  const initialCapability = useMemo(() => {
    if (!capabilities.length) return undefined;
    return (initialConnectorId ? capabilities.find(c => c.connectorIds.includes(initialConnectorId)) : undefined) ?? capabilities[0];
  }, [capabilities, initialConnectorId]);

  const defaultConnector = useMemo(() => {
    if (initialConnectorId) { const explicit = connectors.find(c => c.connectorId === initialConnectorId); if (explicit) return explicit; }
    const dynamicId = resolveRecommendedConnectorId({
      showcaseKey: initialCapability?.id,
      providerId: provider.id,
      defaultConnectorId: initialCapability?.recommendedConnectorId,
      availableConnectorIds: (initialCapability ? connectors.filter(c => initialCapability.connectorIds.includes(c.connectorId)) : connectors).map(c => c.connectorId),
      eligibility,
      environment,
    });
    if (dynamicId) { const found = connectors.find(c => c.connectorId === dynamicId); if (found) return found; }
    if (initialCapability) {
      return connectors.find(c => c.connectorId === initialCapability.recommendedConnectorId)
        ?? connectors.find(c => initialCapability.connectorIds.includes(c.connectorId)) ?? connectors[0];
    }
    return connectors[0];
  }, [connectors, initialConnectorId, initialCapability, provider.id, eligibility, environment]);

  const [selectedConnectorId, setSelectedConnectorId] = useState<string | undefined>(defaultConnector?.connectorId);
  const selectedConnector = connectors.find(c => c.connectorId === selectedConnectorId) ?? connectors[0];
  const selectedCapability = capabilities.find(c => selectedConnector && c.connectorIds.includes(selectedConnector.connectorId)) ?? initialCapability;
  const compatibleConnectors = useMemo(() => {
    if (!selectedCapability) return connectors;
    const matched = connectors.filter(c => selectedCapability.connectorIds.includes(c.connectorId));
    return matched.length ? matched : connectors;
  }, [connectors, selectedCapability]);

  const providerExecutionDisabled = isConnectorExecutionBlocked({
    connectorId: selectedConnector?.connectorId,
    sessionExecutionMode: session.runtime?.providerExecutionMode,
    eligibility,
    environment,
  });
  const directSpec = selectedConnector ? DIRECT_CREDENTIAL_CONNECTORS[selectedConnector.connectorId] : undefined;
  const hasDirectConnectEndpoint = Boolean(directSpec || selectedConnector?.connectEndpoint);
  const isPancakeMcp = selectedConnector?.connectorId === 'pancake-remote-mcp';
  const isPancakePageToken = selectedConnector?.connectorId === PANCAKE_PAGE_TOKEN_CONNECTOR_ID;
  const isStrategicOAuth = isStrategicOAuthConnector(selectedConnector?.connectorId);
  const universalMcpConnectorId = isUniversalMcpConnector(selectedConnector?.connectorId) ? selectedConnector.connectorId : undefined;
  const isUniversalMcp = Boolean(universalMcpConnectorId);
  const syntheticProfile = selectedConnector ? syntheticProfileByConnector[selectedConnector.connectorId] : syntheticProfileByProvider[provider.id];
  const connectorSyntheticReady = selectedConnector
    ? selectedConnector.implemented && selectedConnector.syntheticVerified && (Boolean(syntheticProfile) || hasDirectConnectEndpoint || isUniversalMcp)
    : Boolean(syntheticProfile);
  const canCreateSyntheticConnection = environment === 'isolated-synthetic' && Boolean(session.sourceIntegration) && isAdmin && connectorSyntheticReady;
  const connectorLiveReady = selectedConnector ? selectedConnector.liveVerified && selectedConnector.status === 'AVAILABLE' && provider.liveConnectable : provider.liveConnectable;
  const connectorLiveConfigurable = environment !== 'isolated-synthetic' && Boolean(session.sourceIntegration) && isAdmin && Boolean(selectedConnector?.implemented);

  const [step, setStep] = useState<WizardStep>('configure');
  const [pendingGrantId, setPendingGrantId] = useState<string | null>(initialOAuthGrantId);
  const [appConfigRevision, setAppConfigRevision] = useState(0);
  const [, setOAuthAppConfig] = useState<WorkspaceAppConfigSummary | null>(null);
  const [syncWindowDays, setSyncWindowDays] = useState<number>(EPX_SYNC_WINDOWS[0].value);
  const [showTokenFallback, setShowTokenFallback] = useState(!isStrategicOAuth);
  const [showLegacyMcpForm, setShowLegacyMcpForm] = useState(false);
  const [showGuideDrawer, setShowGuideDrawer] = useState(false);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>(() => initialFieldValues(selectedConnector, syntheticProfile, environment));
  const [discoveredPages, setDiscoveredPages] = useState<readonly DiscoveredPancakePage[]>([]);
  const [discoveringPages, setDiscoveringPages] = useState(false);
  const [discoveryError, setDiscoveryError] = useState('');
  const [createdConnectionId, setCreatedConnectionId] = useState<string | null>(null);
  const [validatedConnection, setValidatedConnection] = useState<DirectConnectResult | null>(null);
  const [syncIdempotencyKey, setSyncIdempotencyKey] = useState<string>(() => crypto.randomUUID());
  const [syncResult, setSyncResult] = useState<IntegrationSyncResult | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ readonly code?: string; readonly message: string } | null>(null);

  const mountedRef = useRef(true);
  const asyncEpochRef = useRef(0);
  const closeRef = useRef<() => void>(() => {});
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; asyncEpochRef.current += 1; };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      closeRef.current();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  function isCurrentAsyncRun(ticket: number, epoch: number): boolean {
    return mountedRef.current && ticket === northStart.generation && epoch === asyncEpochRef.current;
  }
  function clearSecretFields(connector: ConnectorManifest | undefined) {
    setFieldValues(current => clearSecretFieldValues(connector, current));
  }
  function clearSecrets() {
    clearSecretFields(selectedConnector);
    setDiscoveredPages([]); setDiscoveringPages(false); setDiscoveryError('');
  }
  function selectConnector(next: ConnectorManifest) {
    asyncEpochRef.current += 1;
    setSelectedConnectorId(next.connectorId);
    setFieldValues(initialFieldValues(next, syntheticProfileByConnector[next.connectorId], environment));
    setPendingGrantId(null); setOAuthAppConfig(null);
    setShowTokenFallback(!isStrategicOAuthConnector(next.connectorId));
    setShowLegacyMcpForm(false); setDiscoveredPages([]); setDiscoveringPages(false);
    setDiscoveryError(''); setValidatedConnection(null); setPending(false); setError(null);
  }
  function updateField(name: string, value: string) {
    if (isPancakeMcp && ['mcpToken', 'mcpServerUrl'].includes(name)) {
      asyncEpochRef.current += 1; setDiscoveredPages([]); setDiscoveringPages(false); setDiscoveryError('');
    }
    setFieldValues(current => ({ ...current, [name]: value }));
  }
  function handleClose() { asyncEpochRef.current += 1; clearSecrets(); onClose(); }
  closeRef.current = handleClose;
  function handleBackToPrerequisites() { asyncEpochRef.current += 1; clearSecrets(); setPending(false); setError(null); setStep('configure'); }

  const handleOAuthActivated = useCallback((activated: DirectConnectResult) => {
    setCreatedConnectionId(activated.connectionId); setValidatedConnection(activated);
    setSyncIdempotencyKey(crypto.randomUUID()); setSyncResult(null);
    onConnected(); setStep('sync');
  }, [onConnected]);

  async function discoverPancakePages() {
    if (discoveringPages || pending || providerExecutionDisabled || (!isPancakePageToken && !isPancakeMcp)) return;
    const accessToken = (fieldValues[isPancakeMcp ? 'mcpToken' : 'pageAccessToken'] ?? '').trim();
    if (!accessToken) { setDiscoveryError('Vui lòng nhập mã truy cập trước khi tìm danh sách Trang.'); return; }
    const baseUrl = environment === 'isolated-synthetic' ? (fieldValues.baseUrl ?? '').trim() : '';
    const ticket = northStart.generation; const epoch = asyncEpochRef.current;
    setDiscoveringPages(true); setDiscoveryError(''); setDiscoveredPages([]);
    try {
      const response = await northStart.request<{ pages?: readonly DiscoveredPancakePage[]; items?: readonly DiscoveredPancakePage[] }>(
        isPancakeMcp ? '/v1/integrations/pancake-mcp/discover-pages' : '/v1/integrations/connectors/pancake-token/discover-pages',
        { method: 'POST', body: JSON.stringify(isPancakeMcp ? { mcpToken: accessToken, mcpServerUrl: fieldValues.mcpServerUrl } : { accessToken, ...(baseUrl ? { baseUrl } : {}) }), redirectOnForbidden: false },
      );
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      const pages = response.pages ?? response.items ?? [];
      setDiscoveredPages(pages);
      if (!pages.length) setDiscoveryError('Mã truy cập hợp lệ nhưng chưa tìm thấy Trang nào trong phạm vi đọc.');
    } catch (cause) {
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      setDiscoveredPages([]); setDiscoveryError(formatConnectError(cause));
    } finally { if (isCurrentAsyncRun(ticket, epoch)) setDiscoveringPages(false); }
  }

  async function createConnection() {
    if (pending || providerExecutionDisabled) return;
    if (hasDirectConnectEndpoint && selectedConnector) {
      const payload: Record<string, string> = {};
      if (directSpec) {
        for (const fieldName of directSpec.requiredFields) {
          const value = (fieldValues[fieldName] ?? '').trim();
          if (!value) { setError({ code: 'INPUT_REQUIRED', message: directSpec.missingMessage }); return; }
          payload[fieldName] = value;
        }
        if (directSpec.optionalSyntheticBaseUrl && environment === 'isolated-synthetic') {
          const baseUrl = (fieldValues.baseUrl ?? '').trim();
          if (baseUrl) payload.baseUrl = baseUrl;
        }
      } else {
        for (const field of selectedConnector.fields) {
          if (field.name === 'baseUrl' && !field.required && environment !== 'isolated-synthetic') continue;
          const value = (fieldValues[field.name] ?? '').trim();
          if (field.required && !value) { setError({ code: 'INPUT_REQUIRED', message: `Vui lòng nhập đầy đủ trường bắt buộc: ${field.label}.` }); return; }
          if (value) payload[field.name] = value;
        }
      }
      const ticket = northStart.generation; const epoch = asyncEpochRef.current;
      setPending(true); setError(null);
      try {
        const connected = await northStart.request<DirectConnectResult>(
          selectedConnector.connectEndpoint || directSpec?.defaultEndpoint || PANCAKE_TOKEN_CONNECT_ENDPOINT,
          { method: 'POST', body: JSON.stringify(payload), redirectOnForbidden: false },
        );
        if (!isCurrentAsyncRun(ticket, epoch)) return;
        setCreatedConnectionId(connected.connectionId); setValidatedConnection(connected);
        setSyncIdempotencyKey(crypto.randomUUID()); setSyncResult(null);
        clearSecretFields(selectedConnector); setDiscoveredPages([]); setDiscoveryError('');
        onConnected(); setStep('sync');
      } catch (cause) {
        if (!isCurrentAsyncRun(ticket, epoch)) return;
        clearSecrets(); setError({ code: extractErrorCode(cause), message: formatConnectError(cause) });
      } finally { if (isCurrentAsyncRun(ticket, epoch)) { setPending(false); } }
      return;
    }

    const accountId = resolveAccountId(selectedConnector, syntheticProfile, fieldValues);
    if (!syntheticProfile || !accountId) { setError({ code: 'INPUT_REQUIRED', message: 'Vui lòng nhập đầy đủ mã tài khoản / định danh bắt buộc.' }); return; }
    const ticket = northStart.generation; const epoch = asyncEpochRef.current;
    setPending(true); setError(null);
    try {
      const created = await northStart.request<{ id: string }>('/v1/source-integrations/connections', {
        method: 'POST', body: JSON.stringify({ provider: syntheticProfile.provider, route: syntheticProfile.route, pageId: accountId }), redirectOnForbidden: false,
      });
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      setCreatedConnectionId(created.id); setValidatedConnection(null);
      setSyncIdempotencyKey(crypto.randomUUID()); setSyncResult(null);
      clearSecretFields(selectedConnector); setDiscoveredPages([]); onConnected(); setStep('sync');
    } catch (cause) {
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      clearSecrets(); setError({ code: extractErrorCode(cause), message: formatConnectError(cause) });
    } finally { if (isCurrentAsyncRun(ticket, epoch)) { setPending(false); } }
  }

  async function triggerInitialSync() {
    if (pending) return;
    if (!createdConnectionId) { setError({ code: 'INPUT_REQUIRED', message: 'Chưa xác định được mã kết nối để khởi tạo đồng bộ.' }); return; }
    const validSyncWindowDays = normalizeSyncWindowDays(syncWindowDays);
    if (validSyncWindowDays === null) {
      setError({ code: 'INPUT_INVALID', message: `Khoảng đồng bộ ban đầu phải từ ${MIN_SYNC_WINDOW_DAYS} đến ${MAX_SYNC_WINDOW_DAYS} ngày.` });
      return;
    }
    const ticket = northStart.generation; const epoch = asyncEpochRef.current;
    setPending(true); setError(null);
    try {
      const result = await northStart.request<IntegrationSyncResult>(
        `/v1/integrations/connections/${encodeURIComponent(createdConnectionId)}/sync`,
        { method: 'POST', body: JSON.stringify({ idempotencyKey: syncIdempotencyKey, mode: 'initial', syncWindowDays: validSyncWindowDays }), redirectOnForbidden: false },
      );
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      setSyncResult(result); onConnected(); setStep('done');
    } catch (cause) {
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      setError({ code: extractErrorCode(cause), message: formatSyncError(cause) });
    } finally { if (isCurrentAsyncRun(ticket, epoch)) { setPending(false); } }
  }

  const canConfigureConnection = isAdmin && (
    (Boolean(selectedConnector?.implemented) && (hasDirectConnectEndpoint || isStrategicOAuth || isUniversalMcp || connectorLiveReady || connectorLiveConfigurable || canCreateSyntheticConnection))
    || (canCreateSyntheticConnection && Boolean(syntheticProfile))
  );
  const allMethodOptions = compatibleConnectors.map(c => ({
    connectorId: c.connectorId,
    label: EPX_METHOD_BUSINESS_LABELS[c.connectorId]?.label ?? c.displayName,
    badge: EPX_METHOD_BUSINESS_LABELS[c.connectorId]?.badge,
    needsOAuthApp: requiresWorkspaceOAuthApp(c.connectorId),
  }));
  const selectedEligibilityEntry = eligibility?.connectors?.find(c => c.connectorId === selectedConnector?.connectorId);
  const alternativeMethodOptions = allMethodOptions.filter(c => c.connectorId !== selectedConnector?.connectorId);
  const eligibleAlternatives = findEligibleAlternativeConnectors({
    selectedConnectorId: selectedConnector?.connectorId, candidates: alternativeMethodOptions,
    sessionExecutionMode: session.runtime?.providerExecutionMode, eligibility, environment,
  });
  const switchConnectorById = (id: string) => { const target = connectors.find(c => c.connectorId === id); if (target) selectConnector(target); };
  const platformCopy = resolvePlatformCopy(selectedConnector?.connectorId, provider);
  const logoKey = selectedConnector?.connectorId ?? provider.id;
  const validatedResourceId = resolveValidatedResourceId(validatedConnection);
  const hasLegacyMcpFields = Boolean(selectedConnector && selectedConnector.fields.length > 0 && hasDirectConnectEndpoint);
  const renderDirectForm = isUniversalMcp
    ? (showLegacyMcpForm && !pendingGrantId && hasLegacyMcpFields)
    : (!isStrategicOAuth || (showTokenFallback && !pendingGrantId));
  const activeStage: 1 | 2 | 3 = step === 'done' ? 3 : (step === 'sync' || Boolean(pendingGrantId)) ? 2 : 1;

  return (
    <section aria-labelledby="connect-wizard-title" className="mt-4 rounded-xl border border-border bg-card p-5 shadow-xs sm:p-6" data-testid="epx-connect-wizard">
      <div role="status" aria-live="polite" className="sr-only">
        {pending ? 'Đang xử lý kết nối tích hợp…' : `Kết nối ${platformCopy.name}: bước ${activeStage}/3`}
      </div>

      <div className="flex items-center justify-between gap-3 pb-4">
        <h3 id="connect-wizard-title" className="text-sm font-semibold text-foreground">Thiết lập {platformCopy.name}</h3>
        <Button type="button" variant="ghost" size="sm" onClick={handleClose}>Đóng</Button>
      </div>

      <WizardStepper activeStage={activeStage} />

      {error && (
        <div className="mx-auto mt-4 max-w-lg">
          <EpxErrorRecoveryCard guide={resolveEpxErrorRecovery(error.code, error.message)} rawDetail={error.message} />
        </div>
      )}

      {step === 'configure' && (
        <div className="mt-6">
          {providerExecutionDisabled && !pendingGrantId ? (
            <CalmUnavailableView
              platformName={platformCopy.name} logoKey={logoKey} connectorId={selectedConnector?.connectorId}
              setupSteps={platformCopy.steps} isAdmin={isAdmin} appConfigRevision={appConfigRevision}
              workspaceId={session.context?.workspaceId} primaryBlocker={selectedEligibilityEntry?.primaryBlocker ?? null}
              allMethods={allMethodOptions} selectedFields={selectedConnector?.fields ?? []}
              eligibleAlternatives={eligibleAlternatives} onSwitchMethod={switchConnectorById}
              onRecheckEligibility={onRecheckEligibility} rechecking={eligibilityLoading}
              onAppConfigSaved={() => setAppConfigRevision(v => v + 1)} onOpenGuide={() => setShowGuideDrawer(true)} onClose={handleClose}
            />
          ) : !canConfigureConnection ? (
            <div className="mx-auto max-w-lg space-y-3 py-4 text-center" data-testid="connect-wizard-live-fallback">
              <div className="flex flex-col items-center gap-2">
                <PlatformLogo platform={logoKey} size="lg" framed />
                <h4 className="text-base font-semibold text-foreground">Kết nối {platformCopy.name}</h4>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                <p className="flex items-center justify-center gap-1.5 font-semibold text-slate-900">
                  <ShieldAlert className="size-4 shrink-0 text-slate-500" aria-hidden="true" />
                  {!isAdmin ? 'Cần quyền Quản trị viên' : 'Chưa khả dụng với phương thức này'}
                </p>
                <p className="mt-1 leading-5">
                  {!isAdmin ? 'Chỉ Quản trị viên không gian làm việc mới có thể thiết lập kết nối mới.' : 'Phương thức đã chọn chưa sẵn sàng trong bản phát hành hiện tại.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-lg space-y-5 text-center">
              <div className="flex flex-col items-center gap-2">
                <PlatformLogo platform={logoKey} size="lg" framed />
                <h4 className="text-lg font-semibold text-foreground">Kết nối {platformCopy.name}</h4>
                <p className="max-w-md text-xs leading-5 text-muted-foreground">{platformCopy.subtitle}</p>
              </div>

              {selectedConnector?.runtimeLocation === 'local-companion' && (
                <p className="rounded-lg border border-amber-200 bg-amber-50/80 p-3 text-left text-xs text-amber-950" data-testid="wizard-companion-notice">
                  Zalo cá nhân chạy qua ứng dụng cục bộ trên máy trạm được phê duyệt riêng và không lưu mật khẩu trên máy chủ North Start.
                </p>
              )}

              {universalMcpConnectorId && selectedConnector && (
                <UniversalMcpWizardPanel
                  connectorId={universalMcpConnectorId} displayName={platformCopy.name} environment={environment}
                  appConfigRevision={appConfigRevision} pendingGrantId={pendingGrantId} providerExecutionDisabled={providerExecutionDisabled}
                  alternativeMethods={alternativeMethodOptions} onSwitchMethod={switchConnectorById}
                  hasLegacyFallback={hasLegacyMcpFields} showLegacyFallback={showLegacyMcpForm}
                  onAppConfigLoaded={setOAuthAppConfig} onAppConfigSaved={() => setAppConfigRevision(v => v + 1)}
                  onToggleLegacyFallback={setShowLegacyMcpForm} onClearGrant={() => setPendingGrantId(null)}
                  onActivated={handleOAuthActivated} onBack={handleBackToPrerequisites}
                />
              )}

              {isStrategicOAuth && selectedConnector && (
                <OAuthConnectStep
                  connectorId={selectedConnector.connectorId} appConfigRevision={appConfigRevision}
                  pendingGrantId={pendingGrantId} providerExecutionDisabled={providerExecutionDisabled}
                  alternativeMethods={alternativeMethodOptions} onSwitchMethod={switchConnectorById}
                  onAppConfigLoaded={setOAuthAppConfig} onAppConfigSaved={() => setAppConfigRevision(v => v + 1)}
                  onClearGrant={() => setPendingGrantId(null)} onActivated={handleOAuthActivated}
                  onShowTokenFallback={setShowTokenFallback} showTokenFallback={showTokenFallback}
                />
              )}

              {renderDirectForm && selectedConnector && selectedConnector.fields.length > 0 ? (
                <div className="space-y-4 text-left">
                  <ConnectorCredentialForm connector={selectedConnector} onSubmit={event => { event.preventDefault(); void createConnection(); }}>
                    {isPancakePageToken && (
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-foreground">Nhập mã truy cập chỉ đọc</span>
                        <button type="button" onClick={() => setShowGuideDrawer(true)} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                          Cách lấy mã truy cập <ExternalLink className="size-3" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                    {selectedConnector.fields
                      .filter(field => !((directSpec?.optionalSyntheticBaseUrl || !field.required) && environment !== 'isolated-synthetic' && field.name === 'baseUrl'))
                      .map(field => {
                        const secretInSynthetic = field.type === 'secret' && environment === 'isolated-synthetic' && !hasDirectConnectEndpoint;
                        const sanitizedField = sanitizeConnectorField(field, environment);
                        const displayField = isPancakePageToken && field.name === 'pageAccessToken' ? { ...sanitizedField, label: 'Mã truy cập' } : sanitizedField;
                        return (
                          <div key={field.name}>
                            <ConnectorFieldInput field={displayField} value={fieldValues[field.name] ?? ''} onChange={next => updateField(field.name, next)} disabled={pending || secretInSynthetic} />
                            {secretInSynthetic && <p className="mt-1 text-xs text-amber-800">Môi trường cách ly chỉ gửi định danh tài khoản thử nghiệm.</p>}
                          </div>
                        );
                      })}
                    {(isPancakePageToken || isPancakeMcp) && (
                      <PancakePageDiscoveryPanel
                        mcp={isPancakeMcp} pages={discoveredPages} selectedPageId={fieldValues.pageId ?? ''} discovering={discoveringPages}
                        hasToken={isPancakeMcp ? Boolean(fieldValues.mcpToken?.trim() && fieldValues.mcpServerUrl?.trim()) : Boolean((fieldValues.pageAccessToken ?? '').trim())}
                        disabled={pending || providerExecutionDisabled} error={discoveryError}
                        accountToken={fieldValues.pageAccessToken ?? ''} syntheticBaseUrl={environment === 'isolated-synthetic' ? (fieldValues.baseUrl ?? '').trim() : ''}
                        onDiscover={() => void discoverPancakePages()} onSelectPage={page => updateField('pageId', page.pageId)}
                        onBulkConnected={isPancakePageToken ? (primary) => { clearSecrets(); handleOAuthActivated(primary); } : undefined}
                      />
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-2">
                      <Button type="submit" className="flex-1" disabled={pending || providerExecutionDisabled}>{pending ? 'Đang kiểm tra kết nối…' : 'Kiểm tra kết nối'}</Button>
                      <Button type="button" variant="outline" onClick={handleClose}>Hủy</Button>
                    </div>
                  </ConnectorCredentialForm>

                  {!isStrategicOAuth && !isUniversalMcp && alternativeMethodOptions.length > 0 && (
                    <details className="group rounded-lg border border-border/70 bg-muted/15 text-left" data-testid="direct-alternative-methods">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground select-none hover:text-foreground">
                        <span>Cách kết nối khác</span>
                        <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
                      </summary>
                      <div className="flex flex-wrap gap-2 border-t border-border/60 p-3">
                        {alternativeMethodOptions.map((alt) => (
                          <Button key={alt.connectorId} type="button" size="sm" variant="outline" onClick={() => switchConnectorById(alt.connectorId)}>{alt.label}</Button>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              ) : renderDirectForm && syntheticProfile ? (
                <div className="space-y-3 text-left">
                  <div className="space-y-1.5">
                    <Label htmlFor="wizard-account-id">{syntheticProfile.accountLabel}</Label>
                    <Input id="wizard-account-id" value={fieldValues.accountId ?? ''} onChange={event => updateField('accountId', event.target.value)} placeholder={environment === 'isolated-synthetic' ? syntheticProfile.placeholder : `Nhập ${syntheticProfile.accountLabel}`} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" className="flex-1" disabled={pending || providerExecutionDisabled} onClick={() => void createConnection()}>{pending ? 'Đang kiểm tra kết nối…' : 'Kiểm tra kết nối'}</Button>
                    <Button type="button" variant="outline" onClick={handleBackToPrerequisites}>Đặt lại</Button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      )}

      {step === 'sync' && (
        <ConnectWizardSyncStep
          platformName={platformCopy.name} logoKey={logoKey} createdConnectionId={createdConnectionId}
          validatedConnection={validatedConnection} resourceLabel={directSpec?.resourceLabel ?? 'tài nguyên'}
          validatedResourceId={validatedResourceId} syncWindowDays={syncWindowDays}
          onSyncWindowChange={setSyncWindowDays} pending={pending} hasError={Boolean(error)}
          onTriggerSync={() => void triggerInitialSync()}
        />
      )}

      {step === 'done' && (
        <ConnectWizardDoneStep platformName={platformCopy.name} logoKey={logoKey} provider={provider} selectedCapability={selectedCapability} syncResult={syncResult} onClose={handleClose} />
      )}

      <WizardFooter onOpenHelp={() => setShowGuideDrawer(true)} />
      <IntegrationGuideDrawer open={showGuideDrawer} onOpenChange={setShowGuideDrawer} focusPlatform={provider.id} />
    </section>
  );
}
