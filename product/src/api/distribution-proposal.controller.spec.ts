import { afterEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../ports/auth';
import { DistributionProposalCommandService } from '../application/distribution/distribution-proposal.command';
import { DistributionProposalController } from './distribution-proposal.controller';

const leadId = '00000000-0000-4000-8000-000000000001';
const manager: AuthContext = { workspaceId: 'ws-1', userId: 'manager-1', role: 'manager', isDemo: false };
const sales: AuthContext = { workspaceId: 'ws-1', userId: 'sales-1', role: 'sales', isDemo: false };
const validPolicyBody = {
  policyId: 'pol-default',
  revision: 1,
  active: true,
  priority: 10,
  overlapResolution: 'explicit_priority',
  capacityScope: 'per_recipient',
  fairnessStrategy: 'round_robin',
  dailyCapacityLimit: 10,
  eligibleRoles: ['sales'],
  criteria: { productIds: ['prod-1'] },
  candidates: [{ userId: 'sales-1' }],
};

describe('DistributionProposalController HTTP boundary', () => {
  let app: NestFastifyApplication;
  const commands = { generateForLead: vi.fn(), recordPolicyRevision: vi.fn() };

  afterEach(async () => { await app?.close(); vi.clearAllMocks(); });

  async function setup(context: AuthContext | null = manager) {
    const module = await Test.createTestingModule({
      controllers: [DistributionProposalController],
      providers: [
        { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: () => context } },
        { provide: DistributionProposalCommandService, useValue: commands },
      ],
    }).compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }

  it('rejects unauthenticated and malformed requests before command access', async () => {
    await setup(null);
    const unauthenticated = await app.inject({ method: 'POST', url: '/distribution/proposals', payload: {} });
    expect(unauthenticated.statusCode).toBe(401);
    expect(commands.generateForLead).not.toHaveBeenCalled();

    await app.close();
    await setup();
    const malformed = await app.inject({ method: 'POST', url: '/distribution/proposals', payload: { leadId, idempotencyKey: '' } });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({ code: 'INVALID_INPUT' });
    expect(commands.generateForLead).not.toHaveBeenCalled();
  });

  it('delegates an authorized proposal request without ownership mutation', async () => {
    await setup();
    commands.generateForLead.mockResolvedValue({ kind: 'proposed', replayed: false, proposal: { proposalId: 'proposal-1' } });
    const response = await app.inject({
      method: 'POST',
      url: '/distribution/proposals',
      payload: { leadId, idempotencyKey: 'proposal-request-1', productId: 'fixture-product', ttlSeconds: 300 },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ kind: 'proposed' });
    expect(commands.generateForLead).toHaveBeenCalledWith({
      auth: manager,
      leadId,
      idempotencyKey: 'proposal-request-1',
      productId: 'fixture-product',
      ttlSeconds: 300,
      workflow: 'legacy',
    });
  });

  it('maps command refusals without exposing internal details', async () => {
    await setup();
    commands.generateForLead.mockResolvedValue({ kind: 'refused', code: 'NO_ELIGIBLE_RECIPIENT', reason: 'private candidate details' });
    const response = await app.inject({
      method: 'POST',
      url: '/distribution/proposals',
      payload: { leadId, idempotencyKey: 'proposal-request-2' },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ code: 'NO_ELIGIBLE_RECIPIENT', message: 'private candidate details' });
  });

  it('keeps distribution disabled as a command-service concern', async () => {
    await setup();
    commands.generateForLead.mockResolvedValue({ kind: 'refused', code: 'DISTRIBUTION_DISABLED', reason: 'disabled' });
    const response = await app.inject({ method: 'POST', url: '/distribution/proposals', payload: { leadId, idempotencyKey: 'proposal-request-3' } });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'DISTRIBUTION_DISABLED' });
  });

  it('validates and delegates POST /distribution/policies for admin/manager and enforces fail-closed guards (GR03-F01)', async () => {
    await setup(null);
    const unauthed = await app.inject({ method: 'POST', url: '/distribution/policies', payload: validPolicyBody });
    expect(unauthed.statusCode).toBe(401);

    await app.close();
    await setup(sales);
    const forbidden = await app.inject({ method: 'POST', url: '/distribution/policies', payload: validPolicyBody });
    expect(forbidden.statusCode).toBe(403);
    expect(commands.recordPolicyRevision).not.toHaveBeenCalled();

    await app.close();
    await setup(manager);
    const invalid = await app.inject({
      method: 'POST',
      url: '/distribution/policies',
      payload: { ...validPolicyBody, eligibleRoles: ['viewer'] },
    });
    expect(invalid.statusCode).toBe(400);
    expect(commands.recordPolicyRevision).not.toHaveBeenCalled();

    commands.recordPolicyRevision.mockResolvedValueOnce({
      kind: 'refused',
      code: 'DISTRIBUTION_DISABLED',
      reason: 'disabled',
    });
    const disabled = await app.inject({
      method: 'POST',
      url: '/distribution/policies',
      payload: validPolicyBody,
    });
    expect(disabled.statusCode).toBe(404);

    commands.recordPolicyRevision.mockResolvedValueOnce({
      kind: 'recorded',
      policy: { ...validPolicyBody, workspaceId: manager.workspaceId },
    });
    const recorded = await app.inject({
      method: 'POST',
      url: '/distribution/policies',
      payload: validPolicyBody,
    });
    expect(recorded.statusCode).toBe(201);
    expect(recorded.json()).toMatchObject({ kind: 'recorded', policy: { policyId: 'pol-default', workspaceId: 'ws-1' } });
    expect(commands.recordPolicyRevision).toHaveBeenLastCalledWith({
      auth: manager,
      policy: { ...validPolicyBody, workspaceId: manager.workspaceId },
    });
  });
});
