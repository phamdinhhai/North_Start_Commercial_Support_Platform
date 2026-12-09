import { useState } from 'react';
import { LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice, PageTitle } from '@/app/shared';
import { useSessionActions } from '@/app/useSessionActions';
import { northStart, roleLabel, useSession } from '@/providers/north-start';
import { CrmWorkspaceConfigPanel } from './CrmWorkspaceConfigPanel';
import { WorkspaceMembersPanel } from './WorkspaceMembersPanel';
import { WorkspaceOnboardingCard } from './WorkspaceOnboardingCard';

interface SsoLogoutResponse {
  readonly ssoRedirectUrl?: string | null;
}

export function resolveSsoLogoutRedirect(payload?: SsoLogoutResponse | null): string {
  const candidate = typeof payload?.ssoRedirectUrl === 'string' ? payload.ssoRedirectUrl.trim() : '';
  if (!candidate) return '/v1/app/';
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1';
    const parsed = new URL(candidate, base);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {
    // Fall back safely to the North Start app entry on malformed redirect URLs.
  }
  return '/v1/app/';
}

export function SettingsPage() {
  const { session } = useSession();
  const { pending, error, run } = useSessionActions();
  const [ssoPending, setSsoPending] = useState(false);
  const [ssoError, setSsoError] = useState('');

  async function logoutKeycloakSso() {
    if (pending || ssoPending) return;
    setSsoPending(true);
    setSsoError('');
    try {
      const response = await northStart.request<SsoLogoutResponse>('/v1/auth/logout-sso', {
        method: 'POST',
        body: '{}',
        redirectOnForbidden: false,
      });
      window.location.assign(resolveSsoLogoutRedirect(response));
    } catch (cause) {
      if (cause instanceof HttpError && cause.status === 401) {
        window.location.assign('/v1/app/');
        return;
      }
      setSsoError(
        cause instanceof Error && cause.message
          ? cause.message
          : 'Chưa thể hoàn tất đăng xuất Keycloak SSO. Hãy thử lại.',
      );
    } finally {
      setSsoPending(false);
    }
  }

  const primaryFields = [
    ['Không gian làm việc', session.context?.workspaceId],
    ['Người dùng', session.context?.displayName ?? session.context?.userId],
    ['Vai trò', roleLabel(session.context?.role)],
  ];
  const technicalFields = [
    ['Phương thức đăng nhập', session.runtime?.authMode ?? 'OpenID Connect'],
    ['Phiên bản hệ thống', session.runtime ? `${session.runtime.version}${session.runtime.buildSha ? ` (${session.runtime.buildSha})` : ''}` : 'Chưa xác định'],
    ['Chế độ vận hành', session.runtime?.deploymentMode ?? 'Chưa xác định'],
    ['Chế độ kết nối nền tảng', session.runtime?.providerExecutionMode ?? 'Chưa xác định'],
  ];

  const busy = pending || ssoPending;

  return (
    <>
      <PageTitle title="Cài đặt không gian làm việc" />
      <WorkspaceOnboardingCard />
      <Card className="max-w-3xl shadow-panel">
        <CardHeader><CardTitle>Phiên và danh tính</CardTitle></CardHeader>
        <CardContent>
          <ErrorNotice message={error} />
          <dl className="grid gap-5 sm:grid-cols-3">
            {primaryFields.map(([label, value]) => <div key={label}>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="mt-1 break-all text-sm font-medium">{value ?? 'Chưa xác định'}</dd>
            </div>)}
          </dl>
          <details
            className="mt-5 rounded-lg border bg-muted/20 p-3 text-xs"
            data-testid="session-technical-details"
          >
            <summary className="cursor-pointer font-medium text-muted-foreground">
              Thông tin kỹ thuật phiên (Nâng cao)
            </summary>
            <dl className="mt-3 grid gap-4 sm:grid-cols-2">
              {technicalFields.map(([label, value]) => <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 break-all text-xs font-medium">{value ?? 'Chưa xác định'}</dd>
              </div>)}
            </dl>
          </details>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button variant="outline" disabled={busy} title={busy ? 'Đang xử lý yêu cầu phiên…' : 'Kiểm tra lại trạng thái phiên đăng nhập'} onClick={() => void run('refresh')}><RefreshCw /> Kiểm tra phiên</Button>
          </div>
        </CardContent>
      </Card>

      <Card className="mt-6 max-w-3xl shadow-panel" data-testid="logout-boundary-card">
        <CardHeader><CardTitle>Ranh giới phiên và đăng xuất</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <ErrorNotice message={ssoError} />
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs leading-5 text-amber-950">
            <p className="flex items-center gap-1.5 font-semibold">
              <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
              Đăng xuất người dùng không thu hồi kết nối nhà cung cấp bên ngoài.
            </p>
            <p className="mt-1">
              Các kết nối nền tảng (Pancake, Ads, CRM) sử dụng thông tin xác thực cấp workspace độc lập với phiên đăng nhập của từng người dùng. Muốn ngắt hoặc thu hồi kết nối nền tảng, hãy thực hiện trực tiếp tại Trung tâm tích hợp.
            </p>
          </div>

          {/* Logout boundary (§11): Đăng xuất phiên North Start (BFF) via POST /v1/auth/logout vs Keycloak SSO via POST /v1/auth/logout-sso */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border p-4">
              <h3 className="text-sm font-semibold">Đăng xuất phiên North Start</h3>
              <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
                Chỉ kết thúc phiên trình duyệt cục bộ tại North Start. Các kết nối nhà cung cấp bên ngoài vẫn tiếp tục chạy an toàn.
              </p>
              <Button className="mt-3" variant="outline" size="sm" disabled={busy} onClick={() => void run('logout')}>
                <LogOut /> Đăng xuất phiên North Start
              </Button>
            </div>

            <div className="rounded-lg border p-4">
              <h3 className="text-sm font-semibold">Đăng xuất hoàn toàn khỏi Keycloak SSO</h3>
              <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
                Kết thúc phiên North Start và chuyển hướng tới hệ thống đăng nhập tập trung (Keycloak SSO) để đóng phiên trên toàn hệ thống.
              </p>
              <Button className="mt-3" variant="destructive" size="sm" disabled={busy} onClick={() => void logoutKeycloakSso()}>
                <LogOut /> {ssoPending ? 'Đang đăng xuất SSO…' : 'Đăng xuất hoàn toàn khỏi Keycloak SSO'}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <CrmWorkspaceConfigPanel />
      <WorkspaceMembersPanel />
    </>
  );
}
