import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, KeyRound, LogIn, LogOut, ShieldCheck } from 'lucide-react';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice } from '@/app/shared';
import { northStart, roleLabel, useSession } from '@/providers/north-start';

const LOGIN_HREF = `/v1/auth/login?next=${encodeURIComponent('/v1/app/#/invite/accept')}`;

const ERROR_MESSAGES: Readonly<Record<string, string>> = {
  INVITATION_EXPIRED: 'Lời mời đã hết hạn. Vui lòng liên hệ Quản trị viên hoặc Quản lý để nhận lời mời mới.',
  INVITATION_ALREADY_ACCEPTED: 'Mã lời mời này đã được sử dụng trước đó (mỗi mã chỉ dùng một lần).',
  INVITATION_REVOKED: 'Lời mời này đã bị thu hồi bởi quản trị không gian làm việc.',
  INVITATION_IDENTITY_MISMATCH: 'Email tài khoản OIDC hiện tại không khớp với email được mời. Hãy đổi sang đúng tài khoản công việc.',
  EMAIL_NOT_VERIFIED: 'Email trên hệ thống định danh (IdP) chưa được xác minh.',
  INVITATION_NOT_FOUND: 'Không tìm thấy mã lời mời hợp lệ. Vui lòng kiểm tra lại.',
  ISSUER_NOT_ACCEPTED: 'Hệ thống định danh (IdP) không thuộc nhà cung cấp được tin cậy.',
  MEMBERSHIP_EXISTS: 'Tài khoản này đã là thành viên của không gian làm việc.',
  INPUT_INVALID: 'Mã lời mời không đúng định dạng. Vui lòng kiểm tra lại.',
};

function extractHashInviteToken(hash: string): string {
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
  const { session, refresh, logout } = useSession();
  const [inviteToken, setInviteToken] = useState<string>(() =>
    typeof window !== 'undefined' ? extractHashInviteToken(window.location.hash) : '',
  );
  const [capturedFromUrl, setCapturedFromUrl] = useState<boolean>(() =>
    typeof window !== 'undefined' && extractHashInviteToken(window.location.hash).length > 0,
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const syncAndScrub = () => {
      const fromUrl = extractHashInviteToken(window.location.hash);
      if (fromUrl) {
        setInviteToken(fromUrl);
        setCapturedFromUrl(true);
        scrubInviteTokenFromUrl();
      }
    };
    syncAndScrub();
    window.addEventListener('hashchange', syncAndScrub);
    return () => window.removeEventListener('hashchange', syncAndScrub);
  }, []);

  const identitySummary = session.preMembershipIdentity?.email
    ?? session.preMembershipIdentity?.subject
    ?? session.context?.displayName
    ?? session.context?.userId
    ?? '';

  function copyCapturedToken() {
    if (!inviteToken || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(inviteToken).then(
      () => setNotice('Đã sao chép mã lời mời để bạn dán lại sau khi đăng nhập IdP.'),
      () => setNotice('Hãy mở lại liên kết lời mời sau khi đăng nhập IdP.'),
    );
  }

  async function handleAccept(event: React.FormEvent) {
    event.preventDefault();
    const token = inviteToken.trim();
    if (token.length < 16) {
      setError('Vui lòng nhập hoặc dán đầy đủ mã lời mời dùng một lần.');
      return;
    }
    setPending(true);
    setError('');
    setNotice('');
    try {
      const result = await northStart.request<{ membership: { workspaceId: string; baseRole: string } }>(
        '/v1/workspace/invitations/accept',
        { method: 'POST', body: JSON.stringify({ inviteToken: token }), redirectOnForbidden: false },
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
            Quyền truy cập chỉ được kích hoạt sau khi bạn xác thực tài khoản doanh nghiệp qua hệ thống định danh (IdP) và xác nhận mã lời mời dùng một lần.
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

          {!session.authenticated ? (
            <div className="space-y-4 rounded-lg border bg-background p-4" data-testid="invite-signin-step">
              <div className="space-y-1">
                <p className="text-sm font-semibold">Bước 1: Đăng nhập tài khoản doanh nghiệp (IdP)</p>
                <p className="text-xs text-muted-foreground">
                  Hệ thống xác thực danh tính OIDC trước khi gắn quyền thành viên. Mã lời mời không bao giờ được lưu vào trình duyệt.
                </p>
              </div>
              {capturedFromUrl && (
                <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                  <p>Mã lời mời đã được gỡ khỏi thanh địa chỉ để bảo mật. Sau khi đăng nhập IdP, hãy mở lại liên kết lời mời hoặc dán mã đã sao chép.</p>
                  <Button type="button" variant="outline" size="sm" onClick={copyCapturedToken} data-testid="copy-captured-invite-btn">
                    <Copy className="mr-1.5 size-3.5" aria-hidden="true" /> Sao chép mã lời mời trước khi đăng nhập
                  </Button>
                </div>
              )}
              <Button render={<a href={LOGIN_HREF} />} className="w-full" data-testid="invite-idp-login-btn">
                <LogIn className="mr-1.5 size-4" aria-hidden="true" /> Đăng nhập với hệ thống định danh (IdP)
              </Button>
            </div>
          ) : (
            <form onSubmit={event => void handleAccept(event)} className="space-y-4" data-testid="invite-confirm-form">
              <div className="rounded-lg border bg-emerald-50/60 p-3 text-xs text-emerald-950">
                <p className="font-semibold">Đã xác thực định danh IdP</p>
                {identitySummary && <p className="mt-0.5 break-all">Tài khoản: <span className="font-mono">{identitySummary}</span></p>}
                {session.hasMembership === false && (
                  <p className="mt-1 text-emerald-900">Tài khoản chưa thuộc không gian làm việc nào. Nhập mã lời mời để kích hoạt quyền truy cập.</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="invite-token-field" className="flex items-center gap-1.5">
                  <KeyRound className="size-3.5" aria-hidden="true" /> Mã lời mời dùng một lần *
                </Label>
                {capturedFromUrl && inviteToken && (
                  <p className="text-[11px] text-muted-foreground" data-testid="invite-token-scrubbed-note">
                    Mã lời mời từ liên kết đã được nạp an toàn vào bộ nhớ phiên và gỡ khỏi thanh địa chỉ URL.
                  </p>
                )}
                <Input
                  id="invite-token-field"
                  type="password"
                  autoComplete="off"
                  value={inviteToken}
                  onChange={e => setInviteToken(e.target.value)}
                  placeholder="Dán mã lời mời nhận từ quản trị viên"
                  data-testid="invite-token-input"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button type="submit" disabled={pending} data-testid="accept-invitation-btn">
                  {pending ? 'Đang kích hoạt quyền…' : 'Xác nhận tham gia không gian làm việc'}
                </Button>
                <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => void logout()} data-testid="invite-switch-account-btn">
                  <LogOut className="mr-1 size-3.5" aria-hidden="true" /> Đổi tài khoản IdP
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
