import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorNotice } from '@/app/shared';
import { northStart, useSession } from '@/providers/north-start';
import {
  formatDateTimeVi,
  type AutomationGovernedActionRecord,
  type AutomationGovernedActionsListResponse,
  type AutomationGovernedActionStatus,
  type AutomationSyncCompletedResponse,
} from '@/api/w4-types';

const STATUS_FILTERS: ReadonlyArray<{ readonly value: 'all' | AutomationGovernedActionStatus; readonly label: string }> = [
  { value: 'all', label: 'Tất cả' },
  { value: 'open', label: 'Đang mở' },
  { value: 'resolved', label: 'Đã hoàn tất' },
  { value: 'cancelled', label: 'Đã hủy' },
];

const ACTION_STATUS_LABELS: Readonly<Record<AutomationGovernedActionStatus, string>> = {
  open: 'Đang mở',
  resolved: 'Đã hoàn tất',
  cancelled: 'Đã hủy',
};

export interface WorkflowGovernedActionsSectionProps {
  readonly refreshSignal: number;
}

/**
 * AIX-01 / AUT-01 (GR02-G-05 / GR02-G-03): Governed Automation Action Queue & Execution Evidence.
 * Exposes `GET /v1/automation/actions`, `POST /v1/automation/actions/sync`, resolve & cancel.
 */
