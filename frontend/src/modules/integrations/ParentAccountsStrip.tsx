import { useEffect, useState } from 'react';
import { FolderPlus, RefreshCw, ShieldOff, Users } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import { SyncProgressBar } from '@/design-system/pdx-primitives';
import { northStart } from '@/providers/north-start';

export interface ParentAccountSummary {
  readonly id: string;
  readonly providerFamily: string;
  readonly connectorId: string;
  readonly principalLabel: string;
  readonly lifecycleState: string;
  readonly executionMode: 'synthetic' | 'live';
  readonly discoveredCount: number;
  readonly boundCount?: number;
  readonly selectedCount?: number;
  readonly lastSyncedAt?: string | null;
  readonly lastErrorCode: string | null;
  readonly grantId?: string | null;
}

const LIFECYCLE_LABELS: Readonly<Record<string, { readonly label: string; readonly tone: 'success' | 'warning' | 'danger' | 'info' }>> = {
  ACTIVE: { label: 'Đang hoạt động', tone: 'success' },
  AUTHENTICATED: { label: 'Đã xác thực', tone: 'info' },
  RESOURCE_SELECTION_REQUIRED: { label: 'Chờ chọn nguồn', tone: 'warning' },
  DISCOVERY_FAILED_RETRYABLE: { label: 'Lỗi khám phá · Thử lại được', tone: 'warning' },
  REFRESH_REQUIRED: { label: 'Cần làm mới phiên', tone: 'warning' },
  REAUTHORIZATION_REQUIRED: { label: 'Cần đăng nhập lại', tone: 'danger' },
  DEGRADED: { label: 'Gián đoạn tạm thời', tone: 'warning' },
  REVOKED: { label: 'Đã ngắt kết nối', tone: 'danger' },
};

const FAMILY_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  meta: 'Meta Ads',
  tiktok: 'TikTok Ads',
  'google-ads': 'Google Ads',
  pancake: 'Pancake',
  'zalo-oa': 'Zalo OA',
};

function formatSyncTime(iso?: string | null): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
}

export function ParentAccountsStrip({
  enabled,
  revision,
  onManageAccount,
  onRevoked,
}: {
  readonly enabled: boolean;
  readonly revision: number;
  readonly onManageAccount?: (account: ParentAccountSummary) => void;
  readonly onRevoked: () => void;
}) {
  const [accounts, setAccounts] = useState<readonly ParentAccountSummary[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'discover' | 'revoke' | null>(null);

  useEffect(() => {
    if (!enabled) { setAccounts([]); return; }
    let alive = true;
    const controller = new AbortController();
    northStart.request<{ items?: readonly ParentAccountSummary[]; accounts?: readonly ParentAccountSummary[] }>(
      '/v1/integrations/accounts',
      { signal: controller.signal, redirectOnForbidden: false },
    ).then((res) => {
      if (alive) setAccounts(res.items ?? res.accounts ?? []);
    }).catch(() => {
      if (alive) setAccounts([]);
    });
    return () => { alive = false; controller.abort(); };
  }, [enabled, revision]);

  if (!enabled || accounts.length === 0) return null;

  async function discoverMore(accountId: string) {
    if (busyId) return;
    setBusyId(accountId);
    setBusyAction('discover');
    try {
      await northStart.request(`/v1/integrations/accounts/${encodeURIComponent(accountId)}/discover`, {
        method: 'POST',
        body: '{}',
        redirectOnForbidden: false,
      });
      onRevoked();
    } catch {
      // Refresh list to reflect latest lifecycle state
      onRevoked();
    } finally {
      setBusyId(null);
      setBusyAction(null);
    }
  }

  async function revokeAccount(accountId: string) {
    if (busyId || !window.confirm('Ngắt kết nối tài khoản nền tảng này và toàn bộ nguồn dữ liệu con đang liên kết?')) return;
    setBusyId(accountId);
    setBusyAction('revoke');
    try {
      await northStart.request(`/v1/integrations/accounts/${encodeURIComponent(accountId)}/revoke`, {
        method: 'POST',
        body: '{}',
        redirectOnForbidden: false,
      });
      onRevoked();
    } catch {
      // Best-effort refresh handled by caller
    } finally {
      setBusyId(null);
      setBusyAction(null);
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs" data-testid="connected-parent-accounts">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-2.5">
        <p className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <Users className="size-3.5 text-primary" aria-hidden="true" />
          Tài khoản nền tảng đã kết nối ({accounts.length})
        </p>
        <span className="text-[11px] text-muted-foreground">Quản lý nhiều nguồn dữ liệu trên cùng một tài khoản đã xác thực</span>
      </div>
      <ul className="divide-y divide-border/70">
        {accounts.map((acc) => {
          const badge = LIFECYCLE_LABELS[acc.lifecycleState] ?? { label: acc.lifecycleState, tone: 'info' as const };
          const boundCount = acc.boundCount ?? acc.selectedCount ?? 0;
          const platformLabel = FAMILY_DISPLAY_NAMES[acc.providerFamily] ?? acc.providerFamily;
          const lastSynced = formatSyncTime(acc.lastSyncedAt);
          const isBusy = busyId === acc.id;
          return (
            <li key={acc.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs" data-testid={`parent-account-row-${acc.id}`}>
              <div className="flex min-w-0 items-center gap-3">
                <PlatformLogo platform={acc.connectorId || acc.providerFamily} size="sm" framed />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-semibold text-foreground">{acc.principalLabel}</span>
                    <StatusChip label={badge.label} tone={badge.tone} />
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {platformLabel} · Đã bật {boundCount} / {acc.discoveredCount} nguồn dữ liệu
                    {lastSynced ? ` · Đồng bộ gần nhất: ${lastSynced}` : ''}
                  </p>
                  {acc.discoveredCount > 0 && (
                    <div className="mt-2 max-w-xs">
                      <SyncProgressBar
                        completed={boundCount}
                        total={acc.discoveredCount}
                        caption={`Đã kích hoạt ${boundCount}/${acc.discoveredCount} nguồn khả dụng · chỉ đọc`}
                      />
                    </div>
                  )}
                </div>
              </div>
              {acc.lifecycleState !== 'REVOKED' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {onManageAccount && (
                    <Button type="button" size="sm" variant="default" disabled={isBusy} onClick={() => onManageAccount(acc)} data-testid={`manage-parent-account-${acc.id}`}>
                      <FolderPlus className="mr-1.5 size-3.5" aria-hidden="true" />
                      Quản lý / Thêm nguồn
                    </Button>
                  )}
                  <Button type="button" size="sm" variant="outline" disabled={isBusy} onClick={() => void discoverMore(acc.id)} data-testid={`discover-parent-account-${acc.id}`}>
                    <RefreshCw className={`mr-1.5 size-3.5 ${isBusy && busyAction === 'discover' ? 'animate-spin' : ''}`} aria-hidden="true" />
                    {isBusy && busyAction === 'discover' ? 'Đang tìm…' : 'Khám phá thêm'}
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={isBusy} onClick={() => void revokeAccount(acc.id)} data-testid={`revoke-parent-account-${acc.id}`}>
                    <ShieldOff className="mr-1.5 size-3.5" aria-hidden="true" />
                    {isBusy && busyAction === 'revoke' ? 'Đang ngắt…' : 'Ngắt kết nối'}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
