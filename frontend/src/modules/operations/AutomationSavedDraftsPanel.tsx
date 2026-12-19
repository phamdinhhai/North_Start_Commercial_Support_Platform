import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Pause, Play, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { northStart, useSession } from '@/providers/north-start';

export interface DurableAutomationDraftDto {
  readonly draftId: string;
  readonly version: number;
  readonly activated: boolean;
  readonly activationState?: 'DRAFT_INACTIVE' | 'ACTIVATED' | 'PAUSED';
  readonly matchedRuleKey: string;
  readonly displayName: string;
  readonly thresholdMinutes: number;
  readonly severity: string;
  readonly prompt: string;
  readonly createdAt: string;
}

/**
 * W08-05 Durable PostgreSQL Saved Automation Drafts List (migration 094).
 * Reloads persisted drafts from GET /v1/automation/drafts across page reload & server restart,
 * and allows explicit Admin/Manager Activate and Pause with audit receipt.
 */
export function AutomationSavedDraftsPanel({
  refreshSignal = 0,
}: {
  readonly refreshSignal?: number;
}) {
  const { generation } = useSession();
  const [items, setItems] = useState<readonly DurableAutomationDraftDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await northStart.request<{ items?: DurableAutomationDraftDto[] }>('/v1/automation/drafts', {
        redirectOnForbidden: false,
      });
      setItems(Array.isArray(res.items) ? res.items : []);
    } catch {
      setError('Không thể tải danh sách bản nháp tự động hóa đã lưu.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [generation, refreshSignal, load]);

  async function activate(draft: DurableAutomationDraftDto) {
    if (busyId) return;
    setBusyId(draft.draftId);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/automation/drafts/${encodeURIComponent(draft.draftId)}/activate`, {
        method: 'POST',
        body: JSON.stringify({ confirmActivation: true, runEvaluationNow: false }),
        redirectOnForbidden: false,
      });
      setNotice(`Đã kích hoạt tường minh bản nháp "${draft.displayName}" (v${draft.version}).`);
      await load();
    } catch {
      setError('Không thể kích hoạt bản nháp (kiểm tra quyền Admin/Manager hoặc công tắc khẩn cấp).');
    } finally {
      setBusyId(null);
    }
  }

  async function pause(draft: DurableAutomationDraftDto) {
    if (busyId) return;
    setBusyId(draft.draftId);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/automation/drafts/${encodeURIComponent(draft.draftId)}/pause`, {
        method: 'POST',
        body: JSON.stringify({}),
        redirectOnForbidden: false,
      });
      setNotice(`Đã tạm dừng bản nháp "${draft.displayName}" (v${draft.version}).`);
      await load();
    } catch {
      setError('Không thể tạm dừng bản nháp này.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section
      className="rounded-lg border border-border bg-card p-3 space-y-2.5 text-xs"
      data-testid="automation-saved-drafts-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-[#17233B]">Bản nháp quy tắc bền vững trong PostgreSQL ({items.length})</p>
        <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`size-3 ${loading ? 'animate-spin' : ''}`} /> Tải lại
        </Button>
      </div>

      {notice && (
        <p role="status" className="flex items-center gap-1.5 rounded bg-emerald-50 px-2.5 py-1.5 text-emerald-900">
          <CheckCircle2 className="size-3.5 shrink-0" /> {notice}
        </p>
      )}
      {error && <p role="alert" className="rounded bg-rose-50 px-2.5 py-1.5 text-rose-800">{error}</p>}

      {items.length === 0 ? (
        <p className="text-muted-foreground">
          {loading ? 'Đang tải bản nháp…' : 'Chưa có bản nháp nào được lưu bền vững.'}
        </p>
      ) : (
        <ul className="divide-y divide-border/70">
          {items.map((d) => {
            const isActive = d.activated || d.activationState === 'ACTIVATED';
            return (
              <li key={d.draftId} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid={`saved-draft-${d.draftId}`}>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-[#17233B]">{d.displayName}</span>
                    <Badge variant="outline">v{d.version}</Badge>
                    <Badge variant={isActive ? 'secondary' : 'outline'}>
                      {isActive ? 'Đang bật' : d.activationState === 'PAUSED' ? 'Đã tạm dừng' : 'Nháp (chưa bật)'}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground">
                    Quy tắc: {d.matchedRuleKey} · Ngưỡng: {d.thresholdMinutes} phút · Mức: {d.severity}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {!isActive ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="default"
                      className="h-7 gap-1 text-xs"
                      disabled={busyId === d.draftId}
                      onClick={() => void activate(d)}
                      data-testid={`activate-saved-draft-${d.draftId}`}
                    >
                      <Play className="size-3" /> Kích hoạt
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 text-xs"
                      disabled={busyId === d.draftId}
                      onClick={() => void pause(d)}
                      data-testid={`pause-saved-draft-${d.draftId}`}
                    >
                      <Pause className="size-3" /> Tạm dừng
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
