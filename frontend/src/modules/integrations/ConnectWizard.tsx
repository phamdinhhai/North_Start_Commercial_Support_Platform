import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import type { ConnectorManifest, ProviderCatalogEntry } from './ProviderCatalog';
import {
  clearSecretFieldValues, initialFieldValues, resolveAccountId, sanitizeConnectorField,
  syntheticProfileByConnector, syntheticProfileByProvider,
} from './ConnectorFieldInput';
import {
  DIRECT_CREDENTIAL_CONNECTORS, formatConnectError, formatSyncError,
  type DirectConnectResult, type IntegrationSyncResult,
} from './connect-wizard-helpers';
import {
  CalmUnavailableView, ConnectWizardDoneStep, resolvePlatformCopy,
  resolveProviderCapabilities, WizardFooter, WizardStepper,
} from './ConnectWizardSteps';
import { AccountAuthStep, isStrategicOAuthConnector, type AuthenticatedAccountResult } from './AccountAuthStep';
import { ResourceExplorerStep, type ExplorerActivationOutcome } from './ResourceExplorerStep';
import { isUniversalMcpConnector } from './mcp-connect-helpers';
import {
  EPX_METHOD_BUSINESS_LABELS, EPX_SYNC_WINDOWS, MAX_SYNC_WINDOW_DAYS,
  MIN_SYNC_WINDOW_DAYS, normalizeSyncWindowDays, resolveEpxErrorRecovery,
} from './epx-profiles';
import { EpxErrorRecoveryCard, extractErrorCode, requiresWorkspaceOAuthApp } from './EpxInlineAppConfig';
import {
  findEligibleAlternativeConnectors, isConnectorExecutionBlocked,
  resolveRecommendedConnectorId, type IntegrationEligibilityResponse,
} from './epx-eligibility';
import { IntegrationGuideDrawer } from './IntegrationGuideDrawer';

const PANCAKE_PAGE_TOKEN_CONNECTOR_ID = 'pancake-page-token-api';
const PANCAKE_TOKEN_CONNECT_ENDPOINT = '/v1/integrations/connectors/pancake-token/connect';
type WizardStage = 'authenticate' | 'explore' | 'done';

export interface ConnectWizardProps {
  readonly provider: ProviderCatalogEntry;
  readonly initialConnectorId?: string;
  readonly initialOAuthGrantId?: string | null;
  readonly initialParentAccountId?: string | null;
  readonly initialTargetResourceId?: string | null;
  readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly eligibility?: IntegrationEligibilityResponse | null;
  readonly eligibilityLoading?: boolean;
  readonly onRecheckEligibility?: () => void;
  readonly onClose: () => void;
  readonly onConnected: () => void;
}

