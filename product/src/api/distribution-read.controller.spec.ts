import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Script } from 'node:vm';
import type { AuthContext } from '../ports/auth';
import { AUTH_CONTEXT_RESOLVER } from '../ports/auth';
import { DISTRIBUTION_FEATURE_CONFIG, type DistributionPersistenceStore } from '../ports/distribution';
import type { LeadId } from '../domain/lead/lead';
import type { DistributionProposal } from '../domain/distribution/distribution.types';
import { DistributionReadError, DistributionReadService } from '../application/distribution/distribution-read.service';
import { DistributionReadController } from './distribution-read.controller';
import { OPERATOR_DISTRIBUTION_SCRIPT } from './operator-distribution';
import { OPERATOR_CLIENT_HTML } from './operator-client';

const WS = 'ws-server';
const PROP_1 = '11111111-1111-4111-8111-111111111111';
const PROP_2 = '22222222-2222-4222-8222-222222222222';
const LEAD_1 = '33333333-3333-4333-8333-333333333333' as LeadId;

function makeProposal(overrides: Partial<DistributionProposal> = {}): DistributionProposal {
  return {
    proposalId: PROP_1,
    idempotencyKey: 'internal-idem-key',
    requestDigest: 'hmac-sha256-v1:k1:abcdef',
    workspaceId: WS,
    leadId: LEAD_1,
    proposedRecipientUserId: 'sales-1',
    proposedByActorId: 'mgr-1',
    policyId: 'pol-1',
    policyRevision: 2,
    bucketKey: 'per_recipient:ws-server:pol-1:sales-1:2026-11-28',
    dayKey: '2026-11-28',
    status: 'proposed',
    statusReason: null,
    requiresRecipientAcceptance: true,
    ownershipMutated: false,
    leadStateMutated: false,
    fairnessDisclosure: {
      strategy: 'lowest_load',
      policyId: 'pol-1',
      policyRevision: 2,
      capacityScope: 'per_recipient',
      bucketKey: 'per_recipient:ws-server:pol-1:sales-1:2026-11-28',
      tieBreaker: 'user_id_lexicographical',
      selectedUserId: 'sales-1',
      candidateEvaluations: [
        {
          userId: 'sales-1',
          eligible: true,
          exclusionReasons: [],
          bucketKey: 'per_recipient:ws-server:pol-1:sales-1:2026-11-28',
          reservedCount: 1,
          capacityLimit: 10,
          remainingCapacity: 9,
        },
      ],
    },
    createdAt: '2026-11-28T10:00:00.000Z',
    expiresAt: '2026-11-28T12:00:00.000Z',
    resolvedAt: null,
    ...overrides,
  };
}

function makeAuthResolver() {
  return {
    resolve: ({ headers }: { headers: Record<string, string | undefined> }): AuthContext | null => {
      const auth = headers.authorization;
      if (!auth) return null;
      const [role, userId = 'user-1'] = auth.split(':');
      return {
        workspaceId: WS,
        userId,
        role: role as AuthContext['role'],
        isDemo: role === 'demo',
      };
    },
  };
}

