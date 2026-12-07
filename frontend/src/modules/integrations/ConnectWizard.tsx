import { useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, ExternalLink, Plug, RefreshCw, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import type { ProviderCatalogEntry } from './ProviderCatalog';

const destinationRouteByModule: Readonly<Record<string, string>> = {
  'Quảng cáo & Chiến dịch': '/ads',
  'Hộp thư đa kênh': '/inbox',
  'CRM · Khách tiềm năng': '/leads',
};

const syntheticConnectionDefaults: Readonly<Record<string, {
  readonly provider: string;
  readonly route: string;
  readonly accountLabel: string;
  readonly placeholder: string;
}>> = {
  meta: {
    provider: 'meta-ads',
    route: 'meta-ads-reporting',
    accountLabel: 'Mã tài khoản quảng cáo Meta (act_...)',
    placeholder: 'act_1000001',
  },
  'google-ads': {
    provider: 'google-ads',
    route: 'google-ads-reporting',
    accountLabel: 'Google Ads Customer ID (10 chữ số)',
    placeholder: '1234567890',
  },
  tiktok: {
    provider: 'tiktok-ads',
    route: 'tiktok-ads-reporting',
    accountLabel: 'TikTok Advertiser ID',
    placeholder: '7000000001',
  },
  pancake: {
    provider: 'pancake',
    route: 'pancake-synthetic',
    accountLabel: 'Mã Trang Pancake',
    placeholder: 'page-demo-1',
  },
  'zalo-personal': {
    provider: 'zalo-personal',
    route: 'zalo-personal-synthetic',
    accountLabel: 'Mã tài khoản Zalo thử nghiệm',
    placeholder: 'zalo-acct-1',
  },
};

type WizardStep = 'prerequisites' | 'configure' | 'sync' | 'done';

export interface ConnectWizardProps {
  readonly provider: ProviderCatalogEntry;
  readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly onClose: () => void;
  readonly onConnected: () => void;
}

export function ConnectWizard({ provider, environment, onClose, onConnected }: ConnectWizardProps) {
  const { session } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const syntheticProfile = syntheticConnectionDefaults[provider.id];
  const canCreateSyntheticConnection = environment === 'isolated-synthetic'
    && Boolean(session.sourceIntegration)
    && isAdmin
    && Boolean(syntheticProfile);

  const [step, setStep] = useState<WizardStep>('prerequisites');
  const [accountId, setAccountId] = useState(syntheticProfile?.placeholder ?? '');
  const [createdConnectionId, setCreatedConnectionId] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function createConnection() {
    if (!syntheticProfile || !accountId.trim()) {
      setError('Vui lòng nhập mã tài khoản hợp lệ.');
      return;
    }
    setPending(true);
    setError('');
    try {
      const created = await northStart.request<{ id: string }>('/v1/source-integrations/connections', {
        method: 'POST',
        body: JSON.stringify({
          provider: syntheticProfile.provider,
          route: syntheticProfile.route,
          pageId: accountId.trim(),
        }),
        redirectOnForbidden: false,
      });
      setCreatedConnectionId(created.id);
      onConnected();
      setStep('sync');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể tạo kết nối.');
    } finally {
      setPending(false);
    }
  }

  async function checkSyncStatus() {
    setPending(true);
    setError('');
    try {
      const report = await northStart.request<{ items: readonly unknown[] }>('/v1/source-integrations/sync-health', {
        redirectOnForbidden: false,
      });
      setSyncMessage(`Đã kiểm tra trạng thái đồng bộ (${report.items.length} luồng đang theo dõi trong workspace).`);
      setStep('done');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chưa thể kiểm tra trạng thái đồng bộ.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      aria-labelledby="connect-wizard-title"
      className="mt-4 rounded-xl border-2 border-primary/40 bg-card p-5 shadow-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div className="flex items-center gap-2">
          <Plug className="size-4 text-primary" aria-hidden="true" />
          <h3 id="connect-wizard-title" className="text-base font-semibold">
            Trình hướng dẫn kết nối · {provider.name}
          </h3>
          <Badge variant="outline">
            {step === 'prerequisites' && 'Bước 1/4 · Điều kiện'}
            {step === 'configure' && 'Bước 2/4 · Tài khoản & Nguồn'}
            {step === 'sync' && 'Bước 3/4 · Khởi tạo đồng bộ'}
            {step === 'done' && 'Bước 4/4 · Hoàn tất'}
          </Badge>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>Đóng</Button>
      </div>

      {error && <div className="mt-3"><ErrorNotice message={error} /></div>}

      {step === 'prerequisites' && (
        <div className="mt-4 space-y-3 text-sm">
          <p className="text-muted-foreground">{provider.requirementsSummary}</p>
          {provider.missingPrerequisites.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <p className="flex items-center gap-1.5 font-semibold">
                <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                Điều kiện cần cho kết nối live chưa hoàn tất
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {provider.missingPrerequisites.map(item => <li key={item}>{item}</li>)}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Hành động khuyến nghị:</span> {provider.nextAction}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            {provider.liveConnectable ? (
              <Button type="button" size="sm" onClick={() => setStep('configure')}>
                Tiếp tục cấp quyền live <ArrowRight className="ml-1 size-4" />
              </Button>
            ) : canCreateSyntheticConnection ? (
              <Button type="button" size="sm" onClick={() => setStep('configure')}>
                Tiếp tục thiết lập kết nối môi trường cách ly <ArrowRight className="ml-1 size-4" />
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">
                {!isAdmin
                  ? 'Cần quyền Quản trị viên (Admin) của không gian làm việc để thiết lập kết nối.'
                  : 'Cần quản trị hạ tầng cấu hình ứng dụng nhà cung cấp trước khi bắt đầu kết nối trực tiếp.'}
              </p>
            )}
          </div>
        </div>
      )}

      {step === 'configure' && syntheticProfile && (
        <div className="mt-4 space-y-4 text-sm">
          <p className="text-xs text-muted-foreground">
            Tạo kết nối thuộc không gian làm việc hiện tại cho nền tảng <strong>{provider.name}</strong>.
            Mọi quyền truy cập được giới hạn chỉ đọc trong phạm vi tài khoản đã chọn.
          </p>
          <div className="max-w-md space-y-1.5">
            <Label htmlFor="wizard-account-id">{syntheticProfile.accountLabel}</Label>
            <Input
              id="wizard-account-id"
              value={accountId}
              onChange={event => setAccountId(event.target.value)}
              placeholder={syntheticProfile.placeholder}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setStep('prerequisites')}>
              <ArrowLeft className="mr-1 size-4" /> Quay lại
            </Button>
            <Button type="button" size="sm" disabled={pending} onClick={() => void createConnection()}>
              {pending ? 'Đang tạo kết nối…' : 'Xác nhận & Tạo kết nối'} <ArrowRight className="ml-1 size-4" />
            </Button>
          </div>
        </div>
      )}

      {step === 'sync' && (
        <div className="mt-4 space-y-3 text-sm">
          <p className="flex items-center gap-2 font-medium text-emerald-700">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            Đã tạo kết nối thành công {createdConnectionId ? `(${createdConnectionId.slice(0, 8)}…)` : ''}.
          </p>
          <p className="text-xs text-muted-foreground">
            Kết nối chưa tự động coi là đã đồng bộ cho đến khi hệ thống kiểm tra và ghi nhận dữ liệu thực tế từ nguồn.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={pending} onClick={() => void checkSyncStatus()}>
              <RefreshCw className="mr-1 size-4" /> {pending ? 'Đang kiểm tra…' : 'Kiểm tra trạng thái đồng bộ'}
            </Button>
          </div>
        </div>
      )}

      {step === 'done' && (
        <div className="mt-4 space-y-3 text-sm">
          <p className="flex items-center gap-2 font-medium text-emerald-700">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            Kết nối đã sẵn sàng trong Trung tâm tích hợp.
          </p>
          {syncMessage && <p className="text-xs text-muted-foreground">{syncMessage}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            {provider.destinationModules.map(mod => {
              const route = destinationRouteByModule[mod];
              if (!route) return null;
              return (
                <Link
                  key={mod}
                  to={route}
                  className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
                >
                  Mở {mod} <ExternalLink className="size-3.5" aria-hidden="true" />
                </Link>
              );
            })}
            <Button type="button" variant="outline" size="sm" onClick={onClose}>Hoàn tất</Button>
          </div>
        </div>
      )}
    </section>
  );
}
