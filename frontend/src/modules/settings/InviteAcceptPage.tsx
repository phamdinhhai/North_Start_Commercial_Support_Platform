import { useEffect, useState } from 'react';
import { CheckCircle2, LogIn, LogOut, ShieldCheck } from 'lucide-react';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice } from '@/app/shared';
import { northStart, roleLabel, useSession } from '@/providers/north-start';

const ERROR_MESSAGES: Readonly<Record<string, string>> = {
  INVITATION_EXPIRED: 'Lời mời đã hết hạn. Vui lòng liên hệ Quản trị viên hoặc Quản lý để nhận lời mời mới.',
  INVITATION_ALREADY_ACCEPTED: 'Mã lời mời này đã được sử dụng trước đó (mỗi mã chỉ dùng một lần).',
  INVITATION_REVOKED: 'Lời mời này đã bị thu hồi bởi quản trị không gian làm việc.',
  INVITATION_IDENTITY_MISMATCH: 'Email tài khoản OIDC hiện tại không khớp với email được mời. Hãy đổi sang đúng tài khoản công việc.',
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
  const readyToConfirm = Boolean(session.invitationReady && !inviteToken);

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
      setNotice(`Đã kích hoạt quyền ${roleLabel(result.membership.baseRole)}. Đang chuyển vào không gian làm việc…`);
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
        <CardHeader className="space-y-2">
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="size-5 text-primary" aria-hidden="true" />
            Xác nhận lời mời tham gia không gian làm việc
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Đăng nhập bằng tài khoản công việc nhận lời mời, sau đó xác nhận tham gia.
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

          {!readyToConfirm ? (
            <div className="space-y-4 rounded-lg border bg-background p-4" data-testid="invite-signin-step">
              {inviteToken && session.loginAvailable ? (
                <Button type="button" onClick={() => void startLogin()} disabled={pending} className="w-full" data-testid="invite-idp-login-btn">
                  <LogIn className="mr-1.5 size-4" aria-hidden="true" /> {pending ? 'Đang chuyển đến trang đăng nhập…' : 'Đăng nhập bằng tài khoản công việc'}
                </Button>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {inviteToken ? 'Chưa thể đăng nhập. Hãy thử lại hoặc liên hệ quản trị viên.' : 'Hãy mở lại liên kết lời mời để tiếp tục.'}
                </p>
              )}
            </div>
          ) : (
            <form onSubmit={event => void handleAccept(event)} className="space-y-4" data-testid="invite-confirm-form">
              <div className="rounded-lg border bg-emerald-50/60 p-3 text-xs text-emerald-950">
                <p className="font-semibold">Đã đăng nhập</p>
                {identitySummary && <p className="mt-0.5 break-all">{identitySummary}</p>}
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
