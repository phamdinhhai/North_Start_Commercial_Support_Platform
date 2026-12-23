import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, LockKeyhole, Send, ShieldCheck, StickyNote, Unlock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { northStart, useSession } from '@/providers/north-start';
import { InboxInternalNoteComposer } from './InboxInternalNoteComposer';
import { classifyOutboundReplyError, formatOutboundDispatchStateBadge } from './outbound-reply-helpers';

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
  reasonVi: 'Chế độ chuẩn bị · Chờ Owner bật gửi tin trực tiếp ra Pancake (fail-closed).',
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

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Unified Inbox Composer Switcher (Impeccable v4.13.16):
 * - Tab 1 (`internal`): Warm amber Internal Note composer (visually unmistakable from outbound chat).
 * - Tab 2 (`reply`): Distinct cobalt Human Outbound Reply to Pancake (strictly manual, I-03 draft-only AI,
 *   fail-closed when Owner runtime gate is off, idempotent per-send key, zero auto-retry on AMBIGUOUS).
 */
export function InboxHumanReplyComposer({
  connectionId,
  conversationId,
  provider,
  internalDraft,
  onInternalDraftChange,
  notice,
  onCapabilitiesChange,
  onReplySent,
}: {
  readonly connectionId?: string | null;
  readonly conversationId?: string | null;
  readonly provider?: string | null;
  readonly internalDraft: string;
  readonly onInternalDraftChange: (next: string) => void;
  readonly notice?: string;
  readonly onCapabilitiesChange?: (caps: OutboundCapabilitiesState) => void;
  readonly onReplySent?: () => void;
}) {
  const { session } = useSession();
  const [mode, setMode] = useState<'internal' | 'reply'>('internal');
  const [caps, setCaps] = useState<OutboundCapabilitiesState>(DEFAULT_LOCKED_CAPABILITIES);
  const [dispatches, setDispatches] = useState<readonly OutboundDispatchItem[]>([]);
  const [replyText, setReplyText] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => createIdempotencyKey());
  const [sending, setSending] = useState(false);
  const [enablingPolicy, setEnablingPolicy] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ readonly kind: 'success' | 'error' | 'ambiguous'; readonly text: string } | null>(null);
  const [ambiguousLock, setAmbiguousLock] = useState(false);
  const refreshEpochRef = useRef(0);

  const isPancake = provider === 'pancake' && Boolean(connectionId) && Boolean(conversationId);
  const isAdmin = session.context?.role === 'admin' && !session.syntheticOnly;

  async function refreshOutboundState(includeDispatches = mode === 'reply') {
    const epoch = ++refreshEpochRef.current;
    if (!isPancake || !connectionId || !conversationId) {
      setCaps(DEFAULT_LOCKED_CAPABILITIES);
      setDispatches([]);
      onCapabilitiesChange?.(DEFAULT_LOCKED_CAPABILITIES);
      return;
    }
    try {
      const q = new URLSearchParams({ connectionId, conversationId });
      const loadedCaps = await northStart.request<OutboundCapabilitiesState>(
        `/v1/inbox/outbound/capabilities?${q.toString()}`,
        { redirectOnForbidden: false },
      );
      if (epoch !== refreshEpochRef.current) return;
      setCaps(loadedCaps);
      onCapabilitiesChange?.(loadedCaps);
    } catch {
      if (epoch !== refreshEpochRef.current) return;
      setCaps(DEFAULT_LOCKED_CAPABILITIES);
      onCapabilitiesChange?.(DEFAULT_LOCKED_CAPABILITIES);
    }
    if (!includeDispatches) return;
    try {
      const dq = new URLSearchParams({ connectionId, conversationId, limit: '5' });
      const log = await northStart.request<{ readonly items: readonly OutboundDispatchItem[] }>(
        `/v1/inbox/outbound/dispatches?${dq.toString()}`,
        { redirectOnForbidden: false },
      );
      if (epoch !== refreshEpochRef.current) return;
      setDispatches(Array.isArray(log.items) ? log.items : []);
    } catch {
      if (epoch !== refreshEpochRef.current) return;
      setDispatches([]);
    }
  }

  useEffect(() => {
    setReplyText('');
    setIdempotencyKey(createIdempotencyKey());
    setStatusBanner(null);
    setAmbiguousLock(false);
    setDispatches([]);
    void refreshOutboundState(mode === 'reply');
    return () => { refreshEpochRef.current += 1; };
  }, [connectionId, conversationId, provider]);

  useEffect(() => {
    if (mode === 'reply') void refreshOutboundState(true);
  }, [mode]);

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
      setStatusBanner({
        kind: 'success',
        text: res.replayed
          ? 'Tin nhắn đã được xác nhận trước đó (chống gửi trùng).'
          : 'Đã gửi tin nhắn trực tiếp tới khách qua Pancake.',
      });
      setDispatches((prev) => [res.dispatch, ...prev.filter((item) => item.id !== res.dispatch.id)].slice(0, 5));
      onReplySent?.();
    } catch (err: unknown) {
      const classified = classifyOutboundReplyError(err);
      if (classified.kind === 'ambiguous') {
        setAmbiguousLock(true);
        setStatusBanner({ kind: 'ambiguous', text: classified.message });
      } else {
        if (classified.shouldRotateKey) setIdempotencyKey(createIdempotencyKey());
        setStatusBanner({ kind: 'error', text: classified.message });
      }
      void refreshOutboundState();
    } finally {
      setSending(false);
    }
  }

  async function handleEnableConnectionWrite() {
    if (!connectionId || !isAdmin || enablingPolicy) return;
    setEnablingPolicy(true);
    setStatusBanner(null);
    try {
      await northStart.request(`/v1/inbox/outbound/connections/${encodeURIComponent(connectionId)}/policy`, {
        method: 'POST',
        body: JSON.stringify({ enabled: true }),
        redirectOnForbidden: false,
      });
      await refreshOutboundState();
      setStatusBanner({ kind: 'success', text: 'Đã bật quyền gửi tin thủ công cho Trang Pancake này.' });
    } catch {
      setStatusBanner({ kind: 'error', text: 'Không thể cập nhật quyền gửi cho kết nối Pancake này.' });
    } finally {
      setEnablingPolicy(false);
    }
  }

  return (
    <div className="space-y-2" data-testid="inbox-composer-shell">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-border bg-[#F4F7FB] p-0.5" role="tablist" aria-label="Chế độ soạn thảo hộp thư">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'internal'}
            onClick={() => setMode('internal')}
            data-testid="inbox-mode-internal-tab"
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              mode === 'internal'
                ? 'bg-amber-100 text-amber-950 shadow-xs'
                : 'text-[#52657A] hover:text-[#18273A]'
            }`}
          >
            <StickyNote className="size-3" aria-hidden="true" />
            Ghi chú nội bộ
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'reply'}
            onClick={() => setMode('reply')}
            data-testid="inbox-mode-reply-tab"
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              mode === 'reply'
                ? 'bg-[#244FA8] text-white shadow-xs'
                : 'text-[#52657A] hover:text-[#18273A]'
            }`}
          >
            <Send className="size-3" aria-hidden="true" />
            Trả lời khách (Pancake)
            {!caps.enabled && <LockKeyhole className="size-2.5 opacity-80" aria-hidden="true" />}
          </button>
        </div>
        {mode === 'reply' && (
          <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold ${
            caps.enabled ? 'bg-[#E4F4EC] text-[#136342]' : 'bg-[#EEF2F7] text-[#344E73]'
          }`} data-testid="inbox-outbound-capability-pill">
            {caps.enabled ? <Unlock className="size-2.5" aria-hidden="true" /> : <LockKeyhole className="size-2.5" aria-hidden="true" />}
            {caps.enabled ? 'Sẵn sàng gửi thủ công' : 'Đang khóa gửi tin'}
          </span>
        )}
      </div>

      {mode === 'internal' ? (
        <InboxInternalNoteComposer value={internalDraft} onChange={onInternalDraftChange} notice={notice} />
      ) : (
        <div className="space-y-2 rounded-xl border border-[#C9DBFD] bg-[#F0F6FF]/85 p-3" data-testid="inbox-human-reply-composer">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[#DCE8FE] px-2 py-0.5 text-[11px] font-semibold text-[#1D3E8A]">
              <Send className="size-3" aria-hidden="true" />
              Trả lời trực tiếp qua Pancake · Chỉ nhân sự thao tác
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {QUICK_REPLY_CHIPS.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={ambiguousLock || sending}
                  onClick={() => setReplyText(chip.text)}
                  className="rounded-full border border-[#BFD4FC] bg-white px-2 py-0.5 text-[10px] font-medium text-[#1D3E8A] hover:bg-[#E7EFFF] disabled:opacity-50"
                >
                  + {chip.label}
                </button>
              ))}
              {internalDraft.trim() && (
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

          {!caps.enabled && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#D4DFEE] bg-white/90 px-2.5 py-1.5 text-[11px] text-[#344E73]" data-testid="inbox-outbound-locked-notice">
              <span className="flex items-center gap-1.5">
                <LockKeyhole className="size-3.5 shrink-0 text-[#244FA8]" aria-hidden="true" />
                {caps.reasonVi}
              </span>
              {isAdmin && caps.runtimeEnabled && caps.connectionWriteEnabled === false && (
                <Button type="button" size="sm" variant="outline" className="h-6 text-[10px]" disabled={enablingPolicy} onClick={() => void handleEnableConnectionWrite()}>
                  {enablingPolicy ? 'Đang bật…' : 'Bật quyền gửi cho Trang này'}
                </Button>
              )}
            </div>
          )}

          <textarea
            rows={2}
            value={replyText}
            onChange={(e) => { setReplyText(e.target.value); if (statusBanner?.kind === 'error') setStatusBanner(null); }}
            disabled={ambiguousLock || sending}
            aria-label="Nhập nội dung trả lời khách hàng qua Pancake"
            placeholder={
              caps.enabled
                ? 'Nhập tin nhắn trả lời khách qua Pancake (chỉ gửi khi bạn nhấn Gửi cho khách)…'
                : 'Bạn có thể soạn sẵn nội dung tại đây; nút gửi đang khóa cho đến khi Owner cấp phép…'
            }
            data-testid="inbox-human-reply-textarea"
            className="w-full rounded-lg border border-[#BFD4FC] bg-white px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-[#244FA8] disabled:bg-[#F4F7FB]"
          />

          {statusBanner && (
            <p
              role={statusBanner.kind === 'success' ? 'status' : 'alert'}
              className={`flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium ${
                statusBanner.kind === 'success'
                  ? 'border border-[#BCE3CE] bg-[#E4F4EC] text-[#136342]'
                  : statusBanner.kind === 'ambiguous'
                    ? 'border border-amber-300 bg-amber-50 text-amber-950'
                    : 'border border-[#F5C2BE] bg-[#FDE9E7] text-[#A52B28]'
              }`}
              data-testid="inbox-human-reply-status"
            >
              {statusBanner.kind === 'success' ? (
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{statusBanner.text}</span>
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#344E73]">
            <span className="flex items-center gap-1">
              <ShieldCheck className="size-3.5 text-[#244FA8]" aria-hidden="true" />
              I-03: AI chỉ gợi ý nháp, không bao giờ tự gửi tin cho khách.
            </span>
            <div className="flex items-center gap-2">
              {ambiguousLock && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 bg-white px-2.5 text-[11px]"
                  onClick={() => { setAmbiguousLock(false); setReplyText(''); setIdempotencyKey(createIdempotencyKey()); setStatusBanner(null); }}
                >
                  Soạn tin mới
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                className="h-7 gap-1.5 bg-[#244FA8] px-3 text-[11px] text-white hover:bg-[#1D3E8A] disabled:opacity-50"
                disabled={!caps.enabled || sending || ambiguousLock || !replyText.trim()}
                onClick={() => void handleSendHumanReply()}
                data-testid="inbox-human-reply-send-btn"
              >
                <Send className="size-3" aria-hidden="true" />
                {sending ? 'Đang gửi…' : 'Gửi cho khách'}
              </Button>
            </div>
          </div>

          {dispatches.length > 0 && (
            <div className="space-y-1 border-t border-[#D4DFEE] pt-2" data-testid="inbox-outbound-dispatch-history">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#52657A]">Nhật ký gửi gần đây từ North Start</p>
              <ul className="space-y-1">
                {dispatches.slice(0, 3).map((item) => {
                  const badge = formatOutboundDispatchStateBadge(item.state);
                  return (
                    <li key={item.id} className="flex items-center justify-between gap-2 rounded-md bg-white/80 px-2 py-1 text-[11px]">
                      <span className="truncate text-[#18273A]">{item.messageText}</span>
                      <span className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        badge.tone === 'confirmed'
                          ? 'bg-[#E4F4EC] text-[#136342]'
                          : badge.tone === 'ambiguous' || badge.tone === 'in_flight'
                            ? 'bg-amber-100 text-amber-950'
                            : 'bg-[#FDE9E7] text-[#A52B28]'
                      }`}>
                        <Clock className="size-2.5" aria-hidden="true" />
                        {badge.label} · {formatShortTime(item.createdAt)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