describe('DistributionReadController HTTP boundary', () => {
  let app: NestFastifyApplication;
  let disabledApp: NestFastifyApplication;
  const listProposals = vi.fn().mockResolvedValue([makeProposal()]);
  const findProposalById = vi.fn().mockResolvedValue(makeProposal());

  const store: DistributionPersistenceStore = {
    withTransaction: vi.fn(),
    recordPolicyRevision: vi.fn(),
    listActivePolicies: vi.fn(),
    getPolicyRevision: vi.fn(),
    findProposalById,
    listProposals,
    listAuditForWorkspace: vi.fn(),
  };

  beforeAll(async () => {
    const enabledConfig = { enabled: true };
    const enabledModule = await Test.createTestingModule({
      controllers: [DistributionReadController],
      providers: [
        { provide: AUTH_CONTEXT_RESOLVER, useValue: makeAuthResolver() },
        { provide: DISTRIBUTION_FEATURE_CONFIG, useValue: enabledConfig },
        {
          provide: DistributionReadService,
          useValue: new DistributionReadService({
            store,
            config: enabledConfig,
            clock: () => new Date('2026-11-28T10:30:00.000Z'),
          }),
        },
      ],
    }).compile();
    app = enabledModule.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const disabledConfig = { enabled: false };
    const disabledModule = await Test.createTestingModule({
      controllers: [DistributionReadController],
      providers: [
        { provide: AUTH_CONTEXT_RESOLVER, useValue: makeAuthResolver() },
        { provide: DISTRIBUTION_FEATURE_CONFIG, useValue: disabledConfig },
        {
          provide: DistributionReadService,
          useValue: new DistributionReadService({ store, config: disabledConfig }),
        },
      ],
    }).compile();
    disabledApp = disabledModule.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    await disabledApp.init();
    await disabledApp.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await disabledApp?.close();
  });

  it('returns 404 DISTRIBUTION_DISABLED by default when feature is disabled (ADR-007)', async () => {
    const listRes = await disabledApp.inject({
      method: 'GET',
      url: '/distribution/proposals',
      headers: { authorization: 'manager:mgr-1' },
    });
    expect(listRes.statusCode).toBe(404);
    expect(listRes.json()).toMatchObject({ code: 'DISTRIBUTION_DISABLED' });
    expect(listRes.headers['cache-control']).toBe('no-store');

    const getRes = await disabledApp.inject({
      method: 'GET',
      url: `/distribution/proposals/${PROP_1}`,
      headers: { authorization: 'manager:mgr-1' },
    });
    expect(getRes.statusCode).toBe(404);
    expect(getRes.json()).toMatchObject({ code: 'DISTRIBUTION_DISABLED' });
  });

  it('requires authentication and enforces Cache-Control: no-store', async () => {
    const res = await app.inject({ method: 'GET', url: '/distribution/proposals' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('strictly validates query keys, limit bounds, status enum, and UUIDs/cursors', async () => {
    const badQueries = [
      '?workspaceId=foreign-ws',
      '?unknown=1',
      '?limit=0',
      '?limit=101',
      '?limit=10.5',
      '?limit=abc',
      '?after=not-a-uuid',
      '?leadId=not-a-uuid',
      '?status=accepted',
      '?limit=10&limit=20',
    ];
    for (const q of badQueries) {
      const res = await app.inject({
        method: 'GET',
        url: `/distribution/proposals${q}`,
        headers: { authorization: 'manager:mgr-1' },
      });
      expect(res.statusCode, `expected 400 for query ${q}`).toBe(400);
      expect(res.json()).toMatchObject({ code: 'INPUT_INVALID' });
    }

    const badId = await app.inject({
      method: 'GET',
      url: '/distribution/proposals/not-a-uuid',
      headers: { authorization: 'manager:mgr-1' },
    });
    expect(badId.statusCode).toBe(400);
    expect(badId.json()).toMatchObject({ code: 'INPUT_INVALID' });
  });

  it('returns proposals with fairness/capacity disclosure, no-store, and server workspace scoping', async () => {
    listProposals.mockResolvedValueOnce([makeProposal(), makeProposal({ proposalId: PROP_2 })]);
    const res = await app.inject({
      method: 'GET',
      url: `/distribution/proposals?limit=1&status=proposed&leadId=${LEAD_1}`,
      headers: { authorization: 'manager:mgr-1' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = res.json();
    expect(body).toMatchObject({
      scope: 'workspace',
      hasMore: true,
      nextAfter: PROP_1,
    });
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      proposalId: PROP_1,
      visibilityState: 'active',
      ownershipMutated: false,
      leadStateMutated: false,
      requiresRecipientAcceptance: true,
      capacity: { status: 'known', reservedCount: 1, capacityLimit: 10, remainingCapacity: 9 },
      fairnessDisclosure: { disclosureStatus: 'known', strategy: 'lowest_load' },
    });
    expect(listProposals).toHaveBeenLastCalledWith(WS, {
      limit: 2,
      after: undefined,
      leadId: LEAD_1,
      status: 'proposed',
    });
  });

  it('enforces recipient scoping on GET :id and rejects mutation methods (read-only)', async () => {
    findProposalById.mockResolvedValueOnce(makeProposal({ proposedRecipientUserId: 'sales-1' }));
    const own = await app.inject({
      method: 'GET',
      url: `/distribution/proposals/${PROP_1}`,
      headers: { authorization: 'sales:sales-1' },
    });
    expect(own.statusCode).toBe(200);
    expect(own.headers['cache-control']).toBe('no-store');

    findProposalById.mockResolvedValueOnce(makeProposal({ proposedRecipientUserId: 'sales-1' }));
    const foreign = await app.inject({
      method: 'GET',
      url: `/distribution/proposals/${PROP_1}`,
      headers: { authorization: 'sales:sales-2' },
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toMatchObject({ code: 'NOT_FOUND' });

    const postAttempt = await app.inject({
      method: 'POST',
      url: `/distribution/proposals/${PROP_1}/accept`,
      headers: { authorization: 'sales:sales-1' },
    });
    expect(postAttempt.statusCode).toBe(404);
  });

  it('sanitizes unexpected storage errors and preserves DURABLE_STORAGE_REQUIRED as 503', async () => {
    listProposals.mockRejectedValueOnce(new DistributionReadError('DURABLE_STORAGE_REQUIRED', 503));
    const durableRes = await app.inject({
      method: 'GET',
      url: '/distribution/proposals',
      headers: { authorization: 'admin:adm-1' },
    });
    expect(durableRes.statusCode).toBe(503);
    expect(durableRes.json()).toMatchObject({ code: 'DURABLE_STORAGE_REQUIRED' });

    listProposals.mockRejectedValueOnce(new Error('SELECT * FROM secret_table password=supersecret'));
    const errRes = await app.inject({
      method: 'GET',
      url: '/distribution/proposals',
      headers: { authorization: 'admin:adm-1' },
    });
    expect(errRes.statusCode).toBe(503);
    expect(errRes.body).not.toContain('secret_table');
    expect(errRes.body).not.toContain('supersecret');
    expect(errRes.json()).toMatchObject({ code: 'DISTRIBUTION_UNAVAILABLE' });
  });

  it('ships a syntactically valid, XSS-safe read-only operator distribution UI asset', () => {
    expect(() => new Script(OPERATOR_DISTRIBUTION_SCRIPT)).not.toThrow();
    expect(OPERATOR_DISTRIBUTION_SCRIPT).toContain('textContent');
    expect(OPERATOR_DISTRIBUTION_SCRIPT).not.toContain('innerHTML');
    expect(OPERATOR_DISTRIBUTION_SCRIPT).not.toContain("method: 'POST'");
    expect(OPERATOR_CLIENT_HTML).toContain('id="distribution-proposals"');
    expect(OPERATOR_CLIENT_HTML).toContain(OPERATOR_DISTRIBUTION_SCRIPT);
  });

  it('lists active policies on GET /distribution/policies for admin/manager and denies sales/disabled (GR03-F01)', async () => {
    const disabledRes = await disabledApp.inject({
      method: 'GET',
      url: '/distribution/policies',
      headers: { authorization: 'manager:mgr-1' },
    });
    expect(disabledRes.statusCode).toBe(404);
    expect(disabledRes.json()).toMatchObject({ code: 'DISTRIBUTION_DISABLED' });

    const salesRes = await app.inject({
      method: 'GET',
      url: '/distribution/policies',
      headers: { authorization: 'sales:sales-1' },
    });
    expect(salesRes.statusCode).toBe(403);
    expect(salesRes.json()).toMatchObject({ code: 'FORBIDDEN' });

    vi.mocked(store.listActivePolicies).mockResolvedValueOnce([
      {
        policyId: 'pol-1',
        workspaceId: WS,
        revision: 1,
        active: true,
        priority: 1,
        overlapResolution: 'explicit_priority',
        capacityScope: 'per_recipient',
        fairnessStrategy: 'round_robin',
        dailyCapacityLimit: 10,
        eligibleRoles: ['sales'],
        criteria: {},
        candidates: [{ userId: 'sales-1' }],
      },
    ]);
    const okRes = await app.inject({
      method: 'GET',
      url: '/distribution/policies',
      headers: { authorization: 'manager:mgr-1' },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.headers['cache-control']).toBe('no-store');
    expect(okRes.json().items).toHaveLength(1);
    expect(store.listActivePolicies).toHaveBeenCalledWith(WS);
  });
});
