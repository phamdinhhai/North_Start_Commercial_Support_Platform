import { useEffect, useId, useState, type FormEvent } from 'react';
import { Check, Copy, ExternalLink, Settings2, ShieldAlert } from 'lucide-react';
import { ErrorNotice } from '@/app/shared';
import { PlatformLogo } from '@/components/PlatformLogo';
import { DisclosureSection, StatusChip } from '@/design-system/components';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { northStart } from '@/providers/north-start';

const families: Readonly<Record<string, string>> = {
  'meta-ads-oauth': 'meta',
  'meta-lead-ads-oauth': 'meta',
  'meta-ads-mcp': 'meta',
  'google-ads-oauth': 'google-ads',
  'google-ads-mcp': 'google-ads',
  'tiktok-ads-oauth': 'tiktok',
  'tiktok-ads-mcp': 'tiktok',
  'zalo-oa-oauth': 'zalo-oa',
};

const FAMILY_PICKER_OPTIONS: readonly { readonly family: string; readonly connectorId: string; readonly label: string }[] = [
  { family: 'meta', connectorId: 'meta-ads-oauth', label: 'Meta Ads & Lead Forms' },
  { family: 'google-ads', connectorId: 'google-ads-oauth', label: 'Google Ads' },
  { family: 'tiktok', connectorId: 'tiktok-ads-oauth', label: 'TikTok Ads' },
  { family: 'zalo-oa', connectorId: 'zalo-oa-oauth', label: 'Zalo Official Account' },
];

const FAMILY_DOCS: Readonly<Record<string, { readonly url: string; readonly label: string }>> = {
  meta: { url: 'https://developers.facebook.com/apps/', label: 'Meta for Developers' },
  'google-ads': { url: 'https://developers.google.com/google-ads/api/docs/oauth/overview', label: 'Google Ads API Docs' },
  tiktok: { url: 'https://business-api.tiktok.com/portal/apps', label: 'TikTok Business Portal' },
  'zalo-oa': { url: 'https://developers.zalo.me/apps', label: 'Zalo Developers' },
};

const CALLBACK_LABELS: Readonly<Record<string, string>> = {
  'meta-ads-oauth': 'Meta Ads',
  'meta-lead-ads-oauth': 'Meta Lead Forms',
  'meta-ads-mcp': 'Meta Ads (MCP)',
  'google-ads-oauth': 'Google Ads',
  'tiktok-ads-oauth': 'TikTok Ads',
  'tiktok-ads-mcp': 'TikTok Ads (MCP)',
  'zalo-oa-oauth': 'Zalo OA',
};

interface AppConfig {
  readonly configured: boolean;
  readonly clientIdPreview: string | null;
  readonly hasClientSecret: boolean;
  readonly hasDeveloperToken: boolean;
  readonly redirectBaseUrl: string | null;
  readonly callbackUrls: Readonly<Record<string, string>>;
}

