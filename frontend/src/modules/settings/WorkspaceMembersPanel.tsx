import { useState } from 'react';
import { Shield, UserPlus, Users } from 'lucide-react';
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
  const [issuer, setIssuer] = useState('');
  const [subject, setSubject] = useState('');
  const [baseRole, setBaseRole] = useState<MembershipRecord['baseRole']>('sales');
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

  if (!isAdmin) return null;

  async function grantMember(event: React.FormEvent) {
    event.preventDefault();
    if (!issuer.trim() || !subject.trim()) {
      setError('Vui lòng nhập Issuer và Subject định danh người dùng.');
      return;
    }
    setPending(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/workspace/memberships', {
        method: 'POST',
        body: JSON.stringify({ issuer: issuer.trim(), subject: subject.trim(), baseRole }),
        redirectOnForbidden: false,
      });
      setSubject('');
      setNotice('Đã cấp quyền thành viên mới trong không gian làm việc.');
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
    <Card className="mt-6 max-w-3xl shadow-panel">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Users className="size-4" aria-hidden="true" /> Quản lý thành viên không gian làm việc
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {error && <ErrorNotice message={error} />}
        {notice && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-900">{notice}</p>}

        <form onSubmit={event => void grantMember(event)} className="grid gap-3 rounded-lg border p-4 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="member-issuer">OIDC Issuer</Label>
            <Input
              id="member-issuer"
              value={issuer}
              onChange={e => setIssuer(e.target.value)}
              placeholder="https://id.example/realms/north-start"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="member-subject">Subject (sub)</Label>
            <Input
              id="member-subject"
              value={subject}
              onChange={e => setSubject(e.target.value)}
              placeholder="user-uuid-hoac-sub"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="member-role">Vai trò</Label>
            <select
              id="member-role"
              value={baseRole}
              onChange={e => setBaseRole(e.target.value as MembershipRecord['baseRole'])}
              className="flex h-9 w-full rounded-md border bg-background px-3 text-sm"
            >
              {ROLES.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
            </select>
          </div>
          <div className="sm:col-span-3">
            <Button type="submit" size="sm" disabled={pending}>
              <UserPlus className="mr-1.5 size-4" aria-hidden="true" />
              {pending ? 'Đang xử lý…' : 'Cấp quyền thành viên'}
            </Button>
          </div>
        </form>

        <div>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
            <Shield className="size-4 text-primary" aria-hidden="true" /> Thành viên đang hoạt động
          </h3>
          {members.error ? (
            <ErrorNotice message={members.error} />
          ) : members.loading && memberItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">Đang tải danh sách thành viên…</p>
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
          ) : (
            <p className="text-sm text-muted-foreground">Chưa có thành viên nào trong danh sách.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
