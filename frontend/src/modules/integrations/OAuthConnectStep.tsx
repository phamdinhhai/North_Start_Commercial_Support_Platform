import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ChevronDown, ExternalLink, RefreshCw, XCircle } from 'lucide-react';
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
  type AlternativeMethodOption,
  type WorkspaceAppConfigSummary,
} from './EpxInlineAppConfig';
import { MultiResourcePicker } from './MultiResourcePicker';

export const STRATEGIC_OAUTH_CONNECTOR_IDS = new Set([
  'meta-ads-oauth',
  'meta-lead-ads-oauth',
  'google-ads-oauth',
  'tiktok-ads-oauth',
  'zalo-oa-oauth',
]);

export function isStrategicOAuthConnector(connectorId?: string): boolean {
  return Boolean(connectorId && STRATEGIC_OAUTH_CONNECTOR_IDS.has(connectorId));
}

const PRIMARY_OAUTH_CTA: Readonly<Record<string, string>> = {
  'meta-ads-oauth': 'Tiếp tục với Meta',
  'meta-lead-ads-oauth': 'Tiếp tục với Meta',
  'google-ads-oauth': 'Tiếp tục với Google Ads',
  'tiktok-ads-oauth': 'Kết nối TikTok Ads',
  'zalo-oa-oauth': 'Tiếp tục với Zalo OA',
};

export interface OAuthStatusResponse {
  readonly connectorId: string;
  readonly displayName: string;
  readonly configured: boolean;
  readonly mode: 'interactive_oauth' | 'token_paste_only';
  readonly fallbackConnectEndpoint: string;
  readonly pkceRequired: boolean;
  readonly providerScopeIsReadOnly: boolean;
  readonly readOnlyEnforcement: string;
  readonly additionalCredentialsRequired: readonly string[];
  readonly missingEnvVars: readonly string[];
  readonly disclosure: string;
}

interface DiscoveredOAuthResource {
  readonly resourceId: string;
  readonly displayName: string;
  readonly resourceType: string;
  readonly metadata: Readonly<Record<string, string | number | boolean | null>>;
}

interface DiscoverResourcesResponse {
  readonly grantId: string;
  readonly connectorId: string;
  readonly resources: readonly DiscoveredOAuthResource[];
  readonly additionalCredentialsRequired: readonly string[];
  readonly providerScopeIsReadOnly: boolean;
  readonly readOnlyEnforcement: string;
  readonly grantExpiresAt: string;
}

interface ActivateGrantResponse {
  readonly status: 'ACTIVE';
  readonly connectionId: string;
  readonly connectorId: string;
  readonly provider: string;
  readonly resourceId: string;
  readonly credentialVersion: number;
  readonly executionMode: 'synthetic' | 'live';
  readonly activatedAt: string;
}

interface RecoveryErrorState {
  readonly guide: EpxErrorRecoveryGuide;
  readonly detail?: string;
}

function toRecoveryError(cause: unknown, fallback: string): RecoveryErrorState {
  const code = extractErrorCode(cause);
  const detail = extractErrorMessage(cause, fallback);
  return { guide: resolveEpxErrorRecovery(code, detail), detail };
}

export interface OAuthConnectStepProps {
  readonly appConfigRevision?: number;
  readonly connectorId: string;
  readonly pendingGrantId: string | null;
  readonly providerExecutionDisabled?: boolean;
  readonly alternativeMethods?: readonly AlternativeMethodOption[];
  readonly onSwitchMethod?: (connectorId: string) => void;
  readonly onAppConfigLoaded?: (config: WorkspaceAppConfigSummary | null) => void;
  readonly onAppConfigSaved?: () => void;
  readonly onClearGrant: () => void;
  readonly onActivated: (result: DirectConnectResult) => void;
  readonly onShowTokenFallback: (show: boolean) => void;
  readonly showTokenFallback: boolean;
}

