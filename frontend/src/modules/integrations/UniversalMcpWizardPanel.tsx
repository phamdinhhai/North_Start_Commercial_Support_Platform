import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, Compass, ExternalLink, Lock, XCircle } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { northStart } from '@/providers/north-start';
import type { DirectConnectResult } from './connect-wizard-helpers';
import { resolveEpxErrorRecovery, type EpxErrorRecoveryGuide } from './epx-profiles';
import {
  EpxErrorRecoveryCard, extractErrorCode, extractErrorMessage,
  type AlternativeMethodOption, type WorkspaceAppConfigSummary,
} from './EpxInlineAppConfig';
import {
  buildMcpEndpointOptions, getDefaultMcpAuthHeaderMode, getDefaultMcpEndpointUrl,
  MCP_AUTH_HEADER_LABELS, MCP_CONNECTOR_META, type McpAuthHeaderMode,
  type McpConnectorProfile, type UniversalMcpConnectorId,
} from './mcp-connect-helpers';

interface McpResource { readonly resourceId: string; readonly displayName: string; readonly resourceType: string; }
interface McpDiscoverRes { readonly endpointUrl: string; readonly allowedReadOnlyTools: readonly string[]; readonly resources: readonly McpResource[]; }
interface McpConnectRes { readonly connectionId: string; readonly provider: string; readonly connectorId: string; readonly resourceId: string; readonly status: 'active' | 'revoked'; }
interface GrantActivateRes {
  readonly connectionId: string; readonly provider: string; readonly resourceId: string;
  readonly credentialVersion?: number; readonly executionMode?: 'synthetic' | 'live'; readonly activatedAt?: string;
}

function toMcpRecovery(cause: unknown, fallback = 'Không thể kết nối dịch vụ nền tảng.'): { readonly guide: EpxErrorRecoveryGuide; readonly detail?: string } {
  const code = extractErrorCode(cause);
  const detail = extractErrorMessage(cause, fallback);
  return { guide: resolveEpxErrorRecovery(code, detail), detail };
}

export interface UniversalMcpWizardPanelProps {
  readonly connectorId: UniversalMcpConnectorId; readonly displayName: string;
  readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly appConfigRevision: number; readonly pendingGrantId: string | null;
  readonly providerExecutionDisabled?: boolean; readonly alternativeMethods?: readonly AlternativeMethodOption[];
  readonly onSwitchMethod?: (connectorId: string) => void; readonly hasLegacyFallback: boolean;
  readonly showLegacyFallback: boolean; readonly onAppConfigLoaded?: (config: WorkspaceAppConfigSummary | null) => void;
  readonly onAppConfigSaved?: () => void; readonly onToggleLegacyFallback: (show: boolean) => void;
  readonly onClearGrant: () => void; readonly onActivated: (result: DirectConnectResult) => void; readonly onBack: () => void;
}

const SELECT_CLS = 'flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50';

function resolveAuthModes(connectorId: UniversalMcpConnectorId, fromProfile?: readonly McpAuthHeaderMode[]): readonly McpAuthHeaderMode[] {
  if (fromProfile?.length) return fromProfile;
  if (connectorId === 'pancake-remote-mcp') return ['x-pancake-page-access-token', 'x-pancake-user-access-token'];
  if (connectorId === 'pancake-pos-mcp') return ['x-api-key', 'authorization-bearer'];
  return ['authorization-bearer'];
}

