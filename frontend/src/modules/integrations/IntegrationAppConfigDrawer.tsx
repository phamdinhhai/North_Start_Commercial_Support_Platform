import { useEffect, useId, useState, type FormEvent } from 'react';
import { Copy } from 'lucide-react';
import { ErrorNotice } from '@/app/shared';
import { PlatformLogo } from '@/components/PlatformLogo';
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
  { family: 'meta', connectorId: 'meta-ads-oauth', label: 'Meta (Ads / Lead Ads / MCP)' },
  { family: 'google-ads', connectorId: 'google-ads-oauth', label: 'Google Ads (OAuth / Developer Token)' },
  { family: 'tiktok', connectorId: 'tiktok-ads-oauth', label: 'TikTok Ads (OAuth)' },
  { family: 'zalo-oa', connectorId: 'zalo-oa-oauth', label: 'Zalo OA (OAuth PKCE)' },
];

interface AppConfig {
  readonly configured: boolean;
  readonly clientIdPreview: string | null;
  readonly hasClientSecret: boolean;
  readonly hasDeveloperToken: boolean;
  readonly redirectBaseUrl: string | null;
  readonly callbackUrls: Readonly<Record<string, string>>;
}

export function IntegrationAppConfigDrawer({ connectorId, onSaved }: {
  readonly connectorId?: string;
  readonly onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pickedFamily, setPickedFamily] = useState(FAMILY_PICKER_OPTIONS[0].family);
  const fixedFamily = connectorId ? families[connectorId] : undefined;
  if (connectorId && !fixedFamily) return null;
  const activeOption = FAMILY_PICKER_OPTIONS.find((item) => item.family === pickedFamily) ?? FAMILY_PICKER_OPTIONS[0];
  const activeFamily = fixedFamily ?? activeOption.family;
  const activeConnectorId = connectorId ?? activeOption.connectorId;
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button type="button" size="sm" variant="outline" data-testid="integration-app-config-trigger" />}>
        Cấu hình ứng dụng OAuth
      </SheetTrigger>
      <SheetContent className="overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <PlatformLogo platform={activeConnectorId} size="sm" /> Cấu hình ứng dụng OAuth
          </SheetTitle>
          <SheetDescription>Cấu hình áp dụng cho không gian làm việc hiện tại (không cần chỉnh .env).</SheetDescription>
        </SheetHeader>
        {!connectorId && (
          <div className="px-4 pt-2">
            <Label htmlFor="app-config-family-picker" className="text-xs">Chọn nền tảng cấu hình</Label>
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
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [token, setToken] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const generation = northStart.generation;
    void northStart.request<AppConfig>(endpoint, { signal: controller.signal, redirectOnForbidden: false })
      .then((result) => {
        if (controller.signal.aborted || generation !== northStart.generation) return;
        setConfig(result);
        setBaseUrl(result.redirectBaseUrl ?? '');
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Không tải được cấu hình ứng dụng OAuth.');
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
      ...(baseUrl.trim() ? { redirectBaseUrl: baseUrl.trim() } : {}),
    });
    setSecret('');
    setToken('');
    setBusy(true);
    setError('');
    setNotice('');
    const generation = northStart.generation;
    try {
      const result = await northStart.request<AppConfig>(endpoint, {
        method: 'PUT', body, redirectOnForbidden: false,
      });
      if (generation !== northStart.generation) return;
      setConfig(result);
      setClientId('');
      setBaseUrl(result.redirectBaseUrl ?? '');
      setNotice('Đã lưu cấu hình OAuth.');
      onSaved();
    } catch {
      if (generation === northStart.generation) setError('Không lưu được cấu hình. Kiểm tra thông tin ứng dụng và URL chuyển hướng.');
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
      setBaseUrl(result.redirectBaseUrl ?? '');
      setConfirmRemove(false);
      setNotice('Đã xóa cấu hình OAuth của không gian làm việc.');
      onSaved();
    } catch {
      if (generation === northStart.generation) setError('Không thể cập nhật trạng thái sau yêu cầu xóa cấu hình.');
    } finally {
      setBusy(false);
    }
  }

  const callbackUrl = config?.callbackUrls[connectorId];
  async function copyCallback() {
    if (!callbackUrl) return;
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setNotice('Đã sao chép URL callback.');
    } catch {
      setNotice('Hãy chọn và sao chép URL callback trong ô bên dưới.');
    }
  }

  return (
    <div className="space-y-4 px-4 pb-4 text-sm">
      {error && <ErrorNotice message={error} />}
      {notice && <p role="status">{notice}</p>}
      {callbackUrl && (
        <div className="space-y-1">
          <Label htmlFor={prefix + '-callback'}>URL callback</Label>
          <div className="flex gap-2">
            <Input id={prefix + '-callback'} value={callbackUrl} readOnly />
            <Button type="button" variant="outline" onClick={() => void copyCallback()} aria-label="Sao chép URL callback"><Copy className="size-4" /></Button>
          </div>
        </div>
      )}
      {config && (
        <form className="space-y-3" onSubmit={(event) => void save(event)} autoComplete="off">
          <fieldset className="space-y-3" disabled={busy}>
            <div className="space-y-1">
              <Label htmlFor={prefix + '-client'}>Client ID</Label>
              <Input id={prefix + '-client'} value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder={config.clientIdPreview ?? undefined} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor={prefix + '-secret'}>Client Secret</Label>
              <Input id={prefix + '-secret'} type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={config.hasClientSecret ? 'Để trống để giữ bí mật đã lưu' : undefined} />
            </div>
            {family === 'google-ads' && (
              <div className="space-y-1">
                <Label htmlFor={prefix + '-token'}>Developer Token</Label>
                <Input id={prefix + '-token'} type="password" autoComplete="new-password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={config.hasDeveloperToken ? 'Để trống để giữ token đã lưu' : undefined} />
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor={prefix + '-base'}>URL gốc chuyển hướng</Label>
              <Input id={prefix + '-base'} type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !clientId.trim()}>Lưu cấu hình</Button>
            {config.hasClientSecret && !confirmRemove && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmRemove(true)}>Xóa cấu hình</Button>
            )}
            {confirmRemove && (
              <>
                <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove()}>Xác nhận xóa cấu hình</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirmRemove(false)}>Hủy</Button>
              </>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
