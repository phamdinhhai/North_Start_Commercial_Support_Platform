import { useState, type FormEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { northStart, NorthStartPermissionProvider, useSession, workspaceClassification } from '@/providers/north-start';

type Source = { sourceKind: string; sourceSystem: string; sourceRef: string; capturedAt: string };
type Retention = { mode: string; ttlSeconds?: number; expiresAt?: string };
type Document = {
  documentId: string; externalKey: string; title: string; currentRevisionNumber: number;
  status: 'active' | 'tombstoned'; isSynthetic: boolean; provenance: Source;
  retention: Retention; tombstonedAt: string | null;
};
type Revision = { revisionId: string; revisionNumber: number; title: string; createdAt: string; provenance: Source; retention: Retention };
type Hit = { chunkId: string; documentId: string; revisionId: string; revisionNumber: number; title: string; snippet: string; provenance: Source; isSynthetic: boolean };

const base = '/v1/knowledge';
const field = 'w-full rounded-md border bg-background px-3 py-2';
const panel = 'min-w-0 space-y-4 rounded-xl border bg-card p-4';
const read = <T,>(path: string, signal: AbortSignal) =>
  northStart.request<T>(base + path, { signal, redirectOnForbidden: false });
const documentLink = (id: string, revision?: string) => '/knowledge?' +
  new URLSearchParams({ document: id, ...(revision ? { revision } : {}) }).toString();

function errorMessage(error: unknown) {
  const failure = error as { status?: number; body?: { code?: string } } | null;
  switch (failure?.body?.code) {
    case 'KNOWLEDGE_DISABLED': return 'Kho tri thức chưa được bật.';
    case 'STALE_SESSION': return 'Phiên làm việc đã thay đổi.';
    case 'NOT_FOUND': return 'Không tìm thấy tài liệu trong không gian làm việc.';
    case 'INPUT_INVALID': return 'Kiểm tra các trường và độ dài nội dung.';
  }
  if (failure?.status === 403) return 'Bạn không có quyền thực hiện thao tác này.';
  if (failure?.status === 409) return 'Không thể lưu do xung đột. Kiểm tra tài liệu hoặc tải lại phiên bản trước khi thử lại.';
  return 'Kho tri thức hiện không phản hồi. Hãy thử lại.';
}

function ErrorMessage({ error, retry }: { error: unknown; retry?: () => void }) {
  return <div role="alert" className="space-y-2 text-sm"><p>{errorMessage(error)}</p>
    {retry && <Button variant="outline" onClick={retry}>Thử lại</Button>}
  </div>;
}

const dateLabel = (iso: string) => new Date(iso).toLocaleString('vi-VN');
const sourceLabel = (source: Source) => source.sourceSystem + ' · ' + source.sourceRef + ' · ' + source.sourceKind;
const retentionLabel = (retention: Retention) => retention.expiresAt
  ? 'Hết hạn: ' + dateLabel(retention.expiresAt)
  : 'Lưu giữ vô thời hạn';

function Editor({ document, onSaved }: { document?: Document; onSaved: (id: string, revision: number) => void }) {
  const [validation, setValidation] = useState('');
  // Keep the version the operator began editing, even if a query refreshes in the background.
  const [expectedRevision] = useState(document?.currentRevisionNumber ?? 0);
  const save = useMutation({
    mutationFn: (payload: object) => northStart.request<{ document: Document; revision: Revision }>(base + '/documents', {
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
    const ttl = String(fields.get('ttl') ?? '');
    save.mutate({
      externalKey: document?.externalKey ?? fields.get('key'),
      title: String(fields.get('title') ?? '').trim(), content, isSynthetic: true, expectedRevision,
      provenance: {
        sourceKind: 'synthetic_fixture', sourceSystem: 'north-start-workspace',
        sourceRef: String(fields.get('sourceRef') ?? '').trim(), capturedAt: new Date().toISOString(),
      },
      retention: ttl ? { mode: 'synthetic_ttl_tombstone', ttlSeconds: Number(ttl) } : { mode: 'retain_indefinitely' },
    });
  }

  return <form onSubmit={submit} className="space-y-3 border-t pt-4">
    <h3 className="font-semibold">{document ? 'Thêm phiên bản' : 'Tạo tài liệu giả lập'}</h3>
    <p className="text-sm text-muted-foreground">Chỉ nhập nội dung giả lập. Phiên bản cũ được lưu trong lịch sử.</p>
    {document ? <p className="text-sm">Phiên bản cơ sở: {expectedRevision}</p>
      : <label className="block">Mã tài liệu<input className={field} name="key" required maxLength={128} pattern="[A-Za-z0-9][A-Za-z0-9._:\/\-]{0,127}" title="Chữ cái, chữ số hoặc dấu . _ : / -" /></label>}
    <label className="block">Tiêu đề<input className={field} name="title" defaultValue={document?.title} maxLength={200} required /></label>
    <label className="block">Tham chiếu nguồn<input className={field} name="sourceRef" defaultValue={document?.provenance.sourceRef} maxLength={256} required /></label>
    <label className="block">Nội dung mới<textarea className={field} name="content" rows={6} required maxLength={65536} /></label>
    <label className="block">Thời gian lưu (giây)<input className={field} name="ttl" type="number" min={1} max={604800} step={1} defaultValue={document?.retention.ttlSeconds} /></label>
    <p className="text-sm text-muted-foreground">Để trống để giữ vô thời hạn. Khi hết hạn, nội dung bị loại khỏi tìm kiếm; lịch sử được giữ.</p>
    {validation && <p role="alert">{validation}</p>}
    {save.error && <ErrorMessage error={save.error} />}
    <Button type="submit" disabled={save.isPending}>{save.isPending ? 'Đang lưu…' : 'Lưu tài liệu'}</Button>
  </form>;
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
  const [notice, setNotice] = useState('');
  const [editorEpoch, setEditorEpoch] = useState(0);
  const prefix = ['knowledge', generation] as const;
  const list = useQuery({
    queryKey: [...prefix, 'list', showHistory],
    queryFn: ({ signal }) => read<{ items: Document[]; limit: number }>(
      '/documents?' + (showHistory ? 'includeExpired=true' : 'status=active'), signal),
  });
  const detail = useQuery({
    queryKey: [...prefix, 'detail', id], enabled: Boolean(id) && list.isSuccess,
    queryFn: ({ signal }) => read<Document>('/documents/' + encodeURIComponent(id ?? ''), signal),
  });
  const revisions = useQuery({
    queryKey: [...prefix, 'revisions', id], enabled: Boolean(id) && detail.isSuccess,
    queryFn: ({ signal }) => read<{ revisions: Revision[] }>('/documents/' + encodeURIComponent(id ?? '') + '/revisions', signal),
  });
  const search = useQuery({
    queryKey: [...prefix, 'search', query], enabled: Boolean(query) && list.isSuccess,
    queryFn: ({ signal }) => read<{ hits: Hit[] }>('/search?' + new URLSearchParams({ q: query }), signal),
  });
  const canManage = NorthStartPermissionProvider.canManage(session) && workspaceClassification(session) === 'synthetic';
  const doc = detail.isError ? undefined : detail.data;
  const expired = Boolean(doc?.retention.expiresAt && Date.parse(doc.retention.expiresAt) <= Date.now());
  const saved = (documentId: string, version: number) => {
    setNotice('Đã lưu phiên bản ' + version + '.');
    setEditorEpoch((value) => value + 1);
    setQuery('');
    void client.invalidateQueries({ queryKey: prefix });
    setParams({ document: documentId });
  };

  return <div className="mx-auto max-w-6xl space-y-5">
    <header><h1 className="text-2xl font-semibold">Kho tri thức</h1>
      <p className="text-sm text-muted-foreground">Tài liệu và nguồn tham chiếu của không gian làm việc.</p></header>
    {notice && <p role="status">{notice}</p>}
    {list.isPending && <p role="status">Đang tải tài liệu…</p>}
    {list.isError && <ErrorMessage error={list.error} retry={() => void list.refetch()} />}
    {list.isSuccess && <>
      <section className={panel} aria-label="Tìm kiếm tài liệu">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          if (query === draft.trim()) void search.refetch();
          else setQuery(draft.trim());
        }}>
          <label className="block flex-1">Tìm trong nội dung<input type="search" className={field} value={draft} onChange={(event) => { setDraft(event.target.value); setQuery(''); }} required maxLength={256} /></label>
          <Button type="submit" disabled={!draft.trim()}>Tìm kiếm</Button>
        </form>
        {query && search.isPending && <p role="status">Đang tìm kiếm…</p>}
        {query && search.isError && <ErrorMessage error={search.error} retry={() => void search.refetch()} />}
        {query && search.isSuccess && (search.data.hits.length === 0 ? <p>Không tìm thấy đoạn nội dung phù hợp.</p>
          : <ul className="space-y-3">{search.data.hits.map((hit) =>
            <li className="border-t pt-3" key={hit.chunkId}>
              <Link className="font-medium underline" to={documentLink(hit.documentId, hit.revisionId)}>{hit.title} · Phiên bản {hit.revisionNumber}</Link>
              {hit.isSynthetic && <span className="ml-2 text-xs text-muted-foreground">Giả lập</span>}
              <p className="break-words text-sm">{hit.snippet}</p><p className="break-words text-xs text-muted-foreground">{sourceLabel(hit.provenance)}</p>
            </li>)}</ul>)}
      </section>
      <div className="grid gap-4 md:grid-cols-[1fr_2fr]">
        <section className={panel} aria-label="Danh sách tài liệu">
          <h2 className="font-semibold">Tài liệu</h2>
          <label className="block"><input type="checkbox" checked={showHistory} onChange={(event) => setShowHistory(event.target.checked)} /> Bao gồm tài liệu hết hạn và đã ngừng sử dụng</label>
          {!list.data.items.length && <p>Không có tài liệu trong danh sách này.</p>}
          {!!list.data.items.length && <ul className="space-y-2">{list.data.items.map((item) =>
            <li key={item.documentId}><Link className="break-words underline" aria-current={id === item.documentId ? 'page' : undefined} to={documentLink(item.documentId)}>{item.title}</Link>
              <p className="text-xs text-muted-foreground">Phiên bản {item.currentRevisionNumber}{item.isSynthetic && ' · Giả lập'}</p>
            </li>)}</ul>}
          {list.data.items.length === list.data.limit && <p className="text-sm">Hiển thị tối đa {list.data.limit} tài liệu. Dùng tìm kiếm để tìm nội dung.</p>}
          {canManage && <Link className="block underline" to="/knowledge">Tạo tài liệu mới</Link>}
        </section>
        <section className={panel} aria-label="Chi tiết tài liệu">
          {!id && (canManage ? <Editor key={'new-' + editorEpoch} onSaved={saved} /> : <p>Chọn một tài liệu để xem chi tiết.</p>)}
          {id && detail.isPending && <p role="status">Đang tải chi tiết…</p>}
          {id && detail.isError && <ErrorMessage error={detail.error} retry={() => void detail.refetch()} />}
          {doc && <>
            <h2 className="break-words text-xl font-semibold">{doc.title}</h2>
            <p className="text-sm">Phiên bản {doc.currentRevisionNumber}{doc.isSynthetic && ' · Giả lập'}</p>
            <p className="break-words text-sm">{sourceLabel(doc.provenance)}</p>
            <p className="text-sm">{retentionLabel(doc.retention)}</p>
            {(expired || doc.status === 'tombstoned') && <p>Đã ngừng tìm kiếm; lịch sử vẫn được lưu.</p>}
            <h3 className="font-semibold">Lịch sử phiên bản</h3>
            {revisions.isPending && <p role="status">Đang tải lịch sử…</p>}
            {revisions.isError && <ErrorMessage error={revisions.error} retry={() => void revisions.refetch()} />}
            {revisions.isSuccess && (revisions.data.revisions.length ? <ol className="space-y-2">
              {revisions.data.revisions.map((item) => <li key={item.revisionId} className="border-t pt-2 text-sm" aria-current={revision === item.revisionId ? 'true' : undefined}>
                <strong>Phiên bản {item.revisionNumber} · {item.title}</strong>{revision === item.revisionId && ' · Nguồn kết quả'}
                <p className="break-words">{sourceLabel(item.provenance)} · {dateLabel(item.createdAt)}</p>
              </li>)}</ol> : <p>Chưa có lịch sử phiên bản.</p>)}
            {canManage && doc.isSynthetic && doc.status === 'active' && !expired &&
              <Editor key={doc.documentId + ':' + editorEpoch} document={doc} onSaved={saved} />}
            {canManage && doc.isSynthetic && doc.status === 'active' && !expired &&
              <Button variant="outline" onClick={() => void detail.refetch().then((result) => {
                if (result.isSuccess) setEditorEpoch((value) => value + 1);
              })}>Tải phiên bản mới nhất và xóa nội dung đang nhập</Button>}
          </>}
        </section>
      </div>
    </>}
  </div>;
}
