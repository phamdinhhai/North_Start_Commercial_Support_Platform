import { useEffect, useMemo, useState } from 'react';
import { Copy, MailPlus, Shield, SlidersHorizontal, UserPlus, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice, useRemote } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, roleLabel, useSession } from '@/providers/north-start';
import { formatWorkspaceMemberLabel } from '@/modules/crm/assignee-display';

type WorkspaceRole = 'admin' | 'manager' | 'sales' | 'viewer';

interface MembershipRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly displayName?: string | null;
  readonly issuer?: string;
  readonly subject?: string;
  readonly identity?: { readonly issuer?: string; readonly subject?: string };
  readonly baseRole: WorkspaceRole;
  readonly status: 'active' | 'revoked';
}

interface WorkspaceInvitationRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly inviteeEmail: string;
  readonly displayName: string | null;
  readonly targetRole: WorkspaceRole;
  readonly status: 'pending' | 'accepted' | 'revoked' | 'expired';
  readonly expiresAt: string;
  readonly acceptedBySubject: string | null;
  readonly acceptedAt: string | null;
  readonly createdAt: string;
}

interface IssuedInviteBanner {
  readonly generation: number;
  readonly inviteeEmail: string;
  readonly targetRole: WorkspaceRole;
  readonly inviteToken: string;
  readonly expiresAt: string;
}

const ADMIN_ROLES: readonly WorkspaceRole[] = ['sales', 'manager', 'viewer', 'admin'];
const MANAGER_INVITE_ROLES: readonly WorkspaceRole[] = ['sales', 'manager', 'viewer'];

const INVITE_STATUS_LABELS: Record<WorkspaceInvitationRecord['status'], string> = {
  pending: 'Đang chờ nhận lời mời',
  accepted: 'Đã xác thực OIDC & kích hoạt',
  revoked: 'Đã thu hồi',
  expired: 'Hết hạn',
};

