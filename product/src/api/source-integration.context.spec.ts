import { afterEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { SourceIntegrationController } from './source-integration.controller';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { SourceFixtureIntake } from '../application/source-integration/fixture-intake';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../ports/auth';
import { SOURCE_OPERATIONAL_MODE, SOURCE_SYNTHETIC_MODE } from '../ports/source-fixture-decoder';
import type { SourceIntegrationStore } from '../ports/source-observation';

describe('protected Pancake conversation context', () => {
  let app: NestFastifyApplication;
  const connectionA = '00000000-0000-4000-8000-000000000001';
  const connectionB = '00000000-0000-4000-8000-000000000002';
  const ctx: AuthContext = { workspaceId: 'workspace-a', userId: 'sales-a', role: 'sales', isDemo: false };
  const conversation = {
    canonicalId: `["workspace-a","${connectionA}","pancake","page-1","conversation-1"]`,
    conversationId: 'conversation-1',
    connectionId: connectionA,
    pageId: 'page-1',
    provider: 'pancake' as const,
    messages: [
      {
        messageId: 'message-1',
        conversationId: 'conversation-1',
        pageId: 'page-1',
        observedAt: '2026-12-05T00:00:00Z',
        utterance: 'fixture inquiry',
        speaker: 'customer',
        receiptId: 'receipt-1',
        verification: 'UNVERIFIED' as const,
        completeness: 'UNKNOWN' as const,
      },
    ],
    completeness: 'UNKNOWN' as const,
    verification: 'UNVERIFIED' as const,
  };

  async function boot(options: {
    auth?: AuthContext | null;
    enabled?: boolean;
    operationalEnabled?: boolean;
    items?: unknown[];
    nextCursor?: string | null;
  } = {}) {
    const syntheticEnabled = options.enabled ?? true;
    const operational = options.operationalEnabled ?? syntheticEnabled;
    const store = {
      recordConversationContextAccess: vi.fn().mockResolvedValue(undefined),
      conversationPage: vi.fn().mockResolvedValue({
        items: options.items ?? [conversation],
        nextCursor: options.nextCursor ?? null,
      }),
    } as unknown as SourceIntegrationStore;
    const service = new SourceIntegrationService(store, vi.fn(), operational);
    const module = await Test.createTestingModule({
      controllers: [SourceIntegrationController],
      providers: [
        { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: () => (options.auth === undefined ? ctx : options.auth) } },
        { provide: SourceIntegrationService, useValue: service },
        { provide: SourceFixtureIntake, useValue: {} },
        { provide: SOURCE_SYNTHETIC_MODE, useValue: syntheticEnabled },
        ...(options.operationalEnabled !== undefined ? [{ provide: SOURCE_OPERATIONAL_MODE, useValue: options.operationalEnabled }] : []),
      ],
    }).compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1');
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return { store };
  }

  afterEach(async () => {
    await app?.close();
  });

  it('returns one workspace-scoped context with no-store and preserves provenance labels', async () => {
    const { store } = await boot();
    const response = await app.inject({
      method: 'GET',
      url: `/v1/source-integrations/conversations/conversation-1/context?connectionId=${connectionA}&pageId=page-1&provider=pancake`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toMatchObject({
      item: { conversationId: 'conversation-1', connectionId: connectionA, provider: 'pancake' },
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
    });
    expect(store.conversationPage).toHaveBeenCalledWith('workspace-a', 'sales-a', {
      conversationId: 'conversation-1',
      connectionId: connectionA,
      pageId: 'page-1',
      provider: 'pancake',
      limit: 2,
      actorRole: 'sales',
    });
    expect(store.recordConversationContextAccess).toHaveBeenCalledWith(ctx, {
      conversationId: 'conversation-1', connectionId: connectionA, pageId: 'page-1', provider: 'pancake',
    }, 1);
  });

  it('denies unauthenticated callers and fails closed when source integration is disabled', async () => {
    const unauth = await boot({ auth: null });
    const unauthRes = await app.inject({
      method: 'GET',
      url: '/v1/source-integrations/conversations/conversation-1/context',
    });
    expect(unauthRes.statusCode).toBe(401);
    expect(unauth.store.conversationPage).not.toHaveBeenCalled();

    await app.close();
    const disabled = await boot({ enabled: false });
    const disabledRes = await app.inject({
      method: 'GET',
      url: '/v1/source-integrations/conversations/conversation-1/context',
    });
    expect(disabledRes.statusCode).toBe(404);
    expect(disabledRes.json()).toEqual({ code: 'SOURCE_INTEGRATION_DISABLED' });
    expect(disabled.store.conversationPage).not.toHaveBeenCalled();
  });

  it('returns 404 when no authorized conversation exists in caller scope', async () => {
    const { store } = await boot({ items: [] });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/source-integrations/conversations/conversation-1/context',
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: 'CONVERSATION_NOT_FOUND' });
    expect(store.recordConversationContextAccess).not.toHaveBeenCalled();
  });

  it('refuses ambiguous native conversationId matches across connections instead of merging or guessing', async () => {
    await boot({
      items: [
        conversation,
        {
          ...conversation,
          canonicalId: `["workspace-a","${connectionB}","meta","page-2","conversation-1"]`,
          connectionId: connectionB,
          pageId: 'page-2',
          provider: 'meta-page' as const,
        },
      ],
    });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/source-integrations/conversations/conversation-1/context',
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ code: 'CONVERSATION_SCOPE_AMBIGUOUS' });
  });

  it('rejects invalid conversationId or forged/unsupported scope query parameters', async () => {
    const { store } = await boot();
    for (const url of [
      '/v1/source-integrations/conversations/bad%20id/context',
      '/v1/source-integrations/conversations/conversation-1/context?workspaceId=foreign',
      '/v1/source-integrations/conversations/conversation-1/context?connectionId=not-a-uuid',
      '/v1/source-integrations/conversations/conversation-1/context?provider=google-ads',
    ]) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ code: 'INPUT_INVALID' });
    }
    expect(store.conversationPage).not.toHaveBeenCalled();
  });

  it('supports zalo-oa provider and base64-encoded conversationId (+, =) in live operational mode', async () => {
    const base64Id = 'dGhyZWFkKzEyMw==';
    const zaloConversation = {
      ...conversation,
      canonicalId: `["workspace-a","${connectionA}","zalo-oa","oa-1","${base64Id}"]`,
      conversationId: base64Id,
      pageId: 'oa-1',
      provider: 'zalo-oa' as const,
    };
    const { store } = await boot({ enabled: false, operationalEnabled: true, items: [zaloConversation] });
    const response = await app.inject({
      method: 'GET',
      url: `/v1/source-integrations/conversations/${encodeURIComponent(base64Id)}/context?connectionId=${connectionA}&pageId=oa-1&provider=zalo-oa`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      item: { conversationId: base64Id, provider: 'zalo-oa', pageId: 'oa-1' },
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
    });
    expect(store.conversationPage).toHaveBeenCalledWith('workspace-a', 'sales-a', {
      conversationId: base64Id,
      connectionId: connectionA,
      pageId: 'oa-1',
      provider: 'zalo-oa',
      limit: 2,
      actorRole: 'sales',
    });
  });
});
