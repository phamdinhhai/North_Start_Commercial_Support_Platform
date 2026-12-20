import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { InMemoryPostSaleAndMarketingStore } from '../../infra/revenue/in-memory-post-sale-and-marketing.store';
import { PostSaleAndMarketingService } from './post-sale-and-marketing.service';

const admin: AuthContext = { workspaceId: 'ws-a', userId: 'admin-1', role: 'admin', isDemo: false };
const manager: AuthContext = { workspaceId: 'ws-a', userId: 'mgr-1', role: 'manager', isDemo: false };
const sales: AuthContext = { workspaceId: 'ws-a', userId: 'sales-1', role: 'sales', isDemo: false };
const viewer: AuthContext = { workspaceId: 'ws-a', userId: 'viewer-1', role: 'viewer', isDemo: false };
const CUST_ID = '00000000-0000-4000-8000-000000000501';

describe('PostSaleAndMarketingService (BG-17, BG-21, BG-23, BG-24, BG-28)', () => {
  it('persists versioned pricing policies with admin/manager RBAC (BG-17)', async () => {
    const store = new InMemoryPostSaleAndMarketingStore();
    const svc = new PostSaleAndMarketingService(store, () => new Date('2026-12-20T10:00:00.000Z'));

    await expect(svc.createPricingPolicy(sales, {
      policyCode: 'CAP-10',
      displayName: 'Sales 10% Cap',
      policyKind: 'sales_discount_cap',
      discountPct: 0,
      maxSalesDiscountPct: 10,
      effectiveFrom: '2026-12-01T00:00:00.000Z',
    })).rejects.toMatchObject({ status: 403 });

    const { policy: p1 } = await svc.createPricingPolicy(manager, {
      policyCode: 'CAP-10',
      displayName: 'Sales 10% Cap',
      policyKind: 'sales_discount_cap',
      discountPct: 0,
      maxSalesDiscountPct: 10,
      effectiveFrom: '2026-12-01T00:00:00.000Z',
    });
    expect(p1.version).toBe(1);
    const { items } = await svc.listPricingPolicies(sales);
    expect(items).toHaveLength(1);
    await expect(svc.listPricingPolicies(viewer)).rejects.toMatchObject({ status: 403 });
  });

  it('tracks onboarding handoff acceptance/rejection and step completion with evidence (BG-21, BD-J50/J51)', async () => {
    const store = new InMemoryPostSaleAndMarketingStore();
    const svc = new PostSaleAndMarketingService(store);

    const { plan } = await svc.createOnboardingPlan(manager, {
      customerId: CUST_ID,
      ownerUserId: 'sales-1',
      stepTitles: ['Verify signed contract', 'Deliver kickoff session'],
    });
    expect(plan.handoffStatus).toBe('pending_ack');
    expect(plan.steps).toHaveLength(2);

    await expect(svc.transitionOnboardingHandoff(manager, plan.id, { handoffStatus: 'rejected' }))
      .rejects.toMatchObject({ status: 400 });

    const { plan: accepted } = await svc.transitionOnboardingHandoff(manager, plan.id, { handoffStatus: 'accepted' });
    expect(accepted.handoffStatus).toBe('accepted');

    const { plan: afterStep } = await svc.updateOnboardingStep(sales, plan.id, plan.steps[0].id, {
      status: 'completed',
      evidenceRef: 'doc:kickoff-signed-01',
    });
    expect(afterStep.steps[0].status).toBe('completed');
    expect(afterStep.steps[0].evidenceRef).toBe('doc:kickoff-signed-01');
  });

  it('auto-suppresses retention check-ins when an open Service Case or opt-out exists (BG-23, BD-J54)', async () => {
    const store = new InMemoryPostSaleAndMarketingStore();
    const svc = new PostSaleAndMarketingService(store);
    store.setRetentionSuppression('ws-a', CUST_ID, 'OPEN_SERVICE_CASE_SUPPRESSION');

    const suppressed = await svc.createRetentionSchedule(manager, {
      customerId: CUST_ID,
      renewalDueAt: '2027-01-15T00:00:00.000Z',
      healthStatus: 'watch',
    });
    expect(suppressed.schedule.suppressedReason).toBe('OPEN_SERVICE_CASE_SUPPRESSION');
    expect(suppressed.salesPushSuppressed).toBe(true);
    expect(suppressed.canDispatchExternalMessage).toBe(false);
  });

  it('manages cross-platform marketing initiatives and optimization experiments with O-ACTIONS HOLD (BG-24, BG-28, BD-J55/J60)', async () => {
    const store = new InMemoryPostSaleAndMarketingStore();
    const svc = new PostSaleAndMarketingService(store);

    const { initiative } = await svc.createInitiative(admin, {
      code: 'Q1-IELTS-2027',
      displayName: 'Q1 IELTS Integrated Campaign',
      budgetMinor: 50_000_000,
      currency: 'VND',
      linkedCampaignRefs: ['meta:camp-101', 'tiktok:camp-202'],
    });
    expect(initiative.linkedCampaignRefs).toEqual(['meta:camp-101', 'tiktok:camp-202']);

    const createdExp = await svc.createExperiment(manager, {
      provider: 'meta-ads',
      targetEntityRef: 'meta:camp-101',
      hypothesis: 'Pause underperforming ad set and reallocate budget manually',
      decision: 'accepted_manual_applied',
      baselineMetrics: { cplMinor: 180_000, qualifiedLeads: 12 },
    });
    expect(createdExp.externalPlatformMutated).toBe(false);

    const updated = await svc.recordExperimentOutcome(manager, createdExp.experiment.id, {
      postMetrics: { cplMinor: 125_000, qualifiedLeads: 19 },
      evaluationCaveats: 'Verified CPL dropped 30% over 7 days (observational only)',
    });
    expect(updated.experiment.evaluationCaveats).toContain('30%');
    expect(updated.causalClaimed).toBe(false);
  });

  it('enforces I-09 sales customer authorization on onboarding and retention schedules (P1-3b)', async () => {
    const store = new InMemoryPostSaleAndMarketingStore();
    const svc = new PostSaleAndMarketingService(store);
    const sales2: AuthContext = { workspaceId: 'ws-a', userId: 'sales-2', role: 'sales', isDemo: false };
    store.setCustomerOwners('ws-a', CUST_ID, ['sales-1']);

    await svc.createRetentionSchedule(sales, { customerId: CUST_ID, renewalDueAt: '2027-03-01T00:00:00.000Z' });
    await expect(svc.createRetentionSchedule(sales2, { customerId: CUST_ID, renewalDueAt: '2027-03-01T00:00:00.000Z' }))
      .rejects.toMatchObject({ status: 403 });
    await expect(svc.createOnboardingPlan(sales2, { customerId: CUST_ID }))
      .rejects.toMatchObject({ status: 403 });
    await expect(svc.listRetentionSchedules(sales2, { customerId: CUST_ID }))
      .rejects.toMatchObject({ status: 403 });
    const listAllSales2 = await svc.listRetentionSchedules(sales2, {});
    expect(listAllSales2.items).toHaveLength(0);
    const listAllSales1 = await svc.listRetentionSchedules(sales, {});
    expect(listAllSales1.items).toHaveLength(1);
  });
});
