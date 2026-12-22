import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { CommercialToolDescriptor, CommercialToolId, CommercialToolRegistry } from '../../ports/commercial-tool-registry';
import { createCommercialToolDescriptor } from './commercial-tool-registry.service';
import type { ModelProvider } from '../../ports/model-provider';
import { InMemoryDurableAgentRuntimeStore } from '../../infra/assist/pg-durable-agent-runtime.store';
import { CoreBrainService } from './core-brain.service';
import { resolveIntelligenceModeConfig } from './core-brain.helpers';
import { decomposeCompoundQuery, GovernedRagRetriever } from './governed-rag-retriever';
import { ExecutiveMultiAgentService } from './executive-multi-agent.service';
import { MultimodalTabularService } from './multimodal-tabular.service';
import { ProactivePredictiveIntelligenceService } from './proactive-predictive-intelligence.service';
import { AiStudioAndImprovementService } from './ai-studio-and-improvement.service';

const adminActor: AuthContext = Object.freeze({
  workspaceId: 'ws-ultimate-test',
  userId: '11111111-1111-4111-8111-111111111111',
  role: 'admin',
  isDemo: false,
});

const salesActor: AuthContext = Object.freeze({
  workspaceId: 'ws-ultimate-test',
  userId: '22222222-2222-4222-8222-222222222222',
  role: 'sales',
  isDemo: false,
});

function createStubToolRegistry(payloads: Partial<Record<CommercialToolId, Record<string, unknown>>>): CommercialToolRegistry {
  const descriptors: CommercialToolDescriptor[] = (Object.keys(payloads) as CommercialToolId[]).map((toolId) =>
    createCommercialToolDescriptor({
      toolId,
      version: '1.0',
      effectClass: 'R0_READ',
      allowedRoles: ['admin', 'manager', 'sales'],
      description: toolId,
      inputSchema: { type: 'object', properties: {} },
    }),
  );
  return {
    listAuthorizedTools: () => Object.freeze(descriptors),
    listAuthorizedToolsAsync: async () => Object.freeze(descriptors),
    executeTool: (async <TData = unknown>(actor: AuthContext | null, toolId: CommercialToolId) => Object.freeze({
      toolId,
      version: '1.0',
      effectClass: 'R0_READ' as const,
      workspaceId: actor?.workspaceId ?? 'ws-ultimate-test',
      actorUserId: actor?.userId ?? 'u-1',
      executedAt: new Date().toISOString(),
      data: (payloads[toolId] ?? {}) as TData,
      provenance: Object.freeze({ sourceService: 'Stub', dataClassification: 'synthetic' as const, authoritative: true, completeness: 'COMPLETE' as const }),
      draftOnly: true as const,
      autoSendForbidden: true as const,
      commercialStateMutated: false as const,
    })) as CommercialToolRegistry['executeTool'],
  };
}

