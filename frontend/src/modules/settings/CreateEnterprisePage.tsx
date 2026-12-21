import { useState } from 'react';
import { ArrowRight, Building2, CheckCircle2, Compass, KeyRound, LogOut } from 'lucide-react';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { northStart, useSession } from '@/providers/north-start';

const ERROR_MESSAGES: Readonly<Record<string, string>> = {
  EMAIL_NOT_VERIFIED: 'Email đăng nhập chưa được xác minh trên hệ thống định danh.',
  MEMBERSHIP_EXISTS: 'Tài khoản này đã thuộc một không gian doanh nghiệp.',
  INPUT_INVALID: 'Thông tin doanh nghiệp chưa hợp lệ. Vui lòng kiểm tra lại.',
};

function formatError(cause: unknown): string {
  const code = cause instanceof HttpError ? ((cause.body as { code?: string } | undefined)?.code ?? '') : '';
  return ERROR_MESSAGES[code] ?? (cause instanceof Error ? cause.message : 'Không thể khởi tạo doanh nghiệp lúc này.');
}

/**
 * Dedicated New Enterprise Onboarding Page (Wave I / Section 2 & 14).
 * Strictly separated from Employee Invitation Acceptance (`InviteAcceptPage`).
 * Follows Impeccable v4.13.16 Operate mode: crisp visual hierarchy, plain Vietnamese, zero clutter.
 */
export function CreateEnterprisePage() {
  const { session, refresh } = useSession();
  const [enterpriseName, setEnterpriseName] = useState('');
  const [timezone, setTimezone] = useState('Asia/Ho_Chi_Minh');
  const [defaultCurrency, setDefaultCurrency] = useState('VND');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const email = session.preMembershipIdentity?.email;
  const emailVerified = Boolean(session.preMembershipIdentity?.emailVerified);

  async function handleCreateEnterprise(event: React.FormEvent) {
    event.preventDefault();
    if (enterpriseName.trim().length < 2 || pending) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      const created = await northStart.request<{ workspaceId: string; workspaceName: string }>('/v1/auth/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          workspaceName: enterpriseName.trim(),
          timezone,
          defaultCurrency,
        }),
        redirectOnForbidden: false,
      });
      setNotice(`Đã khởi tạo doanh nghiệp "${created.workspaceName}". Đang mở không gian làm việc…`);
      await refresh();
      window.location.hash = '#/';
    } catch (cause) {
      setError(formatError(cause));
    } finally {
      setPending(false);
    }
  }

  async function switchAccount() {
    setPending(true);
    setError('');
    try {
      const { authorizationUrl } = await northStart.request<{ authorizationUrl: string }>('/v1/auth/invitation-login', {
        method: 'POST',
        body: JSON.stringify({ switchAccount: true }),
        redirectOnForbidden: false,
      });
      window.location.assign(authorizationUrl);
    } catch (cause) {
      setError(formatError(cause));
      setPending(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#F4F6FA] p-4 sm:p-6" data-testid="create-enterprise-page">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="bg-[#0F1C36] px-6 py-5 text-white">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="grid size-8 place-items-center rounded-lg bg-[#2457D6] text-white">
                <Compass className="size-4" aria-hidden="true" />
              </span>
              <div>
                <p className="text-xs font-semibold tracking-wide text-blue-200">North Start</p>
                <h1 className="text-base font-semibold leading-snug">Khởi tạo không gian doanh nghiệp mới</h1>
              </div>
            </div>
            {emailVerified && <StatusChip label="Email đã xác minh" tone="success" />}
          </div>
          {email && (
            <p className="mt-3 text-xs text-slate-300">
              Tài khoản đang đăng nhập: <strong className="font-medium text-white">{email}</strong>
            </p>
          )}
        </div>

        <form onSubmit={(e) => void handleCreateEnterprise(e)} className="space-y-5 p-6" data-testid="create-enterprise-form">
          {error && <ErrorNotice message={error} />}
          {notice && (
            <p role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-950">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </p>
          )}

          <div className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="enterprise-name-input">Tên doanh nghiệp *</Label>
              <Input
                id="enterprise-name-input"
                required
                minLength={2}
                maxLength={120}
                placeholder="VD: Công ty TNHH Thương mại Minh Phát"
                value={enterpriseName}
                onChange={(e) => setEnterpriseName(e.target.value)}
                data-testid="enterprise-name-input"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="enterprise-tz-select">Múi giờ vận hành</Label>
                <select
                  id="enterprise-tz-select"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
                  data-testid="enterprise-tz-select"
                >
                  <option value="Asia/Ho_Chi_Minh">Việt Nam (UTC+7)</option>
                  <option value="Asia/Bangkok">Bangkok (UTC+7)</option>
                  <option value="Asia/Singapore">Singapore (UTC+8)</option>
                  <option value="UTC">UTC</option>
                </select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="enterprise-currency-select">Tiền tệ hạch toán mặc định</Label>
                <select
                  id="enterprise-currency-select"
                  value={defaultCurrency}
                  onChange={(e) => setDefaultCurrency(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
                  data-testid="enterprise-currency-select"
                >
                  <option value="VND">VND (₫)</option>
                  <option value="USD">USD ($)</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-3.5 py-2.5 text-xs text-muted-foreground">
            <Building2 className="mt-0.5 size-4 shrink-0 text-[#2457D6]" aria-hidden="true" />
            <p>
              Bạn sẽ trở thành <strong className="font-medium text-foreground">Quản trị viên đầu tiên</strong> để thiết lập phòng ban, mời nhân sự và phân quyền vận hành theo vai trò.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <Button
              type="submit"
              disabled={pending || enterpriseName.trim().length < 2}
              className="bg-[#2457D6] text-white hover:bg-[#1E48B5]"
              data-testid="create-enterprise-submit-btn"
            >
              <span>{pending ? 'Đang khởi tạo doanh nghiệp…' : 'Tạo doanh nghiệp & Bắt đầu'}</span>
              <ArrowRight className="ml-1.5 size-4" aria-hidden="true" />
            </Button>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => { window.location.hash = '#/invite/accept'; }}
                data-testid="switch-to-invite-link"
              >
                <KeyRound className="mr-1.5 size-3.5" aria-hidden="true" />
                Tôi có mã lời mời
              </Button>
              <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => void switchAccount()}>
                <LogOut className="mr-1 size-3.5" aria-hidden="true" />
                Đổi tài khoản
              </Button>
            </div>
          </div>
        </form>
      </div>
    </main>
  );
}
