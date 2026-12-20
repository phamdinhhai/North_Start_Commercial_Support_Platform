import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { InMemoryCommercialExecutionStore } from '../../infra/operations/in-memory-commercial-execution.store';
import { CommercialExecutionService } from './commercial-execution.service';

const admin: AuthContext = { workspaceId: 'ws-a', userId: 'admin-1', role: 'admin', isDemo: false };
const manager: AuthContext = { workspaceId: 'ws-a', userId: 'mgr-1', role: 'manager', isDemo: false };
const sales1: AuthContext = { workspaceId: 'ws-a', userId: 'sales-1', role: 'sales', isDemo: false };
const sales2: AuthContext = { workspaceId: 'ws-a', userId: 'sales-2', role: 'sales', isDemo: false };
const viewer: AuthContext = { workspaceId: 'ws-a', userId: 'viewer-1', role: 'viewer', isDemo: false };

function makeService() {
  const store = new InMemoryCommercialExecutionStore();
  let promotedCount = 0;
  const accessibleLeads = new Map<string, { ownerUserId: string | null; lastActivityAtIso: string }>([
    ['00000000-0000-4000-8000-000000000101', { ownerUserId: 'sales-1', lastActivityAtIso: '2026-12-01T00:00:00.000Z' }],
  ]);
  const service = new CommercialExecutionService({
    store,
    promoter: {
      async promoteToCanonicalLead(_ctx, input) {
        promotedCount += 1;
        const leadId = `00000000-0000-4000-8000-00000000020${promotedCount}`;
        accessibleLeads.set(leadId, { ownerUserId: 'sales-1', lastActivityAtIso: '2026-12-20T00:00:00.000Z' });
        expect(input.displayName.length).toBeGreaterThan(0);
        return { leadId };
      },
    },
    leadScope: {
      async assertLeadAccessible(ctx, leadId) {
        const entry = accessibleLeads.get(leadId);
        if (!entry) throw new Error('LEAD_NOT_FOUND');
        if (ctx.role === 'sales' && entry.ownerUserId && entry.ownerUserId !== ctx.userId) {
          throw new Error('LEAD_ACCESS_DENIED');
        }
        return entry;
      },
    },
    clock: () => new Date('2026-12-20T10:00:00.000Z'),
  });
  return { service, store, getPromotedCount: () => promotedCount };
}

