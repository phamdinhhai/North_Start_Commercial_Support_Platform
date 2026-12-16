import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowRight, ChevronDown, ExternalLink, KeyRound, Lock, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { northStart } from '@/providers/north-start';
import type { ConnectorManifest } from './ProviderCatalog';
import { ConnectorFieldInput, sanitizeConnectorField } from './ConnectorFieldInput';
import { resolveEpxErrorRecovery, type EpxErrorRecoveryGuide } from './epx-profiles';
import {
  EpxErrorRecoveryCard, EpxInlineAppConfig, extractErrorCode, extractErrorMessage,
  type AlternativeMethodOption,
} from './EpxInlineAppConfig';
import { isUniversalMcpConnector, MCP_CONNECTOR_META, type McpConnectorProfile } from './mcp-connect-helpers';
import type { SelectableExternalResource } from './MultiResourcePicker';
import {
  ACCOUNT_FIRST_DIRECT_TOKEN_CONNECTORS, isAccountFirstDirectTokenConnector,
  isStrategicOAuthConnector, NATIVE_OAUTH_CTA, resolveTokenCopy, STRATEGIC_OAUTH_CONNECTOR_IDS,
} from './integration-onboarding-helpers';

export {
  ACCOUNT_FIRST_DIRECT_TOKEN_CONNECTORS, isAccountFirstDirectTokenConnector,
  isStrategicOAuthConnector, STRATEGIC_OAUTH_CONNECTOR_IDS,
};

export interface AuthenticatedAccountResult {
  readonly parentAccountId: string;
  readonly grantId: string;
  readonly connectorId: string;
  readonly providerFamily: string;
  readonly principalLabel: string;
  readonly lifecycleState: string;
  readonly resources: readonly SelectableExternalResource[];
  readonly discoveryErrorCode?: string;
}

interface OAuthStatusRes { readonly connectorId: string; readonly configured: boolean; readonly mode: 'interactive_oauth' | 'token_paste_only'; }
type Stage1ViewMode = 'oauth' | 'account-token' | 'oauth-setup' | 'legacy-direct';

export interface AccountAuthStepProps {
  readonly connector: ConnectorManifest;
  readonly platformName: string;
  readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly workspaceId?: string;
  readonly workspaceName?: string;
  readonly appConfigRevision: number;
  readonly providerExecutionDisabled?: boolean;
  readonly alternativeMethods: readonly AlternativeMethodOption[];
  readonly legacyFieldValues: Readonly<Record<string, string>>;
  readonly legacyPending: boolean;
  readonly onUpdateLegacyField: (name: string, value: string) => void;
  readonly onSubmitLegacyDirect: () => void;
  readonly onSwitchMethod: (connectorId: string) => void;
  readonly onAppConfigSaved: () => void;
  readonly onOpenGuide: () => void;
  readonly onAuthenticated: (result: AuthenticatedAccountResult) => void;
  readonly onClose: () => void;
}

