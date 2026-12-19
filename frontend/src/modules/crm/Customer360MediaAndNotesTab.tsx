import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { FileText, Plus, RefreshCw, Tag, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart, useSession } from '@/providers/north-start';
import { InboxMediaAttachmentView } from '@/modules/inbox/InboxMediaAttachmentView';
import { formatVnFullDateTime, normalizeAssetState } from '@/modules/inbox/inbox-display-helpers';
import type { ProtectedConversationAttachment } from '@/modules/inbox/protected-conversation-context';

interface CustomerNoteDto {
  readonly id: string;
  readonly body: string;
  readonly authorUserId: string;
  readonly createdAt: string;
}

interface CustomerTagDto {
  readonly tagKey: string;
  readonly tagLabel: string;
  readonly createdBy: string;
  readonly createdAt: string;
}

interface CustomerMediaDto {
  readonly assetId: string;
  readonly domain: string;
  readonly mimeType: string | null;
  readonly state: string;
  readonly streamUrl: string;
  readonly sourceObjectRef?: string | null;
}

interface TimelineResponse {
  readonly customerId: string;
  readonly notes: readonly CustomerNoteDto[];
  readonly tags: readonly CustomerTagDto[];
  readonly mediaAssets: readonly CustomerMediaDto[];
}

export function mapCustomerMediaToAttachment(m: CustomerMediaDto): ProtectedConversationAttachment {
  const kind = m.mimeType?.startsWith('image/')
    ? 'image'
    : m.mimeType?.startsWith('audio/')
      ? 'audio'
      : m.mimeType?.startsWith('video/')
        ? 'video'
        : 'file';
  return {
    id: m.assetId,
    kind,
    mimeType: m.mimeType,
    mediaAssetId: m.assetId,
    streamUrl: m.streamUrl,
    url: m.streamUrl,
    fileName: m.sourceObjectRef?.split('/').pop() || undefined,
    assetState: normalizeAssetState(m.state) ?? m.state,
  };
}

/**
 * W06-03 Customer 360 Durable Notes, Tags & Media Tab.
 * Backed by PostgreSQL migrations 091 (crm_customer_note, crm_customer_tag) & media_asset_record.
 */
