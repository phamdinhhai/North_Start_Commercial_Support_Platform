import { describe, expect, it, vi } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryDurableAgentRuntimeStore } from '../../infra/assist/pg-durable-agent-runtime.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../../infra/rbac/rbac.service';
import type { AuthContext } from '../../ports/auth';
import { DISABLED_MODEL_PROVIDER } from '../../ports/model-provider';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { CommercialIntelligenceAgentsService } from './commercial-intelligence-agents.service';
import { DurableAgentRuntimeService } from './durable-agent-runtime.service';

const admin: AuthContext = { workspaceId: 'ws-a', userId: 'admin-a', role: 'admin', isDemo: false };
const manager: AuthContext = { workspaceId: 'ws-a', userId: 'mgr-a', role: 'manager', isDemo: false };
const salesA: AuthContext = { workspaceId: 'ws-a', userId: 'sales-a', role: 'sales', isDemo: false };
const salesB: AuthContext = { workspaceId: 'ws-a', userId: 'sales-b', role: 'sales', isDemo: false };
const viewer: AuthContext = { workspaceId: 'ws-a', userId: 'viewer-a', role: 'viewer', isDemo: false };
const demoSales: AuthContext = { workspaceId: 'ws-a', userId: 'demo-a', role: 'sales', isDemo: true };
const foreignAdmin: AuthContext = { workspaceId: 'ws-b', userId: 'admin-b', role: 'admin', isDemo: false };

const CUSTOMER_ID = '00000000-0000-4000-8000-000000000055';
const DOC_ID = '00000000-0000-4000-8000-000000000077';

async function setupFixture() {
  const clock = () => new Date('2026-12-15T08:00:00.000Z');
  const pilotStore = new InMemoryPilotStore(new AuditStore());
  const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
  const leadAccessPolicy = new RbacService();
  const runtimeStore = new InMemoryDurableAgentRuntimeStore(clock);

  const leadA = await pilotLoop.ingestScenario({
    workspaceId: 'ws-a',
    ownerUserId: salesA.userId,
    displayName: 'Nguyễn Minh Anh',
    utterance: 'Em muốn đăng ký học thử IELTS tối nay.',
    speaker: 'customer',
    connection: 'pancake-live',
    externalRecordId: 'ext-ag06-a',
    isSynthetic: false,
  });
  const leadB = await pilotLoop.ingestScenario({
    workspaceId: 'ws-a',
    ownerUserId: salesB.userId,
    displayName: 'Trần Quốc Bảo',
    utterance: 'Cho mình xin học phí khóa N3.',
    speaker: 'customer',
    connection: 'pancake-live',
    externalRecordId: 'ext-ag06-b',
    isSynthetic: false,
  });

  const automation = {
    getRules: vi.fn(async () => ({ workspaceId: 'ws-a', killSwitchActive: false, rules: [{ enabled: true }] })),
    listActions: vi.fn(async () => ({ items: [] })),
    listRuns: vi.fn(async () => ({ items: [] })),
  };
  const knowledge = {
    listDocuments: vi.fn(async () => ({
      items: [
        {
          documentId: DOC_ID,
          title: 'Bảng học phí Quý 1',
          status: 'active',
          approvalStatus: 'draft',
          currentRevisionNumber: 1,
          category: 'pricing',
          effectiveUntil: null,
        },
      ],
    })),
    search: vi.fn(async () => ({ hits: [], totalCandidates: 0 })),
  };
  const nativeCrm = {
    getCustomer: vi.fn(async () => ({
      customer: { id: CUSTOMER_ID, displayName: 'Phạm Thùy Linh' },
      linkedLeadIds: [leadA.lead.id],
    })),
    getProfile: vi.fn(),
  };
  const revenue = {
    listOrders: vi.fn(async () => ({ items: [] })),
    listQuotes: vi.fn(async () => ({ items: [{ id: 'q-1', status: 'accepted' }] })),
  };

  const agents = new CommercialIntelligenceAgentsService({
    pilotLoop,
    leadAccessPolicy,
    nativeCrm: nativeCrm as never,
    revenue: revenue as never,
    automation: automation as never,
    knowledge: knowledge as never,
    syntheticWorkspace: false,
    clock,
  });

  const service = new DurableAgentRuntimeService({
    store: runtimeStore,
    agents,
    pilotStore,
    pilotLoop,
    leadAccessPolicy,
    automation: automation as never,
    knowledge: knowledge as never,
    modelProvider: DISABLED_MODEL_PROVIDER,
    syntheticWorkspace: false,
    clock,
  });

  return { service, pilotStore, runtimeStore, leadAId: leadA.lead.id, leadBId: leadB.lead.id };
}

