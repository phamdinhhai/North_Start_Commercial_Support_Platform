import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, ExternalLink, Plug, RefreshCw, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import {
  authStrategyLabels,
  executionMechanismLabels,
  statusLabels,
  type ConnectorManifest,
  type ProviderCatalogEntry,
} from './ProviderCatalog';
import {
  clearSecretFieldValues,
  ConnectorFieldInput,
  initialFieldValues,
  resolveAccountId,
  syntheticProfileByConnector,
  syntheticProfileByProvider,
} from './ConnectorFieldInput';

const PANCAKE_PAGE_TOKEN_CONNECTOR_ID = 'pancake-page-token-api';
const PANCAKE_REMOTE_MCP_CONNECTOR_ID = 'pancake-remote-mcp';

interface PancakeTokenConnectResult {
  readonly connectionId: string;
  readonly provider: 'pancake';
  readonly authStrategy: 'page-access-token' | 'mcp-token';
  readonly pageId: string;
  readonly credentialVersion: number;
  readonly status: 'active' | 'revoked';
  readonly executionMode: 'synthetic' | 'live';
  readonly validatedAt: string;
}

interface IntegrationSyncResult {
  readonly syncJobId: string;
  readonly connectionId: string;
  readonly provider: string;
  readonly connectorId?: string;
  readonly mode: 'initial' | 'manual';
  readonly state: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'REAUTHORIZATION_REQUIRED';
  readonly executionMode: 'disabled' | 'synthetic' | 'live';
  readonly completeness: 'UNKNOWN';
  readonly recordsAcquired: number | null;
  readonly idempotentReplay: boolean;
  readonly requestedAt: string;
  readonly nextAction: string;
}

const syncStateLabel: Readonly<Record<IntegrationSyncResult['state'], string>> = {
  QUEUED: 'Đã xếp hàng (QUEUED)',
  RUNNING: 'Đang chạy (RUNNING)',
  COMPLETED: 'Hoàn tất (COMPLETED)',
  FAILED: 'Thất bại (FAILED)',
  REAUTHORIZATION_REQUIRED: 'Cần cấp quyền lại (REAUTHORIZATION_REQUIRED)',
};

const executionModeLabel: Readonly<Record<IntegrationSyncResult['executionMode'], string>> = {
  disabled: 'Tắt (disabled)',
  synthetic: 'Môi trường cách ly (synthetic)',
  live: 'Trực tiếp (live)',
};

function formatSyncError(cause: unknown): string {
  if (cause instanceof HttpError) {
    const code = typeof cause.body?.code === 'string' ? cause.body.code : '';
    if (cause.status === 403 && code === 'PROVIDER_EXECUTION_DISABLED') {
      return '403 PROVIDER_EXECUTION_DISABLED: Môi trường hiện tại đang tắt thực thi nhà cung cấp. Bật PROVIDER_EXECUTION_MODE hoặc liên hệ quản trị hạ tầng rồi thử lại.';
    }
    if (cause.status === 403) {
      return `403 ${code || 'FORBIDDEN'}: Cần quyền Quản trị viên (Admin) ở phiên không phải demo để khởi tạo đồng bộ.`;
    }
    if (cause.status === 409 && code === 'REAUTHORIZATION_REQUIRED') {
      return '409 REAUTHORIZATION_REQUIRED: Kết nối đã bị thu hồi hoặc hết hiệu lực. Cần cấp quyền lại trước khi đồng bộ.';
    }
    if (cause.status === 409) {
      return `409 ${code || 'CONFLICT'}: Không thể đồng bộ kết nối ở trạng thái hiện tại.`;
    }
    if (cause.status === 501 && code === 'SYNC_NOT_SUPPORTED') {
      return '501 SYNC_NOT_SUPPORTED: Phương thức kết nối này chưa có bộ thực thi đồng bộ trực tiếp trên máy chủ.';
    }
    return cause.message || 'Không thể khởi tạo đồng bộ.';
  }
  return cause instanceof Error ? cause.message : 'Lỗi mạng khi gọi đồng bộ. Vui lòng thử lại.';
}

