import { useEffect, useId, useState, type FormEvent } from 'react';
import { Check, CheckCircle2, Copy, KeyRound, Pencil, ShieldAlert } from 'lucide-react';
import { HttpError } from 'ra-core';
import { PlatformLogo } from '@/components/PlatformLogo';
import { StatusChip } from '@/design-system/components';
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
  { family: 'meta', connectorId: 'meta-ads-oauth', label: 'Meta (Quảng cáo & Lead Forms)' },
  { family: 'google-ads', connectorId: 'google-ads-oauth', label: 'Google Ads (Tài khoản quảng cáo)' },
  { family: 'tiktok', connectorId: 'tiktok-ads-oauth', label: 'TikTok Ads (Tài khoản quảng cáo)' },
  { family: 'zalo-oa', connectorId: 'zalo-oa-oauth', label: 'Zalo Official Account' },
] as const;

export function resolveOAuthAppFamily(connectorId?: string): string | undefined {
  return connectorId ? OAUTH_FAMILY_BY_CONNECTOR[connectorId] : undefined;
}

export interface WorkspaceAppConfigSummary {
  readonly configured: boolean;
  readonly clientIdPreview: string | null;
  readonly hasClientSecret: boolean;
  readonly hasDeveloperToken: boolean;
  readonly redirectBaseUrl: string | null;
  readonly callbackUrls: Readonly<Record<string, string>>;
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
      <dl className="grid gap-1 text-[11px] text-rose-900/90 sm:grid-cols-2">
        <div><dt className="inline font-semibold">Dữ liệu hiện có: </dt><dd className="inline">{guide.dataAffected}</dd></div>
        <div><dt className="inline font-semibold">Thử lại an toàn: </dt><dd className="inline">{guide.retrySafe ? 'Có — không tạo dữ liệu trùng lặp.' : 'Cần kiểm tra lại cấu hình trước.'}</dd></div>
      </dl>
      <p className="border-t border-rose-200/80 pt-1.5 leading-5">
        <span className="font-semibold">Bước tiếp theo: </span>{guide.nextStep}
      </p>
      {rawDetail && rawDetail !== guide.whatHappened && (
        <p className="break-words font-mono text-[11px] text-rose-800/80">{rawDetail}</p>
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
  onConfigChange,
  onSaved,
  alternativeMethods = [],
  onSwitchMethod,
}: {
  readonly connectorId: string;
  readonly revision?: number;
  readonly compact?: boolean;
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
  const [developerToken, setDeveloperToken] = useState('');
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
        const detail = extractErrorMessage(cause, 'Không thể tải cấu hình ứng dụng OAuth.');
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

  async function copyCallback(url: string) {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      setNotice('Đã sao chép URL gọi lại cố định.');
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
      ...(developerToken.trim() ? { developerToken: developerToken.trim() } : {}),
    });
    setClientSecret('');
    setDeveloperToken('');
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
      setNotice('Đã lưu ứng dụng OAuth (mã hóa AES-256-GCM) và mở khóa bước đăng nhập ngay tại đây.');
      onSaved();
    } catch (cause) {
      if (ticket !== northStart.generation) return;
      const code = extractErrorCode(cause);
      const detail = extractErrorMessage(cause, 'Không lưu được cấu hình ứng dụng OAuth.');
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
      setDeveloperToken('');
      setConfirmRemove(false);
      setEditing(true);
      onConfigChange?.(fresh);
      setNotice('Đã xóa cấu hình ứng dụng OAuth của không gian làm việc.');
      onSaved();
    } catch (cause) {
      if (ticket !== northStart.generation) return;
      const detail = extractErrorMessage(cause, 'Không thể xóa cấu hình ứng dụng OAuth.');
      setErrorGuide({ guide: resolveEpxErrorRecovery(extractErrorCode(cause), detail), detail });
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  return (
    <div
      data-testid="epx-inline-app-config"
      className={`space-y-3 rounded-lg border bg-background ${compact ? 'p-3' : 'p-3.5'} text-xs`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 font-semibold text-foreground">
          <PlatformLogo platform={connectorId} size="sm" />
          <span>Ứng dụng OAuth của không gian làm việc</span>
        </span>
        {loading ? (
          <span className="text-[11px] text-muted-foreground">Đang kiểm tra cấu hình…</span>
        ) : config?.configured ? (
          <StatusChip label="Đang tái sử dụng ứng dụng đã cấu hình" tone="success" />
        ) : (
          <StatusChip label="Thiết lập ngay tại đây" tone="info" />
        )}
      </div>

      {notice && (
        <p aria-live="polite" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 font-medium text-emerald-900">
          {notice}
        </p>
      )}
      {errorGuide && <EpxErrorRecoveryCard guide={errorGuide.guide} rawDetail={errorGuide.detail} />}

      {!loading && config?.configured && !editing ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200/80 bg-emerald-50/50 px-3 py-2.5">
          <div className="min-w-0 space-y-0.5">
            <p className="flex items-center gap-1.5 font-medium text-emerald-950">
              <CheckCircle2 className="size-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>Đang tái sử dụng ứng dụng đã cấu hình cho không gian làm việc</span>
            </p>
            <p className="break-all text-[11px] text-emerald-900/80">
              Client ID: <span className="font-mono">{config.clientIdPreview ?? 'Đã lưu bảo mật'}</span> · Client Secret được giữ nguyên (không cần nhập lại).
            </p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
            <Pencil className="mr-1 size-3.5" aria-hidden="true" />
            Cập nhật thông tin ứng dụng
          </Button>
        </div>
      ) : !loading && config ? (
        <div className="space-y-3">
          {primaryCallbackUrl ? (
            <div className="space-y-1.5 rounded-md border bg-muted/20 p-2.5">
              <Label htmlFor={`${uid}-cb`} className="text-xs font-semibold">
                1. Sao chép URL gọi lại cố định vào cổng nhà phát triển (chỉ đọc)
              </Label>
              <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                <Input id={`${uid}-cb`} value={primaryCallbackUrl} readOnly className="min-w-0 flex-1 font-mono text-xs" />
                <Button type="button" variant="outline" size="sm" onClick={() => void copyCallback(primaryCallbackUrl)}>
                  {copiedUrl === primaryCallbackUrl ? <Check className="mr-1 size-3.5 text-emerald-600" /> : <Copy className="mr-1 size-3.5" />}
                  Sao chép URL gọi lại
                </Button>
              </div>
            </div>
          ) : (
            <EpxErrorRecoveryCard guide={resolveEpxErrorRecovery('PUBLIC_BASE_URL')} />
          )}

          <form className="space-y-2.5" onSubmit={(event) => void handleSave(event)} autoComplete="off">
            <fieldset className="grid gap-2.5 sm:grid-cols-2" disabled={busy}>
              <div className="space-y-1">
                <Label htmlFor={`${uid}-cid`}>2. Client ID / App ID *</Label>
                <Input
                  id={`${uid}-cid`}
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder={config.clientIdPreview ?? 'Nhập Client ID từ cổng nhà cung cấp'}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${uid}-sec`}>Client Secret (chỉ ghi một lần)</Label>
                <Input
                  id={`${uid}-sec`}
                  type="password"
                  autoComplete="new-password"
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                  placeholder={config.hasClientSecret ? 'Để trống để giữ bí mật đã lưu' : 'Nhập Client Secret'}
                />
              </div>
              {family === 'google-ads' && (
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor={`${uid}-dev`}>Google Ads Developer Token (tùy chọn lưu sẵn)</Label>
                  <Input
                    id={`${uid}-dev`}
                    type="password"
                    autoComplete="new-password"
                    value={developerToken}
                    onChange={(e) => setDeveloperToken(e.target.value)}
                    placeholder={config.hasDeveloperToken ? 'Để trống để giữ token đã lưu' : 'Nhập Developer Token từ Google Ads API Center'}
                  />
                </div>
              )}
            </fieldset>
            <p className="text-[11px] text-muted-foreground">
              Mã hóa AES-256-GCM theo không gian làm việc, không hiển thị lại sau khi lưu và không chia sẻ giữa các workspace.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={busy || !clientId.trim()}>
                <KeyRound className="mr-1.5 size-3.5" aria-hidden="true" />
                {busy ? 'Đang lưu cấu hình…' : config.configured ? 'Lưu cập nhật ứng dụng' : 'Lưu ứng dụng & Mở khóa đăng nhập'}
              </Button>
              {config.configured && (
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
                  Hủy chỉnh sửa
                </Button>
              )}
              {config.hasClientSecret && !confirmRemove && (
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirmRemove(true)}>
                  Xóa cấu hình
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

      {alternativeMethods.length > 0 && onSwitchMethod && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-2.5">
          <span className="text-[11px] text-muted-foreground">Không muốn tạo ứng dụng OAuth? Chuyển nhanh:</span>
          {alternativeMethods.map((alt) => (
            <Button key={alt.connectorId} type="button" size="sm" variant="outline" onClick={() => onSwitchMethod(alt.connectorId)}>
              {alt.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
