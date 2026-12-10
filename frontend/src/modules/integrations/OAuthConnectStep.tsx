import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PlatformLogo } from '@/components/PlatformLogo';
import { DisclosureSection, StatusChip } from '@/design-system/components';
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
  const [selectedResourceId, setSelectedResourceId] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [activating, setActivating] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [developerToken, setDeveloperToken] = useState('');
  const [loginCustomerId, setLoginCustomerId] = useState('');
  const [actionError, setActionError] = useState<RecoveryErrorState | null>(null);

  const isGoogleAds = connectorId === 'google-ads-oauth';
  const requiresDeveloperToken = status
    ? status.additionalCredentialsRequired.includes('developerToken')
    : isGoogleAds;
  const effectiveRevision = appConfigRevision + localAppRevision;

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
        setStatusError(toRecoveryError(cause, 'Không thể kiểm tra trạng thái OAuth.'));
      })
      .finally(() => {
        if (alive) setStatusLoading(false);
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [connectorId, pendingGrantId, onShowTokenFallback, effectiveRevision]);

  const loadGrantResources = useCallback(async (grantId: string, devTokenOverride?: string) => {
    const ticket = northStart.generation;
    setDiscovering(true);
    setActionError(null);
    try {
      const headers: Record<string, string> = {};
      const devToken = (devTokenOverride ?? developerToken).trim();
      if (devToken) headers['x-google-ads-developer-token'] = devToken;
      const response = await northStart.request<DiscoverResourcesResponse>(
        `/v1/integrations/oauth/grants/${encodeURIComponent(grantId)}/resources`,
        { headers, redirectOnForbidden: false },
      );
      if (ticket !== northStart.generation) return;
      setResources(response.resources);
      if (response.resources.length > 0) {
        setSelectedResourceId((current) =>
          response.resources.some((r) => r.resourceId === current) ? current : response.resources[0].resourceId,
        );
      } else {
        setActionError({
          guide: resolveEpxErrorRecovery('NO_RESOURCES', 'Tài khoản OAuth hợp lệ nhưng chưa tìm thấy tài nguyên được cấp quyền.'),
        });
      }
    } catch (cause) {
      if (ticket !== northStart.generation) return;
      setResources([]);
      setActionError(toRecoveryError(cause, 'Không tải được danh sách tài nguyên được ủy quyền.'));
    } finally {
      if (ticket === northStart.generation) setDiscovering(false);
    }
  }, [developerToken]);

  useEffect(() => {
    if (!pendingGrantId || statusLoading || requiresDeveloperToken) return;
    void loadGrantResources(pendingGrantId);
  }, [pendingGrantId, loadGrantResources, statusLoading, requiresDeveloperToken]);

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
      setActionError(toRecoveryError(cause, 'Không thể khởi tạo phiên đăng nhập OAuth.'));
      setStarting(false);
    }
  }

  async function activatePendingGrant() {
    if (!pendingGrantId || activating) return;
    if (!selectedResourceId) {
      setActionError({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', 'Vui lòng chọn tài nguyên (tài khoản/trang) cần kích hoạt.') });
      return;
    }
    if (requiresDeveloperToken && !developerToken.trim()) {
      setActionError({ guide: resolveEpxErrorRecovery('INPUT_REQUIRED', 'Google Ads yêu cầu nhập Developer Token trước khi kích hoạt kết nối.') });
      return;
    }
    setActivating(true);
    setActionError(null);
    try {
      const additionalCredentials: Record<string, string> = {};
      if (requiresDeveloperToken) additionalCredentials.developerToken = developerToken.trim();
      if (isGoogleAds && loginCustomerId.trim()) additionalCredentials.loginCustomerId = loginCustomerId.trim();
      const activated = await northStart.request<ActivateGrantResponse>(
        `/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}/activate`,
        {
          method: 'POST',
          body: JSON.stringify({
            resourceId: selectedResourceId,
            ...(Object.keys(additionalCredentials).length > 0 ? { additionalCredentials } : {}),
          }),
          redirectOnForbidden: false,
        },
      );
      setDeveloperToken('');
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
    } catch (cause) {
      setActionError(toRecoveryError(cause, 'Không thể kích hoạt kết nối OAuth.'));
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
      setDeveloperToken('');
      setLoginCustomerId('');
      setResources([]);
      setSelectedResourceId('');
      setCancelling(false);
      onClearGrant();
    }
  }

  return (
    <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5 text-xs" data-testid="oauth-connect-step">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 font-semibold text-foreground">
          <PlatformLogo platform={connectorId} size="sm" />
          <span>Đăng nhập tài khoản trực tiếp (OAuth)</span>
        </span>
        <StatusChip
          label={statusLoading ? 'Đang kiểm tra…' : status?.configured ? 'Sẵn sàng đăng nhập tài khoản' : 'Cần cấu hình ứng dụng OAuth ngay bên dưới'}
          tone={status?.configured ? 'success' : 'info'}
        />
      </div>

      {statusError && <EpxErrorRecoveryCard guide={statusError.guide} rawDetail={statusError.detail} />}
      {actionError && <EpxErrorRecoveryCard guide={actionError.guide} rawDetail={actionError.detail} />}

      {status && !status.providerScopeIsReadOnly && (
        <p className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-amber-950" data-testid="oauth-readonly-boundary-notice">
          <ShieldAlert className="mr-1 inline size-3.5" aria-hidden="true" />
          Quyền cấp từ nhà cung cấp này không tự giới hạn chỉ đọc; North Start khóa cứng chế độ chỉ đọc ở tầng bảo vệ hệ thống.
        </p>
      )}

      {!pendingGrantId && (
        <EpxInlineAppConfig
          connectorId={connectorId}
          revision={effectiveRevision}
          onConfigChange={onAppConfigLoaded}
          onSaved={() => {
            setLocalAppRevision((v) => v + 1);
            onAppConfigSaved?.();
          }}
          alternativeMethods={alternativeMethods}
          onSwitchMethod={onSwitchMethod}
        />
      )}

      {pendingGrantId ? (
        <div className="space-y-3" data-testid="oauth-grant-activation">
          <p className="flex items-center gap-1.5 font-medium text-emerald-700">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            Đã nhận cấp quyền từ nhà cung cấp (bí mật lưu mã hóa trên máy chủ). Chọn tài nguyên để kích hoạt kết nối:
          </p>

          {isGoogleAds && (
            <div className="space-y-2 rounded-md border bg-background p-3">
              {requiresDeveloperToken && (
                <div className="space-y-1">
                  <Label htmlFor="oauth-gads-dev-token">Google Ads Developer Token (bắt buộc)</Label>
                  <Input
                    id="oauth-gads-dev-token"
                    type="password"
                    autoComplete="off"
                    value={developerToken}
                    onChange={(event) => setDeveloperToken(event.target.value)}
                    placeholder="Nhập Google Ads Developer Token"
                    disabled={activating || cancelling}
                  />
                </div>
              )}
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
                disabled={discovering || activating || (requiresDeveloperToken && !developerToken.trim())}
                onClick={() => void loadGrantResources(pendingGrantId, developerToken)}
              >
                <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
                {discovering ? 'Đang khám phá tài khoản…' : 'Tải lại danh sách tài khoản với Developer Token'}
              </Button>
            </div>
          )}

          {discovering ? (
            <p className="text-muted-foreground">Đang truy vấn tài nguyên được ủy quyền từ nhà cung cấp…</p>
          ) : resources.length > 0 ? (
            <div className="space-y-1.5" role="radiogroup" aria-label="Tài nguyên OAuth được ủy quyền">
              {resources.map((resource) => {
                const checked = selectedResourceId === resource.resourceId;
                return (
                  <button
                    key={resource.resourceId}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    onClick={() => setSelectedResourceId(resource.resourceId)}
                    className={`flex w-full items-center justify-between gap-2 rounded-md border p-2.5 text-left ${
                      checked ? 'border-primary bg-accent/60' : 'bg-background hover:border-primary/60'
                    }`}
                  >
                    <span className="min-w-0 truncate font-medium text-foreground">{resource.displayName}</span>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{resource.resourceId}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={activating || cancelling || !selectedResourceId} onClick={() => void activatePendingGrant()}>
              {activating ? 'Đang kích hoạt kết nối…' : 'Kích hoạt kết nối'}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={activating || cancelling} onClick={() => void cancelPendingGrant()}>
              <XCircle className="mr-1 size-3.5" aria-hidden="true" />
              {cancelling ? 'Đang hủy…' : 'Hủy bỏ ủy quyền'}
            </Button>
          </div>
        </div>
      ) : status?.configured ? (
        <div className="space-y-2.5 rounded-md border bg-background p-3">
          <p className="text-muted-foreground">
            Ứng dụng OAuth đã sẵn sàng. Nhấn nút bên dưới để mở trang xác nhận của nhà cung cấp và chọn nguồn dữ liệu chỉ đọc.
          </p>
          {providerExecutionDisabled && (
            <EpxErrorRecoveryCard guide={resolveEpxErrorRecovery('PROVIDER_EXECUTION_DISABLED')} />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" disabled={starting || providerExecutionDisabled} onClick={() => void startBrowserOAuth()}>
              <ExternalLink className="mr-1.5 size-3.5" aria-hidden="true" />
              {starting ? 'Đang chuyển hướng tới nhà cung cấp…' : 'Đăng nhập tài khoản'}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => onShowTokenFallback(!showTokenFallback)}>
              {showTokenFallback ? 'Ẩn biểu mẫu mã truy cập dự phòng' : 'Hoặc nhập mã truy cập trực tiếp (dự phòng)'}
            </Button>
          </div>
          <DisclosureSection title="Chi tiết kỹ thuật giao thức" summary={status.pkceRequired ? 'OAuth 2.0 · PKCE' : 'OAuth 2.0'}>
            <p className="text-[11px] leading-5 text-muted-foreground">{status.disclosure}</p>
          </DisclosureSection>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
          <p>
            Hoàn tất lưu ứng dụng OAuth ở khung trên để mở khóa nút <strong>Đăng nhập tài khoản</strong> ngay tại đây.
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={() => onShowTokenFallback(!showTokenFallback)}>
            {showTokenFallback ? 'Ẩn biểu mẫu mã truy cập dự phòng' : 'Dùng mã truy cập dự phòng'}
          </Button>
        </div>
      )}
    </div>
  );
}
