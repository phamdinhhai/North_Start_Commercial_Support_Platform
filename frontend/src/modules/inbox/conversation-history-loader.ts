import { northStart } from '@/providers/north-start';
import type { ProtectedConversationItem, ProtectedConversationMessage } from './protected-conversation-context';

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
    items?: Array<{ receiptId: string; messageId?: string | null; utterance: string | null; speaker: string; observedAt: string; completeness: string }>;
    hasMoreOlder?: boolean;
    nextBeforeTime?: string | null;
  }>(`/v1/source-integrations/conversations/${encodeURIComponent(conv.conversationId)}/messages?${q.toString()}`, {
    redirectOnForbidden: false,
  });

  const items: ProtectedConversationMessage[] = (res.items ?? []).map((m) => ({
    receiptId: m.receiptId,
    messageId: m.messageId ?? m.receiptId,
    utterance: m.utterance ?? null,
    speaker: m.speaker,
    observedAt: m.observedAt,
    verification: 'UNVERIFIED',
    completeness: m.completeness,
  }));
  return {
    items,
    hasMoreOlder: Boolean(res.hasMoreOlder),
    nextBeforeTime: res.nextBeforeTime ?? null,
  };
}
