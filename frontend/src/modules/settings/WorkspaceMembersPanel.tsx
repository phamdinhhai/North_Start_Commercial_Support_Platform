import { useEffect, useMemo, useState } from 'react';
import { Shield, SlidersHorizontal, UserPlus, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice, useRemote } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, roleLabel, useSession } from '@/providers/north-start';

interface MembershipRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly issuer?: string;
  readonly subject?: string;
  readonly identity?: { readonly issuer?: string; readonly subject?: string };
  readonly baseRole: 'admin' | 'manager' | 'sales' | 'viewer';
  readonly status: 'active' | 'revoked';
}

const ROLES: readonly MembershipRecord['baseRole'][] = ['sales', 'manager', 'viewer', 'admin'];

export function WorkspaceMembersPanel() {
  const { session } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const [revision, setRevision] = useState(0);

  // Friendly non-technical invite fields (GR07-F02 / §10)
  const [displayName, setDisplayName] = useState('');
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [baseRole, setBaseRole] = useState<MembershipRecord['baseRole']>('sales');

  // Advanced OIDC override fields tucked inside <details>
  const [issuer, setIssuer] = useState('');
  const [customSubject, setCustomSubject] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const members = useRemote<readonly MembershipRecord[] | { items?: readonly MembershipRecord[] }>(
    isAdmin ? '/v1/workspace/memberships?status=active' : null,
    revision,
  );
  const memberItems: readonly MembershipRecord[] = Array.isArray(members.data)
    ? members.data
    : (members.data && 'items' in members.data ? members.data.items ?? [] : []);

  const detectedIssuer = useMemo(
    () => memberItems.find(m => m.identity?.issuer || m.issuer)?.identity?.issuer
      ?? memberItems.find(m => m.issuer)?.issuer
      ?? '',
    [memberItems],
  );

  useEffect(() => {
    if (!issuer && detectedIssuer) {
      setIssuer(detectedIssuer);
    }
  }, [detectedIssuer, issuer]);

  if (!isAdmin) return null;

  async function grantMember(event: React.FormEvent) {
    event.preventDefault();
    const resolvedSubject = customSubject.trim() || loginIdentifier.trim();
    const resolvedIssuer = issuer.trim() || detectedIssuer;

    if (!resolvedSubject) {
      setError('Vui lòng nhập Email hoặc Mã định danh đăng nhập của nhân sự.');
      return;
    }
    if (!resolvedIssuer) {
      setShowAdvanced(true);
      setError('Chưa nhận diện được OIDC Issuer mặc định. Hãy nhập OIDC Issuer trong mục "Cấu hình định danh OIDC nâng cao".');
      return;
    }

    setPending(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/workspace/memberships', {
        method: 'POST',
        body: JSON.stringify({ issuer: resolvedIssuer, subject: resolvedSubject, baseRole }),
        redirectOnForbidden: false,
      });
      const label = displayName.trim() ? `${displayName.trim()} (${resolvedSubject})` : resolvedSubject;
      setDisplayName('');
      setLoginIdentifier('');
      setCustomSubject('');
      setNotice(`Đã cấp quyền ${roleLabel(baseRole)} cho ${label} trong không gian làm việc.`);
      setRevision(v => v + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể cấp quyền thành viên.');
    } finally {
      setPending(false);
    }
  }

  async function changeRole(id: string, nextRole: MembershipRecord['baseRole']) {
    setPending(true);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/workspace/memberships/${encodeURIComponent(id)}/role`, {
        method: 'POST',
        body: JSON.stringify({ baseRole: nextRole }),
        redirectOnForbidden: false,
      });
      setNotice('Đã cập nhật vai trò thành viên.');
      setRevision(v => v + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể đổi vai trò.');
    } finally {
      setPending(false);
    }
  }

  async function revokeMember(id: string, memberSubject: string) {
    if (!window.confirm(`Thu hồi quyền truy cập của ${memberSubject}?`)) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/workspace/memberships/${encodeURIComponent(id)}/revoke`, {
        method: 'POST',
        body: JSON.stringify({}),
        redirectOnForbidden: false,
      });
      setNotice('Đã thu hồi quyền truy cập thành viên.');
      setRevision(v => v + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể thu hồi quyền.');
    } finally {
      setPending(false);
    }
  }

  return (
    <Card id="workspace-members" className="mt-6 max-w-3xl shadow-panel" data-testid="workspace-members-panel">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Users className="size-4" aria-hidden="true" /> Quản lý thành viên không gian làm việc
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Mời nhân sự mới bằng thông tin thân thiện. Cấu hình OIDC kỹ thuật được tự động điền từ hệ thống đăng nhập của doanh nghiệp.
        </p>
      </CardHeader>
      <CardContent className="space-y-5">
        {error && <ErrorNotice message={error} />}
        {notice && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-900">{notice}</p>}

        <form onSubmit={event => void grantMember(event)} className="space-y-4 rounded-lg border p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="member-display-name">Tên hiển thị</Label>
              <Input
                id="member-display-name"
                value={displayName}
                onChange={e => setDisplayName(e.target.value)}
                placeholder="VD: Nguyễn Minh Anh"
                data-testid="member-display-name"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="member-login-identifier">Email / Mã định danh đăng nhập *</Label>
              <Input
                id="member-login-identifier"
                value={loginIdentifier}
                onChange={e => setLoginIdentifier(e.target.value)}
                placeholder="VD: minhanh@congty.vn"
                data-testid="member-login-identifier"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="member-role">Vai trò</Label>
              <select
                id="member-role"
                value={baseRole}
                onChange={e => setBaseRole(e.target.value as MembershipRecord['baseRole'])}
                className="flex h-9 w-full rounded-md border bg-background px-3 text-sm"
                data-testid="member-role-select"
              >
                {ROLES.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
              </select>
            </div>
          </div>

          <details
            open={showAdvanced}
            onToggle={e => setShowAdvanced((e.currentTarget as HTMLDetailsElement).open)}
            className="rounded-md border bg-muted/20 p-3 text-xs"
            data-testid="advanced-oidc-details"
          >
            <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-muted-foreground">
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              Cấu hình định danh OIDC nâng cao
              {detectedIssuer && <Badge variant="outline" className="ml-2 text-[10px]">Đã nhận diện Issuer</Badge>}
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="member-issuer" className="text-xs">OIDC Issuer</Label>
                <Input
                  id="member-issuer"
                  value={issuer}
                  onChange={e => setIssuer(e.target.value)}
                  placeholder="https://id.example/realms/north-start"
                  className="h-8 text-xs"
                  data-testid="member-issuer-input"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="member-subject" className="text-xs">Subject (sub) ghi đè (tùy chọn)</Label>
                <Input
                  id="member-subject"
                  value={customSubject}
                  onChange={e => setCustomSubject(e.target.value)}
                  placeholder="Để trống để dùng Email / Mã định danh ở trên"
                  className="h-8 text-xs"
                  data-testid="member-subject-input"
                />
              </div>
            </div>
          </details>

          <div>
            <Button type="submit" size="sm" disabled={pending} data-testid="grant-member-btn">
              <UserPlus className="mr-1.5 size-4" aria-hidden="true" />
              {pending ? 'Đang xử lý…' : 'Mời & cấp quyền thành viên'}
            </Button>
          </div>
        </form>

        <div>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
            <Shield className="size-4 text-primary" aria-hidden="true" /> Thành viên đang hoạt động
          </h3>
          <div aria-live="polite" aria-atomic="true">
            {members.loading && memberItems.length === 0 && (
              <p className="text-sm text-muted-foreground">Đang tải danh sách thành viên…</p>
            )}
          </div>
          {members.error ? (
            <ErrorNotice message={members.error} />
          ) : memberItems.length > 0 ? (
            <ul className="divide-y rounded-lg border">
              {memberItems.map(item => {
                const displaySubject = item.identity?.subject ?? item.subject ?? item.userId;
                const displayIssuer = item.identity?.issuer ?? item.issuer ?? '';
                return (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium break-all">{displaySubject}</p>
                      {displayIssuer && <p className="text-xs text-muted-foreground break-all">{displayIssuer}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">{roleLabel(item.baseRole)}</Badge>
                      <select
                        aria-label={`Đổi vai trò cho ${displaySubject}`}
                        value={item.baseRole}
                        disabled={pending}
                        onChange={e => void changeRole(item.id, e.target.value as MembershipRecord['baseRole'])}
                        className="h-8 rounded-md border bg-background px-2 text-xs"
                      >
                        {ROLES.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
                      </select>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => void revokeMember(item.id, displaySubject)}
                      >
                        Thu hồi
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : !members.loading ? (
            <p className="text-sm text-muted-foreground">Chưa có thành viên nào trong danh sách.</p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
