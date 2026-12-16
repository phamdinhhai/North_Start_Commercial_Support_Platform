import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConversationDraftService } from '../application/assist/conversation-draft.service';
import { KnowledgeService } from '../application/knowledge/knowledge.service';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../domain/content-digest/content-digester';
import { InMemoryKnowledgeStore } from '../infra/knowledge/in-memory-knowledge.store';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../ports/auth';
import type { SourceConversation, SourceIntegrationStore } from '../ports/source-observation';
import { ConversationDraftController } from './conversation-draft.controller';

const admin: AuthContext = { workspaceId: 'workspace-a', userId: 'admin-a', role: 'admin', isDemo: false };
const sales: AuthContext = { ...admin, userId: 'sales-a', role: 'sales' };
const other: AuthContext = { ...admin, workspaceId: 'workspace-b' };
const scope = { connectionId: '00000000-0000-4000-8000-000000000001', pageId: 'page-1', conversationId: 'conversation-1' };
const item: SourceConversation = {
  ...scope, canonicalId: 'fixture', provider: 'pancake', completeness: 'UNKNOWN', verification: 'UNVERIFIED',
  messages: [
    { pageId: scope.pageId, conversationId: scope.conversationId, messageId: 'm1', receiptId: 'r1',
      speaker: 'customer', utterance: 'What is the tuition installment policy?',
      observedAt: '2026-12-05T00:00:00Z', verification: 'UNVERIFIED', completeness: 'UNKNOWN' },
    { pageId: scope.pageId, conversationId: scope.conversationId, messageId: 'm2', receiptId: 'r2',
      speaker: 'staff', utterance: 'Internal note to keep out of the draft',
      observedAt: '2026-12-05T01:00:00Z', verification: 'UNVERIFIED', completeness: 'UNKNOWN' },
  ],
};

describe('governed draft HTTP', () => {
  let app: NestFastifyApplication | undefined;
  afterEach(async () => app?.close());

  async function boot(enabled = true) {
    const clock = () => new Date('2026-12-06T04:00:00.000Z');
    const keyring = new InMemoryWorkspaceKeyring();
    for (const workspace of [admin.workspaceId, other.workspaceId]) keyring.rotate(workspace, 'test-key', Buffer.alloc(32, 17));
    const knowledge = new KnowledgeService(new InMemoryKnowledgeStore(clock), createHmacContentDigester(keyring),
      { enabled: true, syntheticOnly: true }, clock);
    const ingest = (actor: AuthContext, content: string) => knowledge.ingestDocument(actor, {
      externalKey: 'faq', title: 'Tuition FAQ', content, isSynthetic: true, approvalStatus: 'approved',
      provenance: { sourceKind: 'synthetic_fixture', sourceSystem: 'test', sourceRef: 'faq-1', capturedAt: clock().toISOString() },
    });
    const document = await ingest(admin, 'Tuition installments are available after registration.');
    await ingest(other, 'Foreign tuition installment policy: inaccessible fixture.');
    const conversationPage = vi.fn(async (workspace: string, actor: string) => ({
      items: workspace === sales.workspaceId && actor === sales.userId ? [item] : [], nextCursor: null,
    }));
    const recordConversationContextAccess = vi.fn(async () => undefined);
    const service = new ConversationDraftService(
      new SourceIntegrationService({ conversationPage, recordConversationContextAccess } as unknown as SourceIntegrationStore,
        vi.fn(), true), knowledge, enabled);
    const module = await Test.createTestingModule({
      controllers: [ConversationDraftController],
      providers: [
        { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: ({ headers }: { headers: Record<string, string> }) =>
          headers.authorization === 'sales' ? sales : headers.authorization === 'other' ? other
            : headers.authorization === 'viewer' ? { ...sales, role: 'viewer' } : null } },
        { provide: ConversationDraftService, useValue: service },
      ],
    }).compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1');
    await app.init();
    const submit = (authorization: string, payload: object = scope) => app!.inject({
      url: '/v1/assist/reply-draft', method: 'POST', headers: { authorization }, payload,
    });
    return { document, knowledge, conversationPage, recordConversationContextAccess, submit };
  }

  it('generates an extractive draft from a visible conversation and current workspace sources', async () => {
    const { document, submit, conversationPage, recordConversationContextAccess } = await boot();
    const result = await submit('sales');
    expect(result.statusCode).toBe(200);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.json()).toMatchObject({
      status: 'DRAFT_AVAILABLE', review: 'REQUIRES_HUMAN_REVIEW', completeness: 'UNKNOWN',
      conversation: { receiptId: 'r1', verification: 'UNVERIFIED' },
      sources: [{ documentId: document.document.documentId, href: '/v1/knowledge/documents/' + document.document.documentId }],
    });
    expect(result.json().draft).toContain('Tuition installments are available after registration.');
    expect(result.body).not.toContain('Foreign');
    expect(result.body).not.toContain('Internal note');
    expect(conversationPage).toHaveBeenCalledWith(sales.workspaceId, sales.userId,
      { ...scope, provider: 'pancake', actorRole: 'sales', limit: 2 });
    expect(recordConversationContextAccess).toHaveBeenCalledWith(sales, { ...scope, provider: 'pancake' }, 2);
  });

  it('denies unauthorized scope and returns no draft after the only source is tombstoned', async () => {
    const { document, knowledge, submit, conversationPage } = await boot();
    expect((await submit('none')).statusCode).toBe(401);
    expect((await submit('viewer')).statusCode).toBe(403);
    expect((await submit('sales', { ...scope, workspaceId: other.workspaceId })).statusCode).toBe(400);
    expect(conversationPage).not.toHaveBeenCalled();
    expect((await submit('other')).statusCode).toBe(404);
    await knowledge.tombstoneDocument(admin, document.document.documentId, { reason: 'retired' });
    expect((await submit('sales')).json()).toMatchObject({ status: 'NO_SUPPORTED_ANSWER', draft: null, sources: [] });
  });

  it('does not retrieve protected input while the feature is disabled', async () => {
    const { submit, conversationPage } = await boot(false);
    expect((await submit('sales')).json()).toEqual({ code: 'DRAFT_ASSISTANT_DISABLED' });
    expect(conversationPage).not.toHaveBeenCalled();
  });
});