export function AccountAuthStep({
  connector, platformName, environment, workspaceId, workspaceName, appConfigRevision,
  providerExecutionDisabled = false, alternativeMethods, legacyFieldValues, legacyPending,
  onUpdateLegacyField, onSubmitLegacyDirect, onSwitchMethod, onAppConfigSaved,
  onOpenGuide, onAuthenticated, onClose,
}: AccountAuthStepProps) {
  const uid = useId();
  const connectorId = connector.connectorId;
  const isMcp = isUniversalMcpConnector(connectorId);
  const isNativeOAuth = isStrategicOAuthConnector(connectorId);
  const supportsDirectToken = isAccountFirstDirectTokenConnector(connectorId);
  const isPancakeToken = connectorId === 'pancake-page-token-api';
  const isGoogleSelfHosted = connectorId === 'google-ads-mcp';
  const showDemoGuard = Boolean((workspaceId ?? '').startsWith('owner-demo-') || (workspaceName ?? '').includes('[SYNTHETIC DEMO]'));

  const [mcpProfile, setMcpProfile] = useState<McpConnectorProfile | null>(null);
  const [oauthStatus, setOAuthStatus] = useState<OAuthStatusRes | null>(null);
  const [readinessLoading, setReadinessLoading] = useState(isMcp || isNativeOAuth);
  const [manualView, setManualView] = useState<Stage1ViewMode | null>(null);
  const [token, setToken] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [syntheticBaseUrl, setSyntheticBaseUrl] = useState('');
  const [busy, setBusy] = useState<'idle' | 'oauth' | 'token'>('idle');
  const [errorState, setErrorState] = useState<{ readonly guide: EpxErrorRecoveryGuide; readonly detail?: string } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; setToken(''); };
  }, []);

  useEffect(() => {
    setManualView(null); setToken(''); setEndpointUrl(''); setSyntheticBaseUrl(''); setErrorState(null); setBusy('idle');
  }, [connectorId]);

  useEffect(() => {
    if (!isMcp && !isNativeOAuth) { setReadinessLoading(false); return; }
    const controller = new AbortController();
    const ticket = northStart.generation;
    setReadinessLoading(true);
    const req = isMcp
      ? northStart.request<{ profiles?: readonly McpConnectorProfile[] }>('/v1/integrations/mcp/profiles', { signal: controller.signal, redirectOnForbidden: false })
          .then((res) => { if (mountedRef.current && ticket === northStart.generation) setMcpProfile((res.profiles ?? []).find((p) => p.connectorId === connectorId) ?? null); })
          .catch(() => { if (mountedRef.current && ticket === northStart.generation) setMcpProfile(null); })
      : northStart.request<OAuthStatusRes>(`/v1/integrations/oauth/${encodeURIComponent(connectorId)}/status`, { signal: controller.signal, redirectOnForbidden: false })
          .then((res) => { if (mountedRef.current && ticket === northStart.generation) setOAuthStatus(res); })
          .catch(() => { if (mountedRef.current && ticket === northStart.generation) setOAuthStatus(null); });
    void req.finally(() => { if (mountedRef.current && ticket === northStart.generation) setReadinessLoading(false); });
    return () => controller.abort();
  }, [connectorId, isMcp, isNativeOAuth, appConfigRevision]);

  const oauthReady = isMcp ? mcpProfile?.oauthConfigured === true : isNativeOAuth ? oauthStatus?.configured === true : false;
  const defaultView: Stage1ViewMode = useMemo(
    () => (oauthReady ? 'oauth' : supportsDirectToken ? 'account-token' : isNativeOAuth ? 'oauth-setup' : 'legacy-direct'),
    [oauthReady, supportsDirectToken, isNativeOAuth],
  );
  const activeView: Stage1ViewMode = manualView ?? defaultView;
  const tokenCopy = resolveTokenCopy(connectorId);
  const oauthCtaLabel = isMcp ? MCP_CONNECTOR_META[connectorId].oauthButtonLabel : (NATIVE_OAUTH_CTA[connectorId] ?? `Tiếp tục với ${platformName}`);
  const activeSubtitle = activeView === 'oauth'
    ? `Đăng nhập tài khoản ${platformName} trong 1 chạm để tự động khám phá và chọn nguồn dữ liệu cần đồng bộ.`
    : activeView === 'oauth-setup'
      ? `Cấu hình ứng dụng đăng nhập ${platformName} cho không gian làm việc hoặc chuyển sang cách kết nối khác.`
      : activeView === 'account-token' ? tokenCopy.subtitle : `Nhập thông tin kết nối chỉ đọc cho ${platformName}.`;

  async function startOAuth() {
    if (busy !== 'idle' || providerExecutionDisabled || !oauthReady) return;
    const ticket = northStart.generation;
    setBusy('oauth'); setErrorState(null);
    try {
      const path = isMcp ? `/v1/integrations/mcp/${encodeURIComponent(connectorId)}/oauth/start` : `/v1/integrations/oauth/${encodeURIComponent(connectorId)}/start`;
      const started = await northStart.request<{ authorizeUrl: string }>(path, { method: 'POST', body: '{}', redirectOnForbidden: false });
      if (mountedRef.current && ticket === northStart.generation) window.location.assign(started.authorizeUrl);
    } catch (cause) {
      if (!mountedRef.current || ticket !== northStart.generation) return;
      const detail = extractErrorMessage(cause, 'Không thể khởi tạo phiên đăng nhập.');
      setErrorState({ guide: resolveEpxErrorRecovery(extractErrorCode(cause), detail), detail });
      setBusy('idle');
    }
  }

  async function submitDirectToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy !== 'idle' || providerExecutionDisabled) return;
    const trimmed = token.trim();
    if (!trimmed) { setErrorState({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', `Vui lòng nhập ${tokenCopy.label}.`) }); return; }
    if (isGoogleSelfHosted && !endpointUrl.trim()) { setErrorState({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', 'Vui lòng nhập địa chỉ HTTPS dịch vụ Google Ads nội bộ.') }); return; }
    const ticket = northStart.generation;
    setBusy('token'); setErrorState(null);
    try {
      const payload: Record<string, string> = { connectorId, token: trimmed };
      if (isGoogleSelfHosted && endpointUrl.trim()) payload.endpointUrl = endpointUrl.trim();
      if (environment === 'isolated-synthetic' && syntheticBaseUrl.trim()) payload.baseUrl = syntheticBaseUrl.trim();
      const res = await northStart.request<AuthenticatedAccountResult>('/v1/integrations/accounts/authenticate-token', {
        method: 'POST', body: JSON.stringify(payload), redirectOnForbidden: false,
      });
      setToken('');
      if (mountedRef.current && ticket === northStart.generation) onAuthenticated(res);
    } catch (cause) {
      setToken('');
      if (!mountedRef.current || ticket !== northStart.generation) return;
      const detail = extractErrorMessage(cause, 'Không thể xác thực mã truy cập.');
      setErrorState({ guide: resolveEpxErrorRecovery(extractErrorCode(cause), detail), detail });
    } finally {
      if (mountedRef.current && ticket === northStart.generation) setBusy('idle');
    }
  }

  const hasAlternativeChoices = alternativeMethods.length > 0 || (oauthReady && supportsDirectToken) || (isPancakeToken && activeView !== 'legacy-direct') || manualView !== null;

  return (
    <div className="space-y-4 text-left" data-testid="account-auth-step">
      <p className="text-center text-xs leading-5 text-muted-foreground" data-testid="account-auth-subtitle">{activeSubtitle}</p>

      {showDemoGuard && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50/90 p-3 text-xs text-amber-950" data-testid="demo-workspace-guard-banner">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
          <p className="leading-5">
            Bạn đang ở không gian dữ liệu mẫu (<span className="font-mono font-semibold">{workspaceId}</span>). Hãy chuyển sang không gian dữ liệu thật (ví dụ <span className="font-mono font-semibold">owner-live-commercial</span>) trước khi kết nối tài khoản thật.
          </p>
        </div>
      )}

      {errorState && <EpxErrorRecoveryCard guide={errorState.guide} rawDetail={errorState.detail} />}

      {readinessLoading ? (
        <p className="py-3 text-center text-xs text-muted-foreground">Đang kiểm tra trạng thái sẵn sàng kết nối…</p>
      ) : activeView === 'oauth' ? (
        <div className="space-y-3 text-center">
          <Button type="button" className="w-full" disabled={busy !== 'idle' || providerExecutionDisabled} onClick={() => void startOAuth()} data-testid="account-oauth-start-btn">
            {busy === 'oauth' ? <RefreshCw className="mr-1.5 size-4 animate-spin" aria-hidden="true" /> : <ExternalLink className="mr-1.5 size-4" aria-hidden="true" />}
            {busy === 'oauth' ? 'Đang chuyển tới trang đăng nhập…' : oauthCtaLabel}
          </Button>
          <p className="text-[11px] text-muted-foreground">Hệ thống sẽ chuyển bạn sang trang ủy quyền chính thức và tự động quay lại bước chọn nguồn dữ liệu.</p>
        </div>
      ) : activeView === 'oauth-setup' ? (
        <div className="space-y-3">
          <p className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs leading-5 text-amber-950">
            Ứng dụng đăng nhập {platformName} chưa được cấu hình cho không gian này. Quản trị viên có thể lưu thông tin ứng dụng bên dưới hoặc chọn cách kết nối khác.
          </p>
          <EpxInlineAppConfig connectorId={connectorId} revision={appConfigRevision} compact onSaved={onAppConfigSaved} />
        </div>
      ) : activeView === 'account-token' ? (
        <form className="space-y-3.5" onSubmit={(event) => void submitDirectToken(event)} autoComplete="off">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">Xác thực tài khoản chỉ đọc</span>
            <button type="button" onClick={onOpenGuide} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
              Cách lấy mã truy cập <ExternalLink className="size-3" aria-hidden="true" />
            </button>
          </div>
          {isGoogleSelfHosted && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-endpoint`}>Địa chỉ HTTPS dịch vụ Google Ads nội bộ *</Label>
              <Input id={`${uid}-endpoint`} type="url" value={endpointUrl} disabled={busy !== 'idle'} onChange={(e) => setEndpointUrl(e.target.value)} placeholder="https://google-ads-service.internal/..." required />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-token`} className="flex items-center gap-1.5">
              <Lock className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>{tokenCopy.label}</span>
              <span className="text-xs text-amber-700">*</span>
            </Label>
            <Input
              id={`${uid}-token`} type="password" autoComplete="off" spellCheck={false} value={token}
              disabled={busy !== 'idle' || providerExecutionDisabled} onChange={(e) => setToken(e.target.value)}
              placeholder={tokenCopy.placeholder} data-testid="account-auth-token-input" required
            />
            <p className="text-[11px] text-muted-foreground">Mã truy cập được mã hóa an toàn trên máy chủ và không lưu trên trình duyệt.</p>
          </div>
          {environment === 'isolated-synthetic' && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-base`} className="text-xs text-muted-foreground">API Origin thử nghiệm (tùy chọn)</Label>
              <Input id={`${uid}-base`} type="url" value={syntheticBaseUrl} disabled={busy !== 'idle'} onChange={(e) => setSyntheticBaseUrl(e.target.value)} placeholder="http://127.0.0.1:..." />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="submit" className="flex-1" disabled={busy !== 'idle' || providerExecutionDisabled} data-testid="account-auth-submit-btn">
              {busy === 'token' ? 'Đang xác thực & khám phá…' : tokenCopy.submitLabel}
              {busy !== 'token' && <ArrowRight className="ml-1.5 size-4" aria-hidden="true" />}
            </Button>
            <Button type="button" variant="outline" onClick={onClose}>Hủy</Button>
          </div>
        </form>
      ) : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSubmitLegacyDirect(); }} autoComplete="off">
          {connector.fields
            .filter((f) => !(f.name === 'baseUrl' && !f.required && environment !== 'isolated-synthetic'))
            .map((field) => (
              <ConnectorFieldInput
                key={field.name} field={sanitizeConnectorField(field, environment)}
                value={legacyFieldValues[field.name] ?? ''} onChange={(next) => onUpdateLegacyField(field.name, next)}
                disabled={legacyPending || providerExecutionDisabled}
              />
            ))}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="submit" className="flex-1" disabled={legacyPending || providerExecutionDisabled} data-testid="account-auth-submit-btn">
              {legacyPending ? 'Đang kiểm tra kết nối…' : 'Kiểm tra kết nối'}
            </Button>
            <Button type="button" variant="outline" onClick={onClose}>Hủy</Button>
          </div>
        </form>
      )}

      {hasAlternativeChoices && (
        <details className="group rounded-lg border border-border/70 bg-muted/15 text-left" data-testid="account-auth-method-switcher">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground select-none hover:text-foreground">
            <span>Đổi cách kết nối</span>
            <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="flex flex-wrap gap-2 border-t border-border/60 p-3">
            {oauthReady && activeView !== 'oauth' && (
              <Button type="button" size="sm" variant="outline" onClick={() => setManualView('oauth')}>{oauthCtaLabel}</Button>
            )}
            {supportsDirectToken && activeView !== 'account-token' && (
              <Button type="button" size="sm" variant="outline" onClick={() => setManualView('account-token')}>
                <KeyRound className="mr-1.5 size-3.5" aria-hidden="true" />Dùng mã truy cập tài khoản
              </Button>
            )}
            {isPancakeToken && activeView !== 'legacy-direct' && (
              <Button type="button" size="sm" variant="outline" onClick={() => setManualView('legacy-direct')} data-testid="switch-single-page-token-btn">
                Dùng Page Token cho 1 Trang cụ thể
              </Button>
            )}
            {alternativeMethods.map((alt) => (
              <Button key={alt.connectorId} type="button" size="sm" variant="outline" onClick={() => onSwitchMethod(alt.connectorId)}>{alt.label}</Button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
