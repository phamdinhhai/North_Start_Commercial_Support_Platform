import { afterEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AttentionController } from './attention.controller';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../ports/auth';
import { CONVERSATION_ATTENTION_SERVICE } from '../ports/conversation-attention';
import { ConversationAttentionError } from '../ports/conversation-attention';

const id = '00000000-0000-4000-8000-000000000001';
const ctx: AuthContext = { workspaceId: 'ws-1', userId: 'u-1', role: 'manager', isDemo: false };

describe('AttentionController HTTP boundary', () => {
  let app: NestFastifyApplication;
  const service = { listObligations: vi.fn(), listLeadObligations: vi.fn() };
  afterEach(async () => { await app?.close(); vi.clearAllMocks(); });
  async function setup(context: AuthContext | null = ctx) {
    const module = await Test.createTestingModule({ controllers: [AttentionController], providers: [
      { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: () => context } },
      { provide: CONVERSATION_ATTENTION_SERVICE, useValue: service },
    ] }).compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    await app.init(); await app.getHttpAdapter().getInstance().ready();
  }
  it('maps unauthenticated and service errors without leaking details', async () => {
    await setup(null);
    const denied = await app.inject('/attention/obligations');
    expect(denied.statusCode).toBe(401); expect(denied.json()).toEqual({ code: 'UNAUTHORIZED' });
    await app.close(); await setup();
    service.listObligations.mockRejectedValueOnce(new Error('private token'));
    const failed = await app.inject('/attention/obligations');
    expect(failed.statusCode).toBe(503); expect(failed.json()).toEqual({ code: 'ATTENTION_UNAVAILABLE' });
    expect(failed.body).not.toContain('private');
  });
  it('validates bounded query keys before storage', async () => {
    await setup();
    for (const url of [
      '/attention/obligations?limit=0',
      '/attention/obligations?unexpected=x',
      '/attention/obligations?cursor=%00',
      '/attention/obligations?state=',
      '/attention/obligations?deadlineStatus=',
      '/attention/obligations?deadlineStatus=BOGUS',
      '/attention/obligations?classification=',
      '/attention/obligations?asOf=2026-11-27Tnot-a-time',
      '/attention/obligations?asOf=2026-11-27T10:00:00',
      '/attention/obligations?asOf=2026-02-30T10:00:00Z',
      '/attention/obligations?asOf=2026-04-31T10:00:00Z',
      '/attention/obligations?conversationId=conv%0a1',
      '/attention/obligations?pageId=page%001',
      `/attention/leads/${id}/obligations?asOf=2026-11-27Tbad`,
      `/attention/leads/${id}/obligations?asOf=2026-02-30T10:00:00Z`,
    ]) {
      const response = await app.inject(url); expect(response.statusCode).toBe(400); expect(response.json()).toEqual({ code: 'INPUT_INVALID' });
    }
    expect(service.listObligations).not.toHaveBeenCalled();
    expect(service.listLeadObligations).not.toHaveBeenCalled();
  });
  it('passes validated workspace-scoped read options and lead id', async () => {
    await setup(); service.listObligations.mockResolvedValue({ items: [], nextCursor: null, asOf: 'now', completeness: 'UNKNOWN', verification: 'UNVERIFIED' });
    service.listLeadObligations.mockResolvedValue({ items: [], completeness: 'UNKNOWN', verification: 'UNVERIFIED' });
    const page = await app.inject('/attention/obligations?classification=synthetic&limit=10&state=OPEN_SCHEDULED&deadlineStatus=RECONCILIATION_REQUIRED');
    expect(page.statusCode).toBe(200); expect(service.listObligations).toHaveBeenCalledWith(ctx, { classification: 'synthetic', limit: 10, state: 'OPEN_SCHEDULED', deadlineStatus: 'RECONCILIATION_REQUIRED' });
    const lead = await app.inject(`/attention/leads/${id}/obligations?includeHistory=true`);
    expect(lead.statusCode).toBe(200); expect(service.listLeadObligations).toHaveBeenCalledWith(ctx, id, { includeHistory: true });
  });
  it('preserves domain error code and status', async () => {
    await setup(); service.listObligations.mockRejectedValueOnce(new ConversationAttentionError('ATTENTION_DISABLED', 404));
    const response = await app.inject('/attention/obligations');
    expect(response.statusCode).toBe(404); expect(response.json()).toEqual({ code: 'ATTENTION_DISABLED' });
  });
  it('rejects malformed lead ids before service access', async () => {
    await setup(); const response = await app.inject('/attention/leads/not-a-uuid/obligations');
    expect(response.statusCode).toBe(400); expect(service.listLeadObligations).not.toHaveBeenCalled();
  });
});