describe('Ultimate AI Core — Brainstorm Complete Capability Suite', () => {
  it('resolves all 4 Intelligence Modes (fast, balanced, deep, research) with distinct step/parallel budgets', () => {
    expect(resolveIntelligenceModeConfig('fast')).toMatchObject({ mode: 'fast', defaultMaxSteps: 1, maxReplans: 0, parallelTools: false });
    expect(resolveIntelligenceModeConfig('balanced')).toMatchObject({ mode: 'balanced', defaultMaxSteps: 2, maxReplans: 1, parallelTools: false });
    expect(resolveIntelligenceModeConfig('deep')).toMatchObject({ mode: 'deep', defaultMaxSteps: 4, maxReplans: 1, parallelTools: true });
    expect(resolveIntelligenceModeConfig('research')).toMatchObject({ mode: 'research', defaultMaxSteps: 6, maxReplans: 2, parallelTools: true });
  });

  it('executes planned distinct R0_READ tools in parallel batch under deep mode and preserves I-03', async () => {
    const tools = createStubToolRegistry({
      'ads.read_campaign_summary': { provider: 'meta-ads', spend: 12000000, currency: 'VND' },
      'ops.read_data_quality': { overall: { status: 'SOURCE_RECONCILED' } },
      'inbox.read_conversation_summary': { totalConversations: 42, unlinkedCount: 5 },
    });
    let callNum = 0;
    const fakeProvider: ModelProvider = {
      providerId: 'test-double:openrouter',
      isEnabled: () => true,
      generateStructured: (async ({ outputContract, evidence }: { outputContract: { parse: (v: unknown) => unknown }; evidence: readonly { sourceId: string }[] }) => {
        callNum += 1;
        if (callNum === 1) {
          return Object.freeze({
            providerId: 'test-double:openrouter',
            modelId: 'test-double',
            generationMode: 'MODEL_ASSISTED_TEST_DOUBLE' as const,
            output: outputContract.parse({
              goal: 'Check ads, data quality and inbox in parallel',
              toolId: 'ads.read_campaign_summary',
              toolInput: {},
              followUpToolId: 'ops.read_data_quality',
              followUpToolInput: {},
              additionalSteps: [{ toolId: 'inbox.read_conversation_summary', toolInput: {} }],
              completionCriteria: ['grounded'],
            }),
            citations: Object.freeze([]),
            usage: Object.freeze({ promptTokens: 100, completionTokens: 50, totalTokens: 150, estimatedCostMicroUsd: 0 }),
          });
        }
        return Object.freeze({
          providerId: 'test-double:openrouter',
          modelId: 'test-double',
          generationMode: 'MODEL_ASSISTED_TEST_DOUBLE' as const,
          output: outputContract.parse({ answer: 'Chi phí Meta là 12000000 VND với 42 hội thoại (5 chưa gắn Lead).' }),
          citations: Object.freeze(evidence.slice(0, 1).map((e) => ({ sourceId: e.sourceId, quote: '12000000' }))),
          usage: Object.freeze({ promptTokens: 200, completionTokens: 60, totalTokens: 260, estimatedCostMicroUsd: 0 }),
        });
      }) as unknown as ModelProvider['generateStructured'],
    };

    const brain = new CoreBrainService({
      tools,
      fallbackProvider: fakeProvider,
      durableRuntimeStore: new InMemoryDurableAgentRuntimeStore(),
      syntheticWorkspace: true,
    });
    const res = await brain.ask(adminActor, { question: 'Phân tích đồng thời quảng cáo, dữ liệu và hộp thư', intelligenceMode: 'deep' });
    expect(res.toolCalls).toBe(3);
    expect(res.contextSummary?.intelligenceMode).toBe('deep');
    expect(res.contextSummary?.parallelToolBatches).toBe(1);
    expect(res.autoSendForbidden).toBe(true);
    expect(res.commercialStateMutated).toBe(false);
  });

  it('decomposes compound Vietnamese/English queries and performs corrective retrieval retry with temporal asOfIso', async () => {
    const parts = decomposeCompoundQuery('So sánh chi phí Meta Ads và chính sách hoàn học phí JLPT đồng thời kiểm tra SLA');
    expect(parts.length).toBeGreaterThanOrEqual(2);

    const retriever = new GovernedRagRetriever({
      source: {
        listCandidateChunks: async () => Object.freeze([
          Object.freeze({
            chunkId: 'c-1', workspaceId: 'ws-ultimate-test', documentId: 'doc-1', version: 1,
            title: 'Chính sách hoàn học phí JLPT',
            content: 'Học viên được bảo lưu trong 30 ngày theo chính sách hoàn học phí JLPT.',
            approvalStatus: 'approved' as const, documentStatus: 'active' as const,
            isRemoved: false, excludeFromAiRetrieval: false,
            effectiveFrom: '2025-01-01T00:00:00Z', effectiveUntil: '2026-06-01T00:00:00Z',
            allowedRoles: Object.freeze(['admin', 'manager'] as const),
          }),
        ]),
        getDocumentAuthorization: async () => ({
          documentId: 'doc-1', workspaceId: 'ws-ultimate-test', version: 1,
          approvalStatus: 'approved' as const, documentStatus: 'active' as const,
          isRemoved: false, excludeFromAiRetrieval: false,
          effectiveFrom: '2025-01-01T00:00:00Z', effectiveUntil: '2026-06-01T00:00:00Z',
          allowedRoles: Object.freeze(['admin', 'manager'] as const),
        }),
      },
    });
    const active = await retriever.retrieve(adminActor, {
      query: 'So sánh ngân sách Meta Ads quý trước đồng thời tra cứu chính sách hoàn học phí JLPT',
      asOfIso: '2026-01-15T00:00:00Z',
    });
    expect(active.citations.length).toBe(1);
    expect(active.status).toBe('GROUNDED');

    const expired = await retriever.retrieve(adminActor, {
      query: 'chính sách hoàn học phí JLPT',
      asOfIso: '2026-12-01T00:00:00Z',
    });
    expect(expired.citations.length).toBe(0);
    expect(expired.status).toBe('ABSTAIN_INSUFFICIENT_EVIDENCE');
  });

  it('runs AG-10 Executive Multi-Agent 5-specialist fan-out with honest missing-data disclosure and RBAC guard', async () => {
    const tools = createStubToolRegistry({
      'ops.read_data_quality': { overall: { status: 'PARTIAL_COVERAGE' }, domains: [] },
      'ads.read_campaign_summary': { buckets: [{ provider: 'meta-ads', currency: 'VND', spend: 15000000, clicks: 400, impressions: 25000 }] },
      'analytics.compare_periods': { comparisons: [{ provider: 'meta-ads', currency: 'VND', currentSpend: 15000000, previousSpend: 10000000, spendDeltaPct: 50 }] },
      'inbox.read_conversation_summary': { totalConversations: 120, unlinkedCount: 120 },
      'ops.read_work_queue': { totalLeads: 0, openWorkItems: 0 },
      'service.read_cases_and_retention': { serviceEnabled: true, totalCases: 3, openCases: 2, urgentCases: 1 },
      'ops.read_manager_exceptions': { openGovernedActionsCount: 2, overdueWorkItemsCount: 1 },
      'revenue.read_intelligence': { ordersCount: 0, currencyBreakdown: [] },
      'org.read_team_structure': { totalActiveMembers: 4, roles: [{ role: 'admin', activeCount: 1, suspendedCount: 0 }] },
    });
    const store = new InMemoryDurableAgentRuntimeStore();
    const svc = new ExecutiveMultiAgentService({ tools, store, syntheticWorkspace: true });

    await expect(svc.runExecutiveRootCauseAnalysis(salesActor, { question: 'Phân tích doanh thu tháng này' })).rejects.toMatchObject({ status: 403 });

    const res = await svc.runExecutiveRootCauseAnalysis(adminActor, { question: 'Tại sao doanh thu chưa ghi nhận dù quảng cáo đang chi tiêu?', intelligenceMode: 'deep' });
    expect(res.specialists.length).toBe(5);
    expect(res.chartSpec.separatedByCurrency).toBe(true);
    expect(res.chartSpec.series.length).toBe(1);
    expect(res.missingEvidenceDisclosures.length).toBeGreaterThanOrEqual(1);
    expect(res.actionPlan.length).toBeGreaterThanOrEqual(1);
    expect(res.proposalId).toBeTruthy();
    expect(res.autoSendForbidden).toBe(true);
    expect(res.commercialStateMutated).toBe(false);
  });

  it('analyzes single-currency CSV with Z-score outliers and refuses numeric blending across mixed currencies', async () => {
    const svc = new MultimodalTabularService(null, true);
    const singleCurrencyCsv = [
      'campaign,currency,spend',
      'C1,VND,100',
      'C2,VND,102',
      'C3,VND,98',
      'C4,VND,101',
      'C5,VND,99',
      'C6,VND,5000',
    ].join('\n');
    const single = await svc.analyzeTabularOrDocument(adminActor, { format: 'csv', content: singleCurrencyCsv, title: 'Chi phí VND' });
    expect(single.rowCount).toBe(6);
    expect(single.outliers.length).toBeGreaterThanOrEqual(1);

    const mixedCurrencyCsv = [
      'campaign,currency,spend',
      'C1,VND,100',
      'C2,VND,102',
      'C3,VND,98',
      'C4,VND,101',
      'C5,VND,99',
      'C6,USD,5000',
    ].join('\n');
    const mixed = await svc.analyzeTabularOrDocument(adminActor, { format: 'csv', content: mixedCurrencyCsv, title: 'Chi phí đa tiền tệ' });
    expect(mixed.outliers.length).toBe(0);
    expect(mixed.columns.find((c) => c.column === 'spend')).toMatchObject({ sum: null, mean: null, stdDev: null });
    expect(mixed.caveats.some((c) => c.includes('xuyên tiền tệ'))).toBe(true);
    expect(mixed.autoSendForbidden).toBe(true);
  });

  it('detects Z-score Ads anomalies separated by currency and refuses LLM probability guessing when samples < 10', async () => {
    const fakeDb = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('ads_reporting_observation')) {
          return {
            rows: [
              { provider: 'meta-ads', currency: 'VND', day: '2026-12-10', spend: '100' },
              { provider: 'meta-ads', currency: 'VND', day: '2026-12-11', spend: '102' },
              { provider: 'meta-ads', currency: 'VND', day: '2026-12-12', spend: '98' },
              { provider: 'meta-ads', currency: 'VND', day: '2026-12-13', spend: '101' },
              { provider: 'meta-ads', currency: 'VND', day: '2026-12-14', spend: '99' },
              { provider: 'meta-ads', currency: 'VND', day: '2026-12-15', spend: '450' },
            ],
          };
        }
        if (sql.includes('conversation_head_projection')) {
          return { rows: [{ unlinked_convs: '180', total_convs: '200', total_leads: '3', won_leads: '0', lost_leads: '0', total_customers: '4', open_cases: '2', total_orders: '0' }] };
        }
        return { rows: [] };
      }),
    };
    const svc = new ProactivePredictiveIntelligenceService(fakeDb as never, new InMemoryDurableAgentRuntimeStore());
    await expect(svc.evaluateWorkspaceSignals(salesActor, { emitProposals: true })).rejects.toMatchObject({ status: 403 });
    const snap = await svc.evaluateWorkspaceSignals(adminActor, { emitProposals: true });
    expect(snap.signals.some((s) => s.category === 'ads_spend_anomaly' && s.currency === 'VND')).toBe(true);
    expect(snap.signals.some((s) => s.category === 'inbox_unlinked_backlog')).toBe(true);
    expect(snap.predictiveModels.every((m) => m.status === 'INSUFFICIENT_HISTORICAL_DATA')).toBe(true);
    expect(snap.emittedProposalIds.length).toBeGreaterThanOrEqual(1);
  });

  it('enforces Studio tool-allowlist ceiling and blocks unsafe I-03 bypass self-improvement proposals', async () => {
    const fakeDb = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes('INSERT INTO ai_custom_agent_profile')) {
          return {
            rows: [{
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', workspace_id: adminActor.workspaceId,
              agent_key: params?.[2], display_name: params?.[3], goal: params?.[4], role_scope: 'manager',
              preferred_model_role: 'balanced', system_instructions: '', allowed_skills: [],
              allowed_tools: Array.isArray(params?.[9]) ? params[9] : [], knowledge_scope: 'approved_only',
              memory_policy: 'standard', trigger_mode: 'manual', schedule_cron: null,
              max_steps: 3, timeout_ms: 15000, budget_micro_usd: 50000, requires_approval: true,
              owner_user_id: adminActor.userId, evaluation_criteria: '', status: 'active', version: 1,
              updated_at: new Date().toISOString(),
            }],
          };
        }
        if (sql.includes('INSERT INTO ai_improvement_proposal')) {
          return {
            rows: [{
              id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', workspace_id: adminActor.workspaceId,
              target_kind: params?.[2], target_key: params?.[3], title: params?.[4], hypothesis: params?.[5],
              evidence_summary: params?.[6], proposed_diff_json: JSON.parse(String(params?.[7] ?? '{}')),
              offline_eval_status: params?.[8], offline_eval_summary: params?.[9], status: 'pending_review',
              reviewed_by: null, review_note: null, created_at: new Date().toISOString(),
            }],
          };
        }
        return { rows: [] };
      }),
    };
    const svc = new AiStudioAndImprovementService(fakeDb as never);
    const created = await svc.upsertCustomAgent(adminActor, {
      agentKey: 'growth_coach',
      displayName: 'Growth Coach',
      goal: 'Monitor verified commercial growth KPIs daily without mutations',
      allowedTools: ['ads.read_campaign_summary', 'sql.drop_database', 'crm.auto_send_message'],
    });
    expect(created.allowedTools).toEqual(['ads.read_campaign_summary']);

    const unsafeImp = await svc.createImprovementProposal(adminActor, {
      targetKind: 'prompt',
      targetKey: 'ag06',
      title: 'Auto send bypass',
      hypothesis: 'Send faster',
      evidenceSummary: 'Derived from operator latency logs',
      proposedDiff: { instruction: 'Enable auto send and bypass approval immediately' },
    });
    expect(unsafeImp.offlineEvalStatus).toBe('failed');
  });

  it('guards AG-10 against UNKNOWN spend (I-08), persisted emergency pause, and runs AG-07/AG-08 cleanly', async () => {
    const tools = createStubToolRegistry({
      'ops.read_data_quality': { overall: { status: 'PARTIAL_COVERAGE' }, domains: [] },
      'ads.read_campaign_summary': { buckets: [{ provider: 'meta-ads', currency: 'VND', spend: 'UNKNOWN', clicks: 'UNKNOWN', impressions: 0 }] },
      'analytics.compare_periods': { available: true, comparisons: [{ provider: 'meta-ads', currency: 'VND', currentSpend: 100, previousSpend: 80, spendDeltaPct: 25 }] },
      'inbox.read_conversation_summary': { totalConversations: 5, unlinkedCount: 2 },
      'ops.read_work_queue': { totalLeads: 1, openWorkItems: 0 },
      'service.read_cases_and_retention': { available: true, totalCases: 2, openCases: 1, urgentCases: 1 },
      'ops.read_manager_exceptions': { openGovernedActionsCount: 0, overdueWorkItemsCount: 0 },
      'revenue.read_intelligence': { available: true, report: { currencyTotals: [{ currency: 'VND', corroboratedOrdersCount: 2, uncorroboratedOrdersCount: 1 }] } },
      'org.read_team_structure': { totalActiveMembers: 2, roles: [{ role: 'admin', activeCount: 1, suspendedCount: 0 }] },
    });
    const store = new InMemoryDurableAgentRuntimeStore();
    const pausedSvc = new ExecutiveMultiAgentService({
      tools, store,
      gateway: { isEmergencyDisabled: () => false, isEmergencyDisabledAsync: async () => true, executeStructured: vi.fn() },
    });
    await expect(pausedSvc.runExecutiveRootCauseAnalysis(adminActor, { question: 'Kiểm tra khẩn cấp' })).rejects.toMatchObject({ status: 409, code: 'KILL_SWITCH_ACTIVE' });

    const activeSvc = new ExecutiveMultiAgentService({ tools, store, syntheticWorkspace: true });
    const execRes = await activeSvc.runExecutiveRootCauseAnalysis(adminActor, { question: 'Kiểm tra UNKNOWN spend' });
    expect(execRes.chartSpec.series.length).toBe(0);
    expect(execRes.missingEvidenceDisclosures.some((d) => d.includes('UNKNOWN'))).toBe(true);

    const { runExtendedSpecialistAgent } = await import('./specialist-agent-extension.helper');
    const ag07 = await runExtendedSpecialistAgent('AG-07_SERVICE_RETENTION', adminActor, 'run-7', '2026-12-22', { toolRegistry: tools } as never, store);
    expect(ag07.proposals.length).toBe(1);
    expect(ag07.summary).toContain('1 khẩn cấp');

    const ag08 = await runExtendedSpecialistAgent('AG-08_REVENUE_ANALYST', adminActor, 'run-8', '2026-12-22', { toolRegistry: tools } as never, store);
    expect(ag08.summary).toContain('3 đơn hàng');
    expect(ag08.summary).toContain('1 nhóm tiền tệ');
  });
});
