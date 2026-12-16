import { useEffect, useId, useState, type FormEvent } from 'react';
import { Check, CheckCircle2, Copy, KeyRound, Pencil, ShieldAlert } from 'lucide-react';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { northStart } from '@/providers/north-start';
import { resolveEpxErrorRecovery, type EpxErrorRecoveryGuide } from './epx-profiles';

export const OAUTH_FAMILY_BY_CONNECTOR: Readonly<Record<string, string>> = {
  'meta-ads-oauth': 'meta',
  'meta-lead-ads-oauth': 'meta',
  'meta-ads-mcp': 'meta',
  'google-ads-oauth': 'google-ads',
  'google-ads-mcp': 'google-ads',
  'tiktok-ads-oauth': 'tiktok',
  'tiktok-ads-mcp': 'tiktok',
  'zalo-oa-oauth': 'zalo-oa',
};

export const OAUTH_FAMILY_OPTIONS = [
  { family: 'meta', connectorId: 'meta-ads-oauth', label: 'Meta Ads & Lead Forms' },
  { family: 'google-ads', connectorId: 'google-ads-oauth', label: 'Google Ads' },
  { family: 'tiktok', connectorId: 'tiktok-ads-oauth', label: 'TikTok Ads' },
  { family: 'zalo-oa', connectorId: 'zalo-oa-oauth', label: 'Zalo OA' },
] as const;

export const WORKSPACE_OAUTH_APP_CONNECTOR_IDS: ReadonlySet<string> = new Set([
  'meta-ads-oauth',
  'meta-lead-ads-oauth',
  'google-ads-oauth',
  'tiktok-ads-oauth',
  'zalo-oa-oauth',
]);

export function requiresWorkspaceOAuthApp(connectorId?: string): boolean {
  return Boolean(connectorId && WORKSPACE_OAUTH_APP_CONNECTOR_IDS.has(connectorId));
}

export function resolveOAuthAppFamily(connectorId?: string): string | undefined {
  return connectorId ? OAUTH_FAMILY_BY_CONNECTOR[connectorId] : undefined;
}

export type CallbackLocalhostPolicy = 'supported_loopback' | 'dev_mode_or_https' | 'https_required';

export interface WorkspaceAppConfigSummary {
  readonly configured: boolean;
  readonly clientIdPreview: string | null;
  readonly hasClientSecret: boolean;
  readonly redirectBaseUrl: string | null;
  readonly callbackUrls: Readonly<Record<string, string>>;
  readonly callbackLocalhostPolicy?: CallbackLocalhostPolicy;
  readonly callbackLocalhostNoticeVi?: string;
}

const CALLBACK_LOCALHOST_FALLBACK_VI: Readonly<Record<string, string>> = {
  'google-ads': 'Hỗ trợ địa chỉ cục bộ 127.0.0.1 khi kiểm thử; dùng HTTPS công khai cho môi trường vận hành.',
  meta: 'Hỗ trợ localhost ở chế độ Development Mode; cần HTTPS công khai khi chuyển ứng dụng sang Live.',
  tiktok: 'Yêu cầu URL gọi lại HTTPS công khai (không hỗ trợ localhost); có thể dùng đăng nhập nhanh 1 chạm hoặc mã truy cập trực tiếp.',
  'zalo-oa': 'Yêu cầu URL gọi lại HTTPS công khai với tên miền đã xác thực trên Zalo Developers.',
};

export function resolveCallbackLocalhostNotice(
  family?: string,
  config?: Pick<WorkspaceAppConfigSummary, 'callbackLocalhostNoticeVi'> | null,
): string | null {
  const dynamicNotice = config?.callbackLocalhostNoticeVi?.trim();
  if (dynamicNotice) return dynamicNotice;
  return family ? CALLBACK_LOCALHOST_FALLBACK_VI[family] ?? null : null;
}

export function extractErrorCode(cause: unknown): string | undefined {
  if (cause instanceof HttpError && typeof cause.body?.code === 'string') return cause.body.code;
  if (cause instanceof HttpError && cause.status === 429) return '429';
  return undefined;
}

export function extractErrorMessage(cause: unknown, fallback = ''): string {
  if (cause instanceof HttpError) {
    return typeof cause.body?.message === 'string' && cause.body.message.trim() ? cause.body.message : cause.message || fallback;
  }
  return cause instanceof Error ? cause.message : fallback;
}

