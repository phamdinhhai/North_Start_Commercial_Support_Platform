import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, Edit3, History } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/app/shared';
import { northStart, useSession } from '@/providers/north-start';
import {
  formatDateTimeVi,
  type CopilotCorrectionListResponse,
  type CopilotCorrectionRecord,
  type CopilotGenerationMode,
} from '@/api/w4-types';

export interface CopilotCorrectionSectionProps {
  readonly leadId: string;
  readonly originalDraft: string;
  readonly generationMode: CopilotGenerationMode;
  readonly sourceDocumentIds: readonly string[];
}

/**
 * AIX-01 (GR02-G-05): Inline human review & append-only correction submission for Copilot drafts.
 * Strictly I-03 draft-only: never sends outbound messages or mutates commercial state.
 */
export function CopilotCorrectionSection({
  leadId,
  originalDraft,
  generationMode,
  sourceDocumentIds,
}: CopilotCorrectionSectionProps) {
  const { generation } = useSession();
  const [history, setHistory] = useState<CopilotCorrectionRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [editing, setEditing] = useState(false);
  const [correctedDraft, setCorrectedDraft] = useState(originalDraft);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const epochRef = useRef(0);

  useEffect(() => {
    setCorrectedDraft(originalDraft);
    setEditing(false);
    setNotice('');
    setError('');
  }, [leadId, originalDraft]);

  useEffect(() => {
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    const controller = new AbortController();
    setLoadingHistory(true);

    northStart
      .request<CopilotCorrectionListResponse>(`/v1/copilot/corrections/${encodeURIComponent(leadId)}`, {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then((resp) => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        setHistory([...(resp.items ?? [])]);
      })
      .catch(() => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        setHistory([]);
      })
      .finally(() => {
        if (token === epochRef.current && ticket === northStart.generation) {
          setLoadingHistory(false);
        }
      });

    return () => {
      epochRef.current += 1;
      controller.abort();
    };
  }, [leadId, generation]);

  async function submitCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const trimmed = correctedDraft.trim();
    if (!trimmed) {
      setError('Nội dung nháp đã hiệu chỉnh không được để trống.');
      return;
    }
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setSubmitting(true);
    setError('');
    setNotice('');

    try {
      const saved = await northStart.request<CopilotCorrectionRecord>('/v1/copilot/corrections', {
        method: 'POST',
        body: JSON.stringify({
          leadId,
          originalDraft: originalDraft.trim() || 'UNKNOWN',
          correctedDraft: trimmed,
          generationMode,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
          sourceDocumentIds: sourceDocumentIds.slice(0, 10),
        }),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setHistory((prev) => [...prev, saved]);
      setEditing(false);
      setReason('');
      setNotice('Đã ghi nhận bản hiệu chỉnh nháp vào nhật ký kiểm toán (I-03 — không tự gửi hay thay đổi Lead).');
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setError(
        cause?.status === 403
          ? 'Bạn không có quyền gửi phản hồi hiệu chỉnh nháp cho Lead này.'
          : cause?.message || 'Không thể lưu bản hiệu chỉnh nháp. Vui lòng thử lại.',
      );
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) {
        setSubmitting(false);
      }
    }
  }

  return (
    <div className="mt-3 border-t pt-3 space-y-2.5" data-testid="copilot-correction-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
          <History className="size-3.5" aria-hidden="true" />
          Hiệu chỉnh của nhân sự ({history.length})
        </p>
        {originalDraft && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setEditing((prev) => !prev);
              setError('');
            }}
            data-testid="copilot-toggle-correction-button"
          >
            <Edit3 className="mr-1.5 size-3.5" aria-hidden="true" />
            {editing ? 'Đóng khung hiệu chỉnh' : 'Hiệu chỉnh & Lưu góp ý nháp'}
          </Button>
        )}
      </div>

      <ErrorNotice message={error} />
      {notice && (
        <p role="status" className="flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-xs text-emerald-950" data-testid="copilot-correction-saved-notice">
          <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
          {notice}
        </p>
      )}

      {editing && (
        <form onSubmit={(e) => void submitCorrection(e)} className="space-y-2 rounded-md border bg-background p-3" data-testid="copilot-correction-form">
          <label className="block text-xs font-medium text-foreground">
            Nội dung phản hồi đã hiệu chỉnh (chỉ lưu kiểm toán I-03, không tự gửi)
            <textarea
              className="mt-1 w-full rounded-md border bg-background p-2 text-xs leading-5"
              rows={4}
              maxLength={4000}
              required
              value={correctedDraft}
              onChange={(e) => setCorrectedDraft(e.target.value)}
              data-testid="copilot-corrected-draft-input"
            />
          </label>
          <label className="block text-xs font-medium text-foreground">
            Lý do hiệu chỉnh (tuỳ chọn)
            <input
              type="text"
              className="mt-1 w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
              maxLength={500}
              placeholder="Ví dụ: Điều chỉnh văn phong hoặc bổ sung bước hẹn gọi lại"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              data-testid="copilot-correction-reason-input"
            />
          </label>
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" disabled={submitting} data-testid="copilot-submit-correction-button">
              {submitting ? 'Đang lưu hiệu chỉnh…' : 'Lưu bản hiệu chỉnh'}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={submitting} onClick={() => setEditing(false)}>
              Hủy
            </Button>
          </div>
        </form>
      )}

      {loadingHistory && <p className="text-xs text-muted-foreground">Đang tải lịch sử hiệu chỉnh…</p>}

      {!loadingHistory && history.length > 0 && (
        <ul className="space-y-2" data-testid="copilot-corrections-list">
          {history.map((item) => (
            <li key={item.correctionId} className="rounded-md border bg-background p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-medium text-foreground">{item.actorUserId}</span>
                <div className="flex items-center gap-1.5">
                  <Badge variant="outline" className="text-[10px]">{item.generationMode}</Badge>
                  <span className="text-[11px] text-muted-foreground">{formatDateTimeVi(item.recordedAt)}</span>
                </div>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-foreground">{item.correctedDraft}</p>
              {item.reason && <p className="mt-1 text-[11px] text-muted-foreground">Lý do: {item.reason}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
