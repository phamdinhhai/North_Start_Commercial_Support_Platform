import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkflowAutomationService } from '../application/automation/workflow-automation.service';
import { buildFindingDedupKey } from '../domain/automation/workflow-automation';
import { InMemoryWorkflowAutomationStore } from '../infra/automation/in-memory-workflow-automation.store';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../ports/auth';
import { WorkflowAutomationController } from './workflow-automation.controller';

const admin: AuthContext = { workspaceId: 'ws-a', userId: 'admin-a', role: 'admin', isDemo: false };
const manager: AuthContext = { workspaceId: 'ws-a', userId: 'mgr-a', role: 'manager', isDemo: false };
const sales: AuthContext = { workspaceId: 'ws-a', userId: 'sales-a', role: 'sales', isDemo: false };
const viewer: AuthContext = { workspaceId: 'ws-a', userId: 'viewer-a', role: 'viewer', isDemo: false };

describe('WorkflowAutomationController HTTP', () => {
  let app: NestFastifyApplication | undefined;
  afterEach(async () => app?.close());

  async function boot() {
    const store = new InMemoryWorkflowAutomationStore((workspaceId, rules) =>
      rules
        .filter((r) => r.ruleKey === 'UNASSIGNED_LEAD_ALERT')
        .map((r) => ({
          ruleKey: r.ruleKey,
          targetEntityType: 'lead' as const,
          targetEntityId: `${workspaceId}-lead-99`,
          dedupKey: buildFindingDedupKey(r.ruleKey, 'lead', `${workspaceId}-lead-99`),
          severity: r.severity,
          summary: 'Lead chưa phân công quá ngưỡng.',
          recommendedAction: 'Phân công nhân sự Sales.',
        })),
    );
    const service = new WorkflowAutomationService(store);
    const module = await Test.createTestingModule({
      controllers: [WorkflowAutomationController],
      providers: [
        {
          provide: AUTH_CONTEXT_RESOLVER,
          useValue: {
            resolve: ({ headers }: { headers: Record<string, string | undefined> }) => {
              switch (headers.authorization) {
                case 'admin':
                  return admin;
                case 'manager':
                  return manager;
                case 'sales':
                  return sales;
                case 'viewer':
                  return viewer;
                default:
                  return null;
              }
            },
          },
        },
        { provide: WorkflowAutomationService, useValue: service },
      ],
    }).compile();

    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1');
    await app.init();
    return { app };
  }

  it('serves bounded rules, updates with audit, evaluates dry-run & live, and lists runs with no-store', async () => {
    const { app: server } = await boot();

    const getRes = await server.inject({
      method: 'GET',
      url: '/v1/automation/rules',
      headers: { authorization: 'manager' },
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.headers['cache-control']).toBe('no-store');
    expect(getRes.json().rules).toHaveLength(5);

    const postRulesRes = await server.inject({
      method: 'POST',
      url: '/v1/automation/rules',
      headers: { authorization: 'admin' },
      payload: {
        killSwitchActive: false,
        rules: [
          {
            ruleKey: 'UNASSIGNED_LEAD_ALERT',
            enabled: true,
            thresholdMinutes: 20,
            severity: 'critical',
          },
        ],
      },
    });
    expect(postRulesRes.statusCode).toBe(200);
    expect(postRulesRes.headers['cache-control']).toBe('no-store');

    const evalRes = await server.inject({
      method: 'POST',
      url: '/v1/automation/evaluate',
      headers: { authorization: 'manager' },
      payload: { dryRun: false },
    });
    expect(evalRes.statusCode).toBe(200);
    expect(evalRes.headers['cache-control']).toBe('no-store');
    expect(evalRes.json()).toMatchObject({
      dryRun: false,
      killSwitchActive: false,
      evaluatedRules: 5,
      findingsCount: 1,
    });

    const runsRes = await server.inject({
      method: 'GET',
      url: '/v1/automation/runs?limit=5',
      headers: { authorization: 'admin' },
    });
    expect(runsRes.statusCode).toBe(200);
    expect(runsRes.headers['cache-control']).toBe('no-store');
    expect(runsRes.json().items).toHaveLength(1);
    expect(runsRes.json().items[0].findings).toHaveLength(1);
  });

  it('denies unauth, sales, viewer, and rejects forged query/body parameters', async () => {
    const { app: server } = await boot();

    expect((await server.inject({ method: 'GET', url: '/v1/automation/rules' })).statusCode).toBe(401);
    expect(
      (await server.inject({ method: 'GET', url: '/v1/automation/rules', headers: { authorization: 'sales' } })).statusCode,
    ).toBe(403);
    expect(
      (await server.inject({ method: 'GET', url: '/v1/automation/rules', headers: { authorization: 'viewer' } })).statusCode,
    ).toBe(403);
    expect(
      (
        await server.inject({
          method: 'GET',
          url: '/v1/automation/runs?workspaceId=ws-b',
          headers: { authorization: 'admin' },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await server.inject({
          method: 'GET',
          url: '/v1/automation/runs?limit=99',
          headers: { authorization: 'admin' },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await server.inject({
          method: 'POST',
          url: '/v1/automation/evaluate',
          headers: { authorization: 'admin' },
          payload: { dryRun: 'yes' },
        })
      ).statusCode,
    ).toBe(400);
  });
});