export function EpxErrorRecoveryCard({
  guide,
  rawDetail,
  className = '',
}: {
  readonly guide: EpxErrorRecoveryGuide;
  readonly rawDetail?: string;
  readonly className?: string;
}) {
  return (
    <div
      role="alert"
      data-testid="epx-error-recovery"
      className={`space-y-1.5 rounded-lg border border-rose-200 bg-rose-50/90 p-3 text-xs text-rose-950 ${className}`}
    >
      <p className="flex items-start gap-1.5 font-semibold">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-rose-700" aria-hidden="true" />
        <span>{guide.title}</span>
      </p>
      <p className="leading-5">{guide.whatHappened}</p>
      <p className="leading-5 text-rose-900/90">
        <span className="font-medium">Bước tiếp theo: </span>{guide.nextStep}
      </p>
      {rawDetail && rawDetail !== guide.whatHappened && !/[A-Z]{3,}_[A-Z]{2,}/.test(rawDetail) && (
        <p className="break-words text-[11px] text-rose-800/80">{rawDetail}</p>
      )}
    </div>
  );
}

export interface AlternativeMethodOption {
  readonly connectorId: string;
  readonly label: string;
}

export function EpxInlineAppConfig({
  connectorId,
  revision = 0,
  compact = false,
  hideWhenConfigured = false,
  onConfigChange,
  onSaved,
}: {
  readonly connectorId: string;
  readonly revision?: number;
  readonly compact?: boolean;
  readonly hideWhenConfigured?: boolean;
  readonly onConfigChange?: (config: WorkspaceAppConfigSummary | null) => void;
  readonly onSaved: () => void;
  readonly alternativeMethods?: readonly AlternativeMethodOption[];
  readonly onSwitchMethod?: (connectorId: string) => void;
}) {
  const uid = useId();
  const family = resolveOAuthAppFamily(connectorId);
  const [config, setConfig] = useState<WorkspaceAppConfigSummary | null>(null);
  const [loading, setLoading] = useState(Boolean(family));
  const [editing, setEditing] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState('');
  const [notice, setNotice] = useState('');
  const [errorGuide, setErrorGuide] = useState<{ readonly guide: EpxErrorRecoveryGuide; readonly detail?: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    if (!family) {
      setConfig(null);
      setLoading(false);
      onConfigChange?.(null);
      return;
    }
    const controller = new AbortController();
    const ticket = northStart.generation;
    setLoading(true);
    setErrorGuide(null);
    void northStart
      .request<WorkspaceAppConfigSummary>(`/v1/integrations/app-configs/${encodeURIComponent(family)}`, {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then((result) => {
        if (controller.signal.aborted || ticket !== northStart.generation) return;
        setConfig(result);
        onConfigChange?.(result);
        if (!result.configured) setEditing(true);
      })
      .catch((cause) => {
        if (controller.signal.aborted || ticket !== northStart.generation) return;
        const code = extractErrorCode(cause);
        const detail = extractErrorMessage(cause, 'Không thể tải cấu hình ứng dụng.');
        setConfig(null);
        onConfigChange?.(null);
        setErrorGuide({ guide: resolveEpxErrorRecovery(code, detail), detail });
      })
      .finally(() => {
        if (!controller.signal.aborted && ticket === northStart.generation) setLoading(false);
      });
    return () => controller.abort();
  }, [family, revision, onConfigChange]);

  if (!family) return null;
  const endpoint = `/v1/integrations/app-configs/${encodeURIComponent(family)}`;
  const callbackEntries = config ? Object.entries(config.callbackUrls) : [];
  const primaryCallbackUrl = config?.callbackUrls[connectorId] ?? callbackEntries[0]?.[1] ?? '';
  const callbackLocalhostNotice = resolveCallbackLocalhostNotice(family, config);

  async function copyCallback(url: string) {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      setNotice('Đã sao chép URL gọi lại.');
    } catch {
      setNotice('Hãy chọn và sao chép URL gọi lại trong ô bên dưới.');
    }
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !clientId.trim()) return;
    const payload = JSON.stringify({
      clientId: clientId.trim(),
      ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
    });
    setClientSecret('');
    setBusy(true);
    setErrorGuide(null);
    setNotice('');
    const ticket = northStart.generation;
    try {
      const saved = await northStart.request<WorkspaceAppConfigSummary>(endpoint, {
        method: 'PUT',
        body: payload,
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setConfig(saved);
      setClientId('');
      setEditing(false);
      onConfigChange?.(saved);
      setNotice('Đã lưu thông tin ứng dụng an toàn trên máy chủ.');
      onSaved();
    } catch (cause) {
      if (ticket !== northStart.generation) return;
      const code = extractErrorCode(cause);
      const detail = extractErrorMessage(cause, 'Không lưu được cấu hình ứng dụng.');
      setErrorGuide({ guide: resolveEpxErrorRecovery(code, detail), detail });
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  async function handleRemove() {
    if (busy) return;
    setBusy(true);
    setErrorGuide(null);
    setNotice('');
    const ticket = northStart.generation;
    try {
      await northStart.request(endpoint, { method: 'DELETE', redirectOnForbidden: false });
      const fresh = await northStart.request<WorkspaceAppConfigSummary>(endpoint, { redirectOnForbidden: false });
      if (ticket !== northStart.generation) return;
      setConfig(fresh);
      setClientId('');
      setClientSecret('');
      setConfirmRemove(false);
      setEditing(true);
      onConfigChange?.(fresh);
      setNotice('Đã xóa cấu hình ứng dụng.');
      onSaved();
    } catch (cause) {
      if (ticket !== northStart.generation) return;
      const detail = extractErrorMessage(cause, 'Không thể xóa cấu hình ứng dụng.');
      setErrorGuide({ guide: resolveEpxErrorRecovery(extractErrorCode(cause), detail), detail });
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  if (!loading && config?.configured && !editing && hideWhenConfigured) {
    return (
      <div data-testid="epx-inline-app-config" className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden="true" />
          Ứng dụng đã sẵn sàng ({config.clientIdPreview ?? 'đã lưu'})
        </span>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          <Pencil className="size-3" aria-hidden="true" />
          Cập nhật
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="epx-inline-app-config"
      className={`space-y-3 rounded-lg border bg-background ${compact ? 'p-3' : 'p-4'} text-left text-xs`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-foreground">Thông tin ứng dụng kết nối</span>
        {loading && <span className="text-[11px] text-muted-foreground">Đang kiểm tra…</span>}
      </div>

      {notice && (
        <p aria-live="polite" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 font-medium text-emerald-900">
          {notice}
        </p>
      )}
      {errorGuide && <EpxErrorRecoveryCard guide={errorGuide.guide} rawDetail={errorGuide.detail} />}

      {!loading && config?.configured && !editing ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200/80 bg-emerald-50/50 px-3 py-2.5">
          <p className="flex items-center gap-1.5 font-medium text-emerald-950">
            <CheckCircle2 className="size-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
            <span>Đã cấu hình · Client ID: <span className="font-mono">{config.clientIdPreview ?? 'đã lưu'}</span></span>
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
            <Pencil className="mr-1 size-3.5" aria-hidden="true" />
            Cập nhật
          </Button>
        </div>
      ) : !loading && config ? (
        <div className="space-y-3">
          {primaryCallbackUrl && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-cb`} className="text-xs font-medium text-muted-foreground">
                URL gọi lại (sao chép vào cổng nhà phát triển)
              </Label>
              <div className="flex gap-2">
                <Input id={`${uid}-cb`} value={primaryCallbackUrl} readOnly className="min-w-0 flex-1 bg-muted/30 font-mono text-xs" />
                <Button type="button" variant="outline" size="sm" onClick={() => void copyCallback(primaryCallbackUrl)}>
                  {copiedUrl === primaryCallbackUrl ? <Check className="mr-1 size-3.5 text-emerald-600" /> : <Copy className="mr-1 size-3.5" />}
                  Sao chép
                </Button>
              </div>
              {callbackLocalhostNotice && (
                <p data-testid="epx-callback-localhost-notice" className="text-[11px] leading-4 text-muted-foreground">
                  {callbackLocalhostNotice}
                </p>
              )}
            </div>
          )}

          <form className="space-y-2.5" onSubmit={(event) => void handleSave(event)} autoComplete="off">
            <fieldset className="space-y-2.5" disabled={busy}>
              <div className="space-y-1">
                <Label htmlFor={`${uid}-cid`}>Client ID / App ID *</Label>
                <Input
                  id={`${uid}-cid`}
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder={config.clientIdPreview ?? 'Nhập Client ID'}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${uid}-sec`}>Client Secret</Label>
                <Input
                  id={`${uid}-sec`}
                  type="password"
                  autoComplete="new-password"
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                  placeholder={config.hasClientSecret ? 'Để trống để giữ bí mật đã lưu' : 'Nhập Client Secret'}
                />
              </div>
            </fieldset>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button type="submit" size="sm" disabled={busy || !clientId.trim()}>
                <KeyRound className="mr-1.5 size-3.5" aria-hidden="true" />
                {busy ? 'Đang lưu…' : 'Lưu cấu hình'}
              </Button>
              {config.configured && (
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
                  Hủy
                </Button>
              )}
              {config.hasClientSecret && !confirmRemove && (
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmRemove(true)}>
                  Xóa
                </Button>
              )}
              {confirmRemove && (
                <>
                  <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void handleRemove()}>
                    Xác nhận xóa
                  </Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmRemove(false)}>
                    Giữ lại
                  </Button>
                </>
              )}
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
