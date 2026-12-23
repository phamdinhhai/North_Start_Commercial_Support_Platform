import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, LockKeyhole, Send, StickyNote } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { northStart } from '@/providers/north-start';
import { classifyOutboundReplyError } from './outbound-reply-helpers';

export interface OutboundCapabilitiesState {
  readonly enabled: boolean;
  readonly runtimeEnabled: boolean;
  readonly workspaceAllowed: boolean;
  readonly connectionWriteEnabled: boolean | null;
  readonly conversationAllowlistCount: number;
  readonly conversationAllowed: boolean | null;
  readonly actorCanSend: boolean;
  readonly aiAutoSendForbidden: boolean;
  readonly provider: 'pancake';
  readonly reasonCode: string;
  readonly reasonVi: string;
}

export interface OutboundDispatchItem {
  readonly id: string;
  readonly state: string;
  readonly messageText: string;
  readonly providerMessageId: string | null;
  readonly errorMessage: string | null;
  readonly createdAt: string;
  readonly completedAt: string | null;
}

const DEFAULT_LOCKED_CAPABILITIES: OutboundCapabilitiesState = {
  enabled: false,
  runtimeEnabled: false,
  workspaceAllowed: false,
  connectionWriteEnabled: null,
  conversationAllowlistCount: 0,
  conversationAllowed: null,
  actorCanSend: false,
  aiAutoSendForbidden: true,
  provider: 'pancake',
  reasonCode: 'RUNTIME_GATE_DISABLED',
  reasonVi: 'Gửi tin trực tiếp đang tắt.',
};

const QUICK_REPLY_CHIPS: ReadonlyArray<{ readonly label: string; readonly text: string }> = [
  { label: 'Chào hỏi', text: 'Chào bạn, cảm ơn bạn đã nhắn tin. Mình có thể hỗ trợ thông tin gì cho bạn hôm nay ạ?' },
  { label: 'Hẹn tư vấn', text: 'Bạn cho mình xin khung giờ thuận tiện để bên mình gọi tư vấn chi tiết hơn nhé.' },
];

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ns-reply-${crypto.randomUUID()}`;
  }
  return `ns-reply-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Sleek Messenger / Zalo / Pancake-inspired bottom chat input bar.
 * - Single compact bar: Reply mode (default) vs Internal Note mode (warm amber).
 * - Press Enter to send (Shift+Enter for newline).
 * - Preserves P0-1 AMBIGUOUS duplicate-send lock when network/provider delivery state is uncertain.
 */
