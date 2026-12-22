import type { LeadId } from '../../domain/lead/lead';
import { UNKNOWN_SENTINEL } from '../../domain/unknown-states/unknown-states';
import type { AuthContext, AuthRole } from '../../ports/auth';
import {
  DurableAgentRuntimeError,
  type AgentActionProposalRecord, type AgentCatalogEntry, type AgentProposalStatus,
  type AgentRunRecord, type AgentStepKind, type AgentStepRecord, type AgentTriggerKind,
  type DurableAgentId, type DurableAgentRuntimeStore,
} from '../../ports/durable-agent-runtime';
import type { ModelBudgetLedger, ModelBudgetWorkspaceSummary, ModelGenerationMode, ModelProvider } from '../../ports/model-provider';
import type { PilotLoopStore } from '../../ports/pilot-loop.store';
import { PilotStaleVersionError, type PilotLoopState, type WorkItem } from '../../ports/pilot-loop.types';
import type { LeadAccessPolicy } from '../../ports/rbac';
import type { WorkflowAutomationService } from '../automation/workflow-automation.service';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import { canViewPilotLead, requirePilotLeadAccess } from '../pilot/lead-access';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import { emitAg03ManagerProposals } from './ag03-proposal-helper';
import { runExtendedSpecialistAgent } from './specialist-agent-extension.helper';
import type {
  CommercialIntelligenceAgentsService, CustomerIntelligenceResult,
  KnowledgeStewardBriefResult, ManagerOpsBriefResult,
} from './commercial-intelligence-agents.service';
import {
  ACTIVE_WORK_STATUSES, AGENT_CATALOG_SPECS, ALL_AUTH_ROLES, clampQueryLimit, CONTROL_CHAR_RE,
  deriveProposalWorkItemId, ISO_TS_RE, MANAGER_ROLES, MAX_PROPOSAL_EMIT, MAX_STALE_RETRIES,
  OPERATOR_AND_SALES_ROLES, parseAgentRunMeta, parsePlainObject, PROPOSAL_EXECUTION_SUPPORT, requireExpectedVersion,
  sanitizeText, UUID_RE, VALID_AGENT_IDS, VALID_PROPOSAL_STATUSES, VALID_REVIEW_DECISIONS,
  withExecutionSupport,
} from './durable-agent-runtime.helpers';

export { PROPOSAL_EXECUTION_SUPPORT };

export interface DurableAgentRuntimeDeps {
  readonly store: DurableAgentRuntimeStore; readonly agents: CommercialIntelligenceAgentsService;
  readonly pilotStore: Pick<PilotLoopStore, 'leads' | 'load' | 'save'>; readonly pilotLoop?: Pick<PilotLoopService, 'get' | 'queue'>;
  readonly leadAccessPolicy: LeadAccessPolicy;
  readonly automation?: Pick<WorkflowAutomationService, 'listActions'> & { readonly isKillSwitchActive?: (workspaceId: string) => Promise<boolean> };
  readonly gateway?: { readonly isEmergencyDisabled: (workspaceId: string) => boolean };
  readonly knowledge?: Pick<KnowledgeService, 'listDocuments'>;
  readonly modelProvider?: Pick<ModelProvider, 'providerId' | 'isEnabled'> & { readonly getMode?: () => ModelGenerationMode };
  readonly budgetLedger?: Pick<ModelBudgetLedger, 'getWorkspaceSummary'>;
  readonly isAgentPaused?: (workspaceId: string, agentId: DurableAgentId) => Promise<boolean>;
  readonly sealApprovedPayloadHash?: (workspaceId: string, proposalId: string) => Promise<unknown>;
  readonly syntheticWorkspace?: boolean; readonly clock?: () => Date;
}

export interface SalesDailyBriefRunResult {
  readonly run: AgentRunRecord; readonly steps: readonly AgentStepRecord[]; readonly summary: string;
  readonly proposals: readonly AgentActionProposalRecord[]; readonly followUpCandidatesCount: number;
  readonly generationMode: ModelGenerationMode; readonly autoSendForbidden: true; readonly commercialStateMutated: false;
}

export interface DurableAgentExecutionResult {
  readonly run: AgentRunRecord; readonly steps: readonly AgentStepRecord[]; readonly summary: string;
  readonly proposals: readonly AgentActionProposalRecord[];
  readonly result?: ManagerOpsBriefResult | CustomerIntelligenceResult | KnowledgeStewardBriefResult;
  readonly followUpCandidatesCount?: number; readonly generationMode: ModelGenerationMode;
  readonly autoSendForbidden: true; readonly commercialStateMutated: false;
}

export interface ExecutedProposalWorkItemResult {
  readonly proposal: AgentActionProposalRecord; readonly workItem: WorkItem;
  readonly autoSendForbidden: true; readonly leadStatusMutated: false;
}