describe('CommercialExecutionService (BG-04, BG-07, BG-09, BG-13)', () => {
  it('keeps unqualified candidates outside canonical lead until explicitly confirmed_new_lead (I-01, BD-J18/J19)', async () => {
    const { service, getPromotedCount } = makeService();
    const { candidate: spam } = await service.createCandidate(sales1, {
      sourceKind: 'conversation',
      sourceRef: 'conv:spam-1',
      intentClass: 'spam',
      evidenceRefs: ['env-spam-1'],
    });
    const rejected = await service.decideCandidate(manager, spam.id, {
      status: 'rejected_unqualified',
      dispositionReason: 'Bot spam message',
    });
    expect(rejected.candidate.status).toBe('rejected_unqualified');
    expect(rejected.promotedLeadId).toBeNull();
    expect(getPromotedCount()).toBe(0);

    const { candidate: salesInquiry } = await service.createCandidate(sales1, {
      sourceKind: 'conversation',
      sourceRef: 'conv:sales-1',
      intentClass: 'sales_inquiry',
      productCode: 'IELTS-PRO',
      evidenceRefs: ['env-sales-1'],
    });
    const confirmed = await service.decideCandidate(manager, salesInquiry.id, {
      status: 'confirmed_new_lead',
      dispositionReason: 'Verified pricing inquiry with phone number',
      displayName: 'Tran Minh Anh',
      utterance: 'Toi muon dang ky khoa IELTS Pro thang 1',
    });
    expect(confirmed.candidate.status).toBe('confirmed_new_lead');
    expect(confirmed.promotedLeadId).toBe('00000000-0000-4000-8000-000000000201');
    expect(getPromotedCount()).toBe(1);
    await expect(service.decideCandidate(viewer, salesInquiry.id, { status: 'rejected_unqualified', dispositionReason: 'nope' }))
      .rejects.toMatchObject({ status: 403 });
  });

  it('protects lead from reclaim during active appointment and enforces atomic single-winner pool claim (BG-07, BD-J26/J27/J28)', async () => {
    const { service } = makeService();
    const leadId = '00000000-0000-4000-8000-000000000101';

    await expect(service.reclaimLeadToPool(manager, leadId, {
      reason: 'Premature reclaim attempt',
      nextValidAppointmentIso: '2026-12-25T00:00:00.000Z',
    })).rejects.toMatchObject({ code: 'LEAD_RECLAIM_PROTECTED', status: 409 });

    const reclaimed = await service.reclaimLeadToPool(manager, leadId, {
      reason: 'No follow-up after 72h grace period',
      forceManagerOverride: true,
    });
    expect(reclaimed.state.poolStatus).toBe('in_pool');

    const claimed = await service.claimLeadFromPool(sales2, leadId, { reason: 'Taking ownership from Lead Pool' });
    expect(claimed.state.poolStatus).toBe('assigned');

    await expect(service.claimLeadFromPool(sales1, leadId, { reason: 'Late second claim' }))
      .rejects.toMatchObject({ code: 'LEAD_NOT_IN_POOL_OR_ALREADY_CLAIMED', status: 409 });

    const history = await service.listAssignmentHistory(manager, leadId);
    expect(history.items.map((h) => h.actionKind)).toContain('returned_to_pool');
    expect(history.items.map((h) => h.actionKind)).toContain('accepted');
  });

  it('enrolls lead in nurture and auto-stops immediately on customer reply or opt-out (BG-09, BD-J32/J33)', async () => {
    const { service } = makeService();
    const leadId = '00000000-0000-4000-8000-000000000101';
    const enrolled = await service.enrollNurture(sales1, {
      leadId,
      disposition: 'nurture_active',
      revisitAt: '2026-12-28T09:00:00.000Z',
      frequencyCapPerWeek: 2,
    });
    expect(enrolled.enrollment.disposition).toBe('nurture_active');
    expect(enrolled.canDispatchExternalMessage).toBe(false);

    const stopped = await service.applyNurtureTrigger(sales1, enrolled.enrollment.id, {
      customerReplied: true,
    });
    expect(stopped.enrollment.disposition).toBe('stopped_reply');
    expect(stopped.verdict.shouldStop).toBe(true);
    expect(stopped.canDispatchExternalMessage).toBe(false);
  });

  it('runs bounded versioned workflow DAG with parallel join barrier and rework return (BG-13, BD-J37/J38/J39)', async () => {
    const { service } = makeService();
    const { template: tpl } = await service.publishWorkflowTemplate(admin, {
      templateKey: 'high_value_approval_flow',
      displayName: 'High-Value Approval Flow v1',
      requiredBranchStepKeys: ['finance_check', 'ops_check'],
    });
    expect(tpl.version).toBe(1);

    const { instance } = await service.startWorkflowInstance(manager, {
      templateKey: 'high_value_approval_flow',
      targetEntityType: 'crm_deal',
      targetEntityId: '00000000-0000-4000-8000-000000000999',
    });
    expect(instance.status).toBe('running');

    const rework = await service.recordWorkflowStep(manager, instance.id, {
      stepKey: 'finance_check',
      status: 'returned_rework',
      outputJson: { note: 'Need tax code' },
    });
    expect(rework.joinBarrier.joinReady).toBe(false);
    expect(rework.instance?.status).toBe('running');

    const finDone = await service.recordWorkflowStep(manager, instance.id, {
      stepKey: 'finance_check',
      status: 'completed',
      outputJson: { note: 'Tax code verified' },
    });
    expect(finDone.joinBarrier.joinReady).toBe(false);

    const opsDone = await service.recordWorkflowStep(admin, instance.id, {
      stepKey: 'ops_check',
      status: 'completed',
      outputJson: { note: 'Capacity verified' },
    });
    expect(opsDone.joinBarrier.joinReady).toBe(true);
    expect(opsDone.instance?.status).toBe('completed');
  });

  it('enforces sales candidate scoping and atomic promote-after-transition on double-submit (P1-3a)', async () => {
    const { service, getPromotedCount } = makeService();
    const { candidate: c1 } = await service.createCandidate(sales1, {
      sourceKind: 'conversation',
      sourceRef: 'conv:scoped-sales1',
      intentClass: 'sales_inquiry',
    });
    const listForSales2 = await service.listCandidates(sales2, {});
    expect(listForSales2.items.some((x) => x.id === c1.id)).toBe(false);
    await expect(service.decideCandidate(sales2, c1.id, {
      status: 'confirmed_new_lead',
      dispositionReason: 'Unauthorized cross-rep promotion',
    })).rejects.toMatchObject({ status: 403 });

    const [r1, r2] = await Promise.allSettled([
      service.decideCandidate(sales1, c1.id, { status: 'confirmed_new_lead', dispositionReason: 'Verified lead 1' }),
      service.decideCandidate(manager, c1.id, { status: 'confirmed_new_lead', dispositionReason: 'Concurrent duplicate' }),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(getPromotedCount()).toBe(1);
  });
});