export function IntegrationAppConfigDrawer({
  connectorId,
  onSaved,
  triggerVariant = 'quiet',
  triggerLabel = 'Quản lý ứng dụng OAuth (Quản trị)',
}: {
  readonly connectorId?: string;
  readonly onSaved: () => void;
  readonly triggerVariant?: 'quiet' | 'outline';
  readonly triggerLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pickedFamily, setPickedFamily] = useState(FAMILY_PICKER_OPTIONS[0].family);
  const fixedFamily = connectorId ? families[connectorId] : undefined;
  if (connectorId && !fixedFamily) return null;
  const activeOption = FAMILY_PICKER_OPTIONS.find((item) => item.family === pickedFamily) ?? FAMILY_PICKER_OPTIONS[0];
  const activeFamily = fixedFamily ?? activeOption.family;
  const activeConnectorId = connectorId ?? activeOption.connectorId;

  const triggerElement = triggerVariant === 'outline' ? (
    <Button type="button" size="sm" variant="outline" data-testid="integration-app-config-trigger" />
  ) : (
    <button
      type="button"
      data-testid="integration-app-config-trigger"
      className="inline-flex items-center gap-1.5 text-xs font-normal text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
    />
  );

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={triggerElement}>
        {triggerVariant === 'quiet' && <Settings2 className="size-3.5" aria-hidden="true" />}
        {triggerLabel}
      </SheetTrigger>
      <SheetContent className="overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <PlatformLogo platform={activeConnectorId} size="sm" /> Quản lý ứng dụng OAuth
          </SheetTitle>
          <SheetDescription>
            Lưu thông tin ứng dụng của doanh nghiệp một lần để dùng cho tất cả kết nối đăng nhập trong không gian làm việc.
          </SheetDescription>
        </SheetHeader>
        {!connectorId && (
          <div className="px-4 pt-2">
            <Label htmlFor="app-config-family-picker" className="text-xs">Chọn nền tảng</Label>
            <select
              id="app-config-family-picker"
              value={activeFamily}
              onChange={(event) => setPickedFamily(event.target.value)}
              className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {FAMILY_PICKER_OPTIONS.map((opt) => (
                <option key={opt.family} value={opt.family}>{opt.label}</option>
              ))}
            </select>
          </div>
        )}
        {open && <AppConfigForm key={`${activeFamily}:${activeConnectorId}`} family={activeFamily} connectorId={activeConnectorId} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}

function AppConfigForm({ family, connectorId, onSaved }: {
  readonly family: string;
  readonly connectorId: string;
  readonly onSaved: () => void;
}) {
  const prefix = useId();
  const endpoint = '/v1/integrations/app-configs/' + encodeURIComponent(family);
  const docs = FAMILY_DOCS[family];
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [copiedUrl, setCopiedUrl] = useState('');
  const [error, setError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const generation = northStart.generation;
    void northStart.request<AppConfig>(endpoint, { signal: controller.signal, redirectOnForbidden: false })
      .then((result) => {
        if (controller.signal.aborted || generation !== northStart.generation) return;
        setConfig(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Không tải được cấu hình ứng dụng.');
      });
    return () => controller.abort();
  }, [endpoint]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !clientId.trim()) return;
    const body = JSON.stringify({
      clientId: clientId.trim(),
      ...(secret.trim() ? { clientSecret: secret.trim() } : {}),
      ...(token.trim() ? { developerToken: token.trim() } : {}),
    });
    setSecret('');
    setToken('');
    setBusy(true);
    setError('');
    setNotice('');
    const generation = northStart.generation;
    try {
      const result = await northStart.request<AppConfig>(endpoint, { method: 'PUT', body, redirectOnForbidden: false });
      if (generation !== northStart.generation) return;
      setConfig(result);
      setClientId('');
      setNotice('Đã lưu cấu hình ứng dụng an toàn trên máy chủ.');
      onSaved();
    } catch {
      if (generation === northStart.generation) setError('Không lưu được cấu hình. Vui lòng kiểm tra lại Client ID và bí mật ứng dụng.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError('');
    setNotice('');
    const generation = northStart.generation;
    try {
      await northStart.request(endpoint, { method: 'DELETE', redirectOnForbidden: false });
      const result = await northStart.request<AppConfig>(endpoint, { redirectOnForbidden: false });
      if (generation !== northStart.generation) return;
      setConfig(result);
      setClientId('');
      setSecret('');
      setToken('');
      setConfirmRemove(false);
      setNotice('Đã xóa cấu hình ứng dụng của không gian làm việc.');
      onSaved();
    } catch {
      if (generation === northStart.generation) setError('Không thể cập nhật trạng thái sau yêu cầu xóa cấu hình.');
    } finally {
      setBusy(false);
    }
  }

  const callbackEntries = config ? Object.entries(config.callbackUrls) : [];
  const primaryCallbackUrl = config?.callbackUrls[connectorId] ?? callbackEntries[0]?.[1];
  const extraCallbacks = callbackEntries.filter(([, url]) => url !== primaryCallbackUrl);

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

  return (
    <div className="space-y-4 px-4 pb-6 text-sm">
      {error && <ErrorNotice message={error} />}
      {notice && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">{notice}</p>}

      {config && (
        <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
          <span className="text-muted-foreground">Trạng thái</span>
          <StatusChip
            label={config.configured ? 'Đã sẵn sàng' : config.hasClientSecret ? 'Chờ địa chỉ gọi lại' : 'Chưa cấu hình'}
            tone={config.configured ? 'success' : config.hasClientSecret ? 'warning' : 'neutral'}
          />
        </div>
      )}

      {primaryCallbackUrl ? (
        <div className="space-y-2 rounded-lg border bg-muted/15 p-3">
          <Label htmlFor={prefix + '-callback'} className="text-xs font-semibold">
            URL gọi lại cố định (chỉ đọc)
          </Label>
          <div className="flex gap-2">
            <Input id={prefix + '-callback'} value={primaryCallbackUrl} readOnly className="font-mono text-xs" />
            <Button type="button" variant="outline" size="sm" onClick={() => void copyCallback(primaryCallbackUrl)} aria-label="Sao chép URL gọi lại">
              {copiedUrl === primaryCallbackUrl ? <Check className="mr-1 size-3.5 text-emerald-600" /> : <Copy className="mr-1 size-3.5" />}
              Sao chép
            </Button>
          </div>
          {extraCallbacks.length > 0 && (
            <DisclosureSection title="URL gọi lại khác trong cùng nền tảng" summary={`${extraCallbacks.length} đường dẫn`}>
              <div className="space-y-2">
                {extraCallbacks.map(([id, url]) => (
                  <div key={id} className="space-y-1">
                    <p className="text-[11px] font-medium text-muted-foreground">{CALLBACK_LABELS[id] ?? id}</p>
                    <div className="flex gap-2">
                      <Input value={url} readOnly className="h-8 font-mono text-[11px]" />
                      <Button type="button" variant="outline" size="sm" onClick={() => void copyCallback(url)} aria-label={`Sao chép URL gọi lại ${CALLBACK_LABELS[id] ?? id}`}>
                        <Copy className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </DisclosureSection>
          )}
        </div>
      ) : config ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700" data-testid="callback-origin-not-configured">
          <p className="flex items-center gap-1.5 font-semibold text-foreground">
            <ShieldAlert className="size-3.5 shrink-0 text-slate-500" aria-hidden="true" />
            Hệ thống chưa cấu hình địa chỉ gọi lại công khai
          </p>
          <p className="mt-1 leading-5">
            Vì lý do bảo mật, URL gọi lại do quản trị viên hệ thống quản lý. Bạn vẫn có thể lưu sẵn Client ID và Client Secret tại đây.
          </p>
        </div>
      ) : null}

      {config && (
        <form className="space-y-3" onSubmit={(event) => void save(event)} autoComplete="off">
          <fieldset className="space-y-3" disabled={busy}>
            <div className="space-y-1">
              <Label htmlFor={prefix + '-client'}>Client ID / App ID</Label>
              <Input id={prefix + '-client'} value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder={config.clientIdPreview ?? 'Nhập Client ID'} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor={prefix + '-secret'}>Client Secret / App Secret</Label>
              <Input id={prefix + '-secret'} type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={config.hasClientSecret ? 'Để trống để giữ bí mật đã lưu' : 'Nhập Client Secret'} />
            </div>
            {family === 'google-ads' && (
              <div className="space-y-1">
                <Label htmlFor={prefix + '-token'}>Google Ads Developer Token (tùy chọn)</Label>
                <Input id={prefix + '-token'} type="password" autoComplete="new-password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={config.hasDeveloperToken ? 'Để trống để giữ token đã lưu' : 'Nhập Developer Token'} />
              </div>
            )}
          </fieldset>
          <p className="text-[11px] text-muted-foreground">
            Thông tin bí mật được mã hóa an toàn theo từng không gian làm việc và không hiển thị lại sau khi lưu.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !clientId.trim()}>Lưu cấu hình</Button>
            {config.hasClientSecret && !confirmRemove && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmRemove(true)}>Xóa cấu hình</Button>
            )}
            {confirmRemove && (
              <>
                <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove()}>Xác nhận xóa</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirmRemove(false)}>Hủy</Button>
              </>
            )}
          </div>
        </form>
      )}

      {docs && (
        <a
          href={docs.url}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          Mở cổng nhà phát triển ({docs.label}) <ExternalLink className="size-3" aria-hidden="true" />
        </a>
      )}
    </div>
  );
}