describe('DurableAgentRuntimeService (AIP-05 & AUT-T03 / AG-06)', () => {
  it('lists all 8 catalog agents for authenticated non-demo roles and denies unauth/demo', async () => {
    const { service } = await setupFixture();
    const catalog = service.listAgentCatalog(viewer);
    expect(catalog.map((c) => c.agentId)).toEqual([
      'AG-03_MANAGER_OPS_COPILOT',
      'AG-04_CUSTOMER_INTELLIGENCE',
      'AG-05_MARKETING_INTELLIGENCE',
      'AG-06_SALES_FOLLOWUP_AGENT',
      'AG-07_SERVICE_RETENTION',
      'AG-08_REVENUE_ANALYST',
      'AG-09_KNOWLEDGE_STEWARD',
      'AG-10_EXECUTIVE_MASTER',
    ]);
    expect(catalog.every((c) => c.generationMode === 'DETERMINISTIC_RULES' && c.autoSendForbidden && !c.commercialStateMutated)).toBe(true);
    expect(() => service.listAgentCatalog(null)).toThrowError(expect.objectContaining({ code: 'UNAUTHORIZED', status: 401 }));
    expect(() => service.listAgentCatalog(demoSales)).toThrowError(expect.objectContaining({ code: 'FORBIDDEN', status: 403 }));
  });

  it('runs AG-06 Sales Daily Brief with durable checkpoints, I-09 scoping, zero Lead mutation, and idempotent proposals', async () => {
    const { service, pilotStore, leadAId, leadBId } = await setupFixture();
    const first = await service.runSalesDailyBrief(salesA);
    expect(first.run.status).toBe('completed');
    expect(first.steps.map((s) => s.stepKind)).toEqual(['context_load', 'tool_call', 'proposal_emit', 'verify']);
    expect(first.followUpCandidatesCount).toBe(1);
    expect(first.proposals).toHaveLength(1);
    expect(first.proposals[0].targetEntityId).toBe(leadAId);
    expect(first.proposals[0].targetEntityId).not.toBe(leadBId);
    expect(first.autoSendForbidden).toBe(true);
    expect(first.commercialStateMutated).toBe(false);

    // Zero autonomous WorkItem or Lead mutation during agent run (I-03)
    const afterBrief = await pilotStore.load(leadAId);
    expect(afterBrief?.workItems).toHaveLength(0);

    // Second run same day replays idempotently with same proposal ID
    const second = await service.runSalesDailyBrief(salesA);
    expect(second.proposals).toHaveLength(1);
    expect(second.proposals[0].id).toBe(first.proposals[0].id);
    expect(await service.listProposals(admin)).toHaveLength(1);
  });

  it('runs AG-03, AG-04 (quote_follow_up proposal), and AG-09 (AUT-T03 kb_review_reminder proposal) durably', async () => {
    const { service } = await setupFixture();

    const ag03 = await service.runAgent(manager, 'AG-03_MANAGER_OPS_COPILOT');
    expect(ag03.run.status).toBe('completed');
    expect(ag03.proposals).toHaveLength(0);

    const ag04 = await service.runAgent(salesA, 'AG-04_CUSTOMER_INTELLIGENCE', { customerId: CUSTOMER_ID });
    expect(ag04.run.status).toBe('completed');
    expect(ag04.proposals).toHaveLength(1);
    expect(ag04.proposals[0]).toMatchObject({
      templateId: 'AUT-T03',
      proposalKind: 'quote_follow_up',
      targetEntityType: 'customer',
      targetEntityId: CUSTOMER_ID,
    });

    const ag09 = await service.runAgent(manager, 'AG-09_KNOWLEDGE_STEWARD');
    expect(ag09.run.status).toBe('completed');
    expect(ag09.proposals).toHaveLength(1);
    expect(ag09.proposals[0]).toMatchObject({
      templateId: 'AUT-T03',
      proposalKind: 'kb_review_reminder',
      targetEntityType: 'knowledge_document',
      targetEntityId: DOC_ID,
    });
  });

  it('enforces RBAC, Sales own-run isolation, demo/unauth denials, and cross-tenant 404s', async () => {
    const { service } = await setupFixture();
    const runA = await service.runSalesDailyBrief(salesA);
    const proposalId = runA.proposals[0].id;

    // Viewer denied runs & proposals
    await expect(service.runSalesDailyBrief(viewer)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.listRuns(viewer)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.listProposals(viewer)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Sales denied manager-only agents, reviewProposal, and other Sales' runs
    await expect(service.runAgent(salesA, 'AG-03_MANAGER_OPS_COPILOT')).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.runAgent(salesA, 'AG-09_KNOWLEDGE_STEWARD')).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.reviewProposal(salesA, proposalId, { decision: 'approved', expectedVersion: 1 })).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.getRun(salesB, runA.run.id)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(await service.listRuns(salesB)).toHaveLength(0);
    expect(await service.listProposals(salesB)).toHaveLength(0);

    // Unauth, Demo, Foreign Tenant
    await expect(service.runSalesDailyBrief(null)).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    await expect(service.runSalesDailyBrief(demoSales)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.getRun(foreignAdmin, runA.run.id)).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    await expect(service.reviewProposal(foreignAdmin, proposalId, { decision: 'approved', expectedVersion: 1 })).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });

  it('enforces optimistic locking, refuses unapproved/rejected execution, revalidates I-09 Lead access, and executes approved proposal into PilotWorkItem', async () => {
    const { service, pilotStore, leadAId } = await setupFixture();
    const brief = await service.runSalesDailyBrief(salesA);
    const proposal = brief.proposals[0];

    // Cannot execute pending_review proposal
    await expect(
      service.executeProposalAsWorkItem(salesA, proposal.id, { expectedVersion: 1 }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION', status: 409 });

    // Stale expectedVersion on review -> 409 VERSION_CONFLICT
    await expect(
      service.reviewProposal(manager, proposal.id, { decision: 'approved', expectedVersion: 9 }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT', status: 409 });

    // Approve proposal (v1 -> v2)
    const reviewed = await service.reviewProposal(manager, proposal.id, {
      decision: 'approved',
      expectedVersion: 1,
      reviewNote: 'Đồng ý tạo việc gọi lại',
    });
    expect(reviewed.proposal.status).toBe('approved');
    expect(reviewed.proposal.version).toBe(2);

    // Sales B cannot execute proposal targeting Sales A's lead (I-09)
    await expect(
      service.executeProposalAsWorkItem(salesB, proposal.id, { expectedVersion: 2 }),
    ).rejects.toMatchObject({ code: 'LEAD_ACCESS_DENIED', status: 403 });

    // Authorized Sales A executes approved proposal into canonical PilotWorkItem
    const executed = await service.executeProposalAsWorkItem(salesA, proposal.id, {
      expectedVersion: 2,
      dueAt: '2026-12-16T09:00:00.000Z',
    });
    expect(executed.proposal.status).toBe('executed');
    expect(executed.proposal.version).toBe(3);
    expect(executed.proposal.executedWorkItemId).toBe(executed.workItem.id);
    expect(executed.leadStatusMutated).toBe(false);

    const savedLead = await pilotStore.load(leadAId);
    expect(savedLead?.lead.status).toBe('New');
    expect(savedLead?.workItems).toHaveLength(1);
    expect(savedLead?.workItems[0].id).toBe(executed.workItem.id);

    // Rejected proposal cannot be executed
    const briefB = await service.runSalesDailyBrief(salesB);
    const rejected = await service.reviewProposal(manager, briefB.proposals[0].id, {
      decision: 'rejected',
      expectedVersion: 1,
      reviewNote: 'Không cần tạo việc mới',
    });
    expect(rejected.proposal.status).toBe('rejected');
    await expect(
      service.executeProposalAsWorkItem(salesB, rejected.proposal.id, { expectedVersion: 2 }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION', status: 409 });
  });
});
