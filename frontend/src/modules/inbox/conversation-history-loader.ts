import { northStart } from '@/providers/north-start';
import type {
  ActivityTimeSource,
  ProtectedConversationAttachment,
  ProtectedConversationItem,
  ProtectedConversationMessage,
} from './protected-conversation-context';

interface RawPaginatedMessage {
  readonly receiptId: string;
  readonly messageId?: string | null;
  readonly conversationId?: string;
  readonly pageId?: string | null;
  readonly utterance: string | null;
  readonly speaker: string;
  readonly observedAt: string;
  readonly occurredAt?: string | null;
  readonly ingestedAt?: string | null;
  readonly timeSource?: ActivityTimeSource | null;
  readonly senderId?: string | null;
  readonly senderName?: string | null;
  readonly adminId?: string | null;
  readonly adminName?: string | null;
  readonly isAutomated?: boolean | null;
  readonly aiGenerated?: boolean | null;
  readonly isRemoved?: boolean | null;
  readonly removedBy?: string | null;
  readonly replyToMessageId?: string | null;
  readonly contentType?: string;
  readonly attachments?: readonly ProtectedConversationAttachment[];
  readonly hadHtml?: boolean;
  readonly verification?: string;
  readonly completeness: string;
}

/**
 * W06-02 Read-only cursor-paginated conversation history loader (>100 messages).
 * Strictly GET-only; never sends or mutates external conversation messages.
 */
export async function fetchOlderConversationMessages(
  conv: Pick<ProtectedConversationItem, 'conversationId' | 'connectionId' | 'pageId'>,
  options: { readonly beforeTime?: string | null; readonly search?: string; readonly limit?: number },
): Promise<{
  readonly items: readonly ProtectedConversationMessage[];
  readonly hasMoreOlder: boolean;
  readonly nextBeforeTime: string | null;
}> {
  const q = new URLSearchParams({ limit: String(options.limit ?? 50) });
  if (conv.connectionId) q.set('connectionId', conv.connectionId);
  if (conv.pageId) q.set('pageId', conv.pageId);
  if (options.search?.trim()) q.set('search', options.search.trim());
  else if (options.beforeTime) q.set('beforeTime', options.beforeTime);

  const res = await northStart.request<{
    items?: readonly RawPaginatedMessage[];
    hasMoreOlder?: boolean;
    nextBeforeTime?: string | null;
  }>(`/v1/source-integrations/conversations/${encodeURIComponent(conv.conversationId)}/messages?${q.toString()}`, {
    redirectOnForbidden: false,
  });

  const items: ProtectedConversationMessage[] = (res.items ?? []).map((m) => ({
    receiptId: m.receiptId,
    messageId: m.messageId ?? m.receiptId,
    conversationId: m.conversationId ?? conv.conversationId,
    pageId: m.pageId ?? conv.pageId ?? null,
    utterance: m.utterance ?? null,
    speaker: m.speaker,
    observedAt: m.observedAt,
    occurredAt: m.occurredAt ?? null,
    ingestedAt: m.ingestedAt ?? null,
    timeSource: m.timeSource ?? null,
    senderId: m.senderId ?? null,
    senderName: m.senderName ?? null,
    adminId: m.adminId ?? null,
    adminName: m.adminName ?? null,
    isAutomated: m.isAutomated ?? null,
    aiGenerated: m.aiGenerated ?? null,
    isRemoved: m.isRemoved ?? null,
    removedBy: m.removedBy ?? null,
    replyToMessageId: m.replyToMessageId ?? null,
    contentType: m.contentType,
    attachments: m.attachments,
    hadHtml: m.hadHtml,
    verification: m.verification ?? 'UNVERIFIED',
    completeness: m.completeness,
  }));
  return {
    items,
    hasMoreOlder: Boolean(res.hasMoreOlder),
    nextBeforeTime: res.nextBeforeTime ?? null,
  };
}

/** Triggers a manual read-only sync across all active live Pancake connections in the current workspace. */
export async function syncActivePancakeConnections(): Promise<{
  readonly total: number;
  readonly synced: number;
  readonly newlyAdmitted: number;
}> {
  const res = await northStart.request<{
    readonly items?: readonly { readonly id: string; readonly provider: string; readonly route: string; readonly status: string }[];
  }>('/v1/source-integrations/connections', { redirectOnForbidden: false });
  const activePancake = (res.items ?? []).filter(
    (c) => c.provider === 'pancake' && c.route === 'pancake-page-api' && c.status === 'active',
  );
  let synced = 0;
  let newlyAdmitted = 0;
  for (const conn of activePancake) {
    try {
      const outcome = await northStart.request<{ readonly counts?: { readonly newlyAdmitted?: number | null } }>(
        `/v1/integrations/connections/${encodeURIComponent(conn.id)}/sync`,
        {
          method: 'POST',
          body: JSON.stringify({ mode: 'manual', syncWindowDays: 30, selectedDatasets: ['conversations', 'customers'] }),
          redirectOnForbidden: false,
        },
      );
      synced += 1;
      newlyAdmitted += Number(outcome.counts?.newlyAdmitted ?? 0);
    } catch {
      /* continue syncing remaining active pages */
    }
  }
  return { total: activePancake.length, synced, newlyAdmitted };
}

/** Pulls latest messages for one active Pancake conversation (cooldown-protected server-side). */
export async function refreshActivePancakeConversation(
  connectionId: string,
  conversationId: string,
): Promise<{ readonly refreshed: boolean; readonly newlyAdmitted: number }> {
  try {
    const res = await northStart.request<{ readonly refreshed?: boolean; readonly newlyAdmitted?: number }>(
      `/v1/inbox/outbound/conversations/${encodeURIComponent(conversationId)}/refresh`,
      {
        method: 'POST',
        body: JSON.stringify({ connectionId }),
        redirectOnForbidden: false,
      },
    );
    return { refreshed: Boolean(res.refreshed), newlyAdmitted: Number(res.newlyAdmitted ?? 0) };
  } catch {
    return { refreshed: false, newlyAdmitted: 0 };
  }
}
