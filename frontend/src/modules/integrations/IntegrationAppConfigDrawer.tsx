import { useEffect, useId, useState, type FormEvent } from 'react';
import { Check, Copy, ExternalLink, Info, ShieldAlert } from 'lucide-react';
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
  { family: 'meta', connectorId: 'meta-ads-oauth', label: 'Meta (Quảng cáo & Lead Forms)' },
  { family: 'google-ads', connectorId: 'google-ads-oauth', label: 'Google Ads (Tài khoản quảng cáo)' },
  { family: 'tiktok', connectorId: 'tiktok-ads-oauth', label: 'TikTok Ads (Tài khoản quảng cáo)' },
  { family: 'zalo-oa', connectorId: 'zalo-oa-oauth', label: 'Zalo Official Account' },
];

interface FamilyGuide {
  readonly accountType: string;
  readonly permissions: string;
  readonly tokenOrMcpAlternative: string;
  readonly revocation: string;
  readonly docsUrl: string;
  readonly docsLabel: string;
}

const FAMILY_GUIDES: Readonly<Record<string, FamilyGuide>> = {
  meta: {
    accountType: 'Meta Business Manager có quyền quản trị Tài khoản quảng cáo hoặc Trang Facebook.',
    permissions: 'Chỉ đọc: ads_read, business_management (Quảng cáo) hoặc leads_retrieval, pages_read_engagement (Lead Forms).',
    tokenOrMcpAlternative: 'Có thể dùng System User Token trực tiếp mà không cần tạo ứng dụng OAuth.',
    revocation: 'Xóa cấu hình tại đây để ngừng cấp quyền mới và thu hồi ứng dụng trong Meta Business Settings.',
    docsUrl: 'https://developers.facebook.com/apps/',
    docsLabel: 'Meta for Developers',
  },
  'google-ads': {
    accountType: 'Tài khoản Google Cloud + Google Ads (hoặc MCC) có Developer Token mức Basic/Standard.',
    permissions: 'Chỉ đọc báo cáo chiến dịch (North Start khóa cứng ranh giới chỉ đọc trên ứng dụng).',
    tokenOrMcpAlternative: 'Google Ads MCP là Sidecar tự triển khai (Self-hosted) nếu không muốn dùng OAuth trực tiếp.',
    revocation: 'Xóa cấu hình tại đây và thu hồi quyền ứng dụng trong Google Account Security / API Center.',
    docsUrl: 'https://developers.google.com/google-ads/api/docs/oauth/overview',
    docsLabel: 'Google Ads API Docs',
  },
  tiktok: {
    accountType: 'Tài khoản TikTok for Business có quyền đọc chiến dịch của Advertiser mục tiêu.',
    permissions: 'Chỉ đọc chiến dịch, nhóm quảng cáo và báo cáo hiệu suất được cấu hình trên TikTok Portal.',
    tokenOrMcpAlternative: 'TikTok Ads MCP hỗ trợ kết nối tự động không cần tạo ứng dụng (chọn trong trình hướng dẫn kết nối).',
    revocation: 'Xóa cấu hình tại đây và thu hồi ứng dụng tại TikTok for Business Portal.',
    docsUrl: 'https://business-api.tiktok.com/portal/apps',
    docsLabel: 'TikTok Business Portal',
  },
  'zalo-oa': {
    accountType: 'Zalo Official Account đã xác thực doanh nghiệp và kích hoạt gói hỗ trợ đồng bộ hội thoại.',
    permissions: 'Chỉ đọc hồ sơ OA và hội thoại theo quyền phê duyệt trên Zalo Developers.',
    tokenOrMcpAlternative: 'Có thể nhập OA Access Token trực tiếp trong trình hướng dẫn khi chưa bật luồng OAuth.',
    revocation: 'Xóa cấu hình tại đây và thu hồi quyền ứng dụng trong Zalo Developers Console.',
    docsUrl: 'https://developers.zalo.me/apps',
    docsLabel: 'Zalo Developers',
  },
};

