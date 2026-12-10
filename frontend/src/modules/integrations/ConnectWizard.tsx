import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ShieldAlert } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import type { DiscoveredPancakePage } from '@/api/crm-types';
import type { ConnectorManifest, ProviderCatalogEntry } from './ProviderCatalog';
import { clearSecretFieldValues, ConnectorFieldInput, initialFieldValues, resolveAccountId, syntheticProfileByConnector, syntheticProfileByProvider } from './ConnectorFieldInput';
import {
  DIRECT_CREDENTIAL_CONNECTORS, formatConnectError, resolveValidatedResourceId,
  type DirectConnectResult, type IntegrationSyncResult,
} from './connect-wizard-helpers';
import { PancakePageDiscoveryPanel } from './PancakePageDiscoveryPanel';
import { ConnectWizardDoneStep, ConnectWizardSyncStep, EpxCapabilityAndMethodSelector, resolveProviderCapabilities } from './ConnectWizardSteps';
import { ConnectorCredentialForm } from './McpConnectStep';
import { isStrategicOAuthConnector, OAuthConnectStep } from './OAuthConnectStep';
import { isUniversalMcpConnector, MCP_CONNECTOR_META } from './mcp-connect-helpers';
import { UniversalMcpWizardPanel } from './UniversalMcpWizardPanel';
import { EPX_METHOD_BUSINESS_LABELS, EPX_SYNC_WINDOWS, resolveEpxErrorRecovery, type EpxBusinessCapability } from './epx-profiles';
import { EpxErrorRecoveryCard, extractErrorCode, type WorkspaceAppConfigSummary } from './EpxInlineAppConfig';
import { buildConnectorPrerequisites, EpxPrerequisiteChecklist } from './EpxPrerequisiteChecklist';

const PANCAKE_PAGE_TOKEN_CONNECTOR_ID = 'pancake-page-token-api';
const PANCAKE_TOKEN_CONNECT_ENDPOINT = '/v1/integrations/connectors/pancake-token/connect';

function formatSyncError(cause: unknown): string {
  if (cause instanceof HttpError) {
    const code = typeof cause.body?.code === 'string' ? cause.body.code : '';
    if (cause.status === 403 && code === 'PROVIDER_EXECUTION_DISABLED') return '403 PROVIDER_EXECUTION_DISABLED: Môi trường hiện tại đang tắt thực thi nhà cung cấp.';
    if (cause.status === 409 && code === 'REAUTHORIZATION_REQUIRED') return '409 REAUTHORIZATION_REQUIRED: Kết nối đã bị thu hồi hoặc hết hiệu lực.';
    if (cause.status === 501 && code === 'SYNC_NOT_SUPPORTED') return '501 SYNC_NOT_SUPPORTED: Phương thức kết nối này chưa có bộ thực thi đồng bộ trực tiếp trên máy chủ.';
    return cause.message || 'Không thể khởi tạo đồng bộ.';
  }
  return cause instanceof Error ? cause.message : 'Lỗi mạng khi gọi đồng bộ. Vui lòng thử lại.';
}

type WizardStep = 'configure' | 'sync' | 'done';

export interface ConnectWizardProps {
  readonly provider: ProviderCatalogEntry; readonly initialConnectorId?: string;
  readonly initialOAuthGrantId?: string | null; readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly onClose: () => void; readonly onConnected: () => void;
}

