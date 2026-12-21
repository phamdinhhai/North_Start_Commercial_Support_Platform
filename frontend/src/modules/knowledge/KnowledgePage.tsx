import { useState, type FormEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { DisclosureSection, PageHeader, StatusChip } from '@/design-system/components';
import type { SemanticTone } from '@/design-system/terminology';
import { northStart, NorthStartPermissionProvider, useSession, workspaceClassification } from '@/providers/north-start';
import { KnowledgeStewardCard } from './KnowledgeStewardCard';
import {
  KnowledgeReaderPanel,
  type KnowledgeDocumentView,
  type KnowledgeReaderTab,
  type KnowledgeRevisionView,
  type KnowledgeSourceMeta,
} from './KnowledgeReaderPanel';

type KnowledgeCategory = 'course_catalog' | 'tuition_policy' | 'faq' | 'sales_playbook' | 'sop' | 'general';
type KnowledgeApprovalStatus = 'approved' | 'draft';
type CommercialFilterKey = 'all' | 'products' | 'pricing' | 'faq' | 'playbook' | 'care' | 'pending';
type Hit = { chunkId: string; documentId: string; revisionId: string; revisionNumber: number; title: string; snippet: string; provenance: KnowledgeSourceMeta; isSynthetic: boolean };

const CATEGORY_LABELS: Readonly<Record<KnowledgeCategory, string>> = {
  course_catalog: 'Sản phẩm & Dịch vụ',
  tuition_policy: 'Bảng giá & Chính sách thương mại',
  faq: 'Câu hỏi thường gặp (FAQ)',
  sales_playbook: 'Kịch bản tư vấn & Xử lý từ chối',
  sop: 'Quy trình chăm sóc',
  general: 'Chính sách thương mại & Tài liệu chung',
};

const COLLECTION_FILTERS: ReadonlyArray<{
  readonly key: CommercialFilterKey; readonly label: string; readonly matches: readonly KnowledgeCategory[] | null;
}> = [
  { key: 'all', label: 'Tất cả tài liệu', matches: null },
  { key: 'playbook', label: 'Kịch bản tư vấn', matches: ['sales_playbook'] },
  { key: 'pricing', label: 'FAQ & Bảng giá', matches: ['tuition_policy', 'faq'] },
  { key: 'products', label: 'Sản phẩm & Dịch vụ', matches: ['course_catalog'] },
  { key: 'care', label: 'SOP & Chăm sóc', matches: ['sop', 'general'] },
  { key: 'pending', label: 'Chờ duyệt', matches: null },
];

const base = '/v1/knowledge';
const field = 'mt-1 w-full min-w-0 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring';
const read = <T,>(path: string, signal: AbortSignal) => northStart.request<T>(base + path, { signal, redirectOnForbidden: false });
const documentLink = (id: string, revision?: string) => '/knowledge?' + new URLSearchParams({ document: id, ...(revision ? { revision } : {}) }).toString();

function errorMessage(error: unknown) {
  const failure = error as { status?: number; body?: { code?: string } } | null;
  switch (failure?.body?.code) {
    case 'KNOWLEDGE_DISABLED': return 'Kho tri thức chưa được bật.';
    case 'STALE_SESSION': return 'Phiên làm việc đã thay đổi.';
    case 'NOT_FOUND': return 'Không tìm thấy tài liệu trong không gian làm việc.';
    case 'INPUT_INVALID': return 'Kiểm tra các trường và độ dài nội dung.';
  }
  if (failure?.status === 403) return 'Bạn không có quyền thực hiện thao tác này.';
  if (failure?.status === 409) return 'Không thể lưu do xung đột phiên bản. Hãy tải lại trước khi lưu.';
  return 'Kho tri thức hiện không phản hồi. Hãy thử lại.';
}

function ErrorMessage({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900 space-y-2">
      <p>{errorMessage(error)}</p>
      {retry && <Button variant="outline" size="sm" onClick={retry}>Thử lại</Button>}
    </div>
  );
}

function resolveUsageStatusBadge(
  item: Pick<KnowledgeDocumentView, 'status' | 'approvalStatus' | 'retention' | 'effectiveUntil'>,
): { readonly label: string; readonly tone: SemanticTone } {
  const now = Date.now();
  const archivedOrExpired = item.status === 'tombstoned'
    || Boolean(item.retention?.expiresAt && Date.parse(item.retention.expiresAt) <= now)
    || Boolean(item.effectiveUntil && Date.parse(item.effectiveUntil) <= now);
  if (archivedOrExpired) return { label: 'Lỗi thời / Lưu trữ', tone: 'neutral' };
  if (item.approvalStatus === 'approved') return { label: 'Đã duyệt', tone: 'success' };
  return { label: 'Bản nháp', tone: 'warning' };
}

function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function dateInputToIso(raw: string, boundary: 'start' | 'end'): string | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const iso = boundary === 'start' ? `${trimmed}T00:00:00.000Z` : `${trimmed}T23:59:59.999Z`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

function Editor({ document, isSyntheticMode, onSaved, onCancel }: {
  document?: KnowledgeDocumentView; isSyntheticMode: boolean; onSaved: (id: string, revision: number) => void; onCancel?: () => void;
}) {
  const [validation, setValidation] = useState('');
  const [expectedRevision] = useState(document?.currentRevisionNumber ?? 0);
  const save = useMutation({
    mutationFn: (payload: object) => northStart.request<{ document: KnowledgeDocumentView; revision: KnowledgeRevisionView }>(base + '/documents', {
      method: 'POST', body: JSON.stringify(payload), redirectOnForbidden: false,
    }),
    onSuccess: (result) => onSaved(result.document.documentId, result.revision.revisionNumber),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (save.isPending) return;
    const fields = new FormData(event.currentTarget);
    const content = String(fields.get('content') ?? '').trim();
    if (!content || new TextEncoder().encode(content.replace(/\r\n?/g, '\n')).length > 65536) {
      setValidation('Nội dung phải có từ 1 đến 65.536 byte UTF-8.');
      return;
    }
    setValidation('');
    const titleText = String(fields.get('title') ?? '').trim();
    const fallbackKey = titleText.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || `doc-${Date.now()}`;
    const common = {
      externalKey: document?.externalKey ?? (String(fields.get('key') ?? '').trim() || fallbackKey),
      title: titleText,
      content,
      expectedRevision,
    };

    if (isSyntheticMode) {
      const ttl = String(fields.get('ttl') ?? '');
      save.mutate({
        ...common,
        isSynthetic: true,
        provenance: { sourceKind: 'synthetic_fixture', sourceSystem: 'north-start-workspace', sourceRef: String(fields.get('sourceRef') ?? '').trim() || 'manual-draft', capturedAt: new Date().toISOString() },
        retention: ttl ? { mode: 'synthetic_ttl_tombstone', ttlSeconds: Number(ttl) } : { mode: 'retain_indefinitely' },
      });
      return;
    }

    const effectiveFrom = dateInputToIso(String(fields.get('effectiveFrom') ?? ''), 'start');
    const effectiveUntil = dateInputToIso(String(fields.get('effectiveUntil') ?? ''), 'end');
    if (effectiveFrom && effectiveUntil && Date.parse(effectiveUntil) <= Date.parse(effectiveFrom)) {
      setValidation('Ngày hết hiệu lực phải sau ngày bắt đầu hiệu lực.');
      return;
    }
    save.mutate({
      ...common,
      isSynthetic: false,
      category: String(fields.get('category') ?? 'general') as KnowledgeCategory,
      approvalStatus: String(fields.get('approvalStatus') ?? 'draft') as KnowledgeApprovalStatus,
      ...(effectiveFrom ? { effectiveFrom } : {}),
      ...(effectiveUntil ? { effectiveUntil } : {}),
      provenance: { sourceKind: 'workspace_authored', sourceSystem: 'north-start-workspace', sourceRef: String(fields.get('sourceRef') ?? '').trim() || 'workspace-authored', capturedAt: new Date().toISOString() },
      retention: { mode: 'retain_indefinitely' },
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4 min-w-0" data-testid="knowledge-editor-form">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
        <h3 className="text-base font-semibold text-[#17233B]">
          {document ? `Tạo phiên bản nháp mới (từ v${expectedRevision})` : 'Thêm tài liệu tri thức'}
        </h3>
        {onCancel && <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Hủy</Button>}
      </div>

      <label className="block text-xs font-medium text-foreground">
        Tiêu đề tài liệu
        <input className={field} name="title" defaultValue={document?.title} maxLength={200} required placeholder="Ví dụ: Playbook tư vấn Kaiwa 2026" />
      </label>

      {!isSyntheticMode && (
        <div className="grid gap-3 lg:grid-cols-2">
          <label className="block min-w-0 text-xs font-medium text-foreground">
            Danh mục tri thức
            <select className={field} name="category" defaultValue={document?.category ?? 'course_catalog'}>
              {(Object.entries(CATEGORY_LABELS) as Array<[KnowledgeCategory, string]>).map(([val, label]) => (
                <option key={val} value={val}>{label}</option>
              ))}
            </select>
          </label>
          <label className="block min-w-0 text-xs font-medium text-foreground">
            Trạng thái phê duyệt AI
            <select className={field} name="approvalStatus" defaultValue={document?.approvalStatus ?? 'draft'} data-testid="knowledge-approval-select">
              <option value="draft">Bản nháp (chưa dùng cho AI)</option>
              <option value="approved">Đã duyệt (AI được trích dẫn)</option>
            </select>
          </label>
        </div>
      )}

      <label className="block text-xs font-medium text-foreground">
        Nội dung mới
        <textarea className={field} name="content" rows={7} required maxLength={65536} defaultValue={document?.content} placeholder="Nhập nội dung chính sách, kịch bản hoặc hướng dẫn tư vấn…" />
      </label>

      <DisclosureSection title="Tùy chọn hiệu lực & mã tham chiếu" summary="Không bắt buộc">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {!document && (
              <label className="block text-xs font-medium text-foreground">
                Mã tài liệu (tự sinh nếu bỏ trống)
                <input className={field} name="key" maxLength={128} pattern="[A-Za-z0-9][A-Za-z0-9._:\/\-]{0,127}" />
              </label>
            )}
            <label className="block text-xs font-medium text-foreground">
              Tham chiếu nguồn
              <input className={field} name="sourceRef" defaultValue={document?.provenance.sourceRef ?? 'workspace-doc'} maxLength={256} />
            </label>
          </div>
          {!isSyntheticMode && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-foreground">
                Hiệu lực từ ngày
                <input type="date" className={field} name="effectiveFrom" defaultValue={toDateInputValue(document?.effectiveFrom)} data-testid="knowledge-effective-from" />
              </label>
              <label className="block text-xs font-medium text-foreground">
                Hết hiệu lực ngày
                <input type="date" className={field} name="effectiveUntil" defaultValue={toDateInputValue(document?.effectiveUntil)} data-testid="knowledge-effective-until" />
              </label>
            </div>
          )}
          {isSyntheticMode && (
            <label className="block text-xs font-medium text-foreground">
              Thời gian lưu (giây)
              <input className={field} name="ttl" type="number" min={1} max={604800} step={1} defaultValue={document?.retention.ttlSeconds} />
            </label>
          )}
        </div>
      </DisclosureSection>

      {validation && <p role="alert" className="text-xs text-rose-700">{validation}</p>}
      {save.error && <ErrorMessage error={save.error} />}
      <Button type="submit" size="sm" disabled={save.isPending}>{save.isPending ? 'Đang lưu…' : 'Lưu tài liệu'}</Button>
    </form>
  );
}

export function KnowledgePage() {
  const { session, generation } = useSession();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const id = params.get('document');
  const revision = params.get('revision');
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [selectedFilter, setSelectedFilter] = useState<CommercialFilterKey>('all');
  const [readerTab, setReaderTab] = useState<KnowledgeReaderTab>('content');
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  const [editorEpoch, setEditorEpoch] = useState(0);
  const isSyntheticMode = workspaceClassification(session) === 'synthetic';
  const prefix = ['knowledge', generation] as const;

  const list = useQuery({
    queryKey: [...prefix, 'list', showHistory],
    queryFn: ({ signal }) => read<{ items: KnowledgeDocumentView[]; limit: number }>('/documents?' + (showHistory ? 'includeExpired=true' : 'status=active'), signal),
  });
  const allItems = list.data?.items ?? [];
  const activeId = id ?? allItems[0]?.documentId ?? null;

  const detail = useQuery({
    queryKey: [...prefix, 'detail', activeId], enabled: Boolean(activeId) && list.isSuccess,
    queryFn: ({ signal }) => read<KnowledgeDocumentView>('/documents/' + encodeURIComponent(activeId ?? ''), signal),
  });
  const revisions = useQuery({
    queryKey: [...prefix, 'revisions', activeId], enabled: Boolean(activeId) && detail.isSuccess,
    queryFn: ({ signal }) => read<{ revisions: KnowledgeRevisionView[] }>('/documents/' + encodeURIComponent(activeId ?? '') + '/revisions', signal),
  });
  const search = useQuery({
    queryKey: [...prefix, 'search', query], enabled: Boolean(query) && list.isSuccess,
    queryFn: ({ signal }) => read<{ hits: Hit[] }>('/search?' + new URLSearchParams({ q: query }), signal),
  });
  const approve = useMutation({
    mutationFn: ({ documentId, expectedRevision }: { documentId: string; expectedRevision: number }) =>
      northStart.request<KnowledgeDocumentView>(`${base}/documents/${encodeURIComponent(documentId)}/approve`, {
        method: 'POST', body: JSON.stringify({ expectedRevision }), redirectOnForbidden: false,
      }),
    onSuccess: () => {
      setNotice('Đã phê duyệt tài liệu tri thức. AI Copilot hiện được phép trích dẫn tài liệu này.');
      void client.invalidateQueries({ queryKey: prefix });
    },
  });

  const canManage = NorthStartPermissionProvider.canManage(session);
  const doc = detail.isError ? undefined : detail.data;
  const expired = Boolean(doc?.retention.expiresAt && Date.parse(doc.retention.expiresAt) <= Date.now());
  const canEditDoc = Boolean(canManage && doc && doc.status === 'active' && !expired && (!isSyntheticMode || doc.isSynthetic));
  const pendingCount = allItems.filter((item) => item.approvalStatus !== 'approved').length;

  const saved = (documentId: string, version: number) => {
    setNotice('Đã lưu phiên bản v' + version + '.');
    setEditorEpoch((value) => value + 1);
    setEditing(false);
    setQuery('');
    void client.invalidateQueries({ queryKey: prefix });
    setParams({ document: documentId });
  };

  const activeFilterDef = COLLECTION_FILTERS.find((f) => f.key === selectedFilter) ?? COLLECTION_FILTERS[0];
  const visibleItems = selectedFilter === 'pending'
    ? allItems.filter((item) => item.approvalStatus !== 'approved')
    : activeFilterDef.matches === null
      ? allItems
      : allItems.filter((item) => item.category && activeFilterDef.matches!.includes(item.category as KnowledgeCategory));

  return (
    <div className="space-y-4" data-testid="knowledge-page">
      <PageHeader
        title="Kho tri thức"
        actions={
          canManage && (
            <Button type="button" size="sm" className="h-9 text-xs" onClick={() => { setEditing(true); setParams({}); }} data-testid="knowledge-add-btn">
              <Plus className="mr-1.5 size-4" aria-hidden="true" /> Thêm tài liệu
            </Button>
          )
        }
      />

      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">{notice}</p>}
      {list.isPending && <p role="status" className="text-sm text-muted-foreground">Đang tải tài liệu…</p>}
      {list.isError && <ErrorMessage error={list.error} retry={() => void list.refetch()} />}

      {list.isSuccess && (
        <div className="grid gap-4 lg:grid-cols-12">
          <aside className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs lg:col-span-4" aria-label="Bộ sưu tập và tài liệu">
            <h2 className="text-sm font-semibold text-[#17233B]">Bộ sưu tập</h2>
            <nav className="space-y-1">
              {COLLECTION_FILTERS.map((cat) => {
                const count = cat.key === 'pending'
                  ? pendingCount
                  : cat.matches === null
                    ? allItems.length
                    : allItems.filter((item) => item.category && cat.matches!.includes(item.category as KnowledgeCategory)).length;
                const active = selectedFilter === cat.key;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => setSelectedFilter(cat.key)}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                      active ? 'bg-[#EEF4FF] font-semibold text-[#2457D6]' : 'text-foreground hover:bg-muted/50'
                    }`}
                  >
                    <span>{cat.label}</span>
                    <span className="tabular-nums text-[11px] opacity-75">{count}</span>
                  </button>
                );
              })}
            </nav>

            <form className="flex gap-1.5 border-t border-border pt-3" onSubmit={(e) => { e.preventDefault(); if (query === draft.trim()) void search.refetch(); else setQuery(draft.trim()); }}>
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
                <input
                  type="search"
                  placeholder="Tìm trong tài liệu đã duyệt…"
                  aria-label="Tìm trong nội dung đã phê duyệt"
                  value={draft}
                  onChange={(e) => { setDraft(e.target.value); setQuery(''); }}
                  className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-2 text-xs"
                />
              </div>
              <Button type="submit" size="sm" variant="outline" className="h-8 text-xs" disabled={!draft.trim()}>Tìm kiếm</Button>
            </form>

            {query && search.isSuccess && (
              <div className="rounded-lg border border-border bg-muted/20 p-2.5 space-y-2 text-xs">
                <p className="font-semibold text-[#17233B]">Kết quả tìm kiếm ({search.data.hits.length})</p>
                {search.data.hits.length === 0 ? (
                  <p className="text-muted-foreground">Không tìm thấy đoạn nội dung phù hợp.</p>
                ) : search.data.hits.map((hit) => (
                  <Link key={hit.chunkId} to={documentLink(hit.documentId, hit.revisionId)} onClick={() => setEditing(false)} className="block rounded bg-card p-2 hover:bg-[#EEF4FF]/50">
                    <p className="font-medium text-[#2457D6]">{hit.title} · Phiên bản {hit.revisionNumber}</p>
                    <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{hit.snippet}</p>
                  </Link>
                ))}
              </div>
            )}

            <div className="space-y-1.5 border-t border-border pt-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-muted-foreground">Tài liệu ({visibleItems.length})</span>
                <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <input type="checkbox" checked={showHistory} onChange={(e) => setShowHistory(e.target.checked)} />
                  Lưu trữ
                </label>
              </div>
              <ul className="space-y-1.5">
                {visibleItems.map((item) => {
                  const usage = resolveUsageStatusBadge(item);
                  const selected = !editing && activeId === item.documentId;
                  return (
                    <li key={item.documentId}>
                      <Link
                        to={documentLink(item.documentId)}
                        onClick={() => { setEditing(false); setReaderTab('content'); }}
                        aria-current={selected ? 'page' : undefined}
                        className={`block rounded-lg border px-3 py-2.5 transition-colors ${
                          selected ? 'border-[#2457D6]/40 bg-[#EEF4FF]/70' : 'border-border/70 hover:bg-muted/30'
                        }`}
                      >
                        <p className="truncate text-xs font-semibold text-[#17233B]">{item.title}</p>
                        <div className="mt-1 flex items-center gap-1.5">
                          <StatusChip label={usage.label} tone={usage.tone} dot={false} />
                          <span className="text-[11px] text-muted-foreground">v{item.currentRevisionNumber}</span>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          </aside>

          <section className="min-w-0 rounded-[10px] border border-border bg-card p-5 shadow-[0_1px_2px_rgb(15_36_67/0.04)] lg:col-span-8" aria-label="Chi tiết tài liệu">
            {editing ? (
              <Editor
                key={(doc?.documentId ?? 'new') + ':' + editorEpoch}
                document={id ? doc : undefined}
                isSyntheticMode={isSyntheticMode}
                onSaved={saved}
                onCancel={allItems.length > 0 ? () => setEditing(false) : undefined}
              />
            ) : detail.isPending && activeId ? (
              <p role="status" className="text-sm text-muted-foreground">Đang tải chi tiết tài liệu…</p>
            ) : detail.isError ? (
              <ErrorMessage error={detail.error} retry={() => void detail.refetch()} />
            ) : doc ? (
              <div className="space-y-5">
                <KnowledgeReaderPanel
                  doc={doc}
                  categoryLabel={CATEGORY_LABELS[doc.category as KnowledgeCategory] ?? doc.category ?? 'Tài liệu chung'}
                  usage={resolveUsageStatusBadge(doc)}
                  expired={expired}
                  canManage={canManage}
                  canEditDoc={canEditDoc}
                  approvePending={approve.isPending}
                  approveError={approve.error ? errorMessage(approve.error) : undefined}
                  readerTab={readerTab}
                  revisions={revisions.data?.revisions ?? []}
                  revisionsLoading={revisions.isPending}
                  activeRevisionId={revision}
                  onTabChange={setReaderTab}
                  onApprove={() => approve.mutate({ documentId: doc.documentId, expectedRevision: doc.currentRevisionNumber })}
                  approveLabel="Phê duyệt tài liệu"
                  onEdit={() => setEditing(true)}
                />
                {canEditDoc && (
                  <div className="border-t border-border pt-4">
                    <Editor key={doc.documentId + ':' + editorEpoch} document={doc} isSyntheticMode={isSyntheticMode} onSaved={saved} />
                  </div>
                )}
              </div>
            ) : (
              <div className="grid min-h-72 place-items-center py-8 text-center">
                <div className="max-w-sm space-y-3">
                  <p className="text-base font-semibold text-[#18273A]">Thư viện tri thức chưa có tài liệu</p>
                  <p className="text-xs text-[#52657A]">
                    Lưu kịch bản tư vấn, bảng giá, FAQ và chính sách đã duyệt để đội ngũ tra cứu nhanh và AI trích dẫn có căn cứ.
                  </p>
                  {canManage && (
                    <Button type="button" size="sm" onClick={() => { setEditing(true); setParams({}); }}>
                      <Plus className="mr-1.5 size-4" aria-hidden="true" /> Thêm tài liệu đầu tiên
                    </Button>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {canManage && (
        <DisclosureSection title="Kiểm soát chất lượng Kho tri thức (AI Steward)" summary="Rà soát tài liệu hết hiệu lực & bản nháp">
          <KnowledgeStewardCard />
        </DisclosureSection>
      )}
    </div>
  );
}
