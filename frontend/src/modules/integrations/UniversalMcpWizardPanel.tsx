import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Compass, ExternalLink, KeyRound, Lock, ShieldCheck, XCircle } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { StatusChip } from '@/design-system/components';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { northStart } from '@/providers/north-start';
import type { DirectConnectResult } from './connect-wizard-helpers';
import { resolveEpxErrorRecovery, type EpxErrorRecoveryGuide } from './epx-profiles';
import {
  EpxErrorRecoveryCard,
  EpxInlineAppConfig,
  extractErrorCode,
  extractErrorMessage,
  type WorkspaceAppConfigSummary,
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

function toMcpRecovery(cause: unknown, fallback = 'Không thể kết nối máy chủ MCP.'): { readonly guide: EpxErrorRecoveryGuide; readonly detail?: string } {
  const code = extractErrorCode(cause);
  const detail = extractErrorMessage(cause, fallback);
  return { guide: resolveEpxErrorRecovery(code, detail), detail };
}

export interface UniversalMcpWizardPanelProps {
  readonly connectorId: UniversalMcpConnectorId; readonly displayName: string;
  readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly appConfigRevision: number; readonly pendingGrantId: string | null;
  readonly providerExecutionDisabled?: boolean;
  readonly hasLegacyFallback: boolean; readonly showLegacyFallback: boolean;
  readonly onAppConfigLoaded?: (config: WorkspaceAppConfigSummary | null) => void;
  readonly onAppConfigSaved?: () => void;
  readonly onToggleLegacyFallback: (show: boolean) => void;
  readonly onClearGrant: () => void; readonly onActivated: (result: DirectConnectResult) => void;
  readonly onBack: () => void;
}

const SELECT_CLS = 'flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50';

export function UniversalMcpWizardPanel({
  connectorId, displayName, environment, appConfigRevision, pendingGrantId, providerExecutionDisabled = false,
  hasLegacyFallback, showLegacyFallback, onAppConfigLoaded, onAppConfigSaved, onToggleLegacyFallback,
  onClearGrant, onActivated, onBack,
}: UniversalMcpWizardPanelProps) {
  const uid = useId();
  const meta = MCP_CONNECTOR_META[connectorId];
  const [profile, setProfile] = useState<McpConnectorProfile | null>(null);
  const [localAppRevision, setLocalAppRevision] = useState(0);
  const [endpointUrl, setEndpointUrl] = useState(() => getDefaultMcpEndpointUrl(connectorId));
  const [authHeaderMode, setAuthHeaderMode] = useState<McpAuthHeaderMode>(() => getDefaultMcpAuthHeaderMode(connectorId));
  const [token, setToken] = useState(''); const [resourceId, setResourceId] = useState('');
  const [loginCustomerId, setLoginCustomerId] = useState(''); const [allowedTools, setAllowedTools] = useState<readonly string[]>([]);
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
    setResourceId(''); setLoginCustomerId(''); setAllowedTools([]);
    setDiscovered([]); setDiscoveryDone(false); setErrorState(null);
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
        setEndpointUrl((curr) => (found.canonicalEndpoints.includes(curr) ? curr : found.canonicalEndpoints[0]));
      }
      if (found?.authHeaderModes.length) {
        setAuthHeaderMode((curr) => (found.authHeaderModes.includes(curr) ? curr : found.authHeaderModes[0]));
      }
    }).catch(() => { /* Graceful fallback to canonical local presets */ });
    return () => controller.abort();
  }, [connectorId, appConfigRevision, localAppRevision, meta.editableEndpoint, isAlive]);

  useEffect(() => {
    if (!pendingGrantId) { setGrantResources([]); setSelectedGrantResource(''); return; }
    const controller = new AbortController();
    const ticket = northStart.generation; const epoch = epochRef.current;
    setBusy('grant'); setErrorState(null);
    void northStart.request<{ resources?: readonly McpResource[] }>(
      `/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}/resources`,
      { signal: controller.signal, redirectOnForbidden: false },
    ).then((res) => {
      if (!isAlive(ticket, epoch)) return;
      const items = res.resources ?? [];
      setGrantResources(items); setSelectedGrantResource(items[0]?.resourceId ?? '');
      if (!items.length) setErrorState({ guide: resolveEpxErrorRecovery('NO_RESOURCES', 'Ủy quyền OAuth MCP hợp lệ nhưng chưa tìm thấy tài nguyên khả dụng.') });
    }).catch((cause) => {
      if (isAlive(ticket, epoch) && !(cause instanceof DOMException && cause.name === 'AbortError')) setErrorState(toMcpRecovery(cause));
    }).finally(() => { if (isAlive(ticket, epoch)) setBusy('idle'); });
    return () => controller.abort();
  }, [pendingGrantId, isAlive]);

  const endpointOptions = buildMcpEndpointOptions(connectorId, profile?.canonicalEndpoints);
  const authModes: readonly McpAuthHeaderMode[] = profile?.authHeaderModes.length ? profile.authHeaderModes : ['authorization-bearer', 'x-api-key'];
  const supportsOAuth = profile ? profile.supportsOAuth : meta.supportsOAuth;
  const supportsDcr = profile ? profile.supportsDcr : meta.supportsDcr;
  const isGoogleAds = connectorId === 'google-ads-mcp';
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
    if (!token.trim()) { setErrorState({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', `Vui lòng nhập ${meta.tokenLabel} trước khi khám phá tài nguyên MCP.`) }); return; }
    if (meta.editableEndpoint && !endpointUrl.trim()) { setErrorState({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', 'Vui lòng nhập URL HTTPS của máy chủ Google Ads MCP tự lưu trữ.') }); return; }
    const ticket = northStart.generation; const epoch = epochRef.current;
    setBusy('discover'); setErrorState(null);
    try {
      const res = await northStart.request<McpDiscoverRes>(`/v1/integrations/mcp/${encodeURIComponent(connectorId)}/discover`, {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({ ...(endpointUrl.trim() ? { endpointUrl: endpointUrl.trim() } : {}), authHeaderMode, token: token.trim() }),
      });
      if (!isAlive(ticket, epoch)) return;
      setAllowedTools(res.allowedReadOnlyTools ?? []); setDiscovered(res.resources ?? []); setDiscoveryDone(true);
      if (res.resources.length > 0) setResourceId((curr) => (res.resources.some((r) => r.resourceId === curr) ? curr : res.resources[0].resourceId));
    } catch (cause) {
      if (!isAlive(ticket, epoch)) return;
      setAllowedTools([]); setDiscovered([]); setDiscoveryDone(false); setErrorState(toMcpRecovery(cause));
    } finally { if (isAlive(ticket, epoch)) setBusy('idle'); }
  }

  async function connectMcp() {
    if (busy !== 'idle' || providerExecutionDisabled) return;
    const trimmedToken = token.trim(); const trimmedResource = resourceId.trim();
    if (!trimmedToken || !trimmedResource) { setErrorState({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', `Vui lòng nhập đầy đủ token bí mật và ${meta.resourceLabel}.`) }); return; }
    if (meta.editableEndpoint && !endpointUrl.trim()) { setErrorState({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', 'Vui lòng nhập URL HTTPS của máy chủ MCP.') }); return; }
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

  return (
    <div className="space-y-4 rounded-xl border bg-muted/15 p-4 text-xs" data-testid="universal-mcp-wizard-panel">
      <div className="flex flex-wrap items-start gap-2.5 border-b pb-3">
        <PlatformLogo platform={connectorId} size="md" framed />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-foreground">{displayName}</p>
            <StatusChip label={isGoogleAds ? 'Self-hosted MCP Sidecar' : 'Remote MCP chính thức'} tone={isGoogleAds ? 'warning' : 'info'} dot={false} />
            <Badge variant="secondary"><ShieldCheck className="mr-1 size-3" aria-hidden="true" />Chỉ đọc</Badge>
            {profile && profile.readOnlyToolCount > 0 && <Badge variant="outline">{profile.readOnlyToolCount} công cụ chỉ đọc</Badge>}
          </div>
          <p className="mt-1 text-muted-foreground">{isGoogleAds ? 'Self-hosted MCP Sidecar do doanh nghiệp tự triển khai — không phải dịch vụ Remote MCP do Google lưu trữ. Nhập URL HTTPS của sidecar và mã truy cập chỉ đọc.' : meta.helperSummary}</p>
        </div>
      </div>

      {providerExecutionDisabled && <EpxErrorRecoveryCard guide={resolveEpxErrorRecovery('PROVIDER_EXECUTION_DISABLED')} />}
      {errorState && <EpxErrorRecoveryCard guide={errorState.guide} rawDetail={errorState.detail} />}

      {supportsOAuth && (
        <div className="space-y-2.5 rounded-lg border bg-background p-3.5" data-testid="mcp-oauth-section">
          <p className="font-semibold text-foreground">{supportsDcr ? 'Cách 1 · Kết nối tài khoản tự động (Khuyến nghị — Không cần tạo App)' : 'Cách 1 · Kết nối tài khoản qua ứng dụng doanh nghiệp'}</p>
          {connectorId === 'meta-ads-mcp' && !pendingGrantId && (
            <EpxInlineAppConfig
              connectorId="meta-ads-mcp"
              revision={appConfigRevision + localAppRevision}
              compact
              onConfigChange={onAppConfigLoaded}
              onSaved={() => { setLocalAppRevision((v) => v + 1); onAppConfigSaved?.(); }}
            />
          )}
          {pendingGrantId ? (
            <div className="space-y-2.5" data-testid="mcp-oauth-grant-activation">
              <p className="flex items-center gap-1.5 font-medium text-emerald-700"><CheckCircle2 className="size-4" aria-hidden="true" />Đã nhận cấp quyền từ nhà cung cấp. Chọn tài nguyên để kích hoạt:</p>
              {grantResources.length > 0 && (
                <select aria-label={meta.resourceLabel} className={SELECT_CLS} value={selectedGrantResource} onChange={(e) => setSelectedGrantResource(e.target.value)} disabled={busy !== 'idle'}>
                  {grantResources.map((r) => <option key={r.resourceId} value={r.resourceId}>{r.displayName} ({r.resourceId})</option>)}
                </select>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={busy !== 'idle' || !selectedGrantResource} onClick={() => void activateGrant()}>{busy === 'grant' ? 'Đang kích hoạt…' : 'Kích hoạt kết nối MCP'}</Button>
                <Button type="button" size="sm" variant="outline" disabled={busy !== 'idle'} onClick={() => void cancelGrant()}><XCircle className="mr-1 size-3.5" aria-hidden="true" />Hủy bỏ ủy quyền</Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {endpointOptions.length > 1 && (
                <div className="max-w-md space-y-1">
                  <Label htmlFor={`${uid}-oauth-endpoint`}>Máy chủ dịch vụ MCP</Label>
                  <select id={`${uid}-oauth-endpoint`} className={SELECT_CLS} value={endpointUrl} disabled={busy !== 'idle'} onChange={(e) => setEndpointUrl(e.target.value)}>
                    {endpointOptions.map((opt) => <option key={opt.url} value={opt.url}>{opt.label}</option>)}
                  </select>
                </div>
              )}
              <Button type="button" size="sm" disabled={busy !== 'idle' || providerExecutionDisabled || (connectorId === 'meta-ads-mcp' && !profile?.configured)} onClick={() => void startMcpOAuth()} data-testid="mcp-oauth-start-btn"><ExternalLink className="mr-1.5 size-3.5" aria-hidden="true" />{busy === 'oauth' ? 'Đang chuyển tới nhà cung cấp…' : supportsDcr ? 'Kết nối tài khoản TikTok Ads (Không cần tạo App)' : 'Đăng nhập tài khoản Meta Ads'}</Button>
            </div>
          )}
        </div>
      )}

      <div className="space-y-3 rounded-lg border bg-background p-3.5" data-testid="mcp-token-section">
        <p className="flex items-center gap-1.5 font-semibold text-foreground"><KeyRound className="size-3.5 text-primary" aria-hidden="true" />{supportsOAuth ? 'Cách 2 · Kết nối bằng mã truy cập (Khám phá & Kích hoạt)' : 'Kết nối qua dịch vụ MCP bằng mã truy cập'}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor={`${uid}-endpoint`}>{isGoogleAds ? 'URL dịch vụ MCP tự triển khai (HTTPS)' : 'Địa chỉ dịch vụ MCP chính thức'}</Label>
            {meta.editableEndpoint ? (
              <Input id={`${uid}-endpoint`} type="url" value={endpointUrl} disabled={busy !== 'idle'} onChange={(e) => { setEndpointUrl(e.target.value); setDiscoveryDone(false); }} placeholder="https://google-ads-mcp.example.com/mcp" />
            ) : (
              <select id={`${uid}-endpoint`} className={SELECT_CLS} value={endpointUrl} disabled={busy !== 'idle'} onChange={(e) => { setEndpointUrl(e.target.value); setDiscoveryDone(false); }}>
                {endpointOptions.map((opt) => <option key={opt.url} value={opt.url}>{opt.label}</option>)}
              </select>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-auth`}>Kiểu gửi mã truy cập</Label>
            <select id={`${uid}-auth`} className={SELECT_CLS} value={authHeaderMode} disabled={busy !== 'idle'} onChange={(e) => setAuthHeaderMode(e.target.value as McpAuthHeaderMode)}>
              {authModes.map((mode) => <option key={mode} value={mode}>{MCP_AUTH_HEADER_LABELS[mode]}</option>)}
            </select>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${uid}-token`} className="flex items-center gap-1.5"><Lock className="size-3.5 text-muted-foreground" aria-hidden="true" />{meta.tokenLabel}</Label>
          <Input id={`${uid}-token`} type="password" autoComplete="off" spellCheck={false} value={token} disabled={busy !== 'idle'} onChange={(e) => setToken(e.target.value)} placeholder={meta.tokenPlaceholder} />
          <p className="text-muted-foreground">Bí mật chỉ gửi một lần để xác minh quyền chỉ đọc và mã hóa AES-256-GCM; tự xóa ngay sau khi kích hoạt.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy !== 'idle' || providerExecutionDisabled || !token.trim() || (meta.editableEndpoint && !endpointUrl.trim())} onClick={() => void discoverResources()} data-testid="mcp-discover-btn"><Compass className="mr-1.5 size-3.5" aria-hidden="true" />{busy === 'discover' ? 'Đang kiểm tra kết nối…' : 'Kiểm tra & Khám phá tài nguyên'}</Button>
          {discoveryDone && <span aria-live="polite" className="inline-flex items-center gap-1 font-medium text-emerald-700" data-testid="mcp-discovery-summary"><CheckCircle2 className="size-3.5" aria-hidden="true" />Đã xác minh {allowedTools.length} công cụ chỉ đọc · {discovered.length} tài nguyên</span>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {discovered.length > 0 && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-discovered`}>Tài nguyên khám phá được</Label>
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
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onBack}><ArrowLeft className="mr-1 size-4" /> Đặt lại</Button>
            <Button type="button" size="sm" disabled={busy !== 'idle' || providerExecutionDisabled || !token.trim() || !resourceId.trim()} onClick={() => void connectMcp()} data-testid="mcp-connect-btn">{busy === 'connect' ? 'Đang kích hoạt kết nối MCP…' : 'Kích hoạt kết nối MCP'}</Button>
          </div>
          {hasLegacyFallback && (
            <Button type="button" variant="ghost" size="sm" onClick={() => onToggleLegacyFallback(!showLegacyFallback)} data-testid="mcp-legacy-fallback-toggle">{showLegacyFallback ? 'Ẩn biểu mẫu cũ' : 'Dùng biểu mẫu cũ'}</Button>
          )}
        </div>
      </div>
    </div>
  );
}
