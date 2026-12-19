import { useState } from 'react';
import { CheckCircle2, Edit3, Send, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart } from '@/providers/north-start';
import type { AgentActionProposalRecord } from '@/api/ai-center-types';

interface ExtendedProposalFields {
  readonly payloadSha256?: string | null;
  readonly expiresAt?: string | null;
}

/**
 * W08-06 Approval Inbox Integrity Drawer:
 * - Edit proposal title/rationale/payload (`POST /v1/ai-center/proposals/:id/edit`),
 *   which atomically invalidates any prior approval back to `pending_review`.
 * - Governed idempotent dispatch (`POST /v1/ai-center/proposals/:id/dispatch`)
 *   enforcing approval, expiry, payload hash integrity, kill-switch and audit receipt.
 */
export function ProposalDetailAndAuditDrawer({
  proposal,
  canManage,
  onMutated,
}: {
  readonly proposal: AgentActionProposalRecord & ExtendedProposalFields;
  readonly canManage: boolean;
  readonly onMutated: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(proposal.title);
  const [rationale, setRationale] = useState(proposal.rationale);
  const [payloadText, setPayloadText] = useState(() => JSON.stringify(proposal.payloadJson ?? {}, null, 2));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<string>('');

  async function saveEdit() {
    if (busy) return;
    let parsedPayload: Record<string, unknown>;
    try {
      const obj = JSON.parse(payloadText);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('JSON phải là object');
      parsedPayload = obj as Record<string, unknown>;
    } catch {
      setError('Payload JSON không hợp lệ.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await northStart.request<{ approvalInvalidated?: boolean }>(
        `/v1/ai-center/proposals/${encodeURIComponent(proposal.id)}/edit`,
        {
          method: 'POST',
          body: JSON.stringify({
            expectedVersion: proposal.version,
            title: title.trim(),
            rationale: rationale.trim(),
            payloadJson: parsedPayload,
          }),
          redirectOnForbidden: false,
        },
      );
      setEditing(false);
      onMutated(
        res.approvalInvalidated
          ? `Đã chỉnh sửa "${title.trim()}". Phê duyệt trước đó đã bị hủy tự động — cần duyệt lại trước khi thực thi.`
          : `Đã cập nhật nội dung đề xuất "${title.trim()}".`,
      );
    } catch (cause: unknown) {
      const msg = cause && typeof cause === 'object' && 'message' in cause ? String((cause as { message: unknown }).message) : '';
      setError(msg || 'Không thể chỉnh sửa đề xuất.');
    } finally {
      setBusy(false);
    }
  }

  async function dispatchApproved() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const idempotencyKey = `ui-dispatch:${proposal.id}:v${proposal.version}`;
      const res = await northStart.request<{ idempotentReplay?: boolean; payloadSha256?: string; receipt?: { dispatchedAt?: string; executionBoundary?: string } }>(
        `/v1/ai-center/proposals/${encodeURIComponent(proposal.id)}/dispatch`,
        {
          method: 'POST',
          body: JSON.stringify({ expectedVersion: proposal.version, idempotencyKey }),
          redirectOnForbidden: false,
        },
      );
      const rid = res.payloadSha256 ? res.payloadSha256.slice(0, 12) : idempotencyKey;
      setReceipt(`Biên nhận kiểm toán: ${rid}${res.idempotentReplay ? ' (idempotent replay)' : ''}`);
      onMutated(`Đã thực thi an toàn đề xuất "${proposal.title}" (biên nhận ${rid}).`);
    } catch (cause: unknown) {
      const msg = cause && typeof cause === 'object' && 'message' in cause ? String((cause as { message: unknown }).message) : '';
      setError(msg || 'Bị chặn khi thực thi đề xuất (kiểm tra phê duyệt, hết hạn, mã băm payload hoặc công tắc khẩn cấp).');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 rounded-lg border border-border/80 bg-muted/20 p-2.5 space-y-2 text-xs" data-testid={`proposal-integrity-${proposal.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="font-mono text-[10px]">v{proposal.version}</Badge>
          {proposal.payloadSha256 && (
            <span className="font-mono text-[10px] text-muted-foreground" title="SHA-256 payload">
              SHA {proposal.payloadSha256.slice(0, 12)}…
            </span>
          )}
          {proposal.expiresAt && (
            <span className="text-[10px] text-muted-foreground">Hết hạn: {proposal.expiresAt.slice(0, 16).replace('T', ' ')}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {canManage && proposal.status !== 'executed' && proposal.status !== 'cancelled' && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 text-xs"
              onClick={() => setEditing((v) => !v)}
              data-testid={`proposal-edit-toggle-${proposal.id}`}
            >
              <Edit3 className="size-3" /> {editing ? 'Đóng sửa' : 'Sửa đề xuất'}
            </Button>
          )}
          {canManage && proposal.status === 'approved' && (
            <Button
              type="button"
              size="sm"
              className="h-7 gap-1 text-xs"
              disabled={busy}
              onClick={() => void dispatchApproved()}
              data-testid={`proposal-dispatch-btn-${proposal.id}`}
            >
              <Send className="size-3" /> Thực thi có kiểm toán
            </Button>
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="flex items-center gap-1 rounded bg-rose-50 px-2 py-1 text-rose-800">
          <ShieldAlert className="size-3 shrink-0" /> {error}
        </p>
      )}
      {receipt && (
        <p role="status" className="flex items-center gap-1 rounded bg-emerald-50 px-2 py-1 text-emerald-900" data-testid={`proposal-dispatch-receipt-${proposal.id}`}>
          <CheckCircle2 className="size-3 shrink-0" /> {receipt}
        </p>
      )}

      {editing && (
        <div className="space-y-2 border-t border-border pt-2" data-testid={`proposal-edit-form-${proposal.id}`}>
          {proposal.status === 'approved' && (
            <p className="rounded bg-amber-50 px-2 py-1 text-amber-900">
              Cảnh báo: Chỉnh sửa đề xuất đã duyệt sẽ <strong>tự động hủy trạng thái đã duyệt</strong> và yêu cầu phê duyệt lại.
            </p>
          )}
          <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Tiêu đề đề xuất" className="h-7 text-xs" data-testid={`proposal-edit-title-${proposal.id}`} />
          <Input value={rationale} onChange={(e) => setRationale(e.target.value)} aria-label="Lý do đề xuất" className="h-7 text-xs" />
          <textarea
            value={payloadText}
            onChange={(e) => setPayloadText(e.target.value)}
            rows={3}
            aria-label="Payload JSON của đề xuất"
            className="w-full rounded border border-input bg-background p-1.5 font-mono text-[11px]"
          />
          <Button type="button" size="sm" className="h-7 text-xs" disabled={busy} onClick={() => void saveEdit()} data-testid={`proposal-edit-save-${proposal.id}`}>
            Lưu thay đổi
          </Button>
        </div>
      )}
    </div>
  );
}
