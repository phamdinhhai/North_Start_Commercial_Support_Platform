import type { AuthContext } from '../../ports/auth';
import { SourceIntegrationError } from '../../ports/source-observation';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';

const identifier = /^[A-Za-z0-9:_./-]{1,256}$/u;
const connection = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

function scopeFromBody(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).sort().join() !== 'connectionId,conversationId,pageId') {
    throw new SourceIntegrationError('INPUT_INVALID', 400);
  }
  const { connectionId, conversationId, pageId } = body as Record<string, unknown>;
  if (typeof connectionId !== 'string' || !connection.test(connectionId) ||
      typeof conversationId !== 'string' || !identifier.test(conversationId) ||
      typeof pageId !== 'string' || !identifier.test(pageId)) throw new SourceIntegrationError('INPUT_INVALID', 400);
  return { connectionId, conversationId, pageId, provider: 'pancake' as const };
}

/** Bounded local extractive assistant. The return value cannot dispatch or mutate any domain record. */
export class ConversationDraftService {
  constructor(
    private readonly source: Pick<SourceIntegrationService, 'conversations'>,
    private readonly knowledge: Pick<KnowledgeService, 'search'>,
    private readonly enabled: boolean,
  ) {}

  async generate(actor: AuthContext | null, body: unknown) {
    if (!this.enabled) throw new SourceIntegrationError('DRAFT_ASSISTANT_DISABLED', 404);
    if (!actor?.workspaceId || !actor.userId) throw new SourceIntegrationError('UNAUTHORIZED', 401);
    if (actor.isDemo || !['admin', 'manager', 'sales'].includes(actor.role)) {
      throw new SourceIntegrationError('FORBIDDEN', 403);
    }
    const scope = scopeFromBody(body);
    const page = await this.source.conversations(actor, { ...scope, limit: 2 });
    const candidates = page.items.filter(item => item.connectionId === scope.connectionId &&
      item.pageId === scope.pageId && item.conversationId === scope.conversationId && item.provider === scope.provider);
    if (candidates.length > 1 || page.nextCursor) throw new SourceIntegrationError('CONVERSATION_SCOPE_AMBIGUOUS', 409);
    const context = candidates[0];
    if (!context) throw new SourceIntegrationError('CONVERSATION_NOT_FOUND', 404);

    const inquiry = [...context.messages].reverse().find(message =>
      message.speaker === 'customer' && typeof message.utterance === 'string' && message.utterance.trim() !== '');
    const terms = inquiry?.utterance?.slice(0, 500).match(/[\p{L}\p{N}]{2,32}/gu)?.slice(0, 8).join(' ').slice(0, 256).trim();
    const base = {
      generationMode: 'DETERMINISTIC_SYNTHETIC' as const,
      review: 'REQUIRES_HUMAN_REVIEW' as const,
      completeness: 'UNKNOWN' as const,
      conversation: { ...scope, verification: context.verification, receiptId: inquiry?.receiptId ?? null },
    };
    if (!terms || !inquiry || context.messageHistoryTruncated) {
      return { ...base, status: 'INSUFFICIENT_CONTEXT' as const, draft: null, sources: [] };
    }
    const matches = await this.knowledge.search(actor, { query: terms, sourceKind: 'synthetic_fixture', limit: 3 });
    const sources = matches.hits.filter(hit => hit.isSynthetic).map(hit => ({
      documentId: hit.documentId, revisionId: hit.revisionId, revisionNumber: hit.revisionNumber, chunkId: hit.chunkId,
      title: hit.title, href: '/v1/knowledge/documents/' + encodeURIComponent(hit.documentId),
      excerpt: hit.snippet.slice(0, 400),
    }));
    if (!sources.length) return { ...base, status: 'NO_SUPPORTED_ANSWER' as const, draft: null, sources };
    return {
      ...base, status: 'DRAFT_AVAILABLE' as const,
      draft: 'Thanks for your question. Here is the information from our reference material:\n\n'
        + sources.map((source, index) => '[' + (index + 1) + '] ' + source.excerpt).join('\n\n'),
      sources,
    };
  }
}
