import { CheckCircle2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import { AiIntelligenceBanner } from '@/design-system/pdx-primitives';
import type { SemanticTone } from '@/design-system/terminology';

export type KnowledgeReaderTab = 'content' | 'versions' | 'source' | 'approval';

export interface KnowledgeSourceMeta {
  readonly sourceKind: string;
  readonly sourceSystem: string;
  readonly sourceRef: string;
  readonly capturedAt: string;
}

export interface KnowledgeRetentionMeta {
  readonly mode: string;
  readonly ttlSeconds?: number;
  readonly expiresAt?: string;
}

export interface KnowledgeDocumentView {
  readonly documentId: string;
  readonly externalKey: string;
  readonly title: string;
  readonly currentRevisionNumber: number;
  readonly status: 'active' | 'tombstoned';
  readonly isSynthetic: boolean;
  readonly provenance: KnowledgeSourceMeta;
  readonly retention: KnowledgeRetentionMeta;
  readonly tombstonedAt: string | null;
  readonly content?: string;
  readonly category?: string;
  readonly approvalStatus?: string;
  readonly approvedBy?: string | null;
  readonly approvedAt?: string | null;
  readonly effectiveFrom?: string | null;
  readonly effectiveUntil?: string | null;
}

export interface KnowledgeRevisionView {
  readonly revisionId: string;
  readonly revisionNumber: number;
  readonly title: string;
  readonly createdAt: string;
  readonly provenance: KnowledgeSourceMeta;
  readonly retention: KnowledgeRetentionMeta;
}

const dateLabel = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');
const sourceLabel = (source: KnowledgeSourceMeta) => `${source.sourceSystem} · ${source.sourceRef} · ${source.sourceKind}`;

export function KnowledgeReaderPanel({
  doc,
  categoryLabel,
  usage,
  expired,
  canManage,
  canEditDoc,
  approvePending,
  approveError,
  readerTab,
  revisions,
  revisionsLoading,
  activeRevisionId,
  onTabChange,
  onApprove,
  onEdit,
  approveLabel = 'Phê duyệt tài liệu',
}: {
  readonly doc: KnowledgeDocumentView;
  readonly categoryLabel: string;
  readonly usage: { readonly label: string; readonly tone: SemanticTone };
  readonly expired: boolean;
  readonly canManage: boolean;
  readonly canEditDoc: boolean;
  readonly approvePending: boolean;
  readonly approveError?: string;
  readonly readerTab: KnowledgeReaderTab;
  readonly revisions: readonly KnowledgeRevisionView[];
  readonly revisionsLoading: boolean;
  readonly activeRevisionId: string | null;
  readonly onTabChange: (tab: KnowledgeReaderTab) => void;
  readonly onApprove: () => void;
  readonly onEdit: () => void;
  readonly approveLabel?: string;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip label={usage.label} tone={usage.tone} dot={false} />
            <Badge variant="secondary" className="text-xs font-mono">v{doc.currentRevisionNumber}</Badge>
            <Badge variant="outline" className="text-xs">{categoryLabel}</Badge>
          </div>
          <h2 className="text-xl font-bold tracking-tight text-[#17233B]">{doc.title}</h2>
          <p className="text-xs text-muted-foreground">
            {doc.effectiveFrom ? `Hiệu lực từ ${dateLabel(doc.effectiveFrom)}` : 'Hiệu lực hiện hành'}
            {doc.effectiveUntil ? ` – ${dateLabel(doc.effectiveUntil)}` : ''} · Chủ sở hữu: {doc.approvedBy || 'Quản lý'}
          </p>
        </div>
        {canManage && doc.status === 'active' && !expired && doc.approvalStatus !== 'approved' && (
          <Button type="button" size="sm" disabled={approvePending} onClick={onApprove} data-testid="approve-knowledge-doc">
            <CheckCircle2 className="mr-1.5 size-4" />
            {approvePending ? 'Đang phê duyệt…' : approveLabel}
          </Button>
        )}
      </div>

      {approveError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800">{approveError}</p>}

      <div className="flex flex-wrap gap-5 border-b border-border text-xs">
        {([
          ['content', 'Nội dung'],
          ['versions', 'Phiên bản'],
          ['source', 'Nguồn'],
          ['approval', 'Lịch sử duyệt'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => onTabChange(key)}
            className={`border-b-2 pb-2.5 font-medium transition-colors ${
              readerTab === key ? 'border-[#2457D6] font-semibold text-[#2457D6]' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {readerTab === 'content' && (
        <div className="space-y-4">
          <div className="whitespace-pre-line text-sm leading-7 text-foreground">
            {doc.content || 'Nội dung tài liệu đã được lưu trên hệ thống. Chọn tạo phiên bản nháp để cập nhật nội dung mới.'}
          </div>
          {activeRevisionId && (
            <p className="rounded-md border border-[#2457D6]/20 bg-[#EEF4FF]/60 px-3 py-1.5 text-xs text-[#17233B]">
              Nguồn kết quả: {doc.title} · Phiên bản {revisions.find((r) => r.revisionId === activeRevisionId)?.revisionNumber ?? doc.currentRevisionNumber}
            </p>
          )}
          <AiIntelligenceBanner title="Quy tắc trích dẫn AI">
            AI chỉ được sử dụng phiên bản đã duyệt, còn hiệu lực và thuộc phạm vi quyền truy cập của người dùng.
          </AiIntelligenceBanner>
          <div className="flex flex-wrap gap-2">
            {canEditDoc && (
              <Button type="button" size="sm" variant="outline" onClick={onEdit}>
                Tạo phiên bản nháp
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={() => onTabChange('source')}>
              Xem nguồn & bằng chứng
            </Button>
          </div>
          <div className="space-y-2 border-t border-border/70 pt-3 text-xs">
            <h3 className="text-xs font-semibold text-[#17233B]">Lịch sử phiên bản</h3>
            {revisionsLoading ? (
              <p className="text-muted-foreground">Đang tải lịch sử phiên bản…</p>
            ) : revisions.length > 0 ? (
              <ol className="divide-y divide-border/70">
                {revisions.map((item) => (
                  <li key={item.revisionId} className="py-1.5" aria-current={activeRevisionId === item.revisionId ? 'true' : undefined}>
                    <p className="font-medium text-[#17233B]">Phiên bản {item.revisionNumber} · {item.title}</p>
                    <p className="text-[11px] text-muted-foreground">Cập nhật: {dateLabel(item.createdAt)}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-muted-foreground">Chưa có lịch sử phiên bản trước đó.</p>
            )}
          </div>
        </div>
      )}

      {readerTab === 'versions' && (
        <div className="space-y-2.5 text-xs">
          {revisionsLoading ? (
            <p className="text-muted-foreground">Đang tải lịch sử phiên bản…</p>
          ) : revisions.length > 0 ? (
            <ol className="divide-y divide-border/70">
              {revisions.map((item) => (
                <li key={item.revisionId} className="py-2.5" aria-current={activeRevisionId === item.revisionId ? 'true' : undefined}>
                  <p className="font-semibold text-[#17233B]">Phiên bản v{item.revisionNumber} · {item.title}</p>
                  <p className="mt-0.5 text-muted-foreground">Cập nhật: {dateLabel(item.createdAt)}</p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-muted-foreground">Chưa có lịch sử phiên bản trước đó.</p>
          )}
        </div>
      )}

      {readerTab === 'source' && (
        <dl className="divide-y divide-border/70 text-xs">
          <div className="flex justify-between gap-3 py-2.5">
            <dt className="text-muted-foreground">Mã tài liệu</dt>
            <dd className="font-mono font-medium text-foreground">{doc.externalKey}</dd>
          </div>
          <div className="flex justify-between gap-3 py-2.5">
            <dt className="text-muted-foreground">Nguồn lưu trữ</dt>
            <dd className="font-mono text-foreground">{sourceLabel(doc.provenance)}</dd>
          </div>
          <div className="flex justify-between gap-3 py-2.5">
            <dt className="text-muted-foreground">Chính sách lưu giữ</dt>
            <dd className="text-foreground">{doc.retention.expiresAt ? `Hết hạn ${dateLabel(doc.retention.expiresAt)}` : 'Lưu giữ vô thời hạn'}</dd>
          </div>
        </dl>
      )}

      {readerTab === 'approval' && (
        <div className="space-y-2 text-xs text-muted-foreground">
          <p>Trạng thái hiện tại: <strong className="text-foreground">{usage.label}</strong></p>
          <p>Người phê duyệt: <strong className="text-foreground">{doc.approvedBy || 'Chưa phê duyệt'}</strong></p>
          <p>Thời điểm duyệt: <strong className="text-foreground">{doc.approvedAt ? dateLabel(doc.approvedAt) : '—'}</strong></p>
        </div>
      )}
    </div>
  );
}
