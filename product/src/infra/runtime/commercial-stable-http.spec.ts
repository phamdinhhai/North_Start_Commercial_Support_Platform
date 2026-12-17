import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyInstance } from 'fastify';
import { DurableAgentRuntimeService } from '../../application/assist/durable-agent-runtime.service';
import { SourceIntegrationService } from '../../application/source-integration/source-integration.service';
import { WorkflowAutomationService } from '../../application/automation/workflow-automation.service';
import { AUTH_CONTEXT_RESOLVER } from '../../ports/auth';
import { ADS_REPORTING_STORE } from '../../ports/ads-reporting-token';
import { AssertionDeliveryRunner } from '../governed-action/assertion-delivery.runner';
import { registerCommercialStableHttp } from './commercial-stable-http';
import { assertSyncWorkerAllowed, validateCommercialStableConfig } from './runtime-capability-profile';

describe('Commercial Stable across the composed HTTP application', () => {
  let app: NestFastifyApplication;
  let server: FastifyInstance;
  const stable = { NORTH_START_CAPABILITY_PROFILE: 'commercial_stable' };

  beforeAll(async () => {
    vi.stubEnv('NORTH_START_CAPABILITY_PROFILE', 'commercial_stable');
    vi.stubEnv('DEPLOYMENT_MODE', 'test');
    vi.stubEnv('PILOT_STORE_MODE', 'memory');
    vi.stubEnv('AUTH_DEV_UNSIGNED_TOKENS', 'true');
    vi.stubEnv('DEMO_WORKSPACES', 'false');
    const { AppModule } = await import('../../app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AUTH_CONTEXT_RESOLVER).useValue({
        resolve: ({ headers }: { headers: Record<string, string | undefined> }) =>
          headers.authorization === 'Bearer fixture'
            ? { workspaceId: 'stable-fixture', userId: 'manager', role: 'manager', isDemo: false }
            : null,
      })
      .overrideProvider(SourceIntegrationService).useValue({
        conversations: async () => ({ items: [], nextCursor: null, completeness: 'UNKNOWN' }),
      })
      .overrideProvider(ADS_REPORTING_STORE).useValue({
        listPage: async () => ({ items: [], nextCursor: null, scope: 'full', truncated: false }),
      })
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    server = app.getHttpAdapter().getInstance();
    app.setGlobalPrefix('v1', { exclude: ['health', 'health/readiness', 'v1/health', 'v1/health/readiness'] });
    registerCommercialStableHttp(server);
    server.get('/v1/crm/future-unreviewed', () => ({ unexpected: true }));
    server.post('/v1/ads/reporting', () => ({ unexpected: true }));
    await app.init();
    await server.ready();
  });

  afterAll(async () => {
    try { await app?.close(); } finally { vi.unstubAllEnvs(); }
  });

  it('starts with existing commercial auth, session capability flags and read paths intact', async () => {
    expect((await server.inject('/health')).statusCode).toBe(200);
    expect((await server.inject('/health/readiness')).statusCode).toBe(200);
    const sessionRes = await server.inject({ url: '/v1/auth/session', headers: { authorization: 'Bearer fixture' } });
    expect(sessionRes.statusCode).toBe(200);
    expect(sessionRes.json()).toMatchObject({
      capabilityProfile: 'commercial_stable',
      capabilities: {
        aiCopilot: false,
        embeddedAi: false,
        aiWorkforce: false,
        automation: false,
        externalSync: false,
        modelGateway: false,
        commercialCore: true,
      },
    });
    for (const url of [
      '/v1/pilot/leads', '/v1/crm/customers', '/v1/crm/deals', '/v1/crm/catalog',
      '/v1/revenue/quotes', '/v1/revenue/orders', '/v1/ads/reporting',
      '/v1/source-integrations/conversations', '/v1/dashboard/summary',
      '/v1/integrations/catalog', '/v1/integrations/eligibility',
    ]) {
      const result = await server.inject({ url, headers: { authorization: 'Bearer fixture' } });
      expect(result.statusCode, url).toBe(200);
    }
    expect((await server.inject('/v1/crm/customers')).statusCode).toBe(401);
  });

  it('does not compose AI workforce or automation and denies all 9 gated capability classes before handlers', async () => {
    expect(() => app.get(DurableAgentRuntimeService)).toThrow();
    expect(() => app.get(WorkflowAutomationService)).toThrow();
    expect(() => app.get(AssertionDeliveryRunner)).toThrow();
    for (const [method, url] of [
      // 1. Universal Copilot
      ['POST', '/v1/ai-center/copilot/ask'],
      ['POST', '/v1/ai/copilot/ask'],
      // 2. Embedded AI
      ['POST', '/v1/copilot/analyze-lead'],
      ['POST', '/v1/assist/conversations/draft'],
      ['POST', '/v1/copilot/conversations/conv-1/analyze'],
      // 3. AI Workforce & Agents
      ['GET', '/v1/ai-center/runs/example'],
      ['POST', '/v1/ai-center/agents/run'],
      ['POST', '/v1/agents/proposals/prop-1/approve'],
      // 4. Typed tools & internal skill runner
      ['POST', '/v1/ai-center/skills/run'],
      ['POST', '/v1/ai/tools/execute'],
      // 5. Persisted AI artifact / thread history access
      ['GET', '/v1/ai-center/copilot/threads'],
      ['GET', '/v1/ai-center/copilot/threads/00000000-0000-4000-8000-000000000001'],
      ['DELETE', '/v1/ai-center/copilot/threads/00000000-0000-4000-8000-000000000001'],
      // 6. Automation triggers & rules
      ['GET', '/v1/automation/rules'],
      ['POST', '/v1/automation/evaluate'],
      ['POST', '/v1/automation/dry-run'],
      ['POST', '/v1/automation/kill-switch'],
      // 7. Model gateway
      ['GET', '/v1/ai-center/gateway/policy'],
      ['POST', '/v1/ai-center/gateway/policy'],
      // 8. External sync / MCP / assertion delivery / alternative API entry points
      ['POST', '/v1/internal/assertion-delivery'],
      ['POST', '/v1/ads/mcp/query'],
      ['POST', '/v1/integrations/accounts/connect'],
      ['POST', '/v1/integrations/sync'],
      ['POST', '/v1/conversations/conv-1/draft'],
      // 9. Fail-closed default for unreviewed routes & non-whitelisted methods
      ['GET', '/v1/crm/future-unreviewed'],
      ['POST', '/v1/ads/reporting'],
    ] as const) {
      const result = await server.inject({ method, url, headers: { authorization: 'Bearer fixture' } });
      expect(result.statusCode, `${method} ${url}`).toBe(403);
      expect(result.json()).toEqual({ code: 'CAPABILITY_DISABLED' });
    }
  });

  it('denies unknown profiles, incompatible startup modes and standalone worker launch', () => {
    expect(() => validateCommercialStableConfig(stable)).not.toThrow();
    expect(() => validateCommercialStableConfig({ NORTH_START_CAPABILITY_PROFILE: 'commercial-stable-typo' })).toThrow('CAPABILITY_PROFILE_INVALID');
    for (const conflict of [{ MODEL_PROVIDER_MODE: 'openai_compatible' }, { WORKFLOW_AUTOMATION_WORKER_ENABLED: 'true' }, { WORKFLOW_AUTOMATION_WORKER_WORKSPACES: 'fixture' }, { ASSERTION_DELIVERY_ENABLED: 'true' }]) {
      expect(() => validateCommercialStableConfig({ ...stable, ...conflict })).toThrow('CAPABILITY_PROFILE_CONFIG_CONFLICT');
    }
    expect(() => assertSyncWorkerAllowed(stable)).toThrow('CAPABILITY_DISABLED');
    expect(() => assertSyncWorkerAllowed({})).not.toThrow();
  });
});

