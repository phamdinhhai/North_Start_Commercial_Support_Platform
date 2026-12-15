import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { AiSalesCopilotService } from '../application/assist/ai-sales-copilot.service';
import { KnowledgeService } from '../application/knowledge/knowledge.service';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../domain/content-digest/content-digester';
import { AuditStore } from '../infra/audit/audit-store';
import { InMemoryKnowledgeStore } from '../infra/knowledge/in-memory-knowledge.store';
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../infra/rbac/rbac.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../ports/auth';
import type { SourceConversation, SourceIntegrationStore } from '../ports/source-observation';
import { AiSalesCopilotController } from './ai-sales-copilot.controller';

const admin: AuthContext = { workspaceId: 'ws-a', userId: 'admin-a', role: 'admin', isDemo: false };
const salesA: AuthContext = { workspaceId: 'ws-a', userId: 'sales-a', role: 'sales', isDemo: false };
const salesB: AuthContext = { workspaceId: 'ws-a', userId: 'sales-b', role: 'sales', isDemo: false };
const viewer: AuthContext = { workspaceId: 'ws-a', userId: 'viewer-a', role: 'viewer', isDemo: false };
const demoSales: AuthContext = { workspaceId: 'ws-a', userId: 'demo-a', role: 'sales', isDemo: true };
const foreignAdmin: AuthContext = { workspaceId: 'ws-b', userId: 'admin-b', role: 'admin', isDemo: false };

const SCOPE = {
  connectionId: '00000000-0000-4000-8000-000000000001',
  conversationId: 'Y29udi0x+abc/def=1:2.3_4-5',
  pageId: 'page-1',
};