export interface CancelledAgentRunResult {
  readonly run: AgentRunRecord; readonly steps: readonly AgentStepRecord[];
  readonly cancelled: true; readonly auditEvent: string;
}

/** H2 Durable Agent Runtime & Governed ActionProposal Lifecycle (I-03 draft/proposal-only; I-09 RBAC). */
export class DurableAgentRuntimeService {
  private readonly clock: () => Date;
  private readonly syntheticWorkspace: boolean;

  constructor(private readonly deps: DurableAgentRuntimeDeps) {
    this.clock = deps.clock ?? (() => new Date());
    this.syntheticWorkspace = Boolean(deps.syntheticWorkspace);
  }

  private authorize(actor: AuthContext | null | undefined, allowedRoles: ReadonlySet<AuthRole>): AuthContext {
    if (!actor || !actor.workspaceId?.trim() || !actor.userId?.trim()) throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
    if (actor.isDemo || !allowedRoles.has(actor.role)) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Actor is not authorized for this AI Center action');
    return actor;
  }

  /** §13 Truthful Catalog Disclosure: deterministic-only agents always report DETERMINISTIC_RULES. */
  private resolveCatalogGenerationMode(deterministicOnly = true): ModelGenerationMode {
    if (deterministicOnly) return 'DETERMINISTIC_RULES';
    const provider = this.deps.modelProvider;
    if (!provider || !provider.isEnabled()) return 'DETERMINISTIC_RULES';
    if (typeof provider.getMode === 'function') return provider.getMode();
    return provider.providerId.includes('test-double') ? 'MODEL_ASSISTED_TEST_DOUBLE' : 'MODEL_ASSISTED';
  }

  private loadLeadState(leadId: string): Promise<PilotLoopState | undefined> {
    return this.deps.pilotLoop ? this.deps.pilotLoop.get(leadId as LeadId) : this.deps.pilotStore.load(leadId);
  }

  private async recordStep(
    workspaceId: string, runId: string, steps: AgentStepRecord[], stepKind: AgentStepKind,
    toolId: string | null, status: 'completed' | 'failed' | 'skipped',
    provenanceJson: Readonly<Record<string, unknown>>, startedMs: number,
  ): Promise<AgentStepRecord> {
    const step = await this.deps.store.appendStep({
      workspaceId, runId, stepIndex: steps.length + 1, stepKind, toolId, status,
      provenanceJson, durationMs: Math.max(0, this.clock().getTime() - startedMs),
    });
    steps.push(step);
    return step;
  }

  private async failRunSafely(
    workspaceId: string, runId: string, steps: AgentStepRecord[], toolsInvoked: readonly string[], error: unknown,
  ): Promise<void> {
    const code = error instanceof DurableAgentRuntimeError ? error.code
      : error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
        ? String((error as { code: string }).code).slice(0, 64)
        : 'AGENT_RUN_FAILED';
    try {
      await this.recordStep(workspaceId, runId, steps, 'fallback', null, 'failed', { errorCode: code }, this.clock().getTime());
      await this.deps.store.completeRun({ workspaceId, runId, status: 'failed', outputJson: null, toolsInvoked, stepCount: steps.length, errorCode: code });
    } catch { /* Preserve primary domain error */ }
  }

  private async assertNotKillSwitched(workspaceId: string): Promise<void> {
    if (this.deps.gateway?.isEmergencyDisabled(workspaceId)) throw new DurableAgentRuntimeError('KILL_SWITCH_ACTIVE', 409, 'Workspace AI emergency pause is active');
    if (this.deps.automation?.isKillSwitchActive && (await this.deps.automation.isKillSwitchActive(workspaceId))) throw new DurableAgentRuntimeError('KILL_SWITCH_ACTIVE', 409, 'Workspace automation kill-switch is active; AI execution paused');
  }

