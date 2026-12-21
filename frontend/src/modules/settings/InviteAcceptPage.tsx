import { useEffect, useState } from 'react';
import { Building2, CheckCircle2, Compass, LogIn, LogOut, ShieldCheck } from 'lucide-react';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { formatRoleLabel } from '@/design-system/terminology';
import { northStart, useSession, workspaceDisplayLabel } from '@/providers/north-start';

const ERROR_MESSAGES: Readonly<Record<string, string>> = {
  INVITATION_EXPIRED: 'Lời mời đã hết hạn. Vui lòng liên hệ Quản trị viên hoặc Quản lý để nhận lời mời mới.',
  INVITATION_ALREADY_ACCEPTED: 'Mã lời mời này đã được sử dụng trước đó (mỗi mã chỉ dùng một lần).',
  INVITATION_REVOKED: 'Lời mời này đã bị thu hồi bởi quản trị không gian làm việc.',
  INVITATION_IDENTITY_MISMATCH: 'Email tài khoản đăng nhập hiện tại không khớp với email được mời. Hãy đổi sang đúng tài khoản công việc.',
  EMAIL_NOT_VERIFIED: 'Email trên hệ thống định danh (IdP) chưa được xác minh.',
  INVITATION_NOT_FOUND: 'Không tìm thấy mã lời mời hợp lệ. Vui lòng kiểm tra lại.',
  ISSUER_NOT_ACCEPTED: 'Hệ thống định danh (IdP) không thuộc nhà cung cấp được tin cậy.',
  MEMBERSHIP_EXISTS: 'Tài khoản này đã là thành viên của không gian làm việc.',
  INVITATION_LOGIN_EXPIRED: 'Phiên xác nhận đã hết hạn. Hãy mở lại liên kết lời mời để tiếp tục.',
  INPUT_INVALID: 'Mã lời mời không đúng định dạng. Vui lòng kiểm tra lại.',
};

function extractHashInviteToken(hash: string): string {
  if (!hash.startsWith('#/invite/accept?')) return '';
  const qIdx = hash.indexOf('?');
  if (qIdx === -1) return '';
  return (new URLSearchParams(hash.slice(qIdx + 1)).get('token') ?? '').trim();
}

