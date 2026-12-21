import { useEffect, useState } from 'react';
import { AlertCircle, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { formatDateTimeVi } from '@/api/w4-types';
import { northStart, useSession } from '@/providers/north-start';

interface DeadLetterItem {
  readonly id: string;
  readonly ruleKey: string;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly retryCount: number;
  readonly maxRetries: number;
  readonly status: 'pending_retry' | 'dead_letter' | 'replayed' | 'dismissed';
  readonly createdAt: string;
}

const STATUS_META: Record<DeadLetterItem['status'], { readonly label: string; readonly tone: 'warning' | 'danger' | 'success' | 'neutral' }> = {
  pending_retry: { label: 'Chờ chạy lại', tone: 'warning' },
  dead_letter: { label: 'Cần xử lý lỗi', tone: 'danger' },
  replayed: { label: 'Đã chạy lại', tone: 'success' },
  dismissed: { label: 'Đã đóng', tone: 'neutral' },
};

/**
 * Automation Dead-Letter & Retry Queue Card (Wave H / P09).
 * Impeccable Operate mode: flat bordered surface, plain Vietnamese, real replay/dismiss actions.
 */
export function AutomationDeadLetterCard({ revision }: { readonly revision: number }) {
  const { generation } = useSession();
  const [items, setItems] = useState<readonly DeadLetterItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const res = await northStart.request<{ readonly items: readonly DeadLetterItem[] }>(
        '/v1/automation/dead-letters?limit=20',
        { redirectOnForbidden: false },
      );
      setItems(res.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chưa thể tải hàng đợi tác vụ tự động hóa bị lỗi.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [revision, generation]);

  async function act(id: string, action: 'replay' | 'dismiss') {
    setBusyId(id);
    setError('');
    try {
      await northStart.request(`/v1/automation/dead-letters/${encodeURIComponent(id)}/${action}`, {
        method: 'POST',
        body: '{}',
        redirectOnForbidden: false,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái tác vụ lỗi.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-5" data-testid="automation-dead-letter-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <AlertCircle className="size-4 text-amber-600" aria-hidden="true" />
          <h3 className="text-base font-semibold text-foreground">Hàng đợi tác vụ lỗi &amp; Chạy lại</h3>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load()}>
          <RefreshCw className={`mr-1.5 size-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Làm mới
        </Button>
      </div>

      <ErrorNotice message={error} />

      {loading ? (
        <p className="text-xs text-muted-foreground">Đang kiểm tra hàng đợi tác vụ lỗi…</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Không có lượt tự động hóa nào bị gián đoạn cần chạy lại.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">Thời điểm</th>
                <th scope="col" className="py-2 pr-3 font-medium">Quy tắc</th>
                <th scope="col" className="py-2 pr-3 font-medium">Trạng thái</th>
                <th scope="col" className="py-2 pr-3 font-medium">Số lần thử</th>
                <th scope="col" className="py-2 pr-3 font-medium">Nguyên nhân</th>
                <th scope="col" className="py-2 text-right font-medium">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((item) => {
                const meta = STATUS_META[item.status] ?? { label: item.status, tone: 'neutral' as const };
                const actionable = item.status === 'pending_retry' || item.status === 'dead_letter';
                return (
                  <tr key={item.id}>
                    <td className="py-2 pr-3 whitespace-nowrap tabular-nums">{formatDateTimeVi(item.createdAt)}</td>
                    <td className="py-2 pr-3 font-medium text-foreground">{item.ruleKey}</td>
                    <td className="py-2 pr-3"><StatusChip tone={meta.tone} label={meta.label} /></td>
                    <td className="py-2 pr-3 tabular-nums">{item.retryCount}/{item.maxRetries}</td>
                    <td className="py-2 pr-3 text-muted-foreground">{item.errorMessage}</td>
                    <td className="py-2 text-right whitespace-nowrap">
                      {actionable && (
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            disabled={busyId === item.id}
                            onClick={() => void act(item.id, 'replay')}
                          >
                            <RotateCcw className="mr-1 size-3" aria-hidden="true" /> Chạy lại
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs text-muted-foreground"
                            disabled={busyId === item.id}
                            onClick={() => void act(item.id, 'dismiss')}
                          >
                            <XCircle className="mr-1 size-3" aria-hidden="true" /> Bỏ qua
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