export function Customer360MediaAndNotesTab({
  customerId,
  canEdit,
}: {
  readonly customerId: string;
  readonly canEdit: boolean;
}) {
  const { generation } = useSession();
  const [data, setData] = useState<TimelineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await northStart.request<TimelineResponse>(
        `/v1/crm/customers/${encodeURIComponent(customerId)}/timeline`,
        { redirectOnForbidden: false },
      );
      setData(res);
    } catch {
      setError('Không thể tải ghi chú, nhãn và tệp phương tiện của khách hàng.');
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    void load();
  }, [generation, load]);

  async function submitNote(event: FormEvent) {
    event.preventDefault();
    if (!noteBody.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await northStart.request(`/v1/crm/customers/${encodeURIComponent(customerId)}/notes`, {
        method: 'POST',
        body: JSON.stringify({ body: noteBody.trim() }),
        redirectOnForbidden: false,
      });
      setNoteBody('');
      await load();
    } catch {
      setError('Không thể lưu ghi chú nội bộ.');
    } finally {
      setBusy(false);
    }
  }

  async function submitTag(event: FormEvent) {
    event.preventDefault();
    if (!tagInput.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await northStart.request(`/v1/crm/customers/${encodeURIComponent(customerId)}/tags`, {
        method: 'POST',
        body: JSON.stringify({ tagLabel: tagInput.trim() }),
        redirectOnForbidden: false,
      });
      setTagInput('');
      await load();
    } catch {
      setError('Không thể gắn nhãn khách hàng.');
    } finally {
      setBusy(false);
    }
  }

  async function removeTag(tag: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await northStart.request(
        `/v1/crm/customers/${encodeURIComponent(customerId)}/tags/${encodeURIComponent(tag)}`,
        { method: 'DELETE', redirectOnForbidden: false },
      );
      await load();
    } catch {
      setError('Không thể gỡ nhãn khách hàng.');
    } finally {
      setBusy(false);
    }
  }

  const mappedMedia = (data?.mediaAssets ?? []).map(mapCustomerMediaToAttachment);

  return (
    <div className="space-y-4 pt-2 text-xs" data-testid="c360-notes-tags-media-tab">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[#17233B]">Ghi chú nội bộ, Nhãn &amp; Media đính kèm</h2>
        <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`size-3 ${loading ? 'animate-spin' : ''}`} /> Làm mới
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
          {error}
        </p>
      )}

      {/* Tags Section */}
      <section className="space-y-2 rounded-lg border border-border p-3" data-testid="c360-tags-section">
        <div className="flex items-center gap-1.5 font-semibold text-[#17233B]">
          <Tag className="size-3.5 text-[#2457D6]" /> Nhãn phân loại ({data?.tags.length ?? 0})
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(data?.tags ?? []).length === 0 ? (
            <span className="text-muted-foreground">Chưa gắn nhãn nào.</span>
          ) : (
            (data?.tags ?? []).map((t) => (
              <Badge key={t.tagKey} variant="secondary" className="gap-1 text-xs" data-testid={`c360-tag-${t.tagLabel}`}>
                {t.tagLabel}
                {canEdit && (
                  <button
                    type="button"
                    aria-label={`Gỡ nhãn ${t.tagLabel}`}
                    onClick={() => void removeTag(t.tagKey)}
                    className="ml-0.5 rounded-full hover:bg-black/10"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </Badge>
            ))
          )}
        </div>
        {canEdit && (
          <form onSubmit={(e) => void submitTag(e)} className="flex max-w-sm gap-2 pt-1">
            <Input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="Thêm nhãn (VD: VIP, IELTS-2026)…"
              aria-label="Nhập nhãn khách hàng"
              className="h-8 text-xs"
              data-testid="c360-tag-input"
            />
            <Button type="submit" size="sm" className="h-8 gap-1 text-xs" disabled={busy || !tagInput.trim()} data-testid="c360-tag-add">
              <Plus className="size-3.5" /> Gắn nhãn
            </Button>
          </form>
        )}
      </section>

      {/* Durable Notes Section */}
      <section className="space-y-2.5 rounded-lg border border-border p-3" data-testid="c360-notes-section">
        <div className="flex items-center gap-1.5 font-semibold text-[#17233B]">
          <FileText className="size-3.5 text-[#2457D6]" /> Ghi chú nội bộ bền vững ({data?.notes.length ?? 0})
        </div>
        {canEdit && (
          <form onSubmit={(e) => void submitNote(e)} className="flex gap-2">
            <Input
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="Ghi nhận lịch sử tư vấn, hẹn gọi lại hoặc yêu cầu đặc biệt…"
              aria-label="Nội dung ghi chú nội bộ"
              className="h-8 text-xs"
              data-testid="c360-note-input"
            />
            <Button type="submit" size="sm" className="h-8 text-xs" disabled={busy || !noteBody.trim()} data-testid="c360-note-submit">
              Lưu ghi chú
            </Button>
          </form>
        )}
        {(data?.notes ?? []).length === 0 ? (
          <p className="text-muted-foreground">Chưa có ghi chú nội bộ nào được lưu cho khách hàng này.</p>
        ) : (
          <ul className="divide-y divide-border/70">
            {(data?.notes ?? []).map((n) => (
              <li key={n.id} className="py-2" data-testid="c360-note-item">
                <p className="whitespace-pre-wrap text-foreground">{n.body}</p>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Tác giả: {n.authorUserId} · {formatVnFullDateTime(n.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Media Gallery Section */}
      <section className="space-y-2 rounded-lg border border-border p-3" data-testid="c360-media-section">
        <p className="font-semibold text-[#17233B]">Tệp phương tiện hội thoại ({mappedMedia.length})</p>
        {mappedMedia.length === 0 ? (
          <p className="text-muted-foreground">Chưa có hình ảnh, âm thanh hoặc tệp đính kèm nào được liên kết.</p>
        ) : (
          <InboxMediaAttachmentView attachments={mappedMedia} />
        )}
      </section>
    </div>
  );
}
