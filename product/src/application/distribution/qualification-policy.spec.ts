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
  it('allows a current qualified decision and preserves legacy workflows when policy is off', async () => {
    const qualified = makeHarness({ qualificationRequired: true, qualificationDecision: 'qualified' });
    await qualified.commandService.recordPolicyRevision({ auth: { ...manager, userId: 'admin-1', role: 'admin' }, policy: (await import('./distribution-proposal.command.test-helpers')).makePolicy() });
    expect((await qualified.commandService.generateForLead({ auth: manager, leadId: LEAD_A, productId: 'prod-ielts', branchId: 'hcm-q1', idempotencyKey: 'j02-qualified', evaluatedAt: EVAL_AT })).kind).toBe('proposed');
    const legacy = makeHarness({ qualificationRequired: false });
    await legacy.commandService.recordPolicyRevision({ auth: { ...manager, userId: 'admin-1', role: 'admin' }, policy: (await import('./distribution-proposal.command.test-helpers')).makePolicy() });
    expect((await legacy.commandService.generateForLead({ auth: manager, leadId: LEAD_A, productId: 'prod-ielts', branchId: 'hcm-q1', idempotencyKey: 'legacy-no-qualification', evaluatedAt: EVAL_AT })).kind).toBe('proposed');
  });
});