  async getAgentOpsMetrics(actor: AuthContext | null): Promise<{
    readonly workspaceId: string; readonly totalRuns: number; readonly completedRuns: number;
    readonly failedRuns: number; readonly cancelledRuns: number;
    readonly proposalsByStatus: Readonly<Record<AgentProposalStatus, number>>;
    readonly approvalRate: number | null; readonly executionRate: number | null; readonly killSwitchActive: boolean;
    readonly llmBudgetSummary?: ModelBudgetWorkspaceSummary | null;
  }> {
    const ctx = this.authorize(actor, OPERATOR_AND_SALES_ROLES);
    const [runs, proposals, llmBudgetSummary] = await Promise.all([
      this.deps.store.listRuns(ctx.workspaceId, { limit: 100 }),
      this.deps.store.listProposals(ctx.workspaceId, { limit: 100 }),
      this.deps.budgetLedger ? this.deps.budgetLedger.getWorkspaceSummary(ctx.workspaceId, this.clock().toISOString()).catch(() => null) : Promise.resolve(null),
    ]);
    const counts: Record<AgentProposalStatus, number> = { pending_review: 0, approved: 0, rejected: 0, executed: 0, cancelled: 0 };
    for (const p of proposals) counts[p.status] = (counts[p.status] ?? 0) + 1;
    const decided = counts.approved + counts.executed + counts.rejected;
    const approvedTotal = counts.approved + counts.executed;
    const approvalRate = decided > 0 ? Number((approvedTotal / decided).toFixed(4)) : null;
    const executionRate = approvedTotal > 0 ? Number((counts.executed / approvedTotal).toFixed(4)) : null;
    const killSwitchActive = Boolean(this.deps.gateway?.isEmergencyDisabled(ctx.workspaceId) || (this.deps.automation?.isKillSwitchActive && (await this.deps.automation.isKillSwitchActive(ctx.workspaceId))));
    return Object.freeze({
      workspaceId: ctx.workspaceId, totalRuns: runs.length, completedRuns: runs.filter((r) => r.status === 'completed').length,
      failedRuns: runs.filter((r) => r.status === 'failed').length, cancelledRuns: runs.filter((r) => r.status === 'cancelled').length,
      proposalsByStatus: Object.freeze(counts), approvalRate, executionRate, killSwitchActive,
      ...(llmBudgetSummary ? { llmBudgetSummary } : {}),
    });
  }

  listAgentCatalog(actor: AuthContext | null): readonly AgentCatalogEntry[] {
    this.authorize(actor, ALL_AUTH_ROLES);
    return Object.freeze(
      AGENT_CATALOG_SPECS.map(({ deterministicOnly, ...spec }) => Object.freeze({
        ...spec, generationMode: this.resolveCatalogGenerationMode(deterministicOnly),
        autoSendForbidden: true as const, commercialStateMutated: false as const,
      })),
    );
  }

  async runSalesDailyBrief(actor: AuthContext | null, body?: unknown): Promise<SalesDailyBriefRunResult> {
    const ctx = this.authorize(actor, OPERATOR_AND_SALES_ROLES);
    await this.assertNotKillSwitched(ctx.workspaceId);
    if (await this.deps.isAgentPaused?.(ctx.workspaceId, 'AG-06_SALES_FOLLOWUP_AGENT')) {
      throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'AGENT_PAUSED: AG-06_SALES_FOLLOWUP_AGENT is paused');
    }
    const parsed = parsePlainObject(body, new Set(['limit', 'triggerKind', 'idempotencyKey']));
    const limit = Math.min(MAX_PROPOSAL_EMIT, clampQueryLimit(parsed.limit, MAX_PROPOSAL_EMIT));
    const { triggerKind, idempotencyKey } = parseAgentRunMeta(parsed);
    const nowIso = this.clock().toISOString();
    const dateBucket = nowIso.slice(0, 10);
    const toolsInvoked = ['pilot.list_authorized_leads@1.0', 'assist.draft_followup_proposal@1.0', 'agent_runtime.upsert_proposal@1.0'];
    const run = await this.deps.store.createRun({
      workspaceId: ctx.workspaceId, agentId: 'AG-06_SALES_FOLLOWUP_AGENT', agentVersion: '1.0',
      triggerKind, generationMode: 'DETERMINISTIC_RULES',
      actorUserId: ctx.userId, actorRole: ctx.role, inputSummary: { limit, dateBucket, ...(idempotencyKey ? { idempotencyKey } : {}) }, budgetTokensMax: 0, timeoutMs: 15_000,
    });
    const steps: AgentStepRecord[] = [];