export function WorkspaceMembersPanel() {
  const { session, generation } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const canManage = NorthStartPermissionProvider.canManage(session);
  const [revision, setRevision] = useState(0);

  // Business-friendly email invitation state (GR02-F05 / §10 — NEVER derives OIDC sub from email)
  const [displayName, setDisplayName] = useState('');
  const [inviteeEmail, setInviteeEmail] = useState('');
  const [targetRole, setTargetRole] = useState<WorkspaceRole>('sales');
  const [inviteBanner, setIssuedInvite] = useState<IssuedInviteBanner | null>(null);
  const issuedInvite = inviteBanner?.generation === generation ? inviteBanner : null;

  // Explicit Advanced OIDC pre-grant fields (strictly require BOTH explicit issuer AND explicit subject)
  const [directIssuer, setDirectIssuer] = useState('');
  const [directSubject, setDirectSubject] = useState('');
  const [directRole, setDirectRole] = useState<WorkspaceRole>('sales');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const invitations = useRemote<readonly WorkspaceInvitationRecord[]>(
    canManage ? '/v1/workspace/invitations' : null,
    revision,
  );
  const members = useRemote<readonly MembershipRecord[] | { items?: readonly MembershipRecord[] }>(
    isAdmin ? '/v1/workspace/memberships?status=active' : null,
    revision,
  );

  const invitationItems: readonly WorkspaceInvitationRecord[] = Array.isArray(invitations.data)
    ? invitations.data
    : [];
  const memberItems: readonly MembershipRecord[] = Array.isArray(members.data)
    ? members.data
    : (members.data && 'items' in members.data ? members.data.items ?? [] : []);

  const invitationNameBySubject = useMemo(() => {
    const map = new Map<string, string>();
    for (const inv of invitationItems) {
      if (inv.acceptedBySubject && inv.displayName?.trim()) {
        map.set(inv.acceptedBySubject, inv.displayName.trim());
      }
    }
    return map;
  }, [invitationItems]);

  const detectedIssuer = useMemo(
    () => memberItems.find(m => m.identity?.issuer || m.issuer)?.identity?.issuer
      ?? memberItems.find(m => m.issuer)?.issuer
      ?? '',
    [memberItems],
  );

  useEffect(() => {
    if (!directIssuer && detectedIssuer) {
      setDirectIssuer(detectedIssuer);
    }
  }, [detectedIssuer, directIssuer]);

  if (!canManage) return null;

  const invitableRoles = isAdmin ? ADMIN_ROLES : MANAGER_INVITE_ROLES;

  async function createInvitation(event: React.FormEvent) {
    event.preventDefault();
    const email = inviteeEmail.trim();
    if (!email) {
      setError('Vui lòng nhập Email công việc của nhân sự được mời.');
      return;
    }

    setPending(true);
    setError('');
    setNotice('');
    try {
      const result = await northStart.request<{ invitation: WorkspaceInvitationRecord; inviteToken: string }>(
        '/v1/workspace/invitations',
        {
          method: 'POST',
          body: JSON.stringify({
            inviteeEmail: email,
            ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
            targetRole,
          }),
          redirectOnForbidden: false,
        },
      );
      setIssuedInvite({
        generation, inviteeEmail: result.invitation.inviteeEmail, targetRole: result.invitation.targetRole,
        inviteToken: result.inviteToken, expiresAt: result.invitation.expiresAt,
      });
      setDisplayName('');
      setInviteeEmail('');
      setNotice(`Đã tạo lời mời (${roleLabel(targetRole)}) cho ${result.invitation.inviteeEmail}. Quyền chỉ được cấp sau khi nhân sự đăng nhập OIDC xác thực.`);
      setRevision(v => v + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể tạo lời mời nhân sự.');
    } finally {
      setPending(false);
    }
  }

  async function mutateWorkspace(url: string, body: unknown, okMessage: string, fallbackError: string) {
    setPending(true);
    setError('');
    setNotice('');
    try {
      await northStart.request(url, { method: 'POST', body: JSON.stringify(body), redirectOnForbidden: false });
      setNotice(okMessage);
      setRevision(v => v + 1);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : fallbackError);
      return false;
    } finally {
      setPending(false);
    }
  }

  async function revokeInvitation(id: string, email: string) {
    if (!window.confirm(`Thu hồi lời mời đang chờ của ${email}?`)) return;
    await mutateWorkspace(
      `/v1/workspace/invitations/${encodeURIComponent(id)}/revoke`,
      {},
      `Đã thu hồi lời mời của ${email}.`,
      'Không thể thu hồi lời mời.',
    );
  }

  async function grantDirectOidcMember(event: React.FormEvent) {
    event.preventDefault();
    const explicitIssuer = directIssuer.trim();
    const explicitSubject = directSubject.trim();
    if (!explicitIssuer || !explicitSubject) {
      setError('Cấp quyền trực tiếp OIDC yêu cầu nhập đầy đủ cả OIDC Issuer và Subject (sub) từ hệ thống IdP.');
      return;
    }
    const ok = await mutateWorkspace(
      '/v1/workspace/memberships',
      { issuer: explicitIssuer, subject: explicitSubject, baseRole: directRole },
      `Đã cấp quyền trực tiếp ${roleLabel(directRole)} cho OIDC subject ${explicitSubject}.`,
      'Không thể cấp quyền thành viên trực tiếp.',
    );
    if (ok) setDirectSubject('');
  }

  async function changeRole(id: string, nextRole: WorkspaceRole) {
    await mutateWorkspace(
      `/v1/workspace/memberships/${encodeURIComponent(id)}/role`,
      { baseRole: nextRole },
      'Đã cập nhật vai trò thành viên.',
      'Không thể đổi vai trò.',
    );
  }

  async function revokeMember(id: string, memberSubject: string) {
    if (!window.confirm(`Thu hồi quyền truy cập của ${memberSubject}?`)) return;
    await mutateWorkspace(
      `/v1/workspace/memberships/${encodeURIComponent(id)}/revoke`,
      {},
      'Đã thu hồi quyền truy cập thành viên.',
      'Không thể thu hồi quyền.',
    );
  }

  async function copyInvitation(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`Đã sao chép ${label}.`);
    } catch {
      setNotice(`Hãy chọn và sao chép ${label} hiển thị bên dưới.`);
    }
  }

  const inviteAcceptLink = issuedInvite
    ? `${window.location.origin}/v1/app/#/invite/accept?token=${encodeURIComponent(issuedInvite.inviteToken)}`
    : '';

  return (
    <Card id="workspace-members" className="mt-6 max-w-3xl shadow-panel" data-testid="workspace-members-panel">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Users className="size-4" aria-hidden="true" /> Quản lý thành viên &amp; lời mời nhân sự
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Mời nhân sự mới bằng Email công việc. Hệ thống tạo mã lời mời dùng một lần và chỉ cấp quyền truy cập sau khi nhân sự xác thực tài khoản OIDC từ hệ thống IdP.
        </p>
      </CardHeader>
      <CardContent className="space-y-5">
        {error && <ErrorNotice message={error} />}
        {notice && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-900">{notice}</p>}

        <form onSubmit={event => void createInvitation(event)} className="space-y-4 rounded-lg border p-4" data-testid="invite-employee-form">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="invite-display-name">Tên hiển thị</Label>
              <Input
                id="invite-display-name"
                value={displayName}
                onChange={e => setDisplayName(e.target.value)}
                placeholder="VD: Nguyễn Minh Anh"
                data-testid="member-display-name"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="invite-email">Email công việc *</Label>
              <Input
                id="invite-email"
                type="email"
                value={inviteeEmail}
                onChange={e => setInviteeEmail(e.target.value)}
                placeholder="VD: minhanh@congty.vn"
                data-testid="invite-email-input"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="invite-role">Vai trò được mời</Label>
              <select
                id="invite-role"
                aria-label="Vai trò được mời"
                value={targetRole}
                onChange={e => setTargetRole(e.target.value as WorkspaceRole)}
                className="flex h-9 w-full rounded-md border bg-background px-3 text-sm"
                data-testid="member-role-select"
              >
                {invitableRoles.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
              </select>
            </div>
          </div>

          <div>
            <Button type="submit" size="sm" disabled={pending} data-testid="create-invitation-btn">
              <MailPlus className="mr-1.5 size-4" aria-hidden="true" />
              {pending ? 'Đang tạo lời mời…' : 'Gửi lời mời nhân sự'}
            </Button>
          </div>
        </form>

        {issuedInvite && (
          <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50/70 p-4 text-xs" data-testid="issued-invite-token-panel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-amber-950">
                Mã lời mời dùng một lần cho {issuedInvite.inviteeEmail} ({roleLabel(issuedInvite.targetRole)})
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button" variant="outline" size="sm"
                  onClick={() => void copyInvitation(issuedInvite.inviteToken, 'mã lời mời')}
                  data-testid="copy-invite-token-btn"
                >
                  <Copy className="mr-1 size-3.5" aria-hidden="true" /> Sao chép mã
                </Button>
                <Button
                  type="button" variant="outline" size="sm"
                  onClick={() => void copyInvitation(inviteAcceptLink, 'liên kết mời')}
                  data-testid="copy-invite-link-btn"
                >
                  <Copy className="mr-1 size-3.5" aria-hidden="true" /> Sao chép liên kết mời
                </Button>
              </div>
            </div>
            <p className="text-amber-900">
              Mã này chỉ hiển thị duy nhất một lần (máy chủ chỉ lưu mã băm SHA-256). Hết hạn: {new Date(issuedInvite.expiresAt).toLocaleString()}.
            </p>
            <code className="block break-all rounded bg-white/90 px-2.5 py-1.5 font-mono text-[11px] text-slate-900" data-testid="issued-invite-token">
              {issuedInvite.inviteToken}
            </code>
            <p className="break-all text-[11px] text-amber-900/90">
              Liên kết xác nhận: <span className="font-mono">{inviteAcceptLink}</span>
            </p>
          </div>
        )}

        <div data-testid="workspace-invitations-section">
          <h3 className="mb-2 text-sm font-semibold">Danh sách lời mời nhân sự</h3>
          <div aria-live="polite" aria-atomic="true">
            {invitations.loading && invitationItems.length === 0 && (
              <p className="text-sm text-muted-foreground">Đang tải danh sách lời mời…</p>
            )}
          </div>
          {invitations.error ? (
            <ErrorNotice message={invitations.error} />
          ) : invitationItems.length > 0 ? (
            <ul className="divide-y rounded-lg border" data-testid="workspace-invitations-list">
              {invitationItems.map(inv => (
                <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium break-all">
                      {inv.displayName ? `${inv.displayName} (${inv.inviteeEmail})` : inv.inviteeEmail}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Vai trò: {roleLabel(inv.targetRole)} · Hết hạn: {new Date(inv.expiresAt).toLocaleString()}
                      {inv.acceptedBySubject ? ` · OIDC sub: ${inv.acceptedBySubject}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={inv.status === 'pending' ? 'secondary' : 'outline'}>
                      {INVITE_STATUS_LABELS[inv.status]}
                    </Badge>
                    {inv.status === 'pending' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => void revokeInvitation(inv.id, inv.inviteeEmail)}
                        data-testid={`revoke-invitation-${inv.id}`}
                      >
                        Thu hồi lời mời
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : !invitations.loading ? (
            <p className="text-sm text-muted-foreground">Chưa có lời mời nào trong không gian làm việc.</p>
          ) : null}
        </div>

        {isAdmin && (
          <details
            open={showAdvanced}
            onToggle={e => setShowAdvanced((e.currentTarget as HTMLDetailsElement).open)}
            className="rounded-md border bg-muted/20 p-3 text-xs"
            data-testid="advanced-oidc-details"
          >
            <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-muted-foreground">
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              Cấu hình cấp quyền định danh OIDC trực tiếp (nâng cao)
              {detectedIssuer && <Badge variant="outline" className="ml-2 text-[10px]">Đã nhận diện Issuer</Badge>}
            </summary>
            <form onSubmit={event => void grantDirectOidcMember(event)} className="mt-3 space-y-3" data-testid="direct-oidc-grant-form">
              <p className="text-muted-foreground">
                Chỉ dùng khi quản trị viên đã có chính xác OIDC Issuer và Subject (sub) từ hệ thống IdP. Không bao giờ tự suy diễn Subject từ Email.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="member-issuer" className="text-xs">OIDC Issuer *</Label>
                  <Input
                    id="member-issuer"
                    value={directIssuer}
                    onChange={e => setDirectIssuer(e.target.value)}
                    placeholder="https://id.example/realms/north-start"
                    className="h-8 text-xs"
                    data-testid="member-issuer-input"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="member-subject" className="text-xs">OIDC Subject (sub) *</Label>
                  <Input
                    id="member-subject"
                    value={directSubject}
                    onChange={e => setDirectSubject(e.target.value)}
                    placeholder="Nhập chính xác sub từ IdP"
                    className="h-8 text-xs"
                    data-testid="member-subject-input"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="direct-member-role" className="text-xs">Vai trò</Label>
                  <select
                    id="direct-member-role"
                    aria-label="Vai trò cấp quyền trực tiếp"
                    value={directRole}
                    onChange={e => setDirectRole(e.target.value as WorkspaceRole)}
                    className="flex h-8 w-full rounded-md border bg-background px-2 text-xs"
                    data-testid="direct-member-role-select"
                  >
                    {ADMIN_ROLES.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
                  </select>
                </div>
              </div>
              <Button type="submit" size="sm" variant="secondary" disabled={pending} data-testid="grant-member-btn">
                <UserPlus className="mr-1.5 size-3.5" aria-hidden="true" />
                {pending ? 'Đang xử lý…' : 'Cấp quyền trực tiếp theo OIDC (sub)'}
              </Button>
            </form>
          </details>
        )}

        {isAdmin && (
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
                  const rawSubject = item.identity?.subject ?? item.subject ?? item.userId;
                  const memberLabel = formatWorkspaceMemberLabel(item, invitationNameBySubject.get(rawSubject));
                  const displayIssuer = item.identity?.issuer ?? item.issuer ?? '';
                  return (
                    <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium break-all">{memberLabel}</p>
                        {displayIssuer && <p className="text-xs text-muted-foreground break-all">{displayIssuer}</p>}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">{roleLabel(item.baseRole)}</Badge>
                        <select
                          aria-label={`Đổi vai trò cho ${memberLabel}`}
                          value={item.baseRole}
                          disabled={pending}
                          onChange={e => void changeRole(item.id, e.target.value as WorkspaceRole)}
                          className="h-8 rounded-md border bg-background px-2 text-xs"
                        >
                          {ADMIN_ROLES.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
                        </select>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={pending}
                          onClick={() => void revokeMember(item.id, memberLabel)}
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
        )}
      </CardContent>
    </Card>
  );
}