export function ConnectWizard({ provider, initialConnectorId, initialOAuthGrantId = null, environment, onClose, onConnected }: ConnectWizardProps) {
  const { session } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const providerExecutionDisabled = session.runtime?.providerExecutionMode === 'disabled';
  const connectors = provider.connectors ?? [];
  const capabilities = useMemo(() => resolveProviderCapabilities(provider.id), [provider.id]);

  const initialCapability = useMemo(() => {
    if (!capabilities.length) return undefined;
    return (initialConnectorId ? capabilities.find(c => c.connectorIds.includes(initialConnectorId)) : undefined) ?? capabilities[0];
  }, [capabilities, initialConnectorId]);

  const defaultConnector = useMemo(() => {
    if (initialConnectorId) { const explicit = connectors.find(c => c.connectorId === initialConnectorId); if (explicit) return explicit; }
    if (initialCapability) {
      return connectors.find(c => c.connectorId === initialCapability.recommendedConnectorId)
        ?? connectors.find(c => initialCapability.connectorIds.includes(c.connectorId)) ?? connectors[0];
    }
    return connectors[0];
  }, [connectors, initialConnectorId, initialCapability]);

  const [selectedCapabilityId, setSelectedCapabilityId] = useState<string | undefined>(initialCapability?.id);
  const selectedCapability = capabilities.find(c => c.id === selectedCapabilityId) ?? capabilities[0];
  const compatibleConnectors = useMemo(() => {
    if (!selectedCapability) return connectors;
    const matched = connectors.filter(c => selectedCapability.connectorIds.includes(c.connectorId));
    return matched.length ? matched : connectors;
  }, [connectors, selectedCapability]);

  const [selectedConnectorId, setSelectedConnectorId] = useState<string | undefined>(defaultConnector?.connectorId);
  const selectedConnector = compatibleConnectors.find(c => c.connectorId === selectedConnectorId)
    ?? connectors.find(c => c.connectorId === selectedConnectorId) ?? compatibleConnectors[0];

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
  const [oauthAppConfig, setOAuthAppConfig] = useState<WorkspaceAppConfigSummary | null>(null);
  const [syncWindowDays, setSyncWindowDays] = useState<number>(EPX_SYNC_WINDOWS[0].value);
  const [showTokenFallback, setShowTokenFallback] = useState(!isStrategicOAuth);
  const [showLegacyMcpForm, setShowLegacyMcpForm] = useState(false);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>(() => initialFieldValues(selectedConnector, syntheticProfile));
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
    setFieldValues(initialFieldValues(next, syntheticProfileByConnector[next.connectorId]));
    setPendingGrantId(null); setOAuthAppConfig(null);
    setShowTokenFallback(!isStrategicOAuthConnector(next.connectorId));
    setShowLegacyMcpForm(false); setDiscoveredPages([]); setDiscoveringPages(false);
    setDiscoveryError(''); setValidatedConnection(null); setPending(false); setError(null);
  }
  function selectCapability(cap: EpxBusinessCapability) {
    setSelectedCapabilityId(cap.id);
    const nextConn = connectors.find(c => c.connectorId === cap.recommendedConnectorId) ?? connectors.find(c => cap.connectorIds.includes(c.connectorId));
    if (nextConn) selectConnector(nextConn);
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
    if (!accessToken) { setDiscoveryError('Vui lòng nhập Account / Page Access Token trước khi khám phá danh sách Trang.'); return; }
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
      if (!pages.length) setDiscoveryError('Token hợp lệ nhưng không tìm thấy Trang nào trong phạm vi quyền đọc.');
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
    const ticket = northStart.generation; const epoch = asyncEpochRef.current;
    setPending(true); setError(null);
    try {
      const result = await northStart.request<IntegrationSyncResult>(
        `/v1/integrations/connections/${encodeURIComponent(createdConnectionId)}/sync`,
        { method: 'POST', body: JSON.stringify({ idempotencyKey: syncIdempotencyKey, mode: 'initial' }), redirectOnForbidden: false },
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
  const alternativeConnectors = compatibleConnectors.filter(c => c.connectorId !== selectedConnector?.connectorId);
  const alternativeMethodOptions = alternativeConnectors.map(c => ({ connectorId: c.connectorId, label: EPX_METHOD_BUSINESS_LABELS[c.connectorId]?.label ?? c.displayName }));
  const prerequisiteItems = selectedConnector ? buildConnectorPrerequisites({
    connector: selectedConnector, environment, providerExecutionDisabled, isAdmin,
    isOAuthMethod: isStrategicOAuth, isMcpMethod: isUniversalMcp,
    supportsDcr: Boolean(universalMcpConnectorId && MCP_CONNECTOR_META[universalMcpConnectorId].supportsDcr),
    oauthAppConfig,
  }) : [];
  const validatedResourceId = resolveValidatedResourceId(validatedConnection);
  const hasLegacyMcpFields = Boolean(selectedConnector && selectedConnector.fields.length > 0 && hasDirectConnectEndpoint);
  const renderDirectForm = isUniversalMcp ? (showLegacyMcpForm && !pendingGrantId && hasLegacyMcpFields) : (!isStrategicOAuth || (showTokenFallback && !pendingGrantId));

  return (
    <section aria-labelledby="connect-wizard-title" className="mt-4 rounded-xl border-2 border-primary/40 bg-card p-4 shadow-panel sm:p-5" data-testid="epx-connect-wizard">
      <div role="status" aria-live="polite" className="sr-only">
        {pending ? 'Đang xử lý kết nối tích hợp…' : `Trình hướng dẫn kết nối ${provider.name}: bước ${step}`}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <PlatformLogo platform={selectedConnector?.connectorId ?? provider.id} size="sm" framed />
          <h3 id="connect-wizard-title" className="text-base font-semibold">Kết nối {provider.name}</h3>
          {selectedConnector && <Badge variant="secondary">{EPX_METHOD_BUSINESS_LABELS[selectedConnector.connectorId]?.label ?? selectedConnector.displayName}</Badge>}
          <Badge variant="outline">
            {step === 'configure' && 'Bước 1/3 · Chọn mục tiêu & Thiết lập'}
            {step === 'sync' && 'Bước 2/3 · Khởi tạo đồng bộ'}
            {step === 'done' && 'Bước 3/3 · Hoàn tất'}
          </Badge>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={handleClose}>Đóng</Button>
      </div>

      {error && <div className="mt-3"><EpxErrorRecoveryCard guide={resolveEpxErrorRecovery(error.code, error.message)} rawDetail={error.message} /></div>}

      {step === 'configure' && (
        <div className="mt-4 space-y-4 text-sm">
          <EpxCapabilityAndMethodSelector
            provider={provider} capabilities={capabilities} selectedCapability={selectedCapability}
            compatibleConnectors={compatibleConnectors} selectedConnector={selectedConnector}
            onSelectCapability={selectCapability} onSelectConnector={selectConnector}
          />
          {prerequisiteItems.length > 0 && (
            <EpxPrerequisiteChecklist items={prerequisiteItems} alternativeConnectors={alternativeConnectors} onSelectConnector={selectConnector} />
          )}
          {canConfigureConnection ? (
            <div className="space-y-4">
              {universalMcpConnectorId && selectedConnector && (
                <UniversalMcpWizardPanel
                  connectorId={universalMcpConnectorId} displayName={selectedConnector.displayName}
                  environment={environment} appConfigRevision={appConfigRevision} pendingGrantId={pendingGrantId}
                  providerExecutionDisabled={providerExecutionDisabled}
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
                  alternativeMethods={alternativeMethodOptions}
                  onSwitchMethod={(id) => { const target = connectors.find(c => c.connectorId === id); if (target) selectConnector(target); }}
                  onAppConfigLoaded={setOAuthAppConfig} onAppConfigSaved={() => setAppConfigRevision(v => v + 1)}
                  onClearGrant={() => setPendingGrantId(null)} onActivated={handleOAuthActivated}
                  onShowTokenFallback={setShowTokenFallback} showTokenFallback={showTokenFallback}
                />
              )}
              {selectedConnector?.runtimeLocation === 'local-companion' && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950" data-testid="wizard-companion-notice">
                  Local Companion chạy cục bộ trên máy trạm được cấp phép; không lưu mật khẩu tài khoản cá nhân trên máy chủ North Start.
                </p>
              )}
              {renderDirectForm && selectedConnector && selectedConnector.fields.length > 0 ? (
                <ConnectorCredentialForm connector={selectedConnector} onSubmit={event => { event.preventDefault(); void createConnection(); }}>
                  {providerExecutionDisabled && <EpxErrorRecoveryCard guide={resolveEpxErrorRecovery('PROVIDER_EXECUTION_DISABLED')} />}
                  {isStrategicOAuth && <p className="text-xs font-medium text-muted-foreground">Kết nối bằng mã truy cập (dự phòng khi chưa dùng OAuth trình duyệt):</p>}
                  {selectedConnector.fields
                    .filter(field => !((directSpec?.optionalSyntheticBaseUrl || !field.required) && environment !== 'isolated-synthetic' && field.name === 'baseUrl'))
                    .map(field => {
                      const secretInSynthetic = field.type === 'secret' && environment === 'isolated-synthetic' && !hasDirectConnectEndpoint;
                      return (
                        <div key={field.name}>
                          <ConnectorFieldInput field={field} value={fieldValues[field.name] ?? ''} onChange={next => updateField(field.name, next)} disabled={pending || secretInSynthetic} />
                          {secretInSynthetic && <p className="mt-1 text-xs text-amber-800">Môi trường cách ly không thu thập bí mật live; chỉ định danh tài khoản được gửi để tạo kết nối thử nghiệm.</p>}
                          {field.type === 'secret' && hasDirectConnectEndpoint && <p className="mt-1 text-xs text-muted-foreground">Token chỉ gửi một lần để xác minh chỉ đọc và mã hóa AES-256-GCM; tự xóa khỏi biểu mẫu ngay sau khi gửi.</p>}
                        </div>
                      );
                    })}
                  {(isPancakePageToken || isPancakeMcp) && (
                    <PancakePageDiscoveryPanel
                      mcp={isPancakeMcp} pages={discoveredPages} selectedPageId={fieldValues.pageId ?? ''}
                      discovering={discoveringPages}
                      hasToken={isPancakeMcp ? Boolean(fieldValues.mcpToken?.trim() && fieldValues.mcpServerUrl?.trim()) : Boolean((fieldValues.pageAccessToken ?? '').trim())}
                      disabled={pending || providerExecutionDisabled} error={discoveryError}
                      onDiscover={() => void discoverPancakePages()} onSelectPage={page => updateField('pageId', page.pageId)}
                    />
                  )}
                  <div className="max-w-md space-y-1">
                    <Label htmlFor="wizard-initial-window" className="text-xs">Khung đồng bộ ban đầu dự kiến</Label>
                    <select id="wizard-initial-window" value={syncWindowDays} disabled={pending} onChange={e => setSyncWindowDays(Number(e.target.value))}
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">
                      {EPX_SYNC_WINDOWS.map(w => <option key={w.value} value={w.value}>{w.label}</option>)}
                    </select>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button type="button" variant="outline" size="sm" onClick={handleBackToPrerequisites}><ArrowLeft className="mr-1 size-4" /> Xóa biểu mẫu</Button>
                    <Button type="submit" size="sm" disabled={pending || providerExecutionDisabled}>{pending ? 'Đang tạo kết nối…' : 'Xác nhận & Tạo kết nối'} <ArrowRight className="ml-1 size-4" /></Button>
                  </div>
                </ConnectorCredentialForm>
              ) : renderDirectForm && syntheticProfile ? (
                <div className="space-y-3">
                  <div className="max-w-md space-y-1.5">
                    <Label htmlFor="wizard-account-id">{syntheticProfile.accountLabel}</Label>
                    <Input id="wizard-account-id" value={fieldValues.accountId ?? ''} onChange={event => updateField('accountId', event.target.value)} placeholder={syntheticProfile.placeholder} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={handleBackToPrerequisites}><ArrowLeft className="mr-1 size-4" /> Đặt lại</Button>
                    <Button type="button" size="sm" disabled={pending || providerExecutionDisabled} onClick={() => void createConnection()}>{pending ? 'Đang tạo kết nối…' : 'Xác nhận & Tạo kết nối'} <ArrowRight className="ml-1 size-4" /></Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3" data-testid="connect-wizard-live-fallback">
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                <p className="flex items-center gap-1.5 font-semibold"><ShieldAlert className="size-4 shrink-0" aria-hidden="true" />Chưa thể thực thi phương thức này với tài khoản hiện tại</p>
                <p className="mt-1 leading-5">
                  {!isAdmin
                    ? 'Cần vai trò Quản trị viên (Admin) của không gian làm việc để thiết lập kết nối nhà cung cấp.'
                    : 'Phương thức đã chọn chưa sẵn sàng thực thi trong bản phát hành hiện tại. Hãy chọn phương thức thay thế ở danh sách phía trên.'}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {step === 'sync' && (
        <ConnectWizardSyncStep
          createdConnectionId={createdConnectionId} validatedConnection={validatedConnection}
          resourceLabel={directSpec?.resourceLabel ?? 'tài nguyên'} validatedResourceId={validatedResourceId}
          syncWindowDays={syncWindowDays} onSyncWindowChange={setSyncWindowDays}
          pending={pending} hasError={Boolean(error)} onTriggerSync={() => void triggerInitialSync()}
        />
      )}

      {step === 'done' && (
        <ConnectWizardDoneStep provider={provider} selectedCapability={selectedCapability} syncResult={syncResult} onClose={handleClose} />
      )}
    </section>
  );
}
