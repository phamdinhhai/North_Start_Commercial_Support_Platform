import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { NativeCrmError } from '../../ports/native-crm';
import { CommercialIntelligenceAgentsService } from './commercial-intelligence-agents.service';

const admin: AuthContext = { workspaceId: 'ws-a', userId: 'u-admin', role: 'admin', isDemo: false };
const manager: AuthContext = { workspaceId: 'ws-a', userId: 'u-mgr', role: 'manager', isDemo: false };
const sales: AuthContext = { workspaceId: 'ws-a', userId: 'u-sales', role: 'sales', isDemo: false };
const viewer: AuthContext = { workspaceId: 'ws-a', userId: 'u-viewer', role: 'viewer', isDemo: false };
const foreign: AuthContext = { workspaceId: 'ws-b', userId: 'u-foreign', role: 'admin', isDemo: false };
const CUSTOMER_ID = '00000000-0000-4000-8000-000000000055';

function makeService() {
  const clock = () => new Date('2026-12-15T06:00:00.000Z');
  return new CommercialIntelligenceAgentsService({
    pilotLoop: { get: vi.fn(async () => undefined) },
    leadAccessPolicy: { canAccessLead: () => true } as never,
    nativeCrm: {
      getCustomer: vi.fn(async (ctx: AuthContext | null, id: string) => {
        if (!ctx || ctx.workspaceId !== 'ws-a' || id !== CUSTOMER_ID) {
          throw new NativeCrmError('CUSTOMER_NOT_FOUND', 404, 'Not found');
        }
        return {
          customer: { id: CUSTOMER_ID, workspaceId: 'ws-a', displayName: 'Cong ty Minh Quang' },
          linkedLeadIds: ['lead-1', 'lead-2'],
        } as never;
      }),
      getProfile: vi.fn(),
    },
    revenue: {
      listOrders: vi.fn(async () => ({
        items: [
          { id: 'ord-1', currency: 'VND', grossAmountMinor: 24_000_000, verifiedRevenueStatus: 'UNKNOWN', verifiedRevenueMinor: null },
          { id: 'ord-2', currency: 'USD', grossAmountMinor: 1_500, verifiedRevenueStatus: 'CORROBORATED', verifiedRevenueMinor: 1_500 },
        ],
      }) as never),
      listQuotes: vi.fn(async () => ({
        items: [
          { id: 'q-1', status: 'accepted' },
          { id: 'q-2', status: 'issued' },
        ],
      }) as never),
    },
    automation: {
      getRules: vi.fn(async () => ({
        workspaceId: 'ws-a',
        killSwitchActive: false,
        rules: [{ ruleKey: 'UNASSIGNED_LEAD_ALERT', enabled: true }, { ruleKey: 'OVERDUE_WORKITEM_ESCALATION', enabled: true }],
      }) as never),
      listActions: vi.fn(async () => ({
        items: [{ findingId: 'f-1', ruleKey: 'UNASSIGNED_LEAD_ALERT', title: 'Overdue lead', leadId: 'lead-1', workItemStatus: 'open' }],
        limit: 25,
        workerTopology: 'single_worker_verified',
      }) as never),
      listRuns: vi.fn(async () => ({ items: [{ runId: 'r-1', findingsCount: 1 }], limit: 5 }) as never),
    },
    knowledge: {
      listDocuments: vi.fn(async () => ({
        items: [
          { documentId: 'd-1', title: 'Draft Policy', status: 'active', approvalStatus: 'draft', currentRevisionNumber: 1, category: 'tuition_policy', effectiveUntil: null },
          { documentId: 'd-2', title: 'Expiring Promo', status: 'active', approvalStatus: 'approved', currentRevisionNumber: 2, category: 'faq', effectiveUntil: '2026-12-20T00:00:00.000Z' },
        ],
        limit: 100,
        completeness: 'UNKNOWN',
      }) as never),
      search: vi.fn(async () => ({ hits: [], totalCandidates: 0 }) as never),
    },
    clock,
  });
}

describe('H1 CommercialIntelligenceAgentsService — Manager Ops, Customer Intelligence & Knowledge Steward', () => {
  it('generates grounded Manager Ops brief for Manager/Admin and denies Sales/Viewer', async () => {
    const svc = makeService();
    const brief = await svc.generateManagerOpsBrief(manager);
    expect(brief).toMatchObject({
      agentId: 'AG-03_MANAGER_OPS_COPILOT',
      generationMode: 'DETERMINISTIC_RULES',
      review: 'REQUIRES_HUMAN_REVIEW',
      autoSendForbidden: true,
      commercialStateMutated: false,
      metrics: {
        killSwitchActive: false,
        enabledRulesCount: 2,
        openGovernedActionsCount: 1,
        kbDraftPendingCount: 1,
        kbApprovedActiveCount: 1,
      },
    });
    expect(brief.toolsInvoked).toContain('ops.read_manager_exceptions@1.0');
    await expect(svc.generateManagerOpsBrief(sales)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(svc.generateManagerOpsBrief(viewer)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('generates Customer Intelligence with exact per-currency totals, UNKNOWN uncorroborated revenue, and RBAC/tenant isolation', async () => {
    const svc = makeService();
    const intel = await svc.generateCustomerIntelligence(sales, { customerId: CUSTOMER_ID });
    expect(intel).toMatchObject({
      agentId: 'AG-04_CUSTOMER_INTELLIGENCE',
      generationMode: 'DETERMINISTIC_RULES',
      customerId: CUSTOMER_ID,
      ordersCount: 2,
      quotesCount: 2,
      acceptedQuotesCount: 1,
      repeatCustomer: false,
      commercialStateMutated: false,
    });
    expect(intel.summary).toContain('hỏi nhiều lần, chưa có mua lặp lại xác minh');
    expect(intel.revenueByCurrency).toEqual([
      { currency: 'USD', grossOrdersMinor: 1_500, verifiedRevenueMinor: 1_500, corroboratedOrdersCount: 1, uncorroboratedOrdersCount: 0 },
      { currency: 'VND', grossOrdersMinor: 24_000_000, verifiedRevenueMinor: 0, corroboratedOrdersCount: 0, uncorroboratedOrdersCount: 1 },
    ]);
    await expect(svc.generateCustomerIntelligence(viewer, { customerId: CUSTOMER_ID })).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(svc.generateCustomerIntelligence(foreign, { customerId: CUSTOMER_ID })).rejects.toMatchObject({ status: 404 });
    await expect(svc.generateCustomerIntelligence(admin, { customerId: CUSTOMER_ID, workspaceId: 'ws-b' })).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
  });

  it('generates Knowledge Steward brief surfacing drafts & expiring docs without auto-approving, and denies Sales/Viewer', async () => {
    const svc = makeService();
    const steward = await svc.generateKnowledgeStewardBrief(admin);
    expect(steward).toMatchObject({
      agentId: 'AG-09_KNOWLEDGE_STEWARD',
      generationMode: 'DETERMINISTIC_RULES',
      commercialStateMutated: false,
      counts: { totalDocuments: 2, approvedActive: 1, draftPendingApproval: 1, expiredOrExpiringSoon: 1, tombstoned: 0 },
    });
    expect(steward.draftsAwaitingReview[0]?.documentId).toBe('d-1');
    expect(steward.expiringSoon[0]?.documentId).toBe('d-2');
    await expect(svc.generateKnowledgeStewardBrief(sales)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(svc.generateKnowledgeStewardBrief(viewer)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });
});