    try {
      const t1 = this.clock().getTime();
      const leadPage = await this.deps.pilotStore.leads({
        workspaceId: ctx.workspaceId, actorId: ctx.userId, actorRole: ctx.role,
        classification: this.syntheticWorkspace ? 'synthetic' : 'all', limit: 25,
      });
      const authorizedLeads: PilotLoopState[] = [];
      for (const item of leadPage.items) {
        const state = await this.loadLeadState(item.leadId);
        if (state && state.lead.workspaceId === ctx.workspaceId && canViewPilotLead(ctx, state, this.deps.leadAccessPolicy)) {
          authorizedLeads.push(state);
        }
      }
      await this.recordStep(ctx.workspaceId, run.id, steps, 'context_load', 'pilot.list_authorized_leads', 'completed', { leadsScanned: leadPage.items.length, authorizedLeadsCount: authorizedLeads.length }, t1);

      const t2 = this.clock().getTime();
      const candidates: Array<{ state: PilotLoopState; overdueCount: number; proposedCount: number; openInternalCount: number; reason: string }> = [];
      for (const state of authorizedLeads) {
        if (state.lead.status === 'Won' || state.lead.status === 'Lost') continue;
        const overdueCount = state.workItems.filter((w) => w.responsibleParty === 'internal' && (w.status === 'open' || w.status === 'accepted') && w.dueAt !== undefined && w.dueAt < nowIso).length;
        const proposedCount = state.workItems.filter((w) => w.status === 'proposed').length;
        const openInternalCount = state.workItems.filter((w) => w.responsibleParty === 'internal' && ACTIVE_WORK_STATUSES.has(w.status)).length;
        const reason = overdueCount > 0 ? `Lead "${state.lead.displayName}" có ${overdueCount} việc nội bộ quá hạn cần gọi lại ngay.`
          : proposedCount > 0 ? `Lead "${state.lead.displayName}" đang có ${proposedCount} bàn giao chờ tiếp nhận và theo dõi.`
          : openInternalCount === 0 ? `Lead "${state.lead.displayName}" (trạng thái ${state.lead.status}) chưa có việc theo dõi nội bộ đang mở.` : null;
        if (reason) candidates.push({ state, overdueCount, proposedCount, openInternalCount, reason });
        if (candidates.length >= limit) break;
      }
      await this.recordStep(ctx.workspaceId, run.id, steps, 'tool_call', 'assist.draft_followup_proposal', 'completed', { followUpCandidatesCount: candidates.length, candidateLeadIds: candidates.map((c) => c.state.lead.id) }, t2);

      const t3 = this.clock().getTime();
      const proposals: AgentActionProposalRecord[] = [];
      let createdCount = 0;
      for (const c of candidates) {
        const safeName = sanitizeText(c.state.lead.displayName, 120, 'Lead');
        const upserted = await this.deps.store.upsertProposal({
          workspaceId: ctx.workspaceId, runId: run.id, agentId: 'AG-06_SALES_FOLLOWUP_AGENT', templateId: 'AG-06',
          proposalKind: 'follow_up_work_item', targetEntityType: 'lead', targetEntityId: c.state.lead.id,
          title: sanitizeText(`Theo dõi Lead: ${safeName}`, 240, 'Theo dõi Lead cần chăm sóc'),
          rationale: sanitizeText(c.reason, 1000, 'Cần tạo việc theo dõi nội bộ cho Lead.'),
          payloadJson: { leadId: c.state.lead.id, displayName: safeName, leadStatus: c.state.lead.status, overdueCount: c.overdueCount, proposedCount: c.proposedCount, openInternalCount: c.openInternalCount, suggestedAction: `Gọi lại và cập nhật tiến độ tư vấn cho ${safeName}` },
          idempotencyKey: `ag06:followup:${dateBucket}:${c.state.lead.id}`, createdBy: ctx.userId,
        });
        proposals.push(withExecutionSupport(upserted.proposal));
        if (upserted.created) createdCount += 1;
      }
      await this.recordStep(ctx.workspaceId, run.id, steps, 'proposal_emit', 'agent_runtime.upsert_proposal', 'completed', { proposalsEmittedCount: proposals.length, createdCount, replayedCount: proposals.length - createdCount }, t3);
      await this.recordStep(ctx.workspaceId, run.id, steps, 'verify', 'guard.i03_i09_verify', 'completed', { autoSendForbidden: true, commercialStateMutated: false, allTargetsAuthorized: true }, this.clock().getTime());

      const summary = `Bản tin Sales hằng ngày (${dateBucket}): đã quét ${authorizedLeads.length} Lead trong phạm vi quyền, phát hiện ${candidates.length} Lead cần theo dõi và ghi nhận ${proposals.length} đề xuất chờ phê duyệt (I-03 draft-only).`;
      const completedRun = await this.deps.store.completeRun({
        workspaceId: ctx.workspaceId, runId: run.id, status: 'completed',
        outputJson: { summary, followUpCandidatesCount: candidates.length, proposalIds: proposals.map((p) => p.id), autoSendForbidden: true, commercialStateMutated: false },
        toolsInvoked, stepCount: steps.length,
      });
      return Object.freeze({ run: completedRun, steps: Object.freeze(steps), summary, proposals: Object.freeze(proposals), followUpCandidatesCount: candidates.length, generationMode: 'DETERMINISTIC_RULES', autoSendForbidden: true as const, commercialStateMutated: false as const });
    } catch (error) {
      await this.failRunSafely(ctx.workspaceId, run.id, steps, toolsInvoked, error);
      throw error;
    }
  }

  async runAgent(actor: AuthContext | null, agentId: string, body?: unknown): Promise<DurableAgentExecutionResult> {
    if (!VALID_AGENT_IDS.has(agentId as DurableAgentId)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, `Unsupported agentId "${agentId}"`);
    const typedAgentId = agentId as DurableAgentId;
    if (typedAgentId === 'AG-06_SALES_FOLLOWUP_AGENT') return this.runSalesDailyBrief(actor, body);

    const ctx = this.authorize(actor, typedAgentId === 'AG-03_MANAGER_OPS_COPILOT' || typedAgentId === 'AG-05_MARKETING_INTELLIGENCE' || typedAgentId === 'AG-08_REVENUE_ANALYST' || typedAgentId === 'AG-09_KNOWLEDGE_STEWARD' || typedAgentId === 'AG-10_EXECUTIVE_MASTER' ? MANAGER_ROLES : OPERATOR_AND_SALES_ROLES);
    if (typedAgentId === 'AG-05_MARKETING_INTELLIGENCE') throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Use POST /v1/ai-center/runs/marketing-intelligence for AG-05_MARKETING_INTELLIGENCE');
    if (typedAgentId === 'AG-10_EXECUTIVE_MASTER') throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Use POST /v1/ai-center/executive/root-cause-analysis for AG-10_EXECUTIVE_MASTER');
    await this.assertNotKillSwitched(ctx.workspaceId);
    if (await this.deps.isAgentPaused?.(ctx.workspaceId, typedAgentId)) {
      throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, `AGENT_PAUSED: ${typedAgentId} is paused`);
    }
    const parsed = parsePlainObject(body, typedAgentId === 'AG-04_CUSTOMER_INTELLIGENCE' ? new Set(['customerId', 'idempotencyKey', 'triggerKind']) : new Set(['idempotencyKey', 'triggerKind']));
    const { triggerKind, idempotencyKey } = parseAgentRunMeta(parsed);
    let inputSummary: Record<string, unknown> = idempotencyKey ? { idempotencyKey } : {};
    if (typedAgentId === 'AG-04_CUSTOMER_INTELLIGENCE') {
      if (typeof parsed.customerId !== 'string' || !UUID_RE.test(parsed.customerId)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'customerId must be a valid UUID');
      inputSummary = { ...inputSummary, customerId: parsed.customerId };
    }

    const run = await this.deps.store.createRun({
      workspaceId: ctx.workspaceId, agentId: typedAgentId, agentVersion: '1.0', triggerKind,
      generationMode: 'DETERMINISTIC_RULES', actorUserId: ctx.userId, actorRole: ctx.role, inputSummary, budgetTokensMax: 0, timeoutMs: 15_000,
    });
    const steps: AgentStepRecord[] = [];
    const dateBucket = this.clock().toISOString().slice(0, 10);

    try {
      await this.recordStep(ctx.workspaceId, run.id, steps, 'context_load', 'agent_runtime.authorize_scope', 'completed', { agentId: typedAgentId, actorRole: ctx.role }, this.clock().getTime());
      const proposals: AgentActionProposalRecord[] = [];
      let result: ManagerOpsBriefResult | CustomerIntelligenceResult | KnowledgeStewardBriefResult;
      const toolStart = this.clock().getTime();

      if (typedAgentId === 'AG-07_SERVICE_RETENTION' || typedAgentId === 'AG-08_REVENUE_ANALYST') {
        const ext = await runExtendedSpecialistAgent(typedAgentId, ctx, run.id, dateBucket, this.deps.agents, this.deps.store);
        await this.recordStep(ctx.workspaceId, run.id, steps, 'tool_call', ext.toolsInvoked[0] ?? typedAgentId, 'completed', { proposalsEmitted: ext.proposals.length }, toolStart);
        await this.recordStep(ctx.workspaceId, run.id, steps, 'verify', 'guard.i03_i09_verify', 'completed', { autoSendForbidden: true, commercialStateMutated: false }, this.clock().getTime());
        const completedRun = await this.deps.store.completeRun({
          workspaceId: ctx.workspaceId, runId: run.id, status: 'completed',
          outputJson: { summary: ext.summary, proposalIds: ext.proposals.map((p) => p.id), data: ext.data, autoSendForbidden: true, commercialStateMutated: false },
          toolsInvoked: [...ext.toolsInvoked], stepCount: steps.length,
        });
        return Object.freeze({ run: completedRun, steps: Object.freeze(steps), summary: ext.summary, proposals: ext.proposals, generationMode: 'DETERMINISTIC_RULES', autoSendForbidden: true as const, commercialStateMutated: false as const });
      }
      if (typedAgentId === 'AG-03_MANAGER_OPS_COPILOT') {
        result = await this.deps.agents.generateManagerOpsBrief(ctx);
        await this.recordStep(ctx.workspaceId, run.id, steps, 'tool_call', 'ops.read_manager_exceptions', 'completed', { openActionsCount: result.metrics.openGovernedActionsCount }, toolStart);
        for (const p of await emitAg03ManagerProposals(this.deps.store, ctx, run.id, dateBucket, result)) proposals.push(withExecutionSupport(p));
      } else if (typedAgentId === 'AG-04_CUSTOMER_INTELLIGENCE') {
        result = await this.deps.agents.generateCustomerIntelligence(ctx, inputSummary);
        await this.recordStep(ctx.workspaceId, run.id, steps, 'tool_call', 'crm.read_customer_360', 'completed', { customerId: result.customerId, acceptedQuotesCount: result.acceptedQuotesCount }, toolStart);
        if (result.acceptedQuotesCount > 0) {
          const tEmit = this.clock().getTime();
          const upserted = await this.deps.store.upsertProposal({
            workspaceId: ctx.workspaceId, runId: run.id, agentId: typedAgentId, templateId: 'AUT-T03',
            proposalKind: 'quote_follow_up', targetEntityType: 'customer', targetEntityId: result.customerId,
            title: sanitizeText(`Theo dõi chuyển đổi ${result.acceptedQuotesCount} báo giá đã chấp thuận (${result.customerDisplayName})`, 240, 'Theo dõi báo giá đã chấp thuận'),
            rationale: sanitizeText(`Khách hàng "${result.customerDisplayName}" có ${result.acceptedQuotesCount} báo giá ở trạng thái accepted sẵn sàng chuyển thành đơn hàng W1 thủ công.`, 1000, 'Cần theo dõi báo giá đã chấp thuận.'),
            payloadJson: { customerId: result.customerId, acceptedQuotesCount: result.acceptedQuotesCount },
            idempotencyKey: `ag04:quote-followup:${dateBucket}:${result.customerId}`, createdBy: ctx.userId,
          });
          proposals.push(withExecutionSupport(upserted.proposal));
          await this.recordStep(ctx.workspaceId, run.id, steps, 'proposal_emit', 'agent_runtime.upsert_proposal', 'completed', { proposalId: upserted.proposal.id, created: upserted.created }, tEmit);
        }
      } else {
        result = await this.deps.agents.generateKnowledgeStewardBrief(ctx);
        await this.recordStep(ctx.workspaceId, run.id, steps, 'tool_call', 'assist.draft_kb_steward_proposal', 'completed', { draftPendingApproval: result.counts.draftPendingApproval }, toolStart);
        if (result.draftsAwaitingReview.length > 0) {
          const tEmit = this.clock().getTime();
          for (const draft of result.draftsAwaitingReview.slice(0, MAX_PROPOSAL_EMIT)) {
            const upserted = await this.deps.store.upsertProposal({
              workspaceId: ctx.workspaceId, runId: run.id, agentId: typedAgentId, templateId: 'AUT-T03',
              proposalKind: 'kb_review_reminder', targetEntityType: 'knowledge_document', targetEntityId: draft.documentId,
              title: sanitizeText(`Phê duyệt tài liệu KB: ${draft.title}`, 240, 'Phê duyệt tài liệu KB'),
              rationale: sanitizeText(`Tài liệu "${draft.title}" (rev ${draft.revisionNumber}, nhóm ${draft.category}) đang ở trạng thái Bản nháp và cần Admin/Manager phê duyệt.`, 1000, 'Tài liệu Kho tri thức đang chờ phê duyệt.'),
              payloadJson: { documentId: draft.documentId, revisionNumber: draft.revisionNumber, category: draft.category, href: draft.href },
              idempotencyKey: `ag09:kb-review:${draft.documentId}:r${draft.revisionNumber}`, createdBy: ctx.userId,
            });
            proposals.push(withExecutionSupport(upserted.proposal));
          }
          await this.recordStep(ctx.workspaceId, run.id, steps, 'proposal_emit', 'agent_runtime.upsert_proposal', 'completed', { proposalsEmittedCount: proposals.length }, tEmit);
        }
      }

      await this.recordStep(ctx.workspaceId, run.id, steps, 'verify', 'guard.i03_i09_verify', 'completed', { autoSendForbidden: true, commercialStateMutated: false }, this.clock().getTime());
      const completedRun = await this.deps.store.completeRun({
        workspaceId: ctx.workspaceId, runId: run.id, status: 'completed',
        outputJson: { summary: result.summary, proposalIds: proposals.map((p) => p.id), autoSendForbidden: true, commercialStateMutated: false },
        toolsInvoked: [...result.toolsInvoked], stepCount: steps.length,
      });
      return Object.freeze({ run: completedRun, steps: Object.freeze(steps), summary: result.summary, proposals: Object.freeze(proposals), result, generationMode: result.generationMode, autoSendForbidden: true as const, commercialStateMutated: false as const });
    } catch (error) {
      await this.failRunSafely(ctx.workspaceId, run.id, steps, [], error);
      throw error;
    }
  }

  /** Transitions an active agent run (queued/running) to cancelled with an append-only audit step. */
  async cancelRun(actor: AuthContext | null, runId: string): Promise<CancelledAgentRunResult> {
    const ctx = this.authorize(actor, OPERATOR_AND_SALES_ROLES);
    const existing = await this.deps.store.getRun(ctx.workspaceId, runId);
    if (!existing) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Agent run not found');
    if (ctx.role === 'sales' && existing.run.actorUserId !== ctx.userId) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Sales may only cancel their own agent runs');
    if (existing.run.status !== 'queued' && existing.run.status !== 'running') throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Only active runs can be cancelled');
    const cancelledAt = this.clock().toISOString();
    const auditStep = await this.deps.store.appendStep({
      workspaceId: ctx.workspaceId, runId: existing.run.id, stepIndex: existing.steps.length + 1,
      stepKind: 'fallback', toolId: 'agent_runtime.cancel_run', status: 'skipped',
      provenanceJson: { eventType: 'agent_run_cancelled', cancelledBy: ctx.userId, actorRole: ctx.role, previousStatus: existing.run.status, cancelledAt },
      durationMs: 0,
    });
    const cancelledRun = await this.deps.store.completeRun({
      workspaceId: ctx.workspaceId, runId: existing.run.id, status: 'cancelled',
      outputJson: { cancelledBy: ctx.userId, cancelledAt, previousStatus: existing.run.status },
      toolsInvoked: existing.run.toolsInvoked, stepCount: existing.steps.length + 1, errorCode: 'RUN_CANCELLED',
    });
    return Object.freeze({ run: cancelledRun, steps: Object.freeze([...existing.steps, auditStep]), cancelled: true as const, auditEvent: 'agent_run_cancelled' });
  }

  async listRuns(actor: AuthContext | null, query?: { readonly agentId?: string; readonly limit?: unknown }): Promise<readonly AgentRunRecord[]> {
    const ctx = this.authorize(actor, OPERATOR_AND_SALES_ROLES);
    const limit = clampQueryLimit(query?.limit, 25);
    let agentId: DurableAgentId | undefined;
    if (query?.agentId) {
      if (!VALID_AGENT_IDS.has(query.agentId as DurableAgentId)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid agentId filter');
      agentId = query.agentId as DurableAgentId;
    }
    const rows = await this.deps.store.listRuns(ctx.workspaceId, { agentId, limit: ctx.role === 'sales' ? 100 : limit });
    return ctx.role === 'sales' ? Object.freeze(rows.filter((r) => r.actorUserId === ctx.userId).slice(0, limit)) : rows;
  }

  async getRun(actor: AuthContext | null, runId: string) {
    const ctx = this.authorize(actor, OPERATOR_AND_SALES_ROLES);
    const record = await this.deps.store.getRun(ctx.workspaceId, runId);
    if (!record) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Agent run not found');
    if (ctx.role === 'sales' && record.run.actorUserId !== ctx.userId) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Sales may only inspect their own agent runs');
    return record;
  }

  async listProposals(actor: AuthContext | null, query?: { readonly status?: string; readonly limit?: unknown }): Promise<readonly AgentActionProposalRecord[]> {
    const ctx = this.authorize(actor, OPERATOR_AND_SALES_ROLES);
    const limit = clampQueryLimit(query?.limit, 50);
    let status: AgentProposalStatus | undefined;
    if (query?.status) {
      if (!VALID_PROPOSAL_STATUSES.has(query.status as AgentProposalStatus)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid status filter');
      status = query.status as AgentProposalStatus;
    }
    const rows = (await this.deps.store.listProposals(ctx.workspaceId, { status, limit: ctx.role === 'sales' ? 100 : limit })).map(withExecutionSupport);
    if (ctx.role !== 'sales') return Object.freeze(rows);
    const visible: AgentActionProposalRecord[] = [];
    for (const p of rows) {
      if (p.targetEntityType === 'lead') {
        const state = await this.loadLeadState(p.targetEntityId);
        if (state && state.lead.workspaceId === ctx.workspaceId && canViewPilotLead(ctx, state, this.deps.leadAccessPolicy)) visible.push(p);
      } else if (p.createdBy === ctx.userId) visible.push(p);
      if (visible.length >= limit) break;
    }
    return Object.freeze(visible);
  }

  async reviewProposal(actor: AuthContext | null, proposalId: string, body: unknown) {
    const ctx = this.authorize(actor, MANAGER_ROLES);
    const parsed = parsePlainObject(body, new Set(['decision', 'expectedVersion', 'reviewNote']));
    const decision = parsed.decision;
    if (typeof decision !== 'string' || !VALID_REVIEW_DECISIONS.has(decision as 'approved' | 'rejected' | 'cancelled')) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'decision must be approved, rejected, or cancelled');
    }
    const expectedVersion = requireExpectedVersion(parsed.expectedVersion);
    let reviewNote: string | null = null;
    if (parsed.reviewNote !== undefined && parsed.reviewNote !== null) {
      if (typeof parsed.reviewNote !== 'string') throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'reviewNote must be a string');
      const cleaned = parsed.reviewNote.replace(CONTROL_CHAR_RE, ' ').trim();
      if (cleaned.length > 500) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'reviewNote exceeds 500 characters');
      reviewNote = cleaned.length > 0 ? cleaned : null;
    }
    const proposal = withExecutionSupport(await this.deps.store.reviewProposal({
      workspaceId: ctx.workspaceId, proposalId, expectedVersion,
      nextStatus: decision as 'approved' | 'rejected' | 'cancelled', actorUserId: ctx.userId, reviewNote,
    }));
    if (decision === 'approved' && this.deps.sealApprovedPayloadHash) {
      await this.deps.sealApprovedPayloadHash(ctx.workspaceId, proposal.id);
    }
    return Object.freeze({ proposal, autoSendForbidden: true as const, commercialStateMutated: false as const });
  }

  async executeProposalAsWorkItem(actor: AuthContext | null, proposalId: string, body: unknown): Promise<ExecutedProposalWorkItemResult> {
    const ctx = this.authorize(actor, OPERATOR_AND_SALES_ROLES);
    await this.assertNotKillSwitched(ctx.workspaceId);
    const parsed = parsePlainObject(body, new Set(['expectedVersion', 'dueAt']));
    const expectedVersion = requireExpectedVersion(parsed.expectedVersion);
    let dueAt: string | undefined;
    if (parsed.dueAt !== undefined && parsed.dueAt !== null) {
      if (typeof parsed.dueAt !== 'string' || !ISO_TS_RE.test(parsed.dueAt) || Number.isNaN(Date.parse(parsed.dueAt))) {
        throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'dueAt must be a valid ISO timestamp');
      }
      dueAt = parsed.dueAt;
    }

    const proposal = await this.deps.store.getProposal(ctx.workspaceId, proposalId);
    if (!proposal) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Agent proposal not found');
    if (proposal.status !== 'approved') throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Only approved proposals can be executed as WorkItems');
    if (proposal.version !== expectedVersion) throw new DurableAgentRuntimeError('VERSION_CONFLICT', 409, 'Proposal version conflict');
    if (proposal.proposalKind !== 'follow_up_work_item' || proposal.targetEntityType !== 'lead') {
      throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Proposal kind/target cannot create a Lead WorkItem');
    }

    const workItemId = deriveProposalWorkItemId(proposal.id);
    const actionText = typeof proposal.payloadJson.suggestedAction === 'string' && proposal.payloadJson.suggestedAction.trim().length >= 3
      ? sanitizeText(proposal.payloadJson.suggestedAction, 240, proposal.title) : proposal.title;

    let createdWorkItem: WorkItem | undefined;
    for (let attempt = 0; attempt < MAX_STALE_RETRIES; attempt += 1) {
      const leadState = await this.loadLeadState(proposal.targetEntityId);
      requirePilotLeadAccess(ctx, leadState, this.deps.leadAccessPolicy);
      const state = leadState!;
      const existing = state.workItems.find((w) => w.id === workItemId);
      if (existing) { createdWorkItem = existing; break; }
      const workItem: WorkItem = Object.freeze({
        id: workItemId, leadId: state.lead.id, workspaceId: ctx.workspaceId, action: actionText,
        responsibleParty: 'internal', origin: 'explicit-request', status: 'open', completionEvidence: 'absent',
        occurredAt: UNKNOWN_SENTINEL, ...(dueAt !== undefined && { dueAt }),
        recordedAt: this.clock().toISOString(), actor: state.ownerUserId ?? ctx.userId,
        reason: `Executed approved proposal ${proposal.id} (${proposal.templateId}) by ${ctx.userId}`,
      });
      try {
        await this.deps.pilotStore.save({ ...state, workItems: [...state.workItems, workItem] }, [{
          entityType: 'commercial-event', entityId: workItem.id, workspaceId: ctx.workspaceId, actor: ctx.userId,
          newValue: JSON.stringify({ workItemId: workItem.id, leadId: state.lead.id, proposalId: proposal.id, templateId: proposal.templateId, action: workItem.action, status: workItem.status }),
          reason: `Created PilotWorkItem from approved AI proposal ${proposal.id}`, eventType: 'work_created_from_agent_proposal',
        }]);
        createdWorkItem = workItem; break;
      } catch (error) {
        if (error instanceof PilotStaleVersionError && attempt < MAX_STALE_RETRIES - 1) continue;
        throw error;
      }
    }

    const executedProposal = withExecutionSupport(await this.deps.store.markProposalExecuted({
      workspaceId: ctx.workspaceId, proposalId: proposal.id, expectedVersion, actorUserId: ctx.userId, workItemId: createdWorkItem!.id,
    }));
    return Object.freeze({ proposal: executedProposal, workItem: createdWorkItem!, autoSendForbidden: true as const, leadStatusMutated: false as const });
  }
}