export function OAuthConnectStep({
  connectorId,
  appConfigRevision = 0,
  pendingGrantId,
  providerExecutionDisabled = false,
  alternativeMethods = [],
  onSwitchMethod,
  onAppConfigLoaded,
  onAppConfigSaved,
  onClearGrant,
  onActivated,
  onShowTokenFallback,
  showTokenFallback,
}: OAuthConnectStepProps) {
  const [status, setStatus] = useState<OAuthStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<RecoveryErrorState | null>(null);
  const [starting, setStarting] = useState(false);
  const [localAppRevision, setLocalAppRevision] = useState(0);

  const [resources, setResources] = useState<readonly DiscoveredOAuthResource[]>([]);
  const [selectedResourceIds, setSelectedResourceIds] = useState<readonly string[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [activating, setActivating] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [loginCustomerId, setLoginCustomerId] = useState('');
  const [actionError, setActionError] = useState<RecoveryErrorState | null>(null);

  const isGoogleAds = connectorId === 'google-ads-oauth';
  const effectiveRevision = appConfigRevision + localAppRevision;
  const primaryCtaLabel = PRIMARY_OAUTH_CTA[connectorId] ?? 'Tiếp tục đăng nhập';

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setStatusLoading(true);
    setStatusError(null);
    northStart
      .request<OAuthStatusResponse>(`/v1/integrations/oauth/${encodeURIComponent(connectorId)}/status`, {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then((data) => {
        if (!alive) return;
        setStatus(data);
        if (data.configured) onShowTokenFallback(false);
      })
      .catch((cause) => {
        if (!alive || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        setStatusError(toRecoveryError(cause, 'Không thể kiểm tra trạng thái kết nối.'));
      })
      .finally(() => {
        if (alive) setStatusLoading(false);
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [connectorId, pendingGrantId, onShowTokenFallback, effectiveRevision]);

  const loadGrantResources = useCallback(async (grantId: string) => {
    const ticket = northStart.generation;
    setDiscovering(true);
    setActionError(null);
    try {
      const response = await northStart.request<DiscoverResourcesResponse>(
        `/v1/integrations/oauth/grants/${encodeURIComponent(grantId)}/resources`,
        { redirectOnForbidden: false },
      );
      if (ticket !== northStart.generation) return;
      setResources(response.resources);
      if (response.resources.length > 0) {
        setSelectedResourceIds((current) => {
          const valid = current.filter((id) => response.resources.some((r) => r.resourceId === id));
          return valid.length > 0 ? valid : [response.resources[0].resourceId];
        });
      } else {
        setSelectedResourceIds([]);
        setActionError({
          guide: resolveEpxErrorRecovery('NO_RESOURCES', 'Tài khoản hợp lệ nhưng chưa tìm thấy tài nguyên được cấp quyền.'),
        });
      }
    } catch (cause) {
      if (ticket !== northStart.generation) return;
      setResources([]);
      setActionError(toRecoveryError(cause, 'Không tải được danh sách tài nguyên được ủy quyền.'));
    } finally {
      if (ticket === northStart.generation) setDiscovering(false);
    }
  }, []);

  useEffect(() => {
    if (!pendingGrantId || statusLoading) return;
    void loadGrantResources(pendingGrantId);
  }, [pendingGrantId, loadGrantResources, statusLoading]);

  async function startBrowserOAuth() {
    if (starting || providerExecutionDisabled) return;
    setStarting(true);
    setActionError(null);
    try {
      const started = await northStart.request<{ authorizeUrl: string }>(
        `/v1/integrations/oauth/${encodeURIComponent(connectorId)}/start`,
        { method: 'POST', redirectOnForbidden: false },
      );
      window.location.assign(started.authorizeUrl);
    } catch (cause) {
      setActionError(toRecoveryError(cause, 'Không thể khởi tạo phiên đăng nhập.'));
      setStarting(false);
    }
  }

  async function activatePendingGrant() {
    if (!pendingGrantId || activating) return;
    if (selectedResourceIds.length === 0) {
      setActionError({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', 'Vui lòng chọn ít nhất một tài khoản hoặc Trang cần kết nối.') });
      return;
    }
    setActivating(true);
    setActionError(null);
    try {
      const additionalCredentials: Record<string, string> = {};
      if (isGoogleAds && loginCustomerId.trim()) additionalCredentials.loginCustomerId = loginCustomerId.trim();
      if (selectedResourceIds.length === 1) {
        const activated = await northStart.request<ActivateGrantResponse>(
          `/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}/activate`,
          {
            method: 'POST',
            body: JSON.stringify({
              resourceId: selectedResourceIds[0],
              ...(Object.keys(additionalCredentials).length > 0 ? { additionalCredentials } : {}),
            }),
            redirectOnForbidden: false,
          },
        );
        setLoginCustomerId('');
        onClearGrant();
        onActivated({
          connectionId: activated.connectionId,
          provider: activated.provider,
          authStrategy: 'oauth2-bundle',
          pageId: activated.resourceId,
          credentialVersion: activated.credentialVersion,
          status: 'active',
          executionMode: activated.executionMode,
          validatedAt: activated.activatedAt,
        });
        return;
      }
      const bulk = await northStart.request<{
        readonly activated: readonly { readonly connectionId: string; readonly resourceId: string; readonly credentialVersion: number }[];
        readonly failed: readonly { readonly resourceId: string; readonly code: string; readonly message: string }[];
      }>(
        `/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}/activate-bulk`,
        {
          method: 'POST',
          body: JSON.stringify({
            resources: selectedResourceIds.map((rid) => ({
              resourceId: rid,
              resourceName: resources.find((r) => r.resourceId === rid)?.displayName,
              ...(isGoogleAds && loginCustomerId.trim() ? { loginCustomerId: loginCustomerId.trim() } : {}),
            })),
            ...(Object.keys(additionalCredentials).length > 0 ? { additionalCredentials } : {}),
          }),
          redirectOnForbidden: false,
        },
      );
      if (bulk.activated.length === 0) {
        setActionError({ guide: resolveEpxErrorRecovery(bulk.failed[0]?.code ?? 'ACTIVATION_FAILED', bulk.failed[0]?.message ?? 'Không kích hoạt được tài nguyên đã chọn.') });
        return;
      }
      const first = bulk.activated[0];
      setLoginCustomerId('');
      onClearGrant();
      onActivated({
        connectionId: first.connectionId,
        provider: connectorId.replace(/-oauth$/, ''),
        authStrategy: 'oauth2-bundle',
        pageId: first.resourceId,
        credentialVersion: first.credentialVersion ?? 1,
        status: 'active',
        executionMode: 'live',
        validatedAt: new Date().toISOString(),
      });
    } catch (cause) {
      setActionError(toRecoveryError(cause, 'Không thể kích hoạt kết nối.'));
    } finally {
      setActivating(false);
    }
  }

  async function cancelPendingGrant() {
    if (!pendingGrantId || cancelling) return;
    setCancelling(true);
    setActionError(null);
    try {
      await northStart.request(`/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}`, {
        method: 'DELETE',
        redirectOnForbidden: false,
      });
    } catch {
      // Grant may already have expired; clear local pending state cleanly.
    } finally {
      setLoginCustomerId('');
      setResources([]);
      setSelectedResourceIds([]);
      setCancelling(false);
      onClearGrant();
    }
  }

  return (
    <div className="space-y-4 text-xs" data-testid="oauth-connect-step">
      {statusError && <EpxErrorRecoveryCard guide={statusError.guide} rawDetail={statusError.detail} />}
      {actionError && <EpxErrorRecoveryCard guide={actionError.guide} rawDetail={actionError.detail} />}

      {pendingGrantId ? (
        <div className="space-y-3 rounded-xl border bg-background p-4 text-left" data-testid="oauth-grant-activation">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />
            Chọn nguồn dữ liệu cần đồng bộ
          </p>

          {isGoogleAds && (
            <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3">
              <div className="space-y-1">
                <Label htmlFor="oauth-gads-login-cid">Login Customer ID / MCC (tùy chọn)</Label>
                <Input
                  id="oauth-gads-login-cid"
                  value={loginCustomerId}
                  onChange={(event) => setLoginCustomerId(event.target.value)}
                  placeholder="123-456-7890"
                  disabled={activating || cancelling}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={discovering || activating}
                onClick={() => void loadGrantResources(pendingGrantId)}
              >
                <RefreshCw className={`mr-1.5 size-3.5 ${discovering ? 'animate-spin' : ''}`} aria-hidden="true" />
                {discovering ? 'Đang tải danh sách tài khoản…' : 'Tải danh sách tài khoản'}
              </Button>
            </div>
          )}

          <MultiResourcePicker
            resources={resources}
            selectedIds={selectedResourceIds}
            onChangeSelected={setSelectedResourceIds}
            disabled={activating || cancelling}
            loading={discovering}
            onRetryDiscovery={() => void loadGrantResources(pendingGrantId)}
            retryingDiscovery={discovering}
            ariaLabel="Nguồn dữ liệu được cấp quyền"
          />

          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="button" className="flex-1" disabled={activating || cancelling || selectedResourceIds.length === 0} onClick={() => void activatePendingGrant()}>
              {activating ? 'Đang kích hoạt…' : selectedResourceIds.length > 1 ? `Kích hoạt ${selectedResourceIds.length} nguồn đã chọn` : 'Tiếp tục'}
            </Button>
            <Button type="button" variant="outline" disabled={activating || cancelling} onClick={() => void cancelPendingGrant()}>
              <XCircle className="mr-1 size-3.5" aria-hidden="true" />
              {cancelling ? 'Đang hủy…' : 'Hủy'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {status?.configured && (
            <Button
              type="button"
              className="h-10 w-full text-sm font-semibold"
              disabled={starting || providerExecutionDisabled}
              onClick={() => void startBrowserOAuth()}
              data-testid="oauth-primary-cta"
            >
              <ExternalLink className="mr-2 size-4" aria-hidden="true" />
              {starting ? 'Đang chuyển hướng…' : primaryCtaLabel}
            </Button>
          )}

          <EpxInlineAppConfig
            connectorId={connectorId}
            revision={effectiveRevision}
            hideWhenConfigured={Boolean(status?.configured)}
            onConfigChange={onAppConfigLoaded}
            onSaved={() => {
              setLocalAppRevision((v) => v + 1);
              onAppConfigSaved?.();
            }}
          />

          {(alternativeMethods.length > 0 || !statusLoading) && (
            <details className="group rounded-lg border border-border/70 bg-muted/15 text-left" data-testid="oauth-alternative-methods">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground select-none hover:text-foreground">
                <span>Cách kết nối khác</span>
                <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="flex flex-wrap gap-2 border-t border-border/60 p-3">
                {alternativeMethods.map((alt) => (
                  <Button
                    key={alt.connectorId}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onSwitchMethod?.(alt.connectorId)}
                  >
                    {alt.label}
                  </Button>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => onShowTokenFallback(!showTokenFallback)}
                >
                  {showTokenFallback ? 'Ẩn biểu mẫu mã truy cập' : 'Nhập mã truy cập trực tiếp'}
                </Button>
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
