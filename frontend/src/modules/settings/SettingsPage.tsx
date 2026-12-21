import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Building2, Check, Copy, LogOut, RefreshCw, ShieldAlert, UserRound } from 'lucide-react';
import { HttpError } from 'ra-core';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ErrorNotice } from '@/app/shared';
import { useSessionActions } from '@/app/useSessionActions';
import { PageHeader, StatusChip } from '@/design-system/components';
import { formatRoleLabel, type SemanticTone } from '@/design-system/terminology';
import {
  northStart, NorthStartPermissionProvider, subjectLabel, useSession, workspaceDisplayLabel,
} from '@/providers/north-start';
import { CrmWorkspaceConfigPanel } from './CrmWorkspaceConfigPanel';
import { WorkspaceMembersPanel } from './WorkspaceMembersPanel';
import { ResourceScopeAndOffboardingPanel } from './ResourceScopeAndOffboardingPanel';
import { EnterpriseGovernancePanel } from './EnterpriseGovernancePanel';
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

function roleBadgeTone(role?: string): SemanticTone {
  switch ((role ?? '').trim().toLowerCase()) {
    case 'admin':
      return 'info';
    case 'manager':
      return 'success';
    case 'sales':
      return 'warning';
    default:
      return 'neutral';
  }
}

export function SettingsPage() {
  const { session } = useSession();
  const { pending, error, run } = useSessionActions();
  const [searchParams, setSearchParams] = useSearchParams();
  const [ssoPending, setSsoPending] = useState(false);
  const [ssoError, setSsoError] = useState('');
  const [copiedKey, setCopiedKey] = useState<'workspace' | 'user' | ''>('');

  const canManage = NorthStartPermissionProvider.canManage(session);
  const rawTab = searchParams.get('tab');
  const activeTab: 'general' | 'members' | 'crm' | 'advanced' =
    rawTab === 'members' && canManage ? 'members'
    : rawTab === 'crm' && canManage ? 'crm'
    : rawTab === 'advanced' ? 'advanced'
    : 'general';
  function setActiveTab(next: 'general' | 'members' | 'crm' | 'advanced') {
    const params = new URLSearchParams(searchParams);
    if (next === 'general') params.delete('tab');
    else params.set('tab', next);
    setSearchParams(params, { replace: true });
  }
  const workspaceName = workspaceDisplayLabel(session);
  const userName = subjectLabel(session);
  const roleText = formatRoleLabel(session.context?.role);
  const busy = pending || ssoPending;

  async function copyTechnicalId(kind: 'workspace' | 'user', value?: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey(current => (current === kind ? '' : current)), 2000);
    } catch {
      setCopiedKey('');
    }
  }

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

  const technicalFields = [
    ['Phương thức đăng nhập', session.runtime?.authMode ?? 'OpenID Connect'],
    ['Phiên bản hệ thống', session.runtime ? `${session.runtime.version}${session.runtime.buildSha ? ` (${session.runtime.buildSha})` : ''}` : 'Chưa xác định'],
    ['Chế độ vận hành', session.runtime?.deploymentMode ?? 'Chưa xác định'],
    ['Chế độ kết nối nền tảng', session.runtime?.providerExecutionMode ?? 'Chưa xác định'],
  ];

  const settingsTabs: readonly { readonly id: 'general' | 'members' | 'crm' | 'advanced'; readonly label: string }[] = [
    { id: 'general', label: 'Tổng quan không gian' },
    ...(canManage ? [
      { id: 'members' as const, label: 'Nhân sự & Phân quyền' },
      { id: 'crm' as const, label: 'Cấu hình CRM' },
    ] : []),
    { id: 'advanced', label: 'Quản trị kỹ thuật' },
  ];

  return (
    <div className="space-y-6 pb-8" data-testid="settings-page">
      <PageHeader
        title="Cài đặt không gian làm việc"
        meta={<StatusChip label={roleText} tone={roleBadgeTone(session.context?.role)} />}
      />

      <nav role="tablist" aria-label="Phân mục Cài đặt" className="flex flex-wrap gap-6 border-b border-border" data-testid="settings-tabs">
        {settingsTabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`settings-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`-mb-px border-b-2 px-1 pb-2.5 text-sm transition-colors ${
                active
                  ? 'border-primary font-semibold text-primary'
                  : 'border-transparent font-medium text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* Tab 1: Không gian làm việc */}
      {activeTab === 'general' && (
        <section aria-labelledby="settings-workspace-heading" className="space-y-5">
          <h2 id="settings-workspace-heading" className="sr-only">
            Tổng quan không gian làm việc
          </h2>

          <Card className="shadow-panel" data-testid="workspace-identity-summary">
            <CardContent className="pt-5">
              <ErrorNotice message={error} />
              <dl className="grid gap-5 sm:grid-cols-3">
                <div className="min-w-0">
                  <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
                    Không gian làm việc
                  </dt>
                  <dd className="mt-1 truncate text-sm font-semibold text-foreground" data-testid="settings-workspace-name">
                    {workspaceName}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <UserRound className="size-3.5 shrink-0" aria-hidden="true" />
                    Tài khoản hiện tại
                  </dt>
                  <dd className="mt-1 truncate text-sm font-semibold text-foreground" data-testid="settings-user-display-name">
                    {userName}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted-foreground">Vai trò hiệu lực</dt>
                  <dd className="mt-1.5">
                    <StatusChip label={roleText} tone={roleBadgeTone(session.context?.role)} />
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <WorkspaceOnboardingCard />
        </section>
      )}

      {/* Tab 2: Nhân sự & Phân quyền */}
      {activeTab === 'members' && canManage && (
        <section aria-labelledby="settings-members-heading" className="space-y-4">
          <h2 id="settings-members-heading" className="sr-only">
            Nhân sự &amp; Phân quyền
          </h2>
          <EnterpriseGovernancePanel />
          <WorkspaceMembersPanel />
          <ResourceScopeAndOffboardingPanel />
        </section>
      )}

      {/* Tab 3: Cấu hình CRM */}
      {activeTab === 'crm' && canManage && (
        <section aria-labelledby="settings-crm-heading" className="space-y-3">
          <h2 id="settings-crm-heading" className="sr-only">
            Cấu hình CRM
          </h2>
          <CrmWorkspaceConfigPanel />
        </section>
      )}

      {/* Tab 4: Quản trị kỹ thuật (Nâng cao) */}
      {activeTab === 'advanced' && (
        <section aria-labelledby="settings-technical-heading" className="space-y-4">
          <h2 id="settings-technical-heading" className="sr-only">
            Quản trị kỹ thuật &amp; Phiên đăng nhập
          </h2>
          <Card className="shadow-panel" data-testid="session-technical-details">
            <CardContent className="space-y-5 pt-5">
              <div className="space-y-3">
                <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Mã định danh phiên &amp; tài khoản
                </h3>
                <dl className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border bg-muted/20 p-3">
                    <dt className="text-[11px] text-muted-foreground">Workspace ID</dt>
                    <dd className="mt-1 flex items-center justify-between gap-2">
                      <code className="truncate font-mono text-xs text-foreground" data-testid="technical-workspace-id">
                        {session.context?.workspaceId ?? 'Chưa xác định'}
                      </code>
                      {session.context?.workspaceId && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 shrink-0 px-2 text-xs"
                          onClick={() => void copyTechnicalId('workspace', session.context?.workspaceId)}
                          data-testid="copy-workspace-id-btn"
                        >
                          {copiedKey === 'workspace' ? <Check className="mr-1 size-3.5 text-emerald-600" aria-hidden="true" /> : <Copy className="mr-1 size-3.5" aria-hidden="true" />}
                          {copiedKey === 'workspace' ? 'Đã chép' : 'Sao chép'}
                        </Button>
                      )}
                    </dd>
                  </div>

                  <div className="rounded-lg border bg-muted/20 p-3">
                    <dt className="text-[11px] text-muted-foreground">User ID</dt>
                    <dd className="mt-1 flex items-center justify-between gap-2">
                      <code className="truncate font-mono text-xs text-foreground" data-testid="technical-user-id">
                        {session.context?.userId ?? 'Chưa xác định'}
                      </code>
                      {session.context?.userId && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 shrink-0 px-2 text-xs"
                          onClick={() => void copyTechnicalId('user', session.context?.userId)}
                          data-testid="copy-user-id-btn"
                        >
                          {copiedKey === 'user' ? <Check className="mr-1 size-3.5 text-emerald-600" aria-hidden="true" /> : <Copy className="mr-1 size-3.5" aria-hidden="true" />}
                          {copiedKey === 'user' ? 'Đã chép' : 'Sao chép'}
                        </Button>
                      )}
                    </dd>
                  </div>
                </dl>
              </div>

              {canManage && (
                <div className="space-y-3 border-t border-border/70 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Chẩn đoán phiên làm việc
                    </h3>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      title={busy ? 'Đang xử lý yêu cầu phiên…' : 'Kiểm tra lại trạng thái phiên đăng nhập'}
                      onClick={() => void run('refresh')}
                    >
                      <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" /> Kiểm tra phiên
                    </Button>
                  </div>
                  <dl className="grid gap-3 sm:grid-cols-2">
                    {technicalFields.map(([label, value]) => (
                      <div key={label} className="rounded-lg border bg-muted/20 px-3 py-2">
                        <dt className="text-[11px] text-muted-foreground">{label}</dt>
                        <dd className="mt-0.5 break-all text-xs font-medium text-foreground">{value ?? 'Chưa xác định'}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              <div className="space-y-4 border-t border-border/70 pt-4" data-testid="logout-boundary-card">
                <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Ranh giới phiên và đăng xuất
                </h3>
                <ErrorNotice message={ssoError} />
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs leading-5 text-amber-950">
                  <p className="flex items-center gap-1.5 font-semibold">
                    <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                    Đăng xuất người dùng không thu hồi kết nối nhà cung cấp bên ngoài.
                  </p>
                  <p className="mt-1">
                    Các kết nối nền tảng (Pancake, Ads, CRM) sử dụng thông tin xác thực cấp không gian làm việc độc lập với phiên đăng nhập của từng người dùng. Muốn ngắt hoặc thu hồi kết nối nền tảng, hãy thực hiện trực tiếp tại Trung tâm tích hợp.
                  </p>
                </div>

                {/* Logout boundary (§11): Đăng xuất phiên North Start (BFF) via POST /v1/auth/logout vs Keycloak SSO via POST /v1/auth/logout-sso */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-lg border bg-background p-4">
                    <h4 className="text-sm font-semibold">Đăng xuất phiên North Start</h4>
                    <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
                      Chỉ kết thúc phiên trình duyệt cục bộ tại North Start. Các kết nối nhà cung cấp bên ngoài vẫn tiếp tục chạy an toàn.
                    </p>
                    <Button className="mt-3" variant="outline" size="sm" disabled={busy} onClick={() => void run('logout')}>
                      <LogOut className="mr-1.5 size-3.5" aria-hidden="true" /> Đăng xuất phiên North Start
                    </Button>
                  </div>

                  <div className="rounded-lg border bg-background p-4">
                    <h4 className="text-sm font-semibold">Đăng xuất hoàn toàn khỏi Keycloak SSO</h4>
                    <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
                      Kết thúc phiên North Start và chuyển hướng tới hệ thống đăng nhập tập trung (Keycloak SSO) để đóng phiên trên toàn hệ thống.
                    </p>
                    <Button className="mt-3" variant="destructive" size="sm" disabled={busy} onClick={() => void logoutKeycloakSso()}>
                      <LogOut className="mr-1.5 size-3.5" aria-hidden="true" /> {ssoPending ? 'Đang đăng xuất SSO…' : 'Đăng xuất hoàn toàn khỏi Keycloak SSO'}
                    </Button>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </section>
      )}
    </div>
  );
}
