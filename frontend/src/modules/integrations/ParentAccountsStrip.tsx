import { useEffect, useState } from 'react';
import { ShieldOff, Users } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import { northStart } from '@/providers/north-start';

export interface ParentAccountSummary {
  readonly id: string;
  readonly providerFamily: string;
  readonly connectorId: string;
  readonly principalLabel: string;
  readonly lifecycleState: string;
  readonly executionMode: 'synthetic' | 'live';
  readonly discoveredCount: number;
  readonly selectedCount: number;
  readonly lastErrorCode: string | null;
}

const LIFECYCLE_LABELS: Readonly<Record<string, { readonly label: string; readonly tone: 'success' | 'warning' | 'danger' | 'info' }>> = {
  ACTIVE: { label: 'Đang hoạt động', tone: 'success' },
  AUTHENTICATED: { label: 'Đã xác thực', tone: 'info' },
  RESOURCE_SELECTION_REQUIRED: { label: 'Chờ chọn nguồn', tone: 'warning' },
  DISCOVERY_FAILED_RETRYABLE: { label: 'Lỗi khám phá · Thử lại được', tone: 'warning' },
  REFRESH_REQUIRED: { label: 'Cần làm mới token', tone: 'warning' },
  REAUTHORIZATION_REQUIRED: { label: 'Cần đăng nhập lại', tone: 'danger' },
  DEGRADED: { label: 'Gián đoạn tạm thời', tone: 'warning' },
  REVOKED: { label: 'Đã ngắt kết nối', tone: 'danger' },
};

export function ParentAccountsStrip({
  enabled,
  revision,
  onRevoked,
}: {
  readonly enabled: boolean;
  readonly revision: number;
  readonly onRevoked: () => void;
}) {
  const [accounts, setAccounts] = useState<readonly ParentAccountSummary[]>([]);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) { setAccounts([]); return; }
    let alive = true;
    const controller = new AbortController();
    northStart.request<{ accounts?: readonly ParentAccountSummary[] }>('/v1/integrations/accounts', {
      signal: controller.signal,
      redirectOnForbidden: false,
    }).then((res) => {
      if (alive) setAccounts(res.accounts ?? []);
    }).catch(() => {
      if (alive) setAccounts([]);
    });
    return () => { alive = false; controller.abort(); };
  }, [enabled, revision]);

  if (!enabled || accounts.length === 0) return null;

  async function revokeAccount(accountId: string) {
    if (revokingId || !window.confirm('Ngắt kết nối tài khoản cha và toàn bộ nguồn dữ liệu con thuộc tài khoản này?')) return;
    setRevokingId(accountId);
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
      setRevokingId(null);
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs" data-testid="connected-parent-accounts">
      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-2.5">
        <p className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <Users className="size-3.5 text-primary" aria-hidden="true" />
          Tài khoản nền tảng đã kết nối ({accounts.length})
        </p>
        <span className="text-[11px] text-muted-foreground">Account-first · Quản lý nhiều nguồn trên một phiên xác thực</span>
      </div>
      <ul className="divide-y divide-border/70">
        {accounts.map((acc) => {
          const badge = LIFECYCLE_LABELS[acc.lifecycleState] ?? { label: acc.lifecycleState, tone: 'info' as const };
          return (
            <li key={acc.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
              <div className="flex min-w-0 items-center gap-3">
                <PlatformLogo platform={acc.connectorId || acc.providerFamily} size="sm" framed />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-semibold text-foreground">{acc.principalLabel}</span>
                    <StatusChip label={badge.label} tone={badge.tone} />
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Đã bật {acc.selectedCount} / {acc.discoveredCount} nguồn dữ liệu · {acc.connectorId}
                  </p>
                </div>
              </div>
              {acc.lifecycleState !== 'REVOKED' && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={revokingId === acc.id}
                  onClick={() => void revokeAccount(acc.id)}
                >
                  <ShieldOff className="mr-1.5 size-3.5" aria-hidden="true" />
                  {revokingId === acc.id ? 'Đang ngắt…' : 'Ngắt tài khoản'}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