describe('AiSalesCopilotController HTTP', () => {
  let app: NestFastifyApplication | undefined;
  afterEach(async () => app?.close());

  async function boot() {
    const clock = () => new Date('2026-12-08T06:00:00.000Z');
    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate('ws-a', 'k1', Buffer.alloc(32, 11));
    const knowledge = new KnowledgeService(
      new InMemoryKnowledgeStore(clock),
      createHmacContentDigester(keyring),
      { enabled: true, syntheticOnly: false, allowRealDocuments: true },
      clock,
    );
    await knowledge.ingestDocument(admin, {
      externalKey: 'kaiwa-placement',
      title: 'Lịch test trình độ Kaiwa',
      content: 'Học viên mới đăng ký kiểm tra trình độ Kaiwa miễn phí trong 20 phút buổi tối.',
      isSynthetic: false,
      approvalStatus: 'approved',
      provenance: { sourceKind: 'faq', sourceSystem: 'kb', sourceRef: 'k1', capturedAt: clock().toISOString() },
    });

    const conv: SourceConversation = {
      ...SCOPE,
      canonicalId: 'canon-1',
      provider: 'pancake',
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
      messages: [
        {
          messageId: 'm1',
          conversationId: SCOPE.conversationId,
          pageId: SCOPE.pageId,
          receiptId: 'r1',
          speaker: 'customer',
          utterance: 'Em muốn đăng ký test đầu vào khóa Kaiwa buổi tối ạ.',
          observedAt: '2026-12-08T05:55:00.000Z',
          verification: 'UNVERIFIED',
          completeness: 'UNKNOWN',
        },
      ],
    };

    const source = new SourceIntegrationService(
      {
        conversationPage: vi.fn(async (ws: string) => ({ items: ws === 'ws-a' ? [conv] : [], nextCursor: null })),
        recordConversationContextAccess: vi.fn(async () => undefined),
        evidence: vi.fn(async () => []),
      } as unknown as SourceIntegrationStore,
      vi.fn(),
      true,
    );

    const pilotLoop = new PilotLoopService(new InMemoryPilotStore(new AuditStore()), new ManualAdapter(), false);
    const lead = await pilotLoop.ingestScenario({
      workspaceId: 'ws-a',
      ownerUserId: salesA.userId,
      displayName: 'Trần Lan Anh',
      utterance: 'Em muốn kiểm tra trình độ Kaiwa miễn phí.',
      speaker: 'customer',
      connection: 'pancake-live',
      externalRecordId: 'ext-http-1',
      isSynthetic: false,
    });

    const service = new AiSalesCopilotService(source, knowledge, pilotLoop, new RbacService(), false, clock);
    const module = await Test.createTestingModule({
      controllers: [AiSalesCopilotController],
      providers: [
        {
          provide: AUTH_CONTEXT_RESOLVER,
          useValue: {
            resolve: ({ headers }: { headers: Record<string, string | undefined> }) => {
              switch (headers.authorization) {
                case 'admin':
                  return admin;
                case 'salesA':
                  return salesA;
                case 'salesB':
                  return salesB;
                case 'viewer':
                  return viewer;
                case 'demo':
                  return demoSales;
                case 'foreign':
                  return foreignAdmin;
                default:
                  return null;
              }
            },
          },
        },
        { provide: AiSalesCopilotService, useValue: service },
      ],
    }).compile();

    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1');
    await app.init();
    return { app, leadId: lead.lead.id };
  }

  it('serves POST /v1/copilot/analyze-conversation and /v1/copilot/analyze-lead with Cache-Control: no-store and I-03 fields', async () => {
    const { app: server, leadId } = await boot();

    const convRes = await server.inject({
      method: 'POST',
      url: '/v1/copilot/analyze-conversation',
      headers: { authorization: 'salesA' },
      payload: SCOPE,
    });
    expect(convRes.statusCode).toBe(200);
    expect(convRes.headers['cache-control']).toBe('no-store');
    expect(convRes.json()).toMatchObject({
      mode: 'CONVERSATION_ANALYSIS',
      draftStatus: 'DRAFT_AVAILABLE',
      review: 'REQUIRES_HUMAN_REVIEW',
      autoSendForbidden: true,
      completeness: 'UNKNOWN',
      nextBestAction: { actionCode: 'BOOK_LEVEL_TEST' },
    });

    const leadRes = await server.inject({
      method: 'POST',
      url: '/v1/copilot/analyze-lead',
      headers: { authorization: 'salesA' },
      payload: { leadId },
    });
    expect(leadRes.statusCode).toBe(200);
    expect(leadRes.headers['cache-control']).toBe('no-store');
    expect(leadRes.json()).toMatchObject({
      mode: 'LEAD_ANALYSIS',
      draftStatus: 'DRAFT_AVAILABLE',
      review: 'REQUIRES_HUMAN_REVIEW',
      autoSendForbidden: true,
      completeness: 'UNKNOWN',
    });
  });

  it('enforces RBAC (401/403), I-09 lead scoping (403/404), and strict payload validation (400)', async () => {
    const { app: server, leadId } = await boot();

    expect((await server.inject({ method: 'POST', url: '/v1/copilot/analyze-conversation', payload: SCOPE })).statusCode).toBe(401);
    expect(
      (await server.inject({ method: 'POST', url: '/v1/copilot/analyze-conversation', headers: { authorization: 'viewer' }, payload: SCOPE })).statusCode,
    ).toBe(403);
    expect(
      (await server.inject({ method: 'POST', url: '/v1/copilot/analyze-conversation', headers: { authorization: 'demo' }, payload: SCOPE })).statusCode,
    ).toBe(403);
    expect(
      (
        await server.inject({
          method: 'POST',
          url: '/v1/copilot/analyze-conversation',
          headers: { authorization: 'salesA' },
          payload: { ...SCOPE, workspaceId: 'ws-b' },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await server.inject({
          method: 'POST',
          url: '/v1/copilot/analyze-conversation',
          headers: { authorization: 'salesA' },
          payload: { ...SCOPE, provider: 'unknown-provider' },
        })
      ).statusCode,
    ).toBe(400);

    // I-09 Lead access isolation
    expect(
      (
        await server.inject({
          method: 'POST',
          url: '/v1/copilot/analyze-lead',
          headers: { authorization: 'salesB' },
          payload: { leadId },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await server.inject({
          method: 'POST',
          url: '/v1/copilot/analyze-lead',
          headers: { authorization: 'foreign' },
          payload: { leadId },
        })
      ).statusCode,
    ).toBe(404);
  });

  it('serves POST /v1/copilot/corrections with Lead-scoped RBAC, validation, and audited I-03 response', async () => {
    const { app: server, leadId } = await boot();
    const validPayload = {
      leadId,
      originalDraft: 'Bản nháp AI đề xuất ban đầu.',
      correctedDraft: 'Bản nháp tư vấn viên đã hiệu chỉnh trước khi gửi thủ công.',
      generationMode: 'MODEL_ASSISTED_TEST_DOUBLE',
      reason: 'Bổ sung tên khóa học cụ thể',
    };

    const ok = await server.inject({
      method: 'POST',
      url: '/v1/copilot/corrections',
      headers: { authorization: 'salesA' },
      payload: validPayload,
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.json()).toMatchObject({
      leadId,
      workspaceId: 'ws-a',
      actorUserId: 'sales-a',
      generationMode: 'MODEL_ASSISTED_TEST_DOUBLE',
      review: 'HUMAN_CORRECTED_DRAFT_RECORDED',
      autoSendForbidden: true,
      commercialStateMutated: false,
    });

    // GET /v1/copilot/corrections/:leadId readback & I-09 Lead-scoped isolation
    const listOk = await server.inject({
      method: 'GET',
      url: `/v1/copilot/corrections/${leadId}`,
      headers: { authorization: 'salesA' },
    });
    expect(listOk.statusCode).toBe(200);
    expect(listOk.headers['cache-control']).toBe('no-store');
    expect(listOk.json().items).toHaveLength(1);
    expect(listOk.json().items[0].correctedDraft).toBe(validPayload.correctedDraft);
    expect((await server.inject({ method: 'GET', url: `/v1/copilot/corrections/${leadId}` })).statusCode).toBe(401);
    expect((await server.inject({ method: 'GET', url: `/v1/copilot/corrections/${leadId}`, headers: { authorization: 'viewer' } })).statusCode).toBe(403);
    expect((await server.inject({ method: 'GET', url: `/v1/copilot/corrections/${leadId}`, headers: { authorization: 'salesB' } })).statusCode).toBe(403);
    expect((await server.inject({ method: 'GET', url: `/v1/copilot/corrections/${leadId}`, headers: { authorization: 'foreign' } })).statusCode).toBe(404);

    // RBAC & Lead-scope isolation
    expect((await server.inject({ method: 'POST', url: '/v1/copilot/corrections', payload: validPayload })).statusCode).toBe(401);
    expect((await server.inject({ method: 'POST', url: '/v1/copilot/corrections', headers: { authorization: 'viewer' }, payload: validPayload })).statusCode).toBe(403);
    expect((await server.inject({ method: 'POST', url: '/v1/copilot/corrections', headers: { authorization: 'salesB' }, payload: validPayload })).statusCode).toBe(403);
    expect((await server.inject({ method: 'POST', url: '/v1/copilot/corrections', headers: { authorization: 'foreign' }, payload: validPayload })).statusCode).toBe(404);
    expect((await server.inject({ method: 'POST', url: '/v1/copilot/corrections', headers: { authorization: 'salesA' }, payload: { ...validPayload, workspaceId: 'ws-b' } })).statusCode).toBe(400);
  });
});