function scrubInviteTokenFromUrl(): void {
  if (typeof window === 'undefined' || !window.location.hash.includes('?')) return;
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/invite/accept`);
}

function mapInvitationError(error: unknown): string {
  const code = error instanceof HttpError ? ((error.body as { code?: string } | undefined)?.code ?? '') : '';
  return ERROR_MESSAGES[code] ?? (error instanceof Error ? error.message : 'Không thể xác nhận lời mời lúc này.');
}

export function InviteAcceptPage() {
  const { session, refresh } = useSession();
  const [inviteToken, setInviteToken] = useState<string>(() =>
    typeof window !== 'undefined' ? extractHashInviteToken(window.location.hash) : '',
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [enterpriseName, setEnterpriseName] = useState('');
  const [timezone, setTimezone] = useState('Asia/Ho_Chi_Minh');
  const [defaultCurrency, setDefaultCurrency] = useState('VND');

  useEffect(() => {
    const syncAndScrub = () => {
      const fromUrl = extractHashInviteToken(window.location.hash);
      if (fromUrl) {
        setInviteToken(fromUrl);
        scrubInviteTokenFromUrl();
      }
    };
    syncAndScrub();
    window.addEventListener('hashchange', syncAndScrub);
    return () => window.removeEventListener('hashchange', syncAndScrub);
  }, []);

  const identitySummary = session.preMembershipIdentity?.email;
  const emailVerified = Boolean(session.preMembershipIdentity?.emailVerified);
  const workspaceName = workspaceDisplayLabel(session);
  const readyToConfirm = Boolean(session.invitationReady && !inviteToken);
  const canBootstrapEnterprise = Boolean(
    session.authenticated && session.hasMembership === false && !readyToConfirm && !inviteToken,
  );

  async function handleCreateEnterprise(event: React.FormEvent) {
    event.preventDefault();
    if (!enterpriseName.trim() || pending) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      const created = await northStart.request<{ workspaceId: string; workspaceName: string }>(
        '/v1/auth/workspaces',
        {
          method: 'POST',
          body: JSON.stringify({
            workspaceName: enterpriseName.trim(),
            timezone,
            defaultCurrency,
          }),
          redirectOnForbidden: false,
        },
      );
      setNotice(`Đã khởi tạo doanh nghiệp "${created.workspaceName}". Đang mở không gian làm việc…`);
      await refresh();
      window.location.hash = '#/';
    } catch (cause) {
      setError(mapInvitationError(cause));
    } finally {
      setPending(false);
    }
  }

  async function startLogin(switchAccount = false) {
    setPending(true);
    setError('');
    try {
      const { authorizationUrl } = await northStart.request<{ authorizationUrl: string }>('/v1/auth/invitation-login', {
        method: 'POST',
        body: JSON.stringify(switchAccount ? { switchAccount: true } : { inviteToken }),
        redirectOnForbidden: false,
      });
      window.location.assign(authorizationUrl);
    } catch (cause) {
      setError(mapInvitationError(cause));
      setPending(false);
    }
  }

  async function handleAccept(event: React.FormEvent) {
    event.preventDefault();
    if (!readyToConfirm) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      const result = await northStart.request<{ membership: { workspaceId: string; baseRole: string } }>(
        '/v1/workspace/invitations/accept',
        { method: 'POST', body: '{}', redirectOnForbidden: false },
      );
      setInviteToken('');
      setNotice(`Đã kích hoạt vai trò ${formatRoleLabel(result.membership.baseRole)}. Đang chuyển vào không gian làm việc…`);
      await refresh();
      window.location.hash = '#/';
    } catch (cause) {
      setError(mapInvitationError(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-muted/30 p-4" data-testid="invite-accept-page">
      <Card className="w-full max-w-lg shadow-panel">
        <CardHeader className="space-y-3">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
              <Compass className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-primary">North Start</p>
              <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                <Building2 className="size-3 shrink-0" aria-hidden="true" />
                <span>{workspaceName}</span>
              </p>
            </div>
          </div>

          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="size-5 shrink-0 text-primary" aria-hidden="true" />
            Xác nhận lời mời tham gia không gian làm việc
          </CardTitle>
          <p className="text-xs leading-5 text-muted-foreground">
            Đăng nhập bằng đúng email công việc nhận lời mời, sau đó xác nhận để kích hoạt quyền truy cập theo vai trò đã được quản trị viên phân công.
          </p>
        </CardHeader>

        <CardContent className="space-y-4">
          {error && <ErrorNotice message={error} />}
          {notice && (
            <p role="status" className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </p>
          )}

          <div className="rounded-lg border bg-muted/20 p-3 text-xs leading-5 text-muted-foreground">
            <p className="font-semibold text-foreground">Phạm vi kích hoạt quyền truy cập</p>
            <p className="mt-1">
              Tài khoản của bạn chỉ được cấp đúng vai trò mà quản trị viên đã chỉ định cho không gian làm việc này và có thể kiểm tra lại bất cứ lúc nào trong mục Cài đặt.
            </p>
          </div>

          {!readyToConfirm ? (
            canBootstrapEnterprise ? (
              <form onSubmit={(e) => void handleCreateEnterprise(e)} className="space-y-4 rounded-lg border bg-background p-4" data-testid="create-enterprise-form">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-foreground">Khởi tạo không gian doanh nghiệp mới</p>
                  <p className="text-xs text-muted-foreground">
                    Tài khoản {identitySummary || 'của bạn'} chưa thuộc không gian nào. Bạn có thể tạo doanh nghiệp đầu tiên và trở thành Quản trị viên.
                  </p>
                </div>
                <div className="grid gap-3">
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
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                      <Label htmlFor="enterprise-tz-select">Múi giờ</Label>
                      <select
                        id="enterprise-tz-select"
                        value={timezone}
                        onChange={(e) => setTimezone(e.target.value)}
                        className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
                      >
                        <option value="Asia/Ho_Chi_Minh">Việt Nam (UTC+7)</option>
                        <option value="Asia/Bangkok">Bangkok (UTC+7)</option>
                        <option value="Asia/Singapore">Singapore (UTC+8)</option>
                        <option value="UTC">UTC</option>
                      </select>
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="enterprise-currency-select">Tiền tệ mặc định</Label>
                      <select
                        id="enterprise-currency-select"
                        value={defaultCurrency}
                        onChange={(e) => setDefaultCurrency(e.target.value)}
                        className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
                      >
                        <option value="VND">VND (₫)</option>
                        <option value="USD">USD ($)</option>
                      </select>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <Button type="submit" disabled={pending || enterpriseName.trim().length < 2} data-testid="create-enterprise-submit-btn">
                    {pending ? 'Đang khởi tạo doanh nghiệp…' : 'Tạo doanh nghiệp & Bắt đầu'}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => void startLogin(true)}>
                    <LogOut className="mr-1 size-3.5" aria-hidden="true" /> Đổi tài khoản
                  </Button>
                </div>
              </form>
            ) : (
              <div className="space-y-4 rounded-lg border bg-background p-4" data-testid="invite-signin-step">
                {inviteToken && session.loginAvailable ? (
                  <Button type="button" onClick={() => void startLogin()} disabled={pending} className="w-full" data-testid="invite-idp-login-btn">
                    <LogIn className="mr-1.5 size-4" aria-hidden="true" />
                    {pending ? 'Đang chuyển đến trang đăng nhập…' : 'Đăng nhập bằng tài khoản công việc'}
                  </Button>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {inviteToken
                      ? 'Chưa thể kết nối trang đăng nhập lúc này. Hãy thử lại hoặc liên hệ quản trị viên không gian làm việc.'
                      : 'Liên kết lời mời chưa đầy đủ hoặc đã được xử lý. Hãy mở lại liên kết lời mời từ quản trị viên để tiếp tục.'}
                  </p>
                )}
              </div>
            )
          ) : (
            <form onSubmit={event => void handleAccept(event)} className="space-y-4" data-testid="invite-confirm-form">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-emerald-950">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">Đã xác thực tài khoản đăng nhập</p>
                  {emailVerified && <StatusChip label="Email đã xác minh" tone="success" />}
                </div>
                {identitySummary && <p className="mt-1 break-all font-medium">{identitySummary}</p>}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button type="submit" disabled={pending} data-testid="accept-invitation-btn">
                  {pending ? 'Đang kích hoạt quyền…' : 'Xác nhận tham gia không gian làm việc'}
                </Button>
                <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => void startLogin(true)} data-testid="invite-switch-account-btn">
                  <LogOut className="mr-1 size-3.5" aria-hidden="true" /> Đổi tài khoản
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
