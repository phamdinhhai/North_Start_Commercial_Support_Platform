import { afterEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { SourceIntegrationController } from './source-integration.controller';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { SourceFixtureIntake } from '../application/source-integration/fixture-intake';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../ports/auth';
import { SOURCE_SYNTHETIC_MODE } from '../ports/source-fixture-decoder';
import type { SourceIntegrationStore } from '../ports/source-observation';

describe('protected Pancake conversation context', () => {
  let app: NestFastifyApplication;
  const ctx: AuthContext = { workspaceId: 'workspace-a', userId: 'sales-a', role: 'sales', isDemo: false };
  const conversation = { canonicalId: 'pancake:page-1:conversation-1', conversationId: 'conversation-1', connectionId: 'connection-1', pageId: 'page-1', provider: 'pancake' as const,
    messages: [{ messageId: 'message-1', conversationId: 'conversation-1', pageId: 'page-1', observedAt: '2026-12-05T00:00:00Z', utterance: 'fixture inquiry', speaker: 'customer', receiptId: 'receipt-1', verification: 'UNVERIFIED' as const, completeness: 'UNKNOWN' as const }], completeness: 'UNKNOWN' as const, verification: 'UNVERIFIED' as const };
  afterEach(async () => { await app?.close(); });
  it('returns one workspace-scoped context and preserves provenance labels', async () => {
    const store = { conversationPage: vi.fn().mockResolvedValue({ items: [conversation], nextCursor: null }) } as unknown as SourceIntegrationStore;
    const service = new SourceIntegrationService(store, vi.fn(), true);
    const module = await Test.createTestingModule({ controllers: [SourceIntegrationController], providers: [
      { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: () => ctx } }, { provide: SourceIntegrationService, useValue: service },
      { provide: SourceFixtureIntake, useValue: {} }, { provide: SOURCE_SYNTHETIC_MODE, useValue: true },
    ] }).compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1'); await app.init(); await app.getHttpAdapter().getInstance().ready();
    const response = await app.inject({ method: 'GET', url: '/v1/source-integrations/conversations/conversation-1/context' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ item: { conversationId: 'conversation-1', provider: 'pancake' }, completeness: 'UNKNOWN', verification: 'UNVERIFIED' });
    expect(store.conversationPage).toHaveBeenCalledWith('workspace-a', 'sales-a', { conversationId: 'conversation-1', limit: 1, actorRole: 'sales' });
  });
});