export function UniversalMcpWizardPanel({
  connectorId, displayName, environment, appConfigRevision, pendingGrantId, providerExecutionDisabled = false,
  alternativeMethods = [], onSwitchMethod, hasLegacyFallback, showLegacyFallback,
  onToggleLegacyFallback, onClearGrant, onActivated, onBack,
}: UniversalMcpWizardPanelProps) {
  const uid = useId();
  const meta = MCP_CONNECTOR_META[connectorId];
  const [profile, setProfile] = useState<McpConnectorProfile | null>(null);
  const [endpointUrl, setEndpointUrl] = useState(() => getDefaultMcpEndpointUrl(connectorId));
  const [authHeaderMode, setAuthHeaderMode] = useState<McpAuthHeaderMode>(() => getDefaultMcpAuthHeaderMode(connectorId));
  const [token, setToken] = useState(''); const [resourceId, setResourceId] = useState('');
  const [loginCustomerId, setLoginCustomerId] = useState('');
  const [discovered, setDiscovered] = useState<readonly McpResource[]>([]); const [discoveryDone, setDiscoveryDone] = useState(false);
  const [grantResources, setGrantResources] = useState<readonly McpResource[]>([]); const [selectedGrantResource, setSelectedGrantResource] = useState('');
  const [busy, setBusy] = useState<'idle' | 'oauth' | 'discover' | 'connect' | 'grant'>('idle');
  const [errorState, setErrorState] = useState<{ readonly guide: EpxErrorRecoveryGuide; readonly detail?: string } | null>(null);
  const mountedRef = useRef(true); const epochRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; epochRef.current += 1; setToken(''); };
  }, []);

  const isAlive = useCallback((t: number, e: number) => mountedRef.current && t === northStart.generation && e === epochRef.current, []);

  useEffect(() => {
    epochRef.current += 1;
    setProfile(null); setEndpointUrl(getDefaultMcpEndpointUrl(connectorId));
    setAuthHeaderMode(getDefaultMcpAuthHeaderMode(connectorId)); setToken('');
    setResourceId(''); setLoginCustomerId(''); setDiscovered([]); setDiscoveryDone(false); setErrorState(null);
  }, [connectorId]);

  useEffect(() => {
    const controller = new AbortController();
    const ticket = northStart.generation; const epoch = epochRef.current;
    void northStart.request<{ profiles?: readonly McpConnectorProfile[] }>('/v1/integrations/mcp/profiles', {
      signal: controller.signal, redirectOnForbidden: false,
    }).then((res) => {
      if (!isAlive(ticket, epoch)) return;
      const found = (res.profiles ?? []).find((item) => item.connectorId === connectorId) ?? null;
      setProfile(found);
      if (found?.canonicalEndpoints.length && !meta.editableEndpoint) {
        const merged = buildMcpEndpointOptions(connectorId, found.canonicalEndpoints);
        setEndpointUrl((curr) => (merged.some((opt) => opt.url === curr) ? curr : merged[0]?.url ?? found.canonicalEndpoints[0]));
      }
      if (found?.authHeaderModes.length) {
        const allowedModes = resolveAuthModes(connectorId, found.authHeaderModes);
        setAuthHeaderMode((curr) => (allowedModes.includes(curr) ? curr : allowedModes[0]));
      }
    }).catch(() => { /* Graceful fallback to local presets */ });
    return () => controller.abort();
  }, [connectorId, appConfigRevision, meta.editableEndpoint, isAlive]);

  useEffect(() => {
    if (!pendingGrantId) { setGrantResources([]); setSelectedGrantResource(''); return; }
    const controller = new AbortController();
    const ticket = northStart.generation; const epoch = epochRef.current; setBusy('grant'); setErrorState(null);
    void northStart.request<{ resources?: readonly McpResource[] }>(`/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}/resources`, { signal: controller.signal, redirectOnForbidden: false }).then((res) => {
      if (!isAlive(ticket, epoch)) return;
      const items = res.resources ?? []; setGrantResources(items); setSelectedGrantResource(items[0]?.resourceId ?? '');
      if (!items.length) setErrorState({ guide: resolveEpxErrorRecovery('NO_RESOURCES', 'Tài khoản hợp lệ nhưng chưa tìm thấy tài nguyên khả dụng.') });
    }).catch((cause) => {
      if (isAlive(ticket, epoch) && !(cause instanceof DOMException && cause.name === 'AbortError')) setErrorState(toMcpRecovery(cause));
    }).finally(() => { if (isAlive(ticket, epoch)) setBusy('idle'); });
    return () => controller.abort();
  }, [pendingGrantId, isAlive]);

  const endpointOptions = buildMcpEndpointOptions(connectorId, profile?.canonicalEndpoints);
  const authModes = resolveAuthModes(connectorId, profile?.authHeaderModes);
  const isOneClickOAuth = (profile ? profile.supportsOAuth : meta.supportsOAuth) && (profile ? profile.supportsDcr : meta.supportsDcr);
  const isGoogleAds = connectorId === 'google-ads-mcp';
  const googleOAuthAlternative = isGoogleAds ? alternativeMethods.find((m) => m.connectorId === 'google-ads-oauth') : undefined;
  const defaultExecMode = environment === 'isolated-synthetic' ? 'synthetic' : 'live';

  async function startMcpOAuth() {
    if (busy !== 'idle' || providerExecutionDisabled) return;
    const ticket = northStart.generation; const epoch = epochRef.current; setBusy('oauth'); setErrorState(null);
    try {
      const started = await northStart.request<{ authorizeUrl: string }>(
        `/v1/integrations/mcp/${encodeURIComponent(connectorId)}/oauth/start`,
        { method: 'POST', body: JSON.stringify(endpointUrl.trim() ? { endpointUrl: endpointUrl.trim() } : {}), redirectOnForbidden: false },
      );
      if (isAlive(ticket, epoch)) window.location.assign(started.authorizeUrl);
    } catch (cause) { if (isAlive(ticket, epoch)) { setErrorState(toMcpRecovery(cause)); setBusy('idle'); } }
  }

  async function activateGrant() {
    if (!pendingGrantId || !selectedGrantResource || busy !== 'idle') return;
    const ticket = northStart.generation; const epoch = epochRef.current; setBusy('grant'); setErrorState(null);
    try {
      const res = await northStart.request<GrantActivateRes>(
        `/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}/activate`,
        { method: 'POST', body: JSON.stringify({ resourceId: selectedGrantResource }), redirectOnForbidden: false },
      );
      if (!isAlive(ticket, epoch)) return;
      onClearGrant();
      onActivated({
        connectionId: res.connectionId, provider: res.provider, authStrategy: 'mcp-oauth2', pageId: res.resourceId,
        credentialVersion: res.credentialVersion ?? 1, status: 'active', executionMode: res.executionMode ?? defaultExecMode,
        validatedAt: res.activatedAt ?? new Date().toISOString(),
      });
    } catch (cause) { if (isAlive(ticket, epoch)) setErrorState(toMcpRecovery(cause)); }
    finally { if (isAlive(ticket, epoch)) setBusy('idle'); }
  }

  async function cancelGrant() {
    if (!pendingGrantId || busy !== 'idle') return;
    setBusy('grant');
    try { await northStart.request(`/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}`, { method: 'DELETE', redirectOnForbidden: false }); }
    catch { /* Expired grants are cleared locally */ }
    setGrantResources([]); setSelectedGrantResource(''); setBusy('idle'); onClearGrant();
  }

  async function discoverResources() {
    if (busy !== 'idle' || providerExecutionDisabled) return;
    if (!token.trim()) { setErrorState({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', `Vui lòng nhập ${meta.tokenLabel} trước khi kiểm tra kết nối.`) }); return; }
    if (meta.editableEndpoint && !endpointUrl.trim()) { setErrorState({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', 'Vui lòng nhập URL HTTPS của dịch vụ Google Ads tự triển khai.') }); return; }
    const ticket = northStart.generation; const epoch = epochRef.current;
    setBusy('discover'); setErrorState(null);
    try {
      const res = await northStart.request<McpDiscoverRes>(`/v1/integrations/mcp/${encodeURIComponent(connectorId)}/discover`, {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({ ...(endpointUrl.trim() ? { endpointUrl: endpointUrl.trim() } : {}), authHeaderMode, token: token.trim() }),
      });
      if (!isAlive(ticket, epoch)) return;
      setDiscovered(res.resources ?? []); setDiscoveryDone(true);
      if (res.resources.length > 0) setResourceId((curr) => (res.resources.some((r) => r.resourceId === curr) ? curr : res.resources[0].resourceId));
    } catch (cause) {
      if (!isAlive(ticket, epoch)) return;
      setDiscovered([]); setDiscoveryDone(false); setErrorState(toMcpRecovery(cause));
    } finally { if (isAlive(ticket, epoch)) setBusy('idle'); }
  }

  async function connectMcp() {
    if (busy !== 'idle' || providerExecutionDisabled) return;
    const trimmedToken = token.trim(); const trimmedResource = resourceId.trim();
    if (!trimmedToken || !trimmedResource) { setErrorState({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', `Vui lòng nhập đầy đủ mã truy cập và ${meta.resourceLabel}.`) }); return; }
    if (meta.editableEndpoint && !endpointUrl.trim()) { setErrorState({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', 'Vui lòng nhập URL HTTPS của dịch vụ kết nối.') }); return; }
    const matched = discovered.find((r) => r.resourceId === trimmedResource);
    const ticket = northStart.generation; const epoch = epochRef.current;
    setBusy('connect'); setErrorState(null);
    try {
      const res = await northStart.request<McpConnectRes>(`/v1/integrations/mcp/${encodeURIComponent(connectorId)}/connect`, {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({
          ...(endpointUrl.trim() ? { endpointUrl: endpointUrl.trim() } : {}), authHeaderMode, token: trimmedToken, resourceId: trimmedResource,
          ...(matched?.displayName ? { resourceName: matched.displayName } : {}),
          ...(isGoogleAds && loginCustomerId.trim() ? { loginCustomerId: loginCustomerId.trim() } : {}),
        }),
      });
      if (!isAlive(ticket, epoch)) return;
      setToken(''); setLoginCustomerId('');
      onActivated({
        connectionId: res.connectionId, provider: res.provider, authStrategy: 'mcp-token', pageId: res.resourceId,
        credentialVersion: 1, status: res.status, executionMode: defaultExecMode, validatedAt: new Date().toISOString(),
      });
    } catch (cause) { if (isAlive(ticket, epoch)) { setToken(''); setErrorState(toMcpRecovery(cause)); } }
    finally { if (isAlive(ticket, epoch)) setBusy('idle'); }
  }

  const altButtons = (alternativeMethods.length > 0 || hasLegacyFallback) && (
    <div className="flex flex-wrap gap-2">
      {alternativeMethods.map((alt) => (
        <Button key={alt.connectorId} type="button" size="sm" variant="outline" onClick={() => onSwitchMethod?.(alt.connectorId)}>{alt.label}</Button>
      ))}
      {hasLegacyFallback && (
        <Button type="button" variant="ghost" size="sm" onClick={() => onToggleLegacyFallback(!showLegacyFallback)} data-testid="mcp-legacy-fallback-toggle">
          {showLegacyFallback ? 'Ẩn biểu mẫu nâng cao' : 'Dùng biểu mẫu khác'}
        </Button>
      )}
    </div>
  );

  const tokenForm = (
    <div className="space-y-3 text-left" data-testid="mcp-token-section">
      {isGoogleAds && (
        <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-950">
          <p>Dịch vụ Google Ads tự triển khai (Self-hosted) — nhập địa chỉ HTTPS do hạ tầng vận hành.</p>
          {googleOAuthAlternative && onSwitchMethod && (
            <Button type="button" size="sm" variant="outline" onClick={() => onSwitchMethod(googleOAuthAlternative.connectorId)} data-testid="mcp-switch-google-oauth">
              Chuyển sang {googleOAuthAlternative.label}
            </Button>
          )}
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor={`${uid}-token`} className="flex items-center gap-1.5"><Lock className="size-3.5 text-muted-foreground" aria-hidden="true" />{meta.tokenLabel}</Label>
        <Input id={`${uid}-token`} type="password" autoComplete="off" spellCheck={false} value={token} disabled={busy !== 'idle'} onChange={(e) => setToken(e.target.value)} placeholder={meta.tokenPlaceholder} />
      </div>
      {meta.editableEndpoint ? (
        <div className="space-y-1">
          <Label htmlFor={`${uid}-endpoint`}>URL dịch vụ (HTTPS)</Label>
          <Input id={`${uid}-endpoint`} type="url" value={endpointUrl} disabled={busy !== 'idle'} onChange={(e) => { setEndpointUrl(e.target.value); setDiscoveryDone(false); }} placeholder="https://google-ads-mcp.example.com/mcp" />
        </div>
      ) : endpointOptions.length > 1 ? (
        <div className="space-y-1">
          <Label htmlFor={`${uid}-endpoint`}>Địa chỉ dịch vụ</Label>
          <select id={`${uid}-endpoint`} className={SELECT_CLS} value={endpointUrl} disabled={busy !== 'idle'} onChange={(e) => { setEndpointUrl(e.target.value); setDiscoveryDone(false); }}>
            {endpointOptions.map((opt) => <option key={opt.url} value={opt.url}>{opt.label}</option>)}
          </select>
        </div>
      ) : null}
      {authModes.length > 1 && (
        <div className="space-y-1">
          <Label htmlFor={`${uid}-auth`}>Kiểu xác thực</Label>
          <select id={`${uid}-auth`} className={SELECT_CLS} value={authHeaderMode} disabled={busy !== 'idle'} onChange={(e) => setAuthHeaderMode(e.target.value as McpAuthHeaderMode)}>
            {authModes.map((mode) => <option key={mode} value={mode}>{MCP_AUTH_HEADER_LABELS[mode]}</option>)}
          </select>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy !== 'idle' || providerExecutionDisabled || !token.trim() || (meta.editableEndpoint && !endpointUrl.trim())} onClick={() => void discoverResources()} data-testid="mcp-discover-btn">
          <Compass className="mr-1.5 size-3.5" aria-hidden="true" />{busy === 'discover' ? 'Đang kiểm tra…' : 'Kiểm tra & Tải nguồn dữ liệu'}
        </Button>
        {discoveryDone && <span aria-live="polite" className="inline-flex items-center gap-1 font-medium text-emerald-700" data-testid="mcp-discovery-summary"><CheckCircle2 className="size-3.5" aria-hidden="true" />Đã xác minh chỉ đọc · {discovered.length} nguồn</span>}
      </div>
      {discovered.length > 0 && (
        <div className="space-y-1">
          <Label htmlFor={`${uid}-discovered`}>Chọn nguồn dữ liệu</Label>
          <select id={`${uid}-discovered`} className={SELECT_CLS} value={resourceId} disabled={busy !== 'idle'} onChange={(e) => setResourceId(e.target.value)}>
            {discovered.map((r) => <option key={r.resourceId} value={r.resourceId}>{r.displayName} ({r.resourceId})</option>)}
          </select>
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor={`${uid}-resource`}>{meta.resourceLabel}</Label>
        <Input id={`${uid}-resource`} value={resourceId} disabled={busy !== 'idle'} onChange={(e) => setResourceId(e.target.value)} placeholder={meta.resourcePlaceholder} />
      </div>
      {isGoogleAds && (
        <div className="space-y-1">
          <Label htmlFor={`${uid}-mcc`}>Login Customer ID / MCC (tùy chọn)</Label>
          <Input id={`${uid}-mcc`} value={loginCustomerId} disabled={busy !== 'idle'} onChange={(e) => setLoginCustomerId(e.target.value)} placeholder="123-456-7890" />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="button" size="sm" disabled={busy !== 'idle' || providerExecutionDisabled || !token.trim() || !resourceId.trim()} onClick={() => void connectMcp()} data-testid="mcp-connect-btn">
          {busy === 'connect' ? 'Đang kết nối…' : 'Kiểm tra kết nối'}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onBack}>Hủy</Button>
      </div>
    </div>
  );

  return (
    <div className="space-y-4 text-xs" data-testid="universal-mcp-wizard-panel">
      <span className="sr-only"><PlatformLogo platform={connectorId} size="sm" />{displayName}</span>
      {errorState && <EpxErrorRecoveryCard guide={errorState.guide} rawDetail={errorState.detail} />}

      {pendingGrantId ? (
        <div className="space-y-3 rounded-xl border bg-background p-4 text-left" data-testid="mcp-oauth-grant-activation">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />Chọn nguồn dữ liệu cần đồng bộ</p>
          {grantResources.length > 0 && (
            <select aria-label={meta.resourceLabel} className={SELECT_CLS} value={selectedGrantResource} onChange={(e) => setSelectedGrantResource(e.target.value)} disabled={busy !== 'idle'}>
              {grantResources.map((r) => <option key={r.resourceId} value={r.resourceId}>{r.displayName} ({r.resourceId})</option>)}
            </select>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="flex-1" disabled={busy !== 'idle' || !selectedGrantResource} onClick={() => void activateGrant()}>{busy === 'grant' ? 'Đang kích hoạt…' : 'Tiếp tục'}</Button>
            <Button type="button" variant="outline" disabled={busy !== 'idle'} onClick={() => void cancelGrant()}><XCircle className="mr-1 size-3.5" aria-hidden="true" />Hủy</Button>
          </div>
        </div>
      ) : isOneClickOAuth ? (
        <div className="space-y-3" data-testid="mcp-oauth-section">
          <Button type="button" className="h-10 w-full text-sm font-semibold" disabled={busy !== 'idle' || providerExecutionDisabled} onClick={() => void startMcpOAuth()} data-testid="mcp-oauth-start-btn">
            <ExternalLink className="mr-2 size-4" aria-hidden="true" />
            {busy === 'oauth' ? 'Đang chuyển hướng…' : 'Tiếp tục với TikTok'}
          </Button>
          <details className="group rounded-lg border border-border/70 bg-muted/15 text-left" data-testid="mcp-alternative-methods">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground select-none hover:text-foreground">
              <span>Cách kết nối khác</span><ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="space-y-3 border-t border-border/60 p-3.5">
              {tokenForm}
              {altButtons && <div className="border-t border-border/60 pt-2.5">{altButtons}</div>}
            </div>
          </details>
        </div>
      ) : (
        <div className="space-y-3">
          {tokenForm}
          {altButtons && (
            <details className="group rounded-lg border border-border/70 bg-muted/15 text-left" data-testid="mcp-alternative-methods">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground select-none hover:text-foreground">
                <span>Cách kết nối khác</span><ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="border-t border-border/60 p-3">{altButtons}</div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