export function InboxHumanReplyComposer({
  connectionId,
  conversationId,
  crmCustomerId,
  provider,
  pageName,
  internalDraft,
  onInternalDraftChange,
  onCapabilitiesChange,
  onReplySent,
  onNoteSaved,
}: {
  readonly connectionId?: string | null;
  readonly conversationId?: string | null;
  readonly crmCustomerId?: string | null;
  readonly provider?: string | null;
  readonly pageName?: string | null;
  readonly internalDraft: string;
  readonly onInternalDraftChange: (next: string) => void;
  readonly onCapabilitiesChange?: (caps: OutboundCapabilitiesState) => void;
  readonly onReplySent?: (dispatch: OutboundDispatchItem) => void;
  readonly onNoteSaved?: () => void;
}) {
  const [mode, setMode] = useState<'reply' | 'internal'>('reply');
  const [caps, setCaps] = useState<OutboundCapabilitiesState>(DEFAULT_LOCKED_CAPABILITIES);
  const [replyText, setReplyText] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => createIdempotencyKey());
  const [sending, setSending] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [noteFeedback, setNoteFeedback] = useState<{ readonly kind: 'ok' | 'error'; readonly text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ readonly kind: 'error' | 'ambiguous'; readonly text: string } | null>(null);
  const [ambiguousLock, setAmbiguousLock] = useState(false);
  const refreshEpochRef = useRef(0);

  const isPancake = provider === 'pancake' && Boolean(connectionId) && Boolean(conversationId);

  async function refreshCapabilities() {
    const epoch = ++refreshEpochRef.current;
    if (!isPancake || !connectionId || !conversationId) {
      setCaps(DEFAULT_LOCKED_CAPABILITIES);
      onCapabilitiesChange?.(DEFAULT_LOCKED_CAPABILITIES);
      return;
    }
    try {
      const q = new URLSearchParams({ connectionId, conversationId });
      const loaded = await northStart.request<OutboundCapabilitiesState>(
        `/v1/inbox/outbound/capabilities?${q.toString()}`,
        { redirectOnForbidden: false },
      );
      if (epoch !== refreshEpochRef.current) return;
      setCaps(loaded);
      onCapabilitiesChange?.(loaded);
    } catch {
      if (epoch !== refreshEpochRef.current) return;
      setCaps(DEFAULT_LOCKED_CAPABILITIES);
      onCapabilitiesChange?.(DEFAULT_LOCKED_CAPABILITIES);
    }
  }

  useEffect(() => {
    setReplyText('');
    setIdempotencyKey(createIdempotencyKey());
    setStatusBanner(null);
    setNoteFeedback(null);
    setAmbiguousLock(false);
    void refreshCapabilities();
    return () => { refreshEpochRef.current += 1; };
  }, [connectionId, conversationId, provider]);

  async function handleSendHumanReply() {
    if (!isPancake || !connectionId || !conversationId || !caps.enabled || sending || ambiguousLock) return;
    const trimmed = replyText.trim();
    if (!trimmed) return;
    setSending(true);
    setStatusBanner(null);
    try {
      const res = await northStart.request<{ readonly replayed: boolean; readonly dispatch: OutboundDispatchItem }>(
        '/v1/inbox/outbound/reply',
        {
          method: 'POST',
          body: JSON.stringify({
            connectionId,
            conversationId,
            messageText: trimmed,
            idempotencyKey,
            origin: 'human_operator',
          }),
          redirectOnForbidden: false,
        },
      );
      setReplyText('');
      setIdempotencyKey(createIdempotencyKey());
      onReplySent?.(res.dispatch);
    } catch (err: unknown) {
      const classified = classifyOutboundReplyError(err);
      if (classified.kind === 'ambiguous') {
        setAmbiguousLock(true);
        setStatusBanner({ kind: 'ambiguous', text: classified.message });
      } else {
        if (classified.shouldRotateKey) setIdempotencyKey(createIdempotencyKey());
        setStatusBanner({ kind: 'error', text: classified.message });
      }
      void refreshCapabilities();
    } finally {
      setSending(false);
    }
  }

  async function saveInternalNote() {
    const trimmed = internalDraft.trim();
    if (!trimmed || !crmCustomerId || savingNote) return;
    setSavingNote(true);
    setNoteFeedback(null);
    try {
      await northStart.request(`/v1/crm/customers/${encodeURIComponent(crmCustomerId)}/notes`, {
        method: 'POST',
        body: JSON.stringify({ body: trimmed }),
        redirectOnForbidden: false,
      });
      onInternalDraftChange('');
      setNoteFeedback({ kind: 'ok', text: 'Đã lưu ghi chú vào hồ sơ khách hàng.' });
      setTimeout(() => setNoteFeedback(null), 2500);
      onNoteSaved?.();
    } catch {
      setNoteFeedback({ kind: 'error', text: 'Không thể lưu ghi chú lúc này. Hãy thử lại.' });
    } finally {
      setSavingNote(false);
    }
  }

  function copyInternalDraft() {
    if (!internalDraft.trim() || typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(internalDraft).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }).catch(() => undefined);
  }

  const isInternal = mode === 'internal';

  return (
    <div
      className={`shrink-0 border-t border-border px-3 py-2 transition-colors ${isInternal ? 'bg-amber-50/70' : 'bg-white'}`}
      data-testid="inbox-composer-shell"
    >
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 rounded-lg bg-[#F1F5F9] p-0.5" role="tablist" aria-label="Chế độ soạn thảo">
          <button
            type="button"
            role="tab"
            aria-selected={!isInternal}
            onClick={() => setMode('reply')}
            data-testid="inbox-mode-reply-tab"
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
              !isInternal ? 'bg-white text-[#1D4ED8] shadow-2xs' : 'text-[#52657A] hover:text-[#18273A]'
            }`}
          >
            <Send className="size-3" aria-hidden="true" />
            Trả lời
            {!caps.enabled && <LockKeyhole className="size-2.5 opacity-60" aria-hidden="true" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isInternal}
            onClick={() => setMode('internal')}
            data-testid="inbox-mode-internal-tab"
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
              isInternal ? 'bg-amber-200/80 text-amber-950 shadow-2xs' : 'text-[#52657A] hover:text-[#18273A]'
            }`}
          >
            <StickyNote className="size-3" aria-hidden="true" />
            Ghi chú nội bộ
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {QUICK_REPLY_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              disabled={!isInternal && (ambiguousLock || sending)}
              onClick={() => (isInternal ? onInternalDraftChange(chip.text) : setReplyText(chip.text))}
              className="rounded-full border border-border/80 bg-white px-2 py-0.5 text-[10px] font-medium text-[#344E73] hover:bg-[#F4F7FB] disabled:opacity-50"
            >
              + {chip.label}
            </button>
          ))}
          {!isInternal && internalDraft.trim() && (
            <button
              type="button"
              disabled={ambiguousLock || sending}
              onClick={() => setReplyText(internalDraft)}
              className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-950 hover:bg-amber-100 disabled:opacity-50"
            >
              Chép từ nháp
            </button>
          )}
        </div>
      </div>

      {statusBanner && (
        <div
          role="alert"
          data-testid="inbox-human-reply-status"
          className={`mb-1.5 flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[11px] font-medium ${
            statusBanner.kind === 'ambiguous'
              ? 'border border-amber-300 bg-amber-50 text-amber-950'
              : 'border border-[#F5C2BE] bg-[#FDE9E7] text-[#A52B28]'
          }`}
        >
          <span className="flex items-center gap-1.5">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
            {statusBanner.text}
          </span>
          {ambiguousLock && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 shrink-0 bg-white px-2 text-[10px]"
              onClick={() => { setAmbiguousLock(false); setReplyText(''); setIdempotencyKey(createIdempotencyKey()); setStatusBanner(null); }}
            >
              Soạn tin mới
            </Button>
          )}
        </div>
      )}

      {isInternal ? (
        <div className="space-y-1.5" data-testid="inbox-internal-note-composer">
          {noteFeedback && (
            <p role="status" className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${noteFeedback.kind === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>
              {noteFeedback.text}
            </p>
          )}
          <div className="flex items-end gap-2">
            <textarea
              rows={2}
              value={internalDraft}
              onChange={(e) => { onInternalDraftChange(e.target.value); if (noteFeedback) setNoteFeedback(null); }}
              aria-label="Ghi chú nội bộ"
              placeholder={crmCustomerId ? 'Nhập ghi chú nội bộ để lưu vào hồ sơ khách hàng…' : 'Nhập ghi chú nội bộ hoặc bản nháp…'}
              className="max-h-28 min-h-[38px] flex-1 resize-none rounded-xl border border-amber-300/90 bg-white px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
            {crmCustomerId && (
              <Button
                type="button"
                size="sm"
                className="h-9 shrink-0 bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-45"
                disabled={savingNote || !internalDraft.trim()}
                onClick={() => void saveInternalNote()}
                data-testid="inbox-save-internal-note-btn"
              >
                {savingNote ? 'Đang lưu…' : 'Lưu ghi chú'}
              </Button>
            )}
            {internalDraft.trim() && (
              <Button type="button" size="sm" variant="outline" className="h-9 shrink-0 bg-white px-2.5 text-xs" onClick={copyInternalDraft}>
                {copied ? <Check className="mr-1 size-3.5 text-[#15803D]" /> : <Copy className="mr-1 size-3.5" />}
                {copied ? 'Đã chép' : 'Chép'}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex items-end gap-2" data-testid="inbox-human-reply-composer">
          <textarea
            rows={1}
            value={replyText}
            onChange={(e) => { setReplyText(e.target.value); if (statusBanner?.kind === 'error') setStatusBanner(null); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSendHumanReply();
              }
            }}
            disabled={ambiguousLock || sending}
            aria-label="Nhập tin nhắn trả lời khách hàng"
            placeholder={
              caps.enabled
                ? `Trả lời từ ${pageName?.trim() || 'Trang'}… (Enter để gửi, Shift+Enter xuống dòng)`
                : 'Gửi tin trực tiếp đang tạm khóa…'
            }
            data-testid="inbox-human-reply-textarea"
            className="max-h-28 min-h-[38px] flex-1 resize-none rounded-xl border border-border bg-[#F8FAFC] px-3 py-2 text-[13px] text-foreground placeholder:text-[#7B8FA6] focus:border-[#2457D6] focus:bg-white focus:outline-none disabled:opacity-60"
          />
          <Button
            type="button"
            size="sm"
            title={!caps.enabled ? caps.reasonVi : 'Gửi tin nhắn (Enter)'}
            className="h-9 shrink-0 gap-1.5 rounded-xl bg-[#2457D6] px-3.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-45"
            disabled={!caps.enabled || sending || ambiguousLock || !replyText.trim()}
            onClick={() => void handleSendHumanReply()}
            data-testid="inbox-human-reply-send-btn"
          >
            {caps.enabled ? <Send className="size-3.5" aria-hidden="true" /> : <LockKeyhole className="size-3.5" aria-hidden="true" />}
            <span>{sending ? 'Đang gửi…' : 'Gửi'}</span>
          </Button>
        </div>
      )}
    </div>
  );
}