export function ConnectWizard({
  provider, initialConnectorId, initialOAuthGrantId = null, initialParentAccountId = null, initialTargetResourceId = null,
  environment, eligibility = null, eligibilityLoading = false, onRecheckEligibility, onClose, onConnected,
}: ConnectWizardProps) {
  const { session } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const connectors = provider.connectors ?? [];
  const capabilities = useMemo(() => resolveProviderCapabilities(provider.id), [provider.id]);
  const initialCapability = useMemo(() => {
    if (!capabilities.length) return undefined;
    return (initialConnectorId ? capabilities.find((c) => c.connectorIds.includes(initialConnectorId)) : undefined) ?? capabilities[0];
  }, [capabilities, initialConnectorId]);

  const defaultConnector = useMemo(() => {
    if (initialConnectorId) { const explicit = connectors.find((c) => c.connectorId === initialConnectorId); if (explicit) return explicit; }
    const dynamicId = resolveRecommendedConnectorId({
      showcaseKey: initialCapability?.id, providerId: provider.id, defaultConnectorId: initialCapability?.recommendedConnectorId,
      availableConnectorIds: (initialCapability ? connectors.filter((c) => initialCapability.connectorIds.includes(c.connectorId)) : connectors).map((c) => c.connectorId),
      eligibility, environment,
    });
    return (dynamicId ? connectors.find((c) => c.connectorId === dynamicId) : undefined) ?? connectors[0];
  }, [connectors, initialConnectorId, initialCapability, provider.id, eligibility, environment]);

  const [selectedConnectorId, setSelectedConnectorId] = useState<string | undefined>(defaultConnector?.connectorId);
  const selectedConnector = connectors.find((c) => c.connectorId === selectedConnectorId) ?? connectors[0];
  const selectedCapability = capabilities.find((c) => selectedConnector && c.connectorIds.includes(selectedConnector.connectorId)) ?? initialCapability;
  const compatibleConnectors = useMemo(() => {
    if (!selectedCapability) return connectors;
    const matched = connectors.filter((c) => selectedCapability.connectorIds.includes(c.connectorId));
    return matched.length ? matched : connectors;
  }, [connectors, selectedCapability]);

  const providerExecutionDisabled = isConnectorExecutionBlocked({
    connectorId: selectedConnector?.connectorId, sessionExecutionMode: session.runtime?.providerExecutionMode, eligibility, environment,
  });
  const directSpec = selectedConnector ? DIRECT_CREDENTIAL_CONNECTORS[selectedConnector.connectorId] : undefined;
  const hasDirectConnectEndpoint = Boolean(directSpec || selectedConnector?.connectEndpoint);
  const isStrategicOAuth = isStrategicOAuthConnector(selectedConnector?.connectorId);
  const isUniversalMcp = isUniversalMcpConnector(selectedConnector?.connectorId);
  const syntheticProfile = selectedConnector ? syntheticProfileByConnector[selectedConnector.connectorId] : syntheticProfileByProvider[provider.id];
  const connectorSyntheticReady = selectedConnector
    ? selectedConnector.implemented && selectedConnector.syntheticVerified && (Boolean(syntheticProfile) || hasDirectConnectEndpoint || isUniversalMcp)
    : Boolean(syntheticProfile);
  const canCreateSyntheticConnection = environment === 'isolated-synthetic' && Boolean(session.sourceIntegration) && isAdmin && connectorSyntheticReady;
  const connectorLiveReady = selectedConnector ? selectedConnector.liveVerified && selectedConnector.status === 'AVAILABLE' && provider.liveConnectable : provider.liveConnectable;
  const connectorLiveConfigurable = environment !== 'isolated-synthetic' && Boolean(session.sourceIntegration) && isAdmin && Boolean(selectedConnector?.implemented);

  const [stage, setStage] = useState<WizardStage>(initialParentAccountId || initialOAuthGrantId ? 'explore' : 'authenticate');
  const [activeParentAccountId, setActiveParentAccountId] = useState<string | null>(initialParentAccountId);
  const [activeGrantId, setActiveGrantId] = useState<string | null>(initialOAuthGrantId);
  const [authResult, setAuthResult] = useState<AuthenticatedAccountResult | null>(null);
  const [explorerOutcome, setExplorerOutcome] = useState<ExplorerActivationOutcome | null>(null);
  const [appConfigRevision, setAppConfigRevision] = useState(0);
  const [syncWindowDays, setSyncWindowDays] = useState<number>(EPX_SYNC_WINDOWS[1].value);
  const [showGuideDrawer, setShowGuideDrawer] = useState(false);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>(() => initialFieldValues(selectedConnector, syntheticProfile, environment));
  const [createdConnectionId, setCreatedConnectionId] = useState<string | null>(null);
  const [syncIdempotencyKey, setSyncIdempotencyKey] = useState<string>(() => crypto.randomUUID());
  const [syncResult, setSyncResult] = useState<IntegrationSyncResult | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ readonly code?: string; readonly message: string } | null>(null);

  const mountedRef = useRef(true);
  const asyncEpochRef = useRef(0);
  const closeRef = useRef<() => void>(() => {});
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; asyncEpochRef.current += 1; }; }, []);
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
  function clearSecretFields(connector: ConnectorManifest | undefined) { setFieldValues((c) => clearSecretFieldValues(connector, c)); }
  function clearSecrets() { clearSecretFields(selectedConnector); }
  function selectConnector(next: ConnectorManifest) {
    asyncEpochRef.current += 1;
    setSelectedConnectorId(next.connectorId);
    setFieldValues(initialFieldValues(next, syntheticProfileByConnector[next.connectorId], environment));
    setActiveParentAccountId(null); setActiveGrantId(null); setAuthResult(null); setExplorerOutcome(null);
    setPending(false); setError(null); setStage('authenticate');
  }
  function updateField(name: string, value: string) { setFieldValues((current) => ({ ...current, [name]: value })); }
  function handleClose() { asyncEpochRef.current += 1; clearSecrets(); onClose(); }
  closeRef.current = handleClose;
  function handleBackToPrerequisites() { asyncEpochRef.current += 1; clearSecrets(); setPending(false); setError(null); setStage('authenticate'); }

  const handleAuthenticated = useCallback((result: AuthenticatedAccountResult) => {
    clearSecretFields(selectedConnector);
    setAuthResult(result); setActiveParentAccountId(result.parentAccountId); setActiveGrantId(result.grantId);
    setError(null); onConnected(); setStage('explore');
  }, [onConnected, selectedConnector]);

  const handleExplorerCompleted = useCallback((outcome: ExplorerActivationOutcome) => {
    setExplorerOutcome(outcome);
    if (outcome.parentAccountId) setActiveParentAccountId(outcome.parentAccountId);
    setError(null); onConnected(); setStage('done');
  }, [onConnected]);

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
          const sanitized = sanitizeConnectorField(field, environment);
          const value = (fieldValues[field.name] ?? '').trim();
          if (sanitized.required && !value) { setError({ code: 'INPUT_REQUIRED', message: `Vui lòng nhập đầy đủ trường bắt buộc: ${sanitized.label}.` }); return; }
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
        setCreatedConnectionId(connected.connectionId); setSyncIdempotencyKey(crypto.randomUUID()); setSyncResult(null);
        clearSecretFields(selectedConnector); onConnected(); setStage('explore');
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
      setCreatedConnectionId(created.id); setSyncIdempotencyKey(crypto.randomUUID()); setSyncResult(null);
      clearSecretFields(selectedConnector); onConnected(); setStage('explore');
    } catch (cause) {
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      clearSecrets(); setError({ code: extractErrorCode(cause), message: formatConnectError(cause) });
    } finally { if (isCurrentAsyncRun(ticket, epoch)) { setPending(false); } }
  }

  async function triggerInitialSync() {
    if (pending || !createdConnectionId) return;
    const validSyncWindowDays = normalizeSyncWindowDays(syncWindowDays);
    if (validSyncWindowDays === null) { setError({ code: 'INPUT_INVALID', message: `Khoảng đồng bộ ban đầu phải từ ${MIN_SYNC_WINDOW_DAYS} đến ${MAX_SYNC_WINDOW_DAYS} ngày.` }); return; }
    const ticket = northStart.generation; const epoch = asyncEpochRef.current;
    setPending(true); setError(null);
    try {
      const result = await northStart.request<IntegrationSyncResult>(`/v1/integrations/connections/${encodeURIComponent(createdConnectionId)}/sync`, {
        method: 'POST', body: JSON.stringify({ idempotencyKey: syncIdempotencyKey, mode: 'initial', syncWindowDays: validSyncWindowDays }), redirectOnForbidden: false,
      });
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      setSyncResult(result); onConnected(); setStage('done');
    } catch (cause) {
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      setError({ code: extractErrorCode(cause), message: formatSyncError(cause) });
    } finally { if (isCurrentAsyncRun(ticket, epoch)) { setPending(false); } }
  }

  const canConfigureConnection = isAdmin && (
    (Boolean(selectedConnector?.implemented) && (hasDirectConnectEndpoint || isStrategicOAuth || isUniversalMcp || connectorLiveReady || connectorLiveConfigurable || canCreateSyntheticConnection))
    || (canCreateSyntheticConnection && Boolean(syntheticProfile))
  );
  const allMethodOptions = compatibleConnectors.map((c) => ({
    connectorId: c.connectorId, label: EPX_METHOD_BUSINESS_LABELS[c.connectorId]?.label ?? c.displayName,
    badge: EPX_METHOD_BUSINESS_LABELS[c.connectorId]?.badge, needsOAuthApp: requiresWorkspaceOAuthApp(c.connectorId),
  }));
  const selectedEligibilityEntry = eligibility?.connectors?.find((c) => c.connectorId === selectedConnector?.connectorId);
  const alternativeMethodOptions = allMethodOptions.filter((c) => c.connectorId !== selectedConnector?.connectorId);
  const eligibleAlternatives = findEligibleAlternativeConnectors({
    selectedConnectorId: selectedConnector?.connectorId, candidates: alternativeMethodOptions,
    sessionExecutionMode: session.runtime?.providerExecutionMode, eligibility, environment,
  });
  const switchConnectorById = (id: string) => { const target = connectors.find((c) => c.connectorId === id); if (target) selectConnector(target); };
  const platformCopy = resolvePlatformCopy(selectedConnector?.connectorId, provider);
  const logoKey = selectedConnector?.connectorId ?? provider.id;
  const activeStage: 1 | 2 | 3 = stage === 'done' ? 3 : stage === 'explore' ? 2 : 1;
  void PANCAKE_PAGE_TOKEN_CONNECTOR_ID;

  return (
    <section aria-labelledby="connect-wizard-title" className="mx-auto mt-4 max-w-3xl rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6" data-testid="epx-connect-wizard">
      <div role="status" aria-live="polite" className="sr-only">
        {pending ? 'Đang xử lý kết nối tích hợp…' : `Kết nối ${platformCopy.name}: bước ${activeStage}/3`}
      </div>

      <div className="flex items-center justify-between gap-3 pb-4">
        <div>
          <h3 id="connect-wizard-title" className="text-sm font-semibold text-foreground">Thiết lập {platformCopy.name}</h3>
          {initialTargetResourceId && (
            <p className="mt-0.5 text-xs text-[#285BD1]" data-testid="wizard-target-resource-notice">
              Bổ sung tuyến cho tài nguyên đã chọn (không tạo bản ghi trùng lặp)
            </p>
          )}
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={handleClose}>Đóng</Button>
      </div>

      <WizardStepper activeStage={activeStage} />

      {error && <div className="mx-auto mt-4 max-w-lg"><EpxErrorRecoveryCard guide={resolveEpxErrorRecovery(error.code, error.message)} rawDetail={error.message} /></div>}

      {stage === 'authenticate' && (
        <div className="mt-6">
          {providerExecutionDisabled && !activeGrantId ? (
            <CalmUnavailableView
              platformName={platformCopy.name} logoKey={logoKey} connectorId={selectedConnector?.connectorId}
              setupSteps={platformCopy.steps} isAdmin={isAdmin} appConfigRevision={appConfigRevision}
              workspaceId={session.context?.workspaceId} primaryBlocker={selectedEligibilityEntry?.primaryBlocker ?? null}
              allMethods={allMethodOptions} selectedFields={selectedConnector?.fields ?? []}
              eligibleAlternatives={eligibleAlternatives} onSwitchMethod={switchConnectorById}
              onRecheckEligibility={onRecheckEligibility} rechecking={eligibilityLoading}
              onAppConfigSaved={() => setAppConfigRevision((v) => v + 1)} onOpenGuide={() => setShowGuideDrawer(true)} onClose={handleClose}
            />
          ) : !canConfigureConnection || !selectedConnector ? (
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
                <p className="mt-1 leading-5">{!isAdmin ? 'Chỉ Quản trị viên không gian làm việc mới có thể thiết lập kết nối mới.' : 'Phương thức đã chọn chưa sẵn sàng trong bản phát hành hiện tại.'}</p>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-lg space-y-5 text-center">
              <div className="flex flex-col items-center gap-2">
                <PlatformLogo platform={logoKey} size="lg" framed />
                <h4 className="text-lg font-semibold text-foreground">Kết nối {platformCopy.name}</h4>
              </div>
              <AccountAuthStep
                connector={selectedConnector} platformName={platformCopy.name} environment={environment}
                workspaceId={session.context?.workspaceId} workspaceName={session.context?.workspaceName}
                appConfigRevision={appConfigRevision} providerExecutionDisabled={providerExecutionDisabled}
                alternativeMethods={alternativeMethodOptions} legacyFieldValues={fieldValues} legacyPending={pending}
                onUpdateLegacyField={updateField} onSubmitLegacyDirect={() => void createConnection()}
                onSwitchMethod={switchConnectorById} onAppConfigSaved={() => setAppConfigRevision((v) => v + 1)}
                onOpenGuide={() => setShowGuideDrawer(true)} onAuthenticated={handleAuthenticated} onClose={handleClose}
              />
            </div>
          )}
        </div>
      )}

      {stage === 'explore' && (
        <div className="mt-6">
          {activeParentAccountId || activeGrantId ? (
            <ResourceExplorerStep
              connectorId={authResult?.connectorId ?? selectedConnector?.connectorId ?? provider.id}
              providerFamily={authResult?.providerFamily ?? provider.id} platformName={platformCopy.name}
              parentAccountId={activeParentAccountId} grantId={activeGrantId}
              initialPrincipalLabel={authResult?.principalLabel} initialLifecycleState={authResult?.lifecycleState}
              initialResources={authResult ? authResult.resources : null}
              targetResourceId={initialTargetResourceId}
              onCompleted={handleExplorerCompleted} onCancel={handleBackToPrerequisites}
            />
          ) : (
            <div className="mx-auto max-w-md space-y-4 py-4 text-center text-xs" data-testid="epx-wizard-sync-step">
              <p className="font-semibold text-foreground">Chọn khoảng lịch sử đồng bộ ban đầu cho {platformCopy.name}</p>
              <div className="flex justify-center gap-2">
                {EPX_SYNC_WINDOWS.map((win) => (
                  <Button key={win.value} type="button" size="sm" variant={syncWindowDays === win.value ? 'default' : 'outline'} onClick={() => setSyncWindowDays(win.value)}>
                    {win.value} ngày
                  </Button>
                ))}
              </div>
              <Button type="button" className="w-full" disabled={pending} onClick={() => void triggerInitialSync()}>
                <RefreshCw className={`mr-1.5 size-4 ${pending ? 'animate-spin' : ''}`} aria-hidden="true" />
                {pending ? 'Đang bắt đầu đồng bộ…' : 'Bắt đầu đồng bộ'}
              </Button>
            </div>
          )}
        </div>
      )}

      {stage === 'done' && (
        <ConnectWizardDoneStep
          platformName={platformCopy.name} logoKey={logoKey} provider={provider}
          selectedCapability={selectedCapability} syncResult={syncResult} accountOutcome={explorerOutcome}
          onAddMoreResources={activeParentAccountId ? () => { setAuthResult(null); setStage('explore'); } : undefined}
          onClose={handleClose}
        />
      )}

      <WizardFooter onOpenHelp={() => setShowGuideDrawer(true)} />
      <IntegrationGuideDrawer open={showGuideDrawer} onOpenChange={setShowGuideDrawer} focusPlatform={provider.id} />
    </section>
  );
}