function formatConnectError(cause: unknown): string {
  if (cause instanceof HttpError) {
    const code = typeof cause.body?.code === 'string' ? cause.body.code : '';
    if (code === 'TOKEN_VALIDATION_FAILED') {
      return 'TOKEN_VALIDATION_FAILED: Không xác thực được Pancake Page Access Token với endpoint đã cấu hình.';
    }
    if (code === 'BASE_URL_NOT_ALLOWED') {
      return 'BASE_URL_NOT_ALLOWED: Pancake API Origin không thuộc danh sách được phép cho chế độ thực thi hiện tại.';
    }
    if (cause.status === 403 && code === 'PROVIDER_EXECUTION_DISABLED') {
      return '403 PROVIDER_EXECUTION_DISABLED: Thực thi nhà cung cấp đang tắt trong môi trường hiện tại.';
    }
    return code ? `${cause.status} ${code}` : 'Không thể tạo kết nối.';
  }
  return cause instanceof Error ? cause.message : 'Không thể tạo kết nối.';
}

const destinationRouteByModule: Readonly<Record<string, string>> = {
  'Quảng cáo & Chiến dịch': '/ads',
  'Hộp thư đa kênh': '/inbox',
  'CRM · Khách tiềm năng': '/leads',
};

type WizardStep = 'prerequisites' | 'configure' | 'sync' | 'done';

export interface ConnectWizardProps {
  readonly provider: ProviderCatalogEntry;
  readonly initialConnectorId?: string;
  readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly onClose: () => void;
  readonly onConnected: () => void;
}

