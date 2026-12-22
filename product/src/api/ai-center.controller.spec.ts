import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { CommercialIntelligenceAgentsService } from '../application/assist/commercial-intelligence-agents.service';
import { DurableAgentRuntimeService } from '../application/assist/durable-agent-runtime.service';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { AuditStore } from '../infra/audit/audit-store';
import { InMemoryDurableAgentRuntimeStore } from '../infra/assist/pg-durable-agent-runtime.store';
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../infra/rbac/rbac.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../ports/auth';
import { DISABLED_MODEL_PROVIDER } from '../ports/model-provider';
import { AiCenterController } from './ai-center.controller';

const manager: AuthContext = { workspaceId: 'ws-a', userId: 'mgr-a', role: 'manager', isDemo: false };
const salesA: AuthContext = { workspaceId: 'ws-a', userId: 'sales-a', role: 'sales', isDemo: false };
const viewer: AuthContext = { workspaceId: 'ws-a', userId: 'viewer-a', role: 'viewer', isDemo: false };
const demoSales: AuthContext = { workspaceId: 'ws-a', userId: 'demo-a', role: 'sales', isDemo: true };
const USERS: Record<string, AuthContext> = { manager, salesA, viewer, demo: demoSales };

describe('AiCenterController HTTP (/v1/ai-center)', () => {
  let app: NestFastifyApplication | undefined;
  afterEach(async () => app?.close());

  async function boot() {
    const clock = () => new Date('2026-12-15T09:00:00.000Z');
    const pilotStore = new InMemoryPilotStore(new AuditStore());
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const leadAccessPolicy = new RbacService();
    const runtimeStore = new InMemoryDurableAgentRuntimeStore(clock);

    await pilotLoop.ingestScenario({
      workspaceId: 'ws-a', ownerUserId: salesA.userId, displayName: 'Lê Thanh Hà',
      utterance: 'Em cần tư vấn lộ trình học tiếng Nhật N4.', speaker: 'customer',
      connection: 'pancake-live', externalRecordId: 'ext-ai-center-1', isSynthetic: false,
    });

    const agents = new CommercialIntelligenceAgentsService({
      pilotLoop, leadAccessPolicy,
      nativeCrm: { getCustomer: vi.fn(), getProfile: vi.fn() } as never,
      revenue: { listOrders: vi.fn(), listQuotes: vi.fn() } as never,
      automation: {
        getRules: vi.fn(async () => ({ workspaceId: 'ws-a', killSwitchActive: false, rules: [] })),
        listActions: vi.fn(async () => ({ items: [] })), listRuns: vi.fn(async () => ({ items: [] })),
      } as never,
      knowledge: { listDocuments: vi.fn(async () => ({ items: [] })), search: vi.fn(async () => ({ hits: [], totalCandidates: 0 })) } as never,
      syntheticWorkspace: false, clock,
    });

    const runtime = new DurableAgentRuntimeService({
      store: runtimeStore, agents, pilotStore, pilotLoop, leadAccessPolicy,
      modelProvider: DISABLED_MODEL_PROVIDER, syntheticWorkspace: false, clock,
    });

    const mod = await Test.createTestingModule({
      controllers: [AiCenterController],
      providers: [
        {
          provide: AUTH_CONTEXT_RESOLVER,
          useValue: { resolve: ({ headers }: { headers: Record<string, string | undefined> }) => (headers.authorization ? USERS[headers.authorization] ?? null : null) },
        },
        { provide: DurableAgentRuntimeService, useValue: runtime },
      ],
    }).compile();

    app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1');
    await app.init();
    return app;
  }

  it('serves catalog, sales-daily-brief, runs, proposals, review, and execute-work-item with Cache-Control: no-store', async () => {
    const server = await boot();

    const agentsRes = await server.inject({ method: 'GET', url: '/v1/ai-center/agents', headers: { authorization: 'viewer' } });
    expect(agentsRes.statusCode).toBe(200);
    expect(agentsRes.headers['cache-control']).toBe('no-store');
    expect(agentsRes.json().items).toHaveLength(8);

    const briefRes = await server.inject({
      method: 'POST', url: '/v1/ai-center/runs/sales-daily-brief',
      headers: { authorization: 'salesA' }, payload: { limit: 5 },
    });
    expect(briefRes.statusCode).toBe(200);
    expect(briefRes.headers['cache-control']).toBe('no-store');
    const brief = briefRes.json();
    expect(brief.proposals).toHaveLength(1);
    const runId = brief.run.id as string;
    const proposalId = brief.proposals[0].id as string;

    const runsRes = await server.inject({ method: 'GET', url: '/v1/ai-center/runs', headers: { authorization: 'salesA' } });
    expect(runsRes.statusCode).toBe(200);
    expect(runsRes.headers['cache-control']).toBe('no-store');
    expect(runsRes.json().items).toHaveLength(1);

    const runDetailRes = await server.inject({ method: 'GET', url: `/v1/ai-center/runs/${runId}`, headers: { authorization: 'salesA' } });
    expect(runDetailRes.statusCode).toBe(200);
    expect(runDetailRes.headers['cache-control']).toBe('no-store');
    expect(runDetailRes.json().steps).toHaveLength(4);

    const proposalsRes = await server.inject({ method: 'GET', url: '/v1/ai-center/proposals?status=pending_review', headers: { authorization: 'manager' } });
    expect(proposalsRes.statusCode).toBe(200);
    expect(proposalsRes.headers['cache-control']).toBe('no-store');
    expect(proposalsRes.json().items).toHaveLength(1);

    const reviewRes = await server.inject({
      method: 'POST', url: `/v1/ai-center/proposals/${proposalId}/review`,
      headers: { authorization: 'manager' }, payload: { decision: 'approved', expectedVersion: 1, reviewNote: 'OK' },
    });
    expect(reviewRes.statusCode).toBe(200);
    expect(reviewRes.headers['cache-control']).toBe('no-store');
    expect(reviewRes.json().proposal.status).toBe('approved');

    const execRes = await server.inject({
      method: 'POST', url: `/v1/ai-center/proposals/${proposalId}/execute-work-item`,
      headers: { authorization: 'salesA' }, payload: { expectedVersion: 2 },
    });
    expect(execRes.statusCode).toBe(200);
    expect(execRes.headers['cache-control']).toBe('no-store');
    expect(execRes.json().proposal.status).toBe('executed');
    expect(execRes.json().workItem.id).toBe(execRes.json().proposal.executedWorkItemId);
  });

  it('enforces RBAC (401/403), sanitized error codes, and generic runAgent route', async () => {
    const server = await boot();

    const unauth = await server.inject({ method: 'GET', url: '/v1/ai-center/agents' });
    expect(unauth.statusCode).toBe(401);
    expect(unauth.json()).toEqual({ code: 'UNAUTHORIZED' });

    expect((await server.inject({ method: 'GET', url: '/v1/ai-center/runs', headers: { authorization: 'viewer' } })).statusCode).toBe(403);
    expect((await server.inject({ method: 'POST', url: '/v1/ai-center/runs/sales-daily-brief', headers: { authorization: 'demo' } })).statusCode).toBe(403);
    expect((await server.inject({ method: 'POST', url: '/v1/ai-center/runs/AG-03_MANAGER_OPS_COPILOT', headers: { authorization: 'salesA' } })).statusCode).toBe(403);

    const ag03Ok = await server.inject({
      method: 'POST', url: '/v1/ai-center/runs/AG-03_MANAGER_OPS_COPILOT',
      headers: { authorization: 'manager' }, payload: {},
    });
    expect(ag03Ok.statusCode).toBe(200);
    expect(ag03Ok.headers['cache-control']).toBe('no-store');
    expect(ag03Ok.json().run.agentId).toBe('AG-03_MANAGER_OPS_COPILOT');
  });
});
