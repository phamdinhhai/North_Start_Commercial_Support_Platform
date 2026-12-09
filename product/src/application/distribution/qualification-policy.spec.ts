import { describe, expect, it } from 'vitest';
import { EVAL_AT, LEAD_A, makeHarness } from './distribution-proposal.command.test-helpers';
import type { AuthContext } from '../../ports/auth';

const manager: AuthContext = { workspaceId: 'ws-orch-1', userId: 'mgr-1', role: 'manager', isDemo: false };

describe('J02 qualification-scoped Distribution policy', () => {
  it('fails closed for missing, rejected and deferred qualification when required', async () => {
    for (const decision of [undefined, 'rejected', 'deferred'] as const) {
      const h = makeHarness({ qualificationRequired: true, qualificationDecision: decision });
      const result = await h.commandService.generateForLead({ auth: manager, leadId: LEAD_A, idempotencyKey: 'j02-policy-' + String(decision), evaluatedAt: EVAL_AT });
      expect(result).toMatchObject({ kind: 'refused', code: 'LEAD_STATE_INELIGIBLE' });
    }
  });
  it('fails closed when enabled policy has no authoritative qualification store', async () => {
    const h = makeHarness({ qualificationRequired: true });
    const service = new (await import('./distribution-proposal.command')).DistributionProposalCommandService({
      proposals: h.proposals,
      pilotStore: h.pilotStore,
      config: { enabled: true, proposalTtlSeconds: 1800 },
      qualificationRequired: true,
    });
    const result = await service.generateForLead({ auth: manager, leadId: LEAD_A, idempotencyKey: 'j02-no-authority', evaluatedAt: EVAL_AT });
    expect(result).toMatchObject({ kind: 'refused', code: 'LEAD_STATE_INELIGIBLE' });
  });

  it('allows a current qualified decision and preserves legacy workflows when policy is off', async () => {
    const qualified = makeHarness({ qualificationRequired: true, qualificationDecision: 'qualified' });
    await qualified.commandService.recordPolicyRevision({ auth: { ...manager, userId: 'admin-1', role: 'admin' }, policy: (await import('./distribution-proposal.command.test-helpers')).makePolicy() });
    expect((await qualified.commandService.generateForLead({ auth: manager, leadId: LEAD_A, productId: 'prod-ielts', branchId: 'hcm-q1', idempotencyKey: 'j02-qualified', evaluatedAt: EVAL_AT })).kind).toBe('proposed');
    const legacy = makeHarness({ qualificationRequired: false });
    await legacy.commandService.recordPolicyRevision({ auth: { ...manager, userId: 'admin-1', role: 'admin' }, policy: (await import('./distribution-proposal.command.test-helpers')).makePolicy() });
    expect((await legacy.commandService.generateForLead({ auth: manager, leadId: LEAD_A, productId: 'prod-ielts', branchId: 'hcm-q1', idempotencyKey: 'legacy-no-qualification', evaluatedAt: EVAL_AT })).kind).toBe('proposed');
  });

  it('uses workflow classification so non-J02 paths bypass the J02 gate in the same deployment', async () => {
    const h = makeHarness({ qualificationRequired: true, qualificationDecision: undefined });
    await h.commandService.recordPolicyRevision({ auth: { ...manager, userId: 'admin-1', role: 'admin' }, policy: (await import('./distribution-proposal.command.test-helpers')).makePolicy() });
    expect((await h.commandService.generateForLead({ auth: manager, leadId: LEAD_A, productId: 'prod-ielts', branchId: 'hcm-q1', workflow: 'manual', idempotencyKey: 'manual-same-deploy', evaluatedAt: EVAL_AT })).kind).toBe('proposed');
    expect((await h.commandService.generateForLead({ auth: manager, leadId: LEAD_A, productId: 'prod-ielts', branchId: 'hcm-q1', workflow: 'j02', idempotencyKey: 'j02-same-deploy', evaluatedAt: EVAL_AT })).kind).toBe('refused');
  });

  it('cannot downgrade an authoritative J02 Lead with a client workflow hint or omission', async () => {
    const h = makeHarness({ qualificationRequired: true });
    const service = new (await import('./distribution-proposal.command')).DistributionProposalCommandService({
      proposals: h.proposals,
      pilotStore: h.pilotStore,
      config: { enabled: true, proposalTtlSeconds: 1800 },
      qualificationRequired: true,
      qualificationStore: h.qualificationStore,
      workflowAuthority: { isJ02Lead: async () => true },
    });
    for (const workflow of ['manual', 'legacy', 'pancake', undefined] as const) {
      const result = await service.generateForLead({ auth: manager, leadId: LEAD_A, ...(workflow ? { workflow } : {}), idempotencyKey: 'authoritative-j02-' + String(workflow), evaluatedAt: EVAL_AT });
      expect(result).toMatchObject({ kind: 'refused', code: 'LEAD_STATE_INELIGIBLE' });
    }
  });

  it('fails closed when authoritative workflow classification is unavailable', async () => {
    const h = makeHarness({ qualificationRequired: false });
    const service = new (await import('./distribution-proposal.command')).DistributionProposalCommandService({
      proposals: h.proposals,
      pilotStore: h.pilotStore,
      config: { enabled: true, proposalTtlSeconds: 1800 },
      workflowAuthority: { isJ02Lead: async () => { throw new Error('classifier unavailable'); } },
    });
    const result = await service.generateForLead({ auth: manager, leadId: LEAD_A, workflow: 'manual', idempotencyKey: 'classifier-unavailable', evaluatedAt: EVAL_AT });
    expect(result).toMatchObject({ kind: 'refused', code: 'LEAD_STATE_INELIGIBLE' });
  });
});