export function ConnectWizard({
  provider,
  initialConnectorId,
  environment,
  onClose,
  onConnected,
}: ConnectWizardProps) {
  const { session } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const connectors = provider.connectors ?? [];
  const defaultConnector = connectors.find(c => c.connectorId === initialConnectorId) ?? connectors[0];

  const [selectedConnectorId, setSelectedConnectorId] = useState<string | undefined>(defaultConnector?.connectorId);
  const selectedConnector = connectors.find(c => c.connectorId === selectedConnectorId) ?? defaultConnector;
  const isPancakeTokenConnector = selectedConnector?.connectorId === PANCAKE_PAGE_TOKEN_CONNECTOR_ID;
  const isPancakeMcpConnector = selectedConnector?.connectorId === PANCAKE_REMOTE_MCP_CONNECTOR_ID;
  const isDirectCredentialConnector = isPancakeTokenConnector || isPancakeMcpConnector;

  const syntheticProfile = selectedConnector
    ? syntheticProfileByConnector[selectedConnector.connectorId]
    : syntheticProfileByProvider[provider.id];

  const connectorSyntheticReady = selectedConnector
    ? selectedConnector.implemented && selectedConnector.syntheticVerified && Boolean(syntheticProfile)
    : Boolean(syntheticProfile);

  const canCreateSyntheticConnection = environment === 'isolated-synthetic'
    && Boolean(session.sourceIntegration)
    && isAdmin
    && connectorSyntheticReady;

  const connectorLiveReady = selectedConnector
    ? selectedConnector.liveVerified && selectedConnector.status === 'AVAILABLE' && provider.liveConnectable
    : provider.liveConnectable;

  const connectorLiveConfigurable = environment !== 'isolated-synthetic'
    && Boolean(session.sourceIntegration)
    && isAdmin
    && Boolean(selectedConnector?.implemented)
    && Boolean(selectedConnector?.syncExecutable)
    && Boolean(selectedConnector?.connectEndpoint)
    && (
      selectedConnector?.blockerClass === 'OWNER_AUTHORIZATION_REQUIRED'
      || selectedConnector?.blockerClass === 'LIVE_VERIFICATION_REQUIRED'
      || selectedConnector?.blockerClass === 'OPERATIONALLY_READY'
    );

  const [step, setStep] = useState<WizardStep>('prerequisites');
  const [fieldValues, setFieldValues] = useState<Record<string, string>>(
    () => initialFieldValues(selectedConnector, syntheticProfile),
  );
  const [createdConnectionId, setCreatedConnectionId] = useState<string | null>(null);
  const [validatedConnection, setValidatedConnection] = useState<PancakeTokenConnectResult | null>(null);
  const [syncIdempotencyKey, setSyncIdempotencyKey] = useState<string>(() => crypto.randomUUID());
  const [syncResult, setSyncResult] = useState<IntegrationSyncResult | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const mountedRef = useRef(true);
  const asyncEpochRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      asyncEpochRef.current += 1;
    };
  }, []);

  function isCurrentAsyncRun(ticket: number, epoch: number): boolean {
    return mountedRef.current && ticket === northStart.generation && epoch === asyncEpochRef.current;
  }

  function clearSecretFields(connector: ConnectorManifest | undefined) {
    setFieldValues(current => clearSecretFieldValues(connector, current));
  }

  function clearSecrets() {
    clearSecretFields(selectedConnector);
  }

  function selectConnector(next: ConnectorManifest) {
    asyncEpochRef.current += 1;
    setSelectedConnectorId(next.connectorId);
    const nextProfile = syntheticProfileByConnector[next.connectorId];
    setFieldValues(initialFieldValues(next, nextProfile));
    setValidatedConnection(null);
    setPending(false);
    setError('');
  }

  function updateField(name: string, value: string) {
    setFieldValues(current => ({ ...current, [name]: value }));
  }

  function handleClose() {
    asyncEpochRef.current += 1;
    clearSecrets();
    onClose();
  }

  function handleBackToPrerequisites() {
    asyncEpochRef.current += 1;
    clearSecrets();
    setPending(false);
    setError('');
    setStep('prerequisites');
  }

  async function createConnection() {
    if (pending) return;
    if (isPancakeTokenConnector) {
      const pageId = (fieldValues.pageId ?? '').trim();
      const pageAccessToken = (fieldValues.pageAccessToken ?? '').trim();
      const baseUrl = environment === 'isolated-synthetic' ? (fieldValues.baseUrl ?? '').trim() : '';
      if (!pageId || !pageAccessToken) {
        setError('Vui lòng nhập đầy đủ Page ID và Pancake Page Access Token.');
        return;
      }
      const ticket = northStart.generation;
      const epoch = asyncEpochRef.current;
      setPending(true);
      setError('');
      try {
        const connected = await northStart.request<PancakeTokenConnectResult>(
          selectedConnector?.connectEndpoint || '/v1/integrations/connectors/pancake-token/connect',
          {
            method: 'POST',
            body: JSON.stringify({
              pageId,
              pageAccessToken,
              ...(baseUrl ? { baseUrl } : {}),
            }),
            redirectOnForbidden: false,
          },
        );
        if (!isCurrentAsyncRun(ticket, epoch)) return;
        setCreatedConnectionId(connected.connectionId);
        setValidatedConnection(connected);
        setSyncIdempotencyKey(crypto.randomUUID());
        setSyncResult(null);
        clearSecretFields(selectedConnector);
        onConnected();
        setStep('sync');
      } catch (cause) {
        if (!isCurrentAsyncRun(ticket, epoch)) return;
        clearSecretFields(selectedConnector);
        setError(formatConnectError(cause));
      } finally {
        if (isCurrentAsyncRun(ticket, epoch)) {
          setPending(false);
        }
      }
      return;
    }

    if (isPancakeMcpConnector) {
      const pageId = (fieldValues.pageId ?? '').trim();
      const mcpServerUrl = (fieldValues.mcpServerUrl ?? '').trim();
      const mcpToken = (fieldValues.mcpToken ?? '').trim();
      if (!pageId || !mcpServerUrl || !mcpToken) {
        setError('Vui lòng nhập đầy đủ Page ID, Pancake Remote MCP URL và MCP Access Token.');
        return;
      }
      const ticket = northStart.generation;
      const epoch = asyncEpochRef.current;
      setPending(true);
      setError('');
      try {
        const connected = await northStart.request<PancakeTokenConnectResult>(
          selectedConnector?.connectEndpoint || '/v1/integrations/pancake-mcp/connect',
          {
            method: 'POST',
            body: JSON.stringify({ pageId, mcpServerUrl, mcpToken }),
            redirectOnForbidden: false,
          },
        );
        if (!isCurrentAsyncRun(ticket, epoch)) return;
        setCreatedConnectionId(connected.connectionId);
        setValidatedConnection(connected);
        setSyncIdempotencyKey(crypto.randomUUID());
        setSyncResult(null);
        clearSecretFields(selectedConnector);
        onConnected();
        setStep('sync');
      } catch (cause) {
        if (!isCurrentAsyncRun(ticket, epoch)) return;
        clearSecretFields(selectedConnector);
        setError(formatConnectError(cause));
      } finally {
        if (isCurrentAsyncRun(ticket, epoch)) {
          setPending(false);
        }
      }
      return;
    }

    const accountId = resolveAccountId(selectedConnector, syntheticProfile, fieldValues);
    if (!syntheticProfile || !accountId) {
      setError('Vui lòng nhập đầy đủ mã tài khoản / định danh bắt buộc.');
      return;
    }
    const ticket = northStart.generation;
    const epoch = asyncEpochRef.current;
    setPending(true);
    setError('');
    try {
      const created = await northStart.request<{ id: string }>('/v1/source-integrations/connections', {
        method: 'POST',
        body: JSON.stringify({
          provider: syntheticProfile.provider,
          route: syntheticProfile.route,
          pageId: accountId,
        }),
        redirectOnForbidden: false,
      });
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      setCreatedConnectionId(created.id);
      setValidatedConnection(null);
      setSyncIdempotencyKey(crypto.randomUUID());
      setSyncResult(null);
      clearSecretFields(selectedConnector);
      onConnected();
      setStep('sync');
    } catch (cause) {
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      clearSecrets();
      setError(formatConnectError(cause));
    } finally {
      if (isCurrentAsyncRun(ticket, epoch)) {
        setPending(false);
      }
    }
  }

  async function triggerInitialSync() {
    if (pending) return;
    if (!createdConnectionId) {
      setError('Chưa xác định được mã kết nối để khởi tạo đồng bộ.');
      return;
    }
    const ticket = northStart.generation;
    const epoch = asyncEpochRef.current;
    setPending(true);
    setError('');
    try {
      const result = await northStart.request<IntegrationSyncResult>(
        `/v1/integrations/connections/${encodeURIComponent(createdConnectionId)}/sync`,
        {
          method: 'POST',
          body: JSON.stringify({
            idempotencyKey: syncIdempotencyKey,
            mode: 'initial',
          }),
          redirectOnForbidden: false,
        },
      );
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      setSyncResult(result);
      onConnected();
      setStep('done');
    } catch (cause) {
      if (!isCurrentAsyncRun(ticket, epoch)) return;
      setError(formatSyncError(cause));
    } finally {
      if (isCurrentAsyncRun(ticket, epoch)) {
        setPending(false);
      }
    }
  }

  const canConfigureConnection = isAdmin && (
    (isDirectCredentialConnector && (connectorLiveReady || connectorLiveConfigurable || canCreateSyntheticConnection))
    || (canCreateSyntheticConnection && Boolean(syntheticProfile))
  );

  const activePrerequisites = selectedConnector?.prerequisites.length
    ? selectedConnector.prerequisites
    : provider.missingPrerequisites;

  return (
    <section
      aria-labelledby="connect-wizard-title"
      className="mt-4 rounded-xl border-2 border-primary/40 bg-card p-5 shadow-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Plug className="size-4 text-primary" aria-hidden="true" />
          <h3 id="connect-wizard-title" className="text-base font-semibold">
            Trình hướng dẫn kết nối · {provider.name}
          </h3>
          {selectedConnector && (
            <Badge variant="secondary">{selectedConnector.displayName}</Badge>
          )}
          <Badge variant="outline">
            {step === 'prerequisites' && 'Bước 1/4 · Phương thức & Điều kiện'}
            {step === 'configure' && 'Bước 2/4 · Tài khoản & Nguồn'}
            {step === 'sync' && 'Bước 3/4 · Khởi tạo đồng bộ'}
            {step === 'done' && 'Bước 4/4 · Hoàn tất'}
          </Badge>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={handleClose}>Đóng</Button>
      </div>

      {error && <div className="mt-3"><ErrorNotice message={error} /></div>}

      {step === 'prerequisites' && (
        <div className="mt-4 space-y-4 text-sm">
          {connectors.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-foreground">
                {connectors.length > 1
                  ? 'Chọn phương thức kết nối & xác thực'
                  : 'Phương thức kết nối & xác thực'}
              </p>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Phương thức kết nối">
                {connectors.map(connector => {
                  const active = connector.connectorId === selectedConnector?.connectorId;
                  return (
                    <button
                      key={connector.connectorId}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => selectConnector(connector)}
                      className={`rounded-lg border p-3 text-left text-xs transition ${
                        active ? 'border-primary bg-accent/60' : 'bg-background hover:border-primary/60'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-semibold text-foreground">{connector.displayName}</span>
                        <Badge variant={connector.official ? 'secondary' : 'outline'}>
                          {connector.official ? 'Chính thức' : 'Không chính thức'}
                        </Badge>
                      </div>
                      <p className="mt-1 text-muted-foreground">
                        {connector.authStrategies.map(s => authStrategyLabels[s]).join(' + ')}
                        {' · '}
                        {connector.executionMechanisms.map(m => executionMechanismLabels[m]).join(' · ')}
                      </p>
                      <p className="mt-1 text-muted-foreground">
                        Trạng thái: {statusLabels[connector.status]}
                        {' · '}
                        {connector.liveVerified
                          ? 'Sẵn sàng live'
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

          <p className="text-muted-foreground">{provider.requirementsSummary}</p>

          {activePrerequisites.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <p className="flex items-center gap-1.5 font-semibold">
                <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                {selectedConnector && !selectedConnector.implemented
                  ? 'Phương thức này chưa sẵn sàng thực thi trong môi trường hiện tại'
                  : 'Điều kiện cần cho kết nối live chưa hoàn tất'}
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {activePrerequisites.map(item => <li key={item}>{item}</li>)}
              </ul>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Hành động khuyến nghị:</span> {provider.nextAction}
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            {connectorLiveReady ? (
              <Button type="button" size="sm" onClick={() => setStep('configure')}>
                Tiếp tục cấp quyền live <ArrowRight className="ml-1 size-4" />
              </Button>
            ) : connectorLiveConfigurable ? (
              <Button type="button" size="sm" onClick={() => setStep('configure')}>
                Tiếp tục nhập thông tin xác thực live <ArrowRight className="ml-1 size-4" />
              </Button>
            ) : canCreateSyntheticConnection ? (
              <Button type="button" size="sm" onClick={() => setStep('configure')}>
                Tiếp tục thiết lập kết nối môi trường cách ly <ArrowRight className="ml-1 size-4" />
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">
                {!isAdmin
                  ? 'Cần quyền Quản trị viên (Admin) của không gian làm việc để thiết lập kết nối.'
                  : selectedConnector && !selectedConnector.implemented
                    ? 'Phương thức đã chọn chưa triển khai runtime thực thi. Hãy chọn phương thức đã kiểm chứng ở trên hoặc liên hệ quản trị hạ tầng.'
                    : 'Cần quản trị hạ tầng cấu hình ứng dụng nhà cung cấp trước khi bắt đầu kết nối trực tiếp.'}
              </p>
            )}
          </div>
        </div>
      )}

      {step === 'configure' && (
        canConfigureConnection ? (
          <div className="mt-4 space-y-4 text-sm">
            <p className="text-xs text-muted-foreground">
              Tạo kết nối thuộc không gian làm việc hiện tại cho nền tảng <strong>{provider.name}</strong>
              {selectedConnector ? ` (${selectedConnector.displayName})` : ''}.
              Mọi quyền truy cập được giới hạn chỉ đọc trong phạm vi tài khoản đã chọn.
            </p>
            {selectedConnector && selectedConnector.fields.length > 0 ? (
              <form
                className="space-y-3"
                onSubmit={event => {
                  event.preventDefault();
                  void createConnection();
                }}
              >
                {selectedConnector.fields
                  .filter(field => !(isPancakeTokenConnector && environment !== 'isolated-synthetic' && field.name === 'baseUrl'))
                  .map(field => {
                  const secretInSynthetic = field.type === 'secret'
                    && environment === 'isolated-synthetic'
                    && !isDirectCredentialConnector;
                  return (
                    <div key={field.name}>
                      <ConnectorFieldInput
                        field={field}
                        value={fieldValues[field.name] ?? ''}
                        onChange={next => updateField(field.name, next)}
                        disabled={pending || secretInSynthetic}
                      />
                      {secretInSynthetic && (
                        <p className="mt-1 text-xs text-amber-800">
                          Môi trường cách ly không thu thập bí mật live; chỉ định danh tài khoản được gửi để tạo kết nối thử nghiệm.
                        </p>
                      )}
                      {field.type === 'secret' && isDirectCredentialConnector && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Token chỉ được gửi một lần tới máy chủ để kiểm tra chỉ đọc và mã hóa AES-256-GCM; sẽ tự xóa khỏi biểu mẫu ngay sau khi gửi.
                        </p>
                      )}
                    </div>
                  );
                })}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button type="button" variant="outline" size="sm" onClick={handleBackToPrerequisites}>
                    <ArrowLeft className="mr-1 size-4" /> Quay lại
                  </Button>
                  <Button type="submit" size="sm" disabled={pending}>
                    {pending ? 'Đang tạo kết nối…' : 'Xác nhận & Tạo kết nối'} <ArrowRight className="ml-1 size-4" />
                  </Button>
                </div>
              </form>
            ) : syntheticProfile ? (
              <>
                <div className="max-w-md space-y-1.5">
                  <Label htmlFor="wizard-account-id">{syntheticProfile.accountLabel}</Label>
                  <Input
                    id="wizard-account-id"
                    value={fieldValues.accountId ?? ''}
                    onChange={event => updateField('accountId', event.target.value)}
                    placeholder={syntheticProfile.placeholder}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={handleBackToPrerequisites}>
                    <ArrowLeft className="mr-1 size-4" /> Quay lại
                  </Button>
                  <Button type="button" size="sm" disabled={pending} onClick={() => void createConnection()}>
                    {pending ? 'Đang tạo kết nối…' : 'Xác nhận & Tạo kết nối'} <ArrowRight className="ml-1 size-4" />
                  </Button>
                </div>
              </>
            ) : null}
          </div>
        ) : (
          <div className="mt-4 space-y-4 text-sm" data-testid="connect-wizard-live-fallback">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <p className="flex items-center gap-1.5 font-semibold">
                <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                Luồng cấu hình kết nối trực tiếp (live) chưa mở trong trình hướng dẫn này
              </p>
              <p className="mt-1.5 leading-5">
                {!isAdmin
                  ? 'Cần quyền Quản trị viên (Admin) của không gian làm việc để thiết lập kết nối nhà cung cấp.'
                  : connectorLiveReady
                    ? `Phương thức ${selectedConnector?.displayName ?? provider.name} yêu cầu luồng cấp quyền live riêng trên máy chủ. Không thu thập bí mật hoặc tạo kết nối thử nghiệm tại bước này.`
                    : 'Môi trường hiện tại không hỗ trợ tạo kết nối cho phương thức đã chọn. Hãy quay lại bước điều kiện để kiểm tra trạng thái cấu hình.'}
              </p>
            </div>
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Hành động khuyến nghị:</span> {provider.nextAction}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={handleBackToPrerequisites}>
                <ArrowLeft className="mr-1 size-4" /> Quay lại
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={handleClose}>
                Đóng
              </Button>
            </div>
          </div>
        )
      )}

      {step === 'sync' && (
        <div className="mt-4 space-y-3 text-sm">
          <p className="flex items-center gap-2 font-medium text-emerald-700">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            Đã tạo kết nối thành công {createdConnectionId ? `(${createdConnectionId.slice(0, 8)}…)` : ''}.
          </p>
          {validatedConnection && (
            <p className="text-xs text-muted-foreground">
              Đã xác thực token chỉ đọc cho Trang <strong>{validatedConnection.pageId}</strong> (phiên bản bí mật v{validatedConnection.credentialVersion} · chế độ {executionModeLabel[validatedConnection.executionMode]}).
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Kết nối chưa tự động coi là đã đồng bộ cho đến khi máy chủ thực thi đồng bộ và ghi nhận dữ liệu thực tế từ nguồn.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={pending} onClick={() => void triggerInitialSync()}>
              <RefreshCw className="mr-1 size-4" />
              {pending ? 'Đang đồng bộ từ nguồn…' : error ? 'Thử khởi tạo đồng bộ lại' : 'Khởi tạo đồng bộ'}
            </Button>
          </div>
        </div>
      )}

      {step === 'done' && (
        <div className="mt-4 space-y-3 text-sm">
          <p className="flex items-center gap-2 font-medium text-emerald-700">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            Kết nối đã sẵn sàng trong Trung tâm tích hợp.
          </p>
          {syncResult && (
            <dl className="grid gap-2 rounded-lg border bg-muted/30 p-3 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">Trạng thái tác vụ</dt>
                <dd className="font-semibold text-foreground">{syncStateLabel[syncResult.state]}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Chế độ thực thi</dt>
                <dd className="font-semibold text-foreground">{executionModeLabel[syncResult.executionMode]}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Bản ghi đã ghi nhận</dt>
                <dd className="font-semibold text-foreground">
                  {syncResult.recordsAcquired === null ? 'UNKNOWN' : syncResult.recordsAcquired}
                  {' · '}Độ đầy đủ {syncResult.completeness}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Mã tác vụ</dt>
                <dd className="font-mono text-[11px] text-foreground">{syncResult.syncJobId}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground">Bước tiếp theo</dt>
                <dd className="text-foreground">{syncResult.nextAction}</dd>
              </div>
            </dl>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {provider.destinationModules.map(mod => {
              const route = destinationRouteByModule[mod];
              if (!route) return null;
              return (
                <Link
                  key={mod}
                  to={route}
                  className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
                >
                  Mở {mod} <ExternalLink className="size-3.5" aria-hidden="true" />
                </Link>
              );
            })}
            <Button type="button" variant="outline" size="sm" onClick={handleClose}>Hoàn tất</Button>
          </div>
        </div>
      )}
    </section>
  );
}