export function WorkflowGovernedActionsSection({ refreshSignal }: WorkflowGovernedActionsSectionProps) {
  const { generation } = useSession();
  const [statusFilter, setStatusFilter] = useState<'all' | AutomationGovernedActionStatus>('all');
  const [items, setItems] = useState<AutomationGovernedActionRecord[]>([]);
  const [workerTopology, setWorkerTopology] = useState<string>('single_worker_verified');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activePrompt, setActivePrompt] = useState<{ readonly findingId: string; readonly kind: 'resolve' | 'cancel' } | null>(null);
  const [promptText, setPromptText] = useState('');
  const [localRev, setLocalRev] = useState(0);
  const epochRef = useRef(0);

  useEffect(() => {
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    const controller = new AbortController();
    setLoading(true);
    setError('');

    const qs = statusFilter === 'all' ? '' : `?status=${encodeURIComponent(statusFilter)}`;
    northStart
      .request<AutomationGovernedActionsListResponse>(`/v1/automation/actions${qs}`, {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then((resp) => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        setItems([...(resp.items ?? [])]);
        setWorkerTopology(resp.workerTopology || 'single_worker_verified');
      })
      .catch((cause: any) => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        if (cause?.name === 'AbortError') return;
        setError(cause?.message || 'Không thể tải danh sách hành động tự động hóa được kiểm soát.');
      })
      .finally(() => {
        if (token === epochRef.current && ticket === northStart.generation) setLoading(false);
      });

    return () => {
      epochRef.current += 1;
      controller.abort();
    };
  }, [statusFilter, refreshSignal, localRev, generation]);

  async function syncCompleted() {
    setBusy('sync');
    setError('');
    setNotice('');
    try {
      const resp = await northStart.request<AutomationSyncCompletedResponse>('/v1/automation/actions/sync', {
        method: 'POST',
        body: JSON.stringify({}),
        redirectOnForbidden: false,
      });
      setNotice(`Đã đối soát ${resp.syncedCount} hành động hoàn tất với WorkItem thực tế.`);
      setLocalRev((v) => v + 1);
    } catch (cause: any) {
      setError(cause?.message || 'Không thể đối soát trạng thái WorkItem.');
    } finally {
      setBusy(null);
    }
  }

  async function submitDecision(findingId: string, kind: 'resolve' | 'cancel') {
    const trimmed = promptText.trim();
    if (trimmed.length < 3) {
      setError(kind === 'resolve' ? 'Nhập bằng chứng hoàn tất (tối thiểu 3 ký tự).' : 'Nhập lý do hủy (tối thiểu 3 ký tự).');
      return;
    }
    setBusy(`${kind}:${findingId}`);
    setError('');
    setNotice('');
    try {
      const path = `/v1/automation/actions/${encodeURIComponent(findingId)}/${kind}`;
      const body = kind === 'resolve' ? { resolutionEvidence: trimmed } : { reason: trimmed };
      await northStart.request<AutomationGovernedActionRecord>(path, {
        method: 'POST',
        body: JSON.stringify(body),
        redirectOnForbidden: false,
      });
      setActivePrompt(null);
      setPromptText('');
      setNotice(kind === 'resolve' ? 'Đã xác nhận hoàn tất hành động và ghi kiểm toán.' : 'Đã hủy hành động tự động hóa và ghi kiểm toán.');
      setLocalRev((v) => v + 1);
    } catch (cause: any) {
      setError(cause?.message || 'Không thể cập nhật trạng thái hành động.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card data-testid="automation-governed-actions-card">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-4 text-teal-700" aria-hidden="true" />
            Hành động tự động hóa & Bằng chứng thực thi (Governed Actions)
          </CardTitle>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span>Đối soát trực tiếp với PilotWorkItem thực tế</span>
            <Badge variant="outline" className="font-mono text-[10px]" data-testid="automation-worker-topology">
              topology: {workerTopology}
            </Badge>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1" role="group" aria-label="Lọc trạng thái hành động">
            {STATUS_FILTERS.map((opt) => (
              <Button
                key={opt.value}
                type="button"
                size="sm"
                variant={statusFilter === opt.value ? 'default' : 'outline'}
                className="h-7 px-2.5 text-xs"
                onClick={() => setStatusFilter(opt.value)}
                data-testid={`automation-action-filter-${opt.value}`}
              >
                {opt.label}
              </Button>
            ))}
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy !== null || loading}
            onClick={() => void syncCompleted()}
            data-testid="automation-sync-actions-button"
          >
            <RefreshCw className={`mr-1.5 size-3.5 ${busy === 'sync' ? 'animate-spin' : ''}`} />
            Đối soát WorkItem
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-3 text-xs" aria-busy={loading}>
        <ErrorNotice message={error} />
        {notice && (
          <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-950">
            {notice}
          </p>
        )}
        {loading && <p className="py-3 text-muted-foreground">Đang tải danh sách hành động kiểm soát…</p>}
        {!loading && items.length === 0 && (
          <EmptyState title="Chưa có hành động tự động hóa nào trong bộ lọc này">
            Khi quy tắc phát hiện Lead chưa phân công hoặc WorkItem quá hạn, hành động tạo WorkItem nội bộ và bằng chứng thực thi sẽ hiển thị tại đây.
          </EmptyState>
        )}
        {!loading && items.length > 0 && (
          <ul className="space-y-2.5" data-testid="automation-actions-list">
            {items.map((action) => {
              const isPrompting = activePrompt?.findingId === action.findingId;
              return (
                <li key={action.findingId} className="rounded-lg border bg-background p-3 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-foreground">{action.title}</span>
                        <Badge variant={action.status === 'open' ? 'secondary' : 'outline'}>
                          {ACTION_STATUS_LABELS[action.status]}
                        </Badge>
                        <Badge variant="outline" className="font-mono text-[10px]">{action.ruleKey}</Badge>
                        <Badge variant="outline" className="text-[10px]">
                          {action.workItemCreationMode === 'authoritative_pilot_work_item'
                            ? 'WorkItem chính thức'
                            : 'Đề xuất kiểm toán (audit_proposal_only)'}
                        </Badge>
                      </div>
                      <p className="text-muted-foreground">{action.summary}</p>
                      <p className="text-[11px] text-muted-foreground">
                        Tạo lúc: {formatDateTimeVi(action.createdAt)}
                        {action.workItemId ? ` · WorkItem: ${action.workItemId}` : ''}
                        {action.workItemStatus ? ` (${action.workItemStatus})` : ''}
                        {action.workItemAssignedActor ? ` · Phụ trách: ${action.workItemAssignedActor}` : ''}
                      </p>
                      {action.resolutionEvidence && (
                        <p className="rounded bg-emerald-50/70 px-2 py-1 text-[11px] text-emerald-950">
                          Bằng chứng hoàn tất ({action.resolvedBy ?? 'operator'}): {action.resolutionEvidence}
                        </p>
                      )}
                      {action.cancellationReason && (
                        <p className="rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-800">
                          Lý do hủy ({action.cancelledBy ?? 'operator'}): {action.cancellationReason}
                        </p>
                      )}
                    </div>

                    {action.status === 'open' && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy !== null}
                          onClick={() => {
                            setActivePrompt({ findingId: action.findingId, kind: 'resolve' });
                            setPromptText('');
                          }}
                          data-testid={`automation-resolve-trigger-${action.findingId}`}
                        >
                          <CheckCircle2 className="mr-1 size-3.5 text-emerald-700" /> Hoàn tất
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busy !== null}
                          onClick={() => {
                            setActivePrompt({ findingId: action.findingId, kind: 'cancel' });
                            setPromptText('');
                          }}
                          data-testid={`automation-cancel-trigger-${action.findingId}`}
                        >
                          <XCircle className="mr-1 size-3.5 text-rose-700" /> Hủy
                        </Button>
                      </div>
                    )}
                  </div>

                  {isPrompting && activePrompt && (
                    <div className="flex flex-wrap items-center gap-2 border-t pt-2">
                      <Input
                        className="h-8 flex-1 min-w-[220px] text-xs"
                        placeholder={
                          activePrompt.kind === 'resolve'
                            ? 'Nhập bằng chứng đã xử lý...'
                            : 'Nhập lý do hủy hành động...'
                        }
                        value={promptText}
                        onChange={(e) => setPromptText(e.target.value)}
                        data-testid="automation-action-decision-input"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy !== null}
                        onClick={() => void submitDecision(action.findingId, activePrompt.kind)}
                        data-testid="automation-action-decision-submit"
                      >
                        Xác nhận
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setActivePrompt(null)}
                      >
                        Đóng
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
