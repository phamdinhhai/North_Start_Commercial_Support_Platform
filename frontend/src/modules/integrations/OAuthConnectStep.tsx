import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { PlatformLogo } from '@/components/PlatformLogo';
import { DisclosureSection, StatusChip } from '@/design-system/components';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice } from '@/app/shared';
import { northStart } from '@/providers/north-start';
import type { DirectConnectResult } from './connect-wizard-helpers';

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

function formatOAuthError(cause: unknown): string {
  if (cause instanceof HttpError) {
    const code = typeof cause.body?.code === 'string' ? cause.body.code : '';
    const msg = typeof cause.body?.message === 'string' ? cause.body.message : cause.message;
    return code ? `${code}: ${msg}` : msg || 'Không thể thực hiện quy trình OAuth.';
  }
  return cause instanceof Error ? cause.message : 'Lỗi mạng khi gọi OAuth.';
}

export interface OAuthConnectStepProps {
  readonly appConfigRevision?: number;
  readonly connectorId: string;
  readonly pendingGrantId: string | null;
  readonly onClearGrant: () => void;
  readonly onActivated: (result: DirectConnectResult) => void;
  readonly onShowTokenFallback: (show: boolean) => void;
  readonly showTokenFallback: boolean;
}

export function OAuthConnectStep({
  connectorId,
  appConfigRevision,
  pendingGrantId,
  onClearGrant,
  onActivated,
  onShowTokenFallback,
  showTokenFallback,
}: OAuthConnectStepProps) {
  const [status, setStatus] = useState<OAuthStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [starting, setStarting] = useState(false);

  const [resources, setResources] = useState<readonly DiscoveredOAuthResource[]>([]);
  const [selectedResourceId, setSelectedResourceId] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [activating, setActivating] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [developerToken, setDeveloperToken] = useState('');
  const [loginCustomerId, setLoginCustomerId] = useState('');
  const [actionError, setActionError] = useState('');

  const isGoogleAds = connectorId === 'google-ads-oauth';
  const requiresDeveloperToken = status
    ? status.additionalCredentialsRequired.includes('developerToken')
    : isGoogleAds;

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setStatusLoading(true);
    setStatusError('');
    northStart
      .request<OAuthStatusResponse>(`/v1/integrations/oauth/${encodeURIComponent(connectorId)}/status`, {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then((data) => {
        if (!alive) return;
        setStatus(data);
        if (!data.configured && !pendingGrantId) onShowTokenFallback(true);
      })
      .catch((cause) => {
        if (!alive || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        setStatusError(formatOAuthError(cause));
        if (!pendingGrantId) onShowTokenFallback(true);
      })
      .finally(() => {
        if (alive) setStatusLoading(false);
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [connectorId, pendingGrantId, onShowTokenFallback, appConfigRevision]);

  const loadGrantResources = useCallback(async (grantId: string, devTokenOverride?: string) => {
    const ticket = northStart.generation;
    setDiscovering(true);
    setActionError('');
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
        setActionError('Tài khoản OAuth hợp lệ nhưng chưa tìm thấy tài nguyên được cấp quyền.');
      }
    } catch (cause) {
      if (ticket !== northStart.generation) return;
      setResources([]);
      setActionError(formatOAuthError(cause));
    } finally {
      if (ticket === northStart.generation) setDiscovering(false);
    }
  }, [developerToken]);

  useEffect(() => {
    if (!pendingGrantId || statusLoading || requiresDeveloperToken) return;
    void loadGrantResources(pendingGrantId);
  }, [pendingGrantId, loadGrantResources, statusLoading, requiresDeveloperToken]);

  async function startBrowserOAuth() {
    if (starting) return;
    setStarting(true);
    setActionError('');
    try {
      const started = await northStart.request<{ authorizeUrl: string }>(
        `/v1/integrations/oauth/${encodeURIComponent(connectorId)}/start`,
        { method: 'POST', redirectOnForbidden: false },
      );
      window.location.assign(started.authorizeUrl);
    } catch (cause) {
      setActionError(formatOAuthError(cause));
      setStarting(false);
    }
  }

  async function activatePendingGrant() {
    if (!pendingGrantId || activating) return;
    if (!selectedResourceId) {
      setActionError('Vui lòng chọn tài nguyên (tài khoản/trang) cần kích hoạt.');
      return;
    }
    if (requiresDeveloperToken && !developerToken.trim()) {
      setActionError('Google Ads yêu cầu nhập Developer Token trước khi kích hoạt kết nối.');
      return;
    }
    setActivating(true);
    setActionError('');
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
      setActionError(formatOAuthError(cause));
    } finally {
      setActivating(false);
    }
  }

  async function cancelPendingGrant() {
    if (!pendingGrantId || cancelling) return;
    setCancelling(true);
    setActionError('');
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

  if (statusLoading) {
    return <p className="text-xs text-muted-foreground">Đang kiểm tra trạng thái kết nối tài khoản của hệ thống…</p>;
  }

  return (
    <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5 text-xs" data-testid="oauth-connect-step">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 font-semibold text-foreground">
          <PlatformLogo platform={connectorId} size="sm" />
          <span>Kết nối tài khoản trực tiếp</span>
        </span>
        <StatusChip
          label={status?.configured ? 'Sẵn sàng đăng nhập tài khoản' : 'Chế độ mã truy cập dự phòng'}
          tone={status?.configured ? 'success' : 'neutral'}
        />
      </div>

      {statusError && <ErrorNotice message={statusError} />}
      {actionError && <ErrorNotice message={actionError} />}

      {status && !status.providerScopeIsReadOnly && (
        <p className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-amber-950" data-testid="oauth-readonly-boundary-notice">
          <ShieldAlert className="mr-1 inline size-3.5" aria-hidden="true" />
          Quyền cấp từ nhà cung cấp này không tự giới hạn chỉ đọc; North Start khóa cứng chế độ chỉ đọc ở tầng bảo vệ hệ thống.
        </p>
      )}

      {pendingGrantId ? (
        <div className="space-y-3" data-testid="oauth-grant-activation">
          <p className="flex items-center gap-1.5 font-medium text-emerald-700">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            Đã nhận cấp quyền từ nhà cung cấp (bí mật lưu mã hóa trên máy chủ). Chọn tài nguyên để kích hoạt kết nối:
          </p>

          {isGoogleAds && (
            <div className="space-y-2 rounded-md border bg-background p-3">
              {requiresDeveloperToken && <div className="space-y-1">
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
              </div>}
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
                    className={`flex w-full items-center justify-between rounded-md border p-2.5 text-left ${
                      checked ? 'border-primary bg-accent/60' : 'bg-background hover:border-primary/60'
                    }`}
                  >
                    <span className="font-medium text-foreground">{resource.displayName}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{resource.resourceId}</span>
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
        <div className="space-y-2.5">
          <p className="text-muted-foreground">
            Ứng dụng đăng nhập tài khoản đã sẵn sàng. Nhấn nút bên dưới để mở trang xác nhận của nhà cung cấp và chọn nguồn dữ liệu chỉ đọc.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" disabled={starting} onClick={() => void startBrowserOAuth()}>
              <ExternalLink className="mr-1.5 size-3.5" aria-hidden="true" />
              {starting ? 'Đang chuyển hướng tới nhà cung cấp…' : 'Kết nối tài khoản ngay'}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => onShowTokenFallback(!showTokenFallback)}>
              {showTokenFallback ? 'Ẩn biểu mẫu mã truy cập' : 'Kết nối bằng mã truy cập (dự phòng)'}
            </Button>
          </div>
          <DisclosureSection title="Chi tiết kỹ thuật giao thức" summary={status.pkceRequired ? 'OAuth 2.0 · PKCE' : 'OAuth 2.0'}>
            <p className="text-[11px] leading-5 text-muted-foreground">{status.disclosure}</p>
          </DisclosureSection>
        </div>
      ) : (
        <div className="space-y-2 text-muted-foreground">
          <p>
            Chưa cấu hình ứng dụng OAuth của doanh nghiệp cho nền tảng này. Bạn có thể mở nút <strong>Cấu hình ứng dụng OAuth</strong> ở trên, hoặc dùng ngay biểu mẫu <strong>Kết nối bằng mã truy cập</strong> bên dưới.
          </p>
          {status && (
            <DisclosureSection title="Chi tiết cấu hình kỹ thuật (Quản trị viên)" summary={status.missingEnvVars.length ? `${status.missingEnvVars.length} mục chưa cấu hình` : undefined}>
              <p className="text-[11px] leading-5">{status.disclosure}</p>
              {status.missingEnvVars.length > 0 && (
                <p className="mt-1 font-mono text-[11px]">Tham số triển khai còn thiếu: {status.missingEnvVars.join(', ')}</p>
              )}
            </DisclosureSection>
          )}
        </div>
      )}
    </div>
  );
}