const CALLBACK_LABELS: Readonly<Record<string, string>> = {
  'meta-ads-oauth': 'Meta Ads (Kết nối tài khoản)',
  'meta-lead-ads-oauth': 'Meta Lead Forms (Kết nối tài khoản)',
  'meta-ads-mcp': 'Meta Ads (Dịch vụ MCP)',
  'google-ads-oauth': 'Google Ads (Kết nối tài khoản)',
  'tiktok-ads-oauth': 'TikTok Ads (Kết nối tài khoản)',
  'tiktok-ads-mcp': 'TikTok Ads (Dịch vụ MCP)',
  'zalo-oa-oauth': 'Zalo OA (Kết nối tài khoản)',
};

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
          <SheetDescription>
            Đăng ký ứng dụng do doanh nghiệp quản lý cho không gian làm việc hiện tại. URL gọi lại được khóa theo địa chỉ triển khai hệ thống.
          </SheetDescription>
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
  const guide = FAMILY_GUIDES[family];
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
        if (!controller.signal.aborted) setError('Không tải được cấu hình ứng dụng OAuth.');
      });
    return () => controller.abort();
  }, [endpoint]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !clientId.trim()) return;
    // Hardened callback governance: never send user-edited redirectBaseUrl from ordinary UI.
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
      const result = await northStart.request<AppConfig>(endpoint, {
        method: 'PUT', body, redirectOnForbidden: false,
      });
      if (generation !== northStart.generation) return;
      setConfig(result);
      setClientId('');
      setNotice('Đã lưu cấu hình ứng dụng OAuth (mã hóa AES-256-GCM).');
      onSaved();
    } catch {
      if (generation === northStart.generation) setError('Không lưu được cấu hình. Kiểm tra Client ID, bí mật ứng dụng và trạng thái địa chỉ triển khai hệ thống.');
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
      setNotice('Đã xóa cấu hình ứng dụng OAuth của không gian làm việc.');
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
      <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-950">
        <p className="flex items-center gap-1.5 font-semibold">
          <Info className="size-3.5 shrink-0" aria-hidden="true" />
          Ứng dụng do doanh nghiệp quản lý vs Kết nối không cần tạo App
        </p>
        <ul className="mt-1.5 list-disc space-y-1 pl-4 leading-5">
          <li><strong>Ứng dụng do doanh nghiệp quản lý (Customer-managed App):</strong> Dán URL gọi lại cố định bên dưới vào cổng nhà phát triển, sau đó nhập Client ID và Client Secret tại đây để kích hoạt đăng nhập một chạm.</li>
          <li><strong>Kết nối bằng mã truy cập / MCP không cần tạo App:</strong> {guide?.tokenOrMcpAlternative ?? 'Bạn vẫn có thể kết nối trực tiếp bằng mã truy cập trong trình hướng dẫn mà không cần đăng ký ứng dụng.'}</li>
        </ul>
      </div>

      {error && <ErrorNotice message={error} />}
      {notice && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">{notice}</p>}

      {config && (
        <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
          <span className="text-muted-foreground">Trạng thái cấu hình</span>
          <StatusChip
            label={config.configured ? 'Đã sẵn sàng' : config.hasClientSecret ? 'Thiếu địa chỉ triển khai' : 'Chưa cấu hình'}
            tone={config.configured ? 'success' : config.hasClientSecret ? 'warning' : 'neutral'}
          />
        </div>
      )}

      {primaryCallbackUrl ? (
        <div className="space-y-2 rounded-lg border bg-muted/15 p-3">
          <div className="space-y-1">
            <Label htmlFor={prefix + '-callback'} className="text-xs font-semibold">
              URL gọi lại cố định (chỉ đọc · do hệ thống quản lý)
            </Label>
            <div className="flex gap-2">
              <Input id={prefix + '-callback'} value={primaryCallbackUrl} readOnly className="font-mono text-xs" />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copyCallback(primaryCallbackUrl)}
                aria-label="Sao chép URL gọi lại"
              >
                {copiedUrl === primaryCallbackUrl ? <Check className="mr-1 size-3.5 text-emerald-600" /> : <Copy className="mr-1 size-3.5" />}
                Sao chép URL gọi lại
              </Button>
            </div>
            {config?.redirectBaseUrl && (
              <p className="text-[11px] text-muted-foreground">
                Nguồn triển khai được tin cậy: <span className="font-mono">{config.redirectBaseUrl}</span>
              </p>
            )}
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
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950" data-testid="callback-origin-not-configured">
          <p className="flex items-center gap-1.5 font-semibold">
            <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
            Hệ thống chưa cấu hình địa chỉ triển khai công khai
          </p>
          <p className="mt-1 leading-5">
            Vì lý do bảo mật, URL gọi lại không thể nhập tay từ giao diện. Quản trị hạ tầng cần cấu hình biến <code className="font-mono">PUBLIC_BASE_URL</code> cho môi trường triển khai trước khi kích hoạt luồng đăng nhập OAuth.
          </p>
        </div>
      ) : null}

      {config && (
        <form className="space-y-3" onSubmit={(event) => void save(event)} autoComplete="off">
          <fieldset className="space-y-3" disabled={busy}>
            <div className="space-y-1">
              <Label htmlFor={prefix + '-client'}>Client ID / App ID</Label>
              <Input id={prefix + '-client'} value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder={config.clientIdPreview ?? 'Nhập Client ID từ cổng nhà cung cấp'} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor={prefix + '-secret'}>Client Secret / App Secret (chỉ ghi một lần)</Label>
              <Input id={prefix + '-secret'} type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={config.hasClientSecret ? 'Để trống để giữ bí mật đã lưu' : 'Nhập Client Secret'} />
            </div>
            {family === 'google-ads' && (
              <div className="space-y-1">
                <Label htmlFor={prefix + '-token'}>Google Ads Developer Token (tùy chọn lưu sẵn)</Label>
                <Input id={prefix + '-token'} type="password" autoComplete="new-password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={config.hasDeveloperToken ? 'Để trống để giữ token đã lưu' : 'Nhập Developer Token từ Google Ads API Center'} />
              </div>
            )}
          </fieldset>
          <p className="text-[11px] text-muted-foreground">
            Bí mật được mã hóa AES-256-GCM theo không gian làm việc, không bao giờ hiển thị lại sau khi lưu và không chia sẻ giữa các workspace.
          </p>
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

      {guide && (
        <DisclosureSection title="Hướng dẫn chuẩn bị & Thu hồi quyền" summary={guide.docsLabel}>
          <dl className="space-y-2 text-xs text-muted-foreground">
            <div><dt className="font-semibold text-foreground">Loại tài khoản cần có</dt><dd>{guide.accountType}</dd></div>
            <div><dt className="font-semibold text-foreground">Quyền đọc tối thiểu</dt><dd>{guide.permissions}</dd></div>
            <div><dt className="font-semibold text-foreground">Thu hồi quyền</dt><dd>{guide.revocation}</dd></div>
          </dl>
          <a
            href={guide.docsUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Mở tài liệu chính thức ({guide.docsLabel}) <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        </DisclosureSection>
      )}
    </div>
  );
}
