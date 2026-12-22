import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { maxResponseBytesForMethod } from '../../adapters/mcp-sdk/remote-mcp-http-client';
import { AiCenterController } from '../../api/ai-center.controller';
import { WorkflowAutomationController } from '../../api/workflow-automation.controller';
import { buildFindingDedupKey } from '../../domain/automation/workflow-automation';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../domain/content-digest/content-digester';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryDurableAgentRuntimeStore } from '../../infra/assist/pg-durable-agent-runtime.store';
import { InMemoryWorkflowAutomationStore } from '../../infra/automation/in-memory-workflow-automation.store';
import { InMemoryKnowledgeStore } from '../../infra/knowledge/in-memory-knowledge.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../../infra/rbac/rbac.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../../ports/auth';
import { McpRuntimeError } from '../../ports/mcp-runtime';
import { DISABLED_MODEL_PROVIDER, ModelProviderError, type ModelProvider } from '../../ports/model-provider';
import { WorkflowAutomationService } from '../automation/workflow-automation.service';
import { readMetaMcpCampaignDay } from '../integration/meta-ads-mcp-report';
import { TIKTOK_OFFICIAL_REPORT_TOOL, syncTikTokMcpCampaignReport } from '../integration/tiktok-ads-mcp-report';
import { defaultStreamableHttpMcpCall } from '../integration/universal-remote-mcp-oauth';
import { UniversalRemoteMcpService } from '../integration/universal-remote-mcp.service';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { AiModelGatewayService } from './ai-model-gateway.service';
import { AiSalesCopilotService } from './ai-sales-copilot.service';
import { CommercialIntelligenceAgentsService } from './commercial-intelligence-agents.service';
import { CommercialSemanticLayerService } from './commercial-semantic-layer.service';
import { COMMERCIAL_SKILL_REGISTRY } from './commercial-skill-registry';
import { CommercialSkillRunnerService } from './commercial-skill-runner.service';
import { DurableAgentRuntimeService } from './durable-agent-runtime.service';
import { UniversalCopilotService } from './universal-copilot.service';

const ADMIN: AuthContext = { workspaceId: 'ws-cd', userId: 'u-admin', role: 'admin', isDemo: false };
const MANAGER: AuthContext = { workspaceId: 'ws-cd', userId: 'u-mgr', role: 'manager', isDemo: false };
const SALES_A: AuthContext = { workspaceId: 'ws-cd', userId: 'u-sales-a', role: 'sales', isDemo: false };
const SALES_B: AuthContext = { workspaceId: 'ws-cd', userId: 'u-sales-b', role: 'sales', isDemo: false };
const VIEWER: AuthContext = { workspaceId: 'ws-cd', userId: 'u-viewer', role: 'viewer', isDemo: false };
const FOREIGN_ADMIN: AuthContext = { workspaceId: 'ws-other', userId: 'u-foreign', role: 'admin', isDemo: false };
const CUSTOMER_ID = '00000000-0000-4000-8000-000000000101';
const NOW = () => new Date('2026-12-16T03:00:00.000Z');

async function buildPlatformFixture() {
  const pilotStore = new InMemoryPilotStore(new AuditStore());
  const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
  const rbac = new RbacService();
  const runtimeStore = new InMemoryDurableAgentRuntimeStore(NOW);
  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate(ADMIN.workspaceId, 'k1', Buffer.alloc(32, 9));
  const knowledge = new KnowledgeService(
    new InMemoryKnowledgeStore(NOW), createHmacContentDigester(keyring),
    { enabled: true, syntheticOnly: false, allowRealDocuments: true }, NOW,
  );
  await knowledge.ingestDocument(ADMIN, {
    externalKey: 'cd-ielts', title: 'Bảng học phí IELTS Intensive 2026',
    content: 'Khóa IELTS Intensive có học phí 8.500.000 VND cho 36 buổi tối Thứ 2-4-6, kèm kiểm tra đầu vào miễn phí.',
    category: 'general', approvalStatus: 'approved', isSynthetic: false,
    provenance: { sourceKind: 'policy_doc', sourceSystem: 'wave-cd', sourceRef: 'ielts', capturedAt: NOW().toISOString() },
  });
  await knowledge.ingestDocument(ADMIN, {
    externalKey: 'cd-draft', title: 'Chính sách ưu đãi nháp Q1', content: 'Tài liệu nháp chờ duyệt.',
    category: 'general', approvalStatus: 'draft', isSynthetic: false,
    provenance: { sourceKind: 'policy_doc', sourceSystem: 'wave-cd', sourceRef: 'draft', capturedAt: NOW().toISOString() },
  });

  const leadA = await pilotLoop.ingestScenario({
    workspaceId: ADMIN.workspaceId, ownerUserId: SALES_A.userId, displayName: 'Nguyễn Gia Huy',
    utterance: 'Mình muốn hỏi học phí khóa IELTS Intensive buổi tối.', speaker: 'customer',
    connection: 'pancake-live', externalRecordId: 'ext-cd-1', isSynthetic: false,
  });

  const automationStore = new InMemoryWorkflowAutomationStore((wsId, rules) =>
    rules.filter((r) => r.ruleKey === 'ATTENTION_SLA_BREACH_ESCALATION' || r.ruleKey === 'UNASSIGNED_LEAD_ALERT')
      .map((r) => ({
        ruleKey: r.ruleKey, targetEntityType: 'lead' as const, targetEntityId: leadA.lead.id,
        dedupKey: buildFindingDedupKey(r.ruleKey, 'lead', `${wsId}:${leadA.lead.id}`),
        severity: r.severity, summary: 'Lead cần kiểm tra SLA.', recommendedAction: 'Phân công kiểm tra ngay.',
      })),
  );
  const automation = new WorkflowAutomationService(automationStore, NOW);

  const agents = new CommercialIntelligenceAgentsService({
    pilotLoop, leadAccessPolicy: rbac,
    nativeCrm: {
      getCustomer: vi.fn(async () => ({ customer: { id: CUSTOMER_ID, displayName: 'Trần Minh Châu' }, linkedLeadIds: [leadA.lead.id] })),
      getProfile: vi.fn(),
    } as never,
    revenue: { listOrders: vi.fn(async () => ({ items: [] })), listQuotes: vi.fn(async () => ({ items: [{ id: 'q-1', status: 'accepted' }] })) } as never,
    automation, knowledge, syntheticWorkspace: false, clock: NOW,
  });

  const enabledProvider: ModelProvider = {
    providerId: 'openai-compatible', isEnabled: () => true,
    generateStructured: vi.fn(async () => { throw new ModelProviderError('PROVIDER_UNAVAILABLE', 502, 'Simulated outage'); }),
  };
  const gateway = new AiModelGatewayService(
    { providerId: 'openai-compatible', isEnabled: () => true, getMode: () => 'MODEL_ASSISTED' },
    { MODEL_PROVIDER_MODE: 'openai_compatible', MODEL_PROVIDER_MODEL_ID: 'gpt-4.1-mini', MODEL_PROVIDER_MAX_COST_MICRO_USD: '75000', MODEL_PROVIDER_DAILY_CAP_MICRO_USD: '12000000', OPENAI_API_KEY: 'sk-test-secret' },
    NOW,
  );
  const runtime = new DurableAgentRuntimeService({
    store: runtimeStore, agents, pilotStore, pilotLoop, leadAccessPolicy: rbac, automation, knowledge,
    modelProvider: { providerId: 'openai-compatible', isEnabled: () => true, getMode: () => 'MODEL_ASSISTED' },
    gateway, syntheticWorkspace: false, clock: NOW,
  });
  const semanticLayer = new CommercialSemanticLayerService({
    pilotStore, pilotLoop, leadAccessPolicy: rbac, knowledge, automation, agentRuntime: runtime, syntheticWorkspace: false, clock: NOW,
  });
  const salesCopilot = new AiSalesCopilotService(
    { protectedConversation: vi.fn(), evidence: vi.fn(async () => ({ items: [] })) } as never,
    knowledge, pilotLoop, rbac, false, NOW, undefined, enabledProvider, undefined, gateway,
  );
  const skillRunner = new CommercialSkillRunnerService({ semanticLayer, knowledge, agents, salesCopilot, syntheticWorkspace: false, clock: NOW });
  const copilot = new UniversalCopilotService({
    pilotStore, pilotLoop, leadAccessPolicy: rbac, knowledge, agents, automation, gateway, semanticLayer, skillRunner, syntheticWorkspace: false, clock: NOW,
  });

  return { leadAId: leadA.lead.id, gateway, runtime, runtimeStore, semanticLayer, skillRunner, copilot, salesCopilot, enabledProvider, automation };
}

describe('Wave C-D Platform Packages 1..4', () => {
  let app: NestFastifyApplication | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('reports the executed skill and abstains on Ads questions without reporting observations', async () => {
    const { copilot } = await buildPlatformFixture();
    const question = 'So sánh Meta và TikTok Ads hôm nay';
    const first = await copilot.ask(ADMIN, { question, route: '/tasks' });
    expect(first).toMatchObject({ intent: 'ads_marketing_summary', sufficiencyStatus: 'INSUFFICIENT_EVIDENCE',
      skillsUsed: ['report_explain'], trace: { skillId: 'report_explain' }, routeProvider: 'deterministic_local', citations: [] });
    const followup = await copilot.ask(ADMIN, { question: 'Còn chi phí thì sao?', threadId: first.threadId });
    expect(followup.intent).toBe('ads_marketing_summary');
    const tuition = await copilot.ask(ADMIN, { question: 'Chi phí khóa học JLPT?', threadId: first.threadId });
    expect(tuition.trace?.skillId).toBe('knowledge_draft_reply');
    for (let i = 4; i <= 22; i++) {
      const reply = await copilot.ask(ADMIN, { question, threadId: first.threadId });
      expect(reply.turnNumber).toBe(i);
    }
    expect((await copilot.getThread(ADMIN, first.threadId)).turns.map(t => t.turnNumber)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 3),
    );
  });

  it('Package 1: fixes inverted data-policy guard, truthful capabilities/adapterStatus, env-var drift, SalesCopilot gateway wiring, and DurableAgentRuntime cancelRun + executionSupport', async () => {
    const { leadAId, gateway, runtime, runtimeStore, salesCopilot, enabledProvider } = await buildPlatformFixture();

    // 1a. Truthful provider capability, adapterStatus & env-var drift fix
    const policy = gateway.getWorkspacePolicy(ADMIN);
    expect(policy.activeModelId).toBe('gpt-4.1-mini');
    expect(policy.perRequestBudgetUsd).toBe(0.075);
    expect(policy.dailyBudgetUsd).toBe(12);
    const localProv = policy.providers.find((p) => p.providerFamily === 'deterministic_local')!;
    const openaiProv = policy.providers.find((p) => p.providerFamily === 'openai_compatible')!;
    const anthropicProv = policy.providers.find((p) => p.providerFamily === 'anthropic_compatible')!;
    expect(localProv.adapterStatus).toBe('executable');
    expect(localProv.capabilities).toEqual({ chat: false, structuredOutput: true, toolCalling: false, streaming: false, embedding: false, reranking: false });
    expect(openaiProv.adapterStatus).toBe('executable');
    expect(openaiProv.capabilities).toEqual({ chat: true, structuredOutput: true, toolCalling: false, streaming: false, embedding: false, reranking: false });
    expect(anthropicProv.adapterStatus).toBe('executable');

    // 1b. Inverted data-policy guard FIXED: blocks real data EVEN when modelProvider.isEnabled() === true
    const realRoute = gateway.resolveRouteForTask({ workspaceId: ADMIN.workspaceId, taskClass: 'copilot_drafting', dataClassification: 'real' });
    expect(realRoute.blockedByDataPolicy).toBe(true);
    expect(realRoute.selectedProvider).toBe('deterministic_local');

    // 1c. AiSalesCopilotService respects gateway DATA_POLICY_BLOCKED and never invokes external provider
    const blockedAnalysis = await salesCopilot.analyzeLead(SALES_A, { leadId: leadAId });
    expect(blockedAnalysis.modelFallbackCode).toBe('DATA_POLICY_BLOCKED');
    expect(enabledProvider.generateStructured).not.toHaveBeenCalled();

    // Allow external provider for real data -> live outcome recorded -> 3 failures open circuit breaker!
    gateway.updateWorkspacePolicy(ADMIN, {
      taskRoutes: [{ taskClass: 'copilot_drafting', preferredProvider: 'openai_compatible', allowExternalProviderForRealData: true }],
    });
    for (let i = 0; i < 3; i += 1) {
      await salesCopilot.analyzeLead(SALES_A, { leadId: leadAId });
    }
    expect(gateway.getCircuitState('openai_compatible')).toBe('open');
    const cbAnalysis = await salesCopilot.analyzeLead(SALES_A, { leadId: leadAId });
    expect(cbAnalysis.modelFallbackCode).toBe('CIRCUIT_BREAKER_OPEN');

    // Emergency pause -> EMERGENCY_AI_PAUSED
    gateway.updateWorkspacePolicy(ADMIN, { emergencyAiDisabled: true });
    const pausedAnalysis = await salesCopilot.analyzeLead(SALES_A, { leadId: leadAId });
    expect(pausedAnalysis.modelFallbackCode).toBe('EMERGENCY_AI_PAUSED');
    gateway.updateWorkspacePolicy(ADMIN, { emergencyAiDisabled: false });

    // 1d. DurableAgentRuntime truthful catalog mode, executionSupport, and cancelRun
    const catalog = runtime.listAgentCatalog(VIEWER);
    expect(catalog.filter((c) => c.agentId !== 'AG-10_EXECUTIVE_MASTER').every((c) => c.generationMode === 'DETERMINISTIC_RULES')).toBe(true);

    const ag06 = await runtime.runSalesDailyBrief(SALES_A);
    expect(ag06.proposals[0].executionSupport).toBe('executable');
    const ag04 = await runtime.runAgent(SALES_A, 'AG-04_CUSTOMER_INTELLIGENCE', { customerId: CUSTOMER_ID });
    expect(ag04.proposals[0].executionSupport).toBe('proposal_only');

    // Cancel an active running run -> transitions to cancelled with audit step
    const activeRun = await runtimeStore.createRun({
      workspaceId: ADMIN.workspaceId, agentId: 'AG-06_SALES_FOLLOWUP_AGENT', agentVersion: '1.0',
      triggerKind: 'manual', generationMode: 'DETERMINISTIC_RULES', actorUserId: SALES_A.userId,
      actorRole: SALES_A.role, inputSummary: {}, budgetTokensMax: 0, timeoutMs: 15_000,
    });
    await expect(runtime.cancelRun(SALES_B, activeRun.id)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    const cancelled = await runtime.cancelRun(SALES_A, activeRun.id);
    expect(cancelled.run.status).toBe('cancelled');
    expect(cancelled.auditEvent).toBe('agent_run_cancelled');
    await expect(runtime.cancelRun(SALES_A, activeRun.id)).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION', status: 409 });
  });

  it('Package 2: executes all 6 Semantic Layer queries, all 12 Commercial Skills, Universal Copilot V2 threads/RBAC/emergency pause, and new AI Center HTTP routes', async () => {
    const { leadAId, gateway, runtime, runtimeStore, semanticLayer, skillRunner, copilot } = await buildPlatformFixture();

    // 2a. All 6 typed semantic layer queries preserve currency, timezone, dateRange, provenance, completeness='UNKNOWN'
    for (const [qId, input] of [
      ['workspace_pipeline_summary', {}],
      ['lead_context_snapshot', { leadId: leadAId }],
      ['overdue_work_queue', {}],
      ['knowledge_coverage_summary', {}],
      ['ads_performance_summary', {}],
      ['agent_ops_summary', {}],
    ] as const) {
      const res = await semanticLayer.query(ADMIN, qId, input);
      expect(res.completeness).toBe('UNKNOWN');
      expect(res.currency).toBeTruthy();
      expect(res.timezone).toBe('Asia/Ho_Chi_Minh');
      expect(res.dateRange.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(res.provenance.queryMode).toBe('deterministic_typed');
    }
    await expect(semanticLayer.query(SALES_B, 'lead_context_snapshot', { leadId: leadAId })).rejects.toMatchObject({ code: 'LEAD_ACCESS_DENIED', status: 403 });
    await expect(semanticLayer.query(VIEWER, 'overdue_work_queue', {})).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // 2b. All 12 declared skills marked executable and execute cleanly with trace
    expect(COMMERCIAL_SKILL_REGISTRY.every((s) => s.executionStatus === 'executable')).toBe(true);
    const skillInputs: Record<string, Record<string, unknown>> = {
      conversation_summarize: { transcript: 'Khách hỏi học phí IELTS Intensive buổi tối.' },
      commercial_extract: { transcript: 'Mình mất gốc, muốn học IELTS buổi tối online.' },
      intent_classify: { text: 'Mình muốn đăng ký ngay và đặt cọc hôm nay.' },
      lead_qualify: { leadId: leadAId },
      customer_context_assemble: { customerId: CUSTOMER_ID },
      product_match: { query: 'học phí khóa IELTS Intensive' },
      knowledge_draft_reply: { query: 'học phí khóa IELTS Intensive là bao nhiêu?' },
      followup_plan: { limit: 5 },
      deal_analyze: { customerId: CUSTOMER_ID },
      workitem_prioritize: { limit: 5 },
      report_explain: { topic: 'Hiệu suất quảng cáo Meta Ads' },
      data_quality_inspect: {},
    };
    for (const def of COMMERCIAL_SKILL_REGISTRY) {
      const out = await skillRunner.executeSkill(ADMIN, def.skillId, skillInputs[def.skillId]);
      expect(out.skillId).toBe(def.skillId);
      expect(out.trace.traceId).toBeTruthy();
      expect(out.trace.authorityLevel).toBe(def.effectClass);
      expect(out.commercialStateMutated).toBe(false);
    }
    await expect(skillRunner.executeSkill(VIEWER, 'lead_qualify', { leadId: leadAId })).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // 2c. Universal Copilot V2: multi-turn threads + strict user/tenant isolation + entity auth + emergency pause
    const turn1 = await copilot.ask(SALES_A, { question: 'Hôm nay tôi nên làm gì?', route: '/tasks' });
    expect(turn1.threadId).toBeTruthy();
    expect(turn1.turnNumber).toBe(1);
    expect(turn1.blockedByDataPolicy).toBe(true);
    expect(turn1.trace?.skillId).toBe('workitem_prioritize');

    const turn2 = await copilot.ask(SALES_A, { threadId: turn1.threadId, question: 'Học phí khóa IELTS Intensive là bao nhiêu?', route: '/leads' });
    expect(turn2.threadId).toBe(turn1.threadId);
    expect(turn2.turnNumber).toBe(2);
    expect(turn2.intent).toBe('knowledge_policy');
    expect(await copilot.listThreads(SALES_A)).toHaveLength(1);
    expect((await copilot.getThread(SALES_A, turn1.threadId)).turns).toHaveLength(2);

    // Prevent cross-user (403) and cross-tenant (404) thread hijacking
    await expect(copilot.getThread(SALES_B, turn1.threadId)).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    await expect(copilot.getThread(FOREIGN_ADMIN, turn1.threadId)).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });

    // Server-side entity authorization for lead entityId
    await expect(copilot.ask(SALES_B, { question: 'Tóm tắt lead này', entityType: 'lead', entityId: leadAId })).rejects.toMatchObject({ code: 'LEAD_ACCESS_DENIED', status: 403 });

    // Emergency pause stops copilot cleanly
    gateway.updateWorkspacePolicy(ADMIN, { emergencyAiDisabled: true });
    const paused = await copilot.ask(SALES_A, { question: 'Hôm nay tôi nên làm gì?' });
    expect(paused.status).toBe('EMERGENCY_AI_PAUSED');
    expect(paused.blockedByEmergencyStop).toBe(true);
    gateway.updateWorkspacePolicy(ADMIN, { emergencyAiDisabled: false });

    // 2d. HTTP routes on AiCenterController
    const users: Record<string, AuthContext> = { admin: ADMIN, salesA: SALES_A, salesB: SALES_B };
    const mod = await Test.createTestingModule({
      controllers: [AiCenterController],
      providers: [
        { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: ({ headers }: { headers: Record<string, string | undefined> }) => (headers.authorization ? users[headers.authorization] ?? null : null) } },
        { provide: DurableAgentRuntimeService, useValue: runtime },
        { provide: AiModelGatewayService, useValue: gateway },
        { provide: UniversalCopilotService, useValue: copilot },
        { provide: CommercialSkillRunnerService, useValue: skillRunner },
      ],
    }).compile();
    app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1');
    await app.init();

    const skillRes = await app.inject({ method: 'POST', url: '/v1/ai-center/skills/intent_classify/execute', headers: { authorization: 'admin' }, payload: { text: 'Cho hỏi học phí khóa học' } });
    expect(skillRes.statusCode).toBe(200);
    expect(skillRes.json().skillId).toBe('intent_classify');

    const threadsRes = await app.inject({ method: 'GET', url: '/v1/ai-center/copilot/threads', headers: { authorization: 'salesA' } });
    expect(threadsRes.statusCode).toBe(200);
    expect(threadsRes.json().items.length).toBeGreaterThanOrEqual(1);

    const threadDetail = await app.inject({ method: 'GET', url: `/v1/ai-center/copilot/threads/${turn1.threadId}`, headers: { authorization: 'salesA' } });
    expect(threadDetail.statusCode).toBe(200);
    expect(threadDetail.json().turns).toHaveLength(2);

    const hijackRes = await app.inject({ method: 'GET', url: `/v1/ai-center/copilot/threads/${turn1.threadId}`, headers: { authorization: 'salesB' } });
    expect(hijackRes.statusCode).toBe(404);

    const running = await runtimeStore.createRun({
      workspaceId: ADMIN.workspaceId, agentId: 'AG-03_MANAGER_OPS_COPILOT', agentVersion: '1.0',
      triggerKind: 'manual', generationMode: 'DETERMINISTIC_RULES', actorUserId: ADMIN.userId,
      actorRole: ADMIN.role, inputSummary: {}, budgetTokensMax: 0, timeoutMs: 15_000,
    });
    const cancelRes = await app.inject({ method: 'POST', url: `/v1/ai-center/runs/${running.id}/cancel`, headers: { authorization: 'admin' } });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().run.status).toBe('cancelled');
  });

  it('Package 3: Automation Draft Dry-Run (zero mutations) & Versioned Inactive Draft Save/List endpoints', async () => {
    const { automation } = await buildPlatformFixture();
    const users: Record<string, AuthContext> = { admin: ADMIN, manager: MANAGER, salesA: SALES_A };
    const mod = await Test.createTestingModule({
      controllers: [WorkflowAutomationController],
      providers: [
        { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: ({ headers }: { headers: Record<string, string | undefined> }) => (headers.authorization ? users[headers.authorization] ?? null : null) } },
        { provide: WorkflowAutomationService, useValue: automation },
      ],
    }).compile();
    app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1');
    await app.init();

    const draft = await automation.draftFromPrompt(MANAGER, { prompt: 'Cảnh báo khẩn cấp nếu khách hàng nhắn tin quá 15 phút chưa phản hồi SLA' });
    const dryRes = await app.inject({
      method: 'POST', url: '/v1/automation/drafts/dry-run', headers: { authorization: 'manager' },
      payload: { matchedRuleKey: draft.matchedRuleKey, thresholdMinutes: draft.suggestedThresholdMinutes, severity: draft.suggestedSeverity, prompt: draft.prompt },
    });
    expect(dryRes.statusCode).toBe(200);
    expect(dryRes.json()).toMatchObject({
      valid: true, permissionErrors: [], schemaErrors: [], estimatedAffectedEntities: 1, sideEffectsBlocked: true, readyToSaveAsDraft: true,
    });
    // Zero evaluation runs persisted during dry-run!
    expect((await automation.listRuns(MANAGER)).items).toHaveLength(0);

    // Invalid schema & unauthorized role reported honestly
    const salesDry = await automation.dryRunDraft(SALES_A, { matchedRuleKey: 'BAD_RULE', thresholdMinutes: 0, severity: 'invalid', requestedActions: ['SEND_EXTERNAL_MESSAGE'] });
    expect(salesDry.valid).toBe(false);
    expect(salesDry.permissionErrors.length).toBeGreaterThanOrEqual(2);
    expect(salesDry.schemaErrors.length).toBeGreaterThanOrEqual(3);
    expect(salesDry.readyToSaveAsDraft).toBe(false);

    // Save versioned inactive drafts v1 & v2
    const save1 = await app.inject({
      method: 'POST', url: '/v1/automation/drafts/save', headers: { authorization: 'admin' },
      payload: { matchedRuleKey: draft.matchedRuleKey, displayName: draft.displayName, thresholdMinutes: 15, severity: 'critical', prompt: draft.prompt },
    });
    expect(save1.statusCode).toBe(200);
    expect(save1.json()).toMatchObject({ version: 1, activated: false, requiresExplicitActivation: true });

    const save2 = await app.inject({
      method: 'POST', url: '/v1/automation/drafts/save', headers: { authorization: 'admin' },
      payload: { matchedRuleKey: draft.matchedRuleKey, displayName: draft.displayName, thresholdMinutes: 20, severity: 'critical', prompt: draft.prompt },
    });
    expect(save2.statusCode).toBe(200);
    expect(save2.json().version).toBe(2);

    const listRes = await app.inject({ method: 'GET', url: '/v1/automation/drafts', headers: { authorization: 'manager' } });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().items).toHaveLength(2);
  });

  it('Package 4: External Platform V2 2 MiB caps, layered fallback nested-tool guard, 403 TOOL_NOT_ALLOWED preservation, and truthful PARTIAL pagination for Meta & TikTok', async () => {
    // 4a. 2 MiB tool call cap
    expect(maxResponseBytesForMethod('tools/call')).toBe(2_097_152);

    // 4b. Fallback Streamable HTTP caller enforces 2 MiB cap & validates nested target tool in layered call_tool/execute_tool
    const oversizedFetcher = vi.fn(async () => new Response('x'.repeat(2_100_000), { status: 200, headers: { 'content-type': 'application/json' } }));
    await expect(defaultStreamableHttpMcpCall(oversizedFetcher as never, 5_000, {
      url: 'https://mcp.example.test/v1', token: 'tok', method: 'initialize', params: {}, allowedTools: new Set(['read_ok']),
    })).rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', status: 502 });

    const noopFetcher = vi.fn();
    await expect(defaultStreamableHttpMcpCall(noopFetcher as never, 5_000, {
      url: 'https://mcp.example.test/v1', token: 'tok', method: 'tools/call',
      params: { name: 'call_tool', arguments: { tool_name: 'campaign_delete_all', arguments: {} } },
      allowedTools: new Set(['auth_advertiser_get']), allowLayeredMetaTools: true,
    })).rejects.toMatchObject({ code: 'TOOL_NOT_ALLOWED', status: 403 });
    expect(noopFetcher).not.toHaveBeenCalled();

    // 4c. UniversalRemoteMcpService preserves 403 TOOL_NOT_ALLOWED from governed-mcp-read
    const mcpService = new UniversalRemoteMcpService({
      source: { createConnection: vi.fn(), connection: vi.fn(), revokeConnection: vi.fn() },
      resolveRuntime: () => ({ deploymentMode: 'development', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      mcpCaller: vi.fn(async () => { throw new McpRuntimeError('MCP_TOOL_NOT_ALLOWED', 403, 'Tool is outside the read-only contract'); }),
    });
    await expect(mcpService.discover(ADMIN, 'meta-ads-mcp', {
      endpointUrl: 'http://127.0.0.1:3999/mcp', token: 'tok_1234567890',
    })).rejects.toMatchObject({ code: 'TOOL_NOT_ALLOWED', status: 403 });

    // 4d. Meta Ads MCP returns truthful PARTIAL + continuationCursor at MAX_PAGES=20 preserving all 20 pages
    let metaPage = 0;
    const metaPartial = await readMetaMcpCampaignDay(
      { resourceId: 'act_100', resourceName: 'Acct', displayName: 'Acct', resourceType: 'meta_ad_account', metadata: { currency: 'VND', timezoneName: 'Asia/Ho_Chi_Minh' } },
      NOW(),
      async () => {
        metaPage += 1;
        return {
          structuredContent: {
            ad_entities: [{ id: String(1000 + metaPage), name: `Camp ${metaPage}`, date_start: '2026-12-15', date_stop: '2026-12-15', amount_spent: { value: '10', unit: 'VND' }, impressions: 100 }],
            pagination: { next_cursor: `cur_${metaPage + 1}` },
          },
        };
      },
    );
    expect(metaPartial.pages).toBe(20);
    expect(metaPartial.rows).toHaveLength(20);
    expect(metaPartial.syncStatus).toBe('PARTIAL');
    expect(metaPartial.truncated).toBe(true);
    expect(metaPartial.continuationCursor).toBe('cur_21');

    // 4e. TikTok Ads MCP returns truthful PARTIAL + continuationCursor when total_page > 20 preserving all 20 pages
    const persistBatch = vi.fn(async (arg: { rows: readonly unknown[] }) => ({
      recordsFetched: arg.rows.length, reportingRowsDetected: arg.rows.length, validReportingRows: arg.rows.length,
      invalidReportingRows: 0, quarantinedRows: 0, recordsPersisted: arg.rows.length, newlyAdmitted: arg.rows.length,
      duplicates: 0, revisedObservations: 0, contextConflicts: 0, failedRecords: 0, syncOutcome: 'persisted_new_records',
      cursorWatermark: 'tiktok-ads:period:2026-12-15', checkpointAdvanced: true, destinationConfigured: true, mode: 'reporting_observations',
    } as never));
    const tiktokPartial = await syncTikTokMcpCampaignReport({
      actor: ADMIN, connectionId: 'conn-tt', advertiserId: '7100000123', mode: 'synthetic',
      destination: { withCheckpointLease: async (_k: unknown, _o: string, _t: number, fn: (lease: null) => Promise<unknown>) => fn(null), persistBatch } as never,
      binding: { bindReportingAccount: vi.fn(async () => undefined) } as never,
      credentialVersion: 1, now: NOW, requireSyncGrant: vi.fn(),
      discover: vi.fn(async () => ({
        connectorId: 'tiktok-ads-mcp' as const, endpointUrl: 'http://127.0.0.1:3419/mcp', authHeaderMode: 'authorization-bearer' as const,
        allowedReadOnlyTools: [{ name: TIKTOK_OFFICIAL_REPORT_TOOL, description: 'report', readOnly: true as const }],
        blockedToolNames: [],
        resources: [{ resourceId: '7100000123', displayName: 'TT', resourceName: 'TT', resourceType: 'tiktok_advertiser' as const, metadata: { currency: 'VND', timezoneName: 'Asia/Ho_Chi_Minh' } }],
      })),
      call: vi.fn(async (_tool, args) => ({
        content: [{
          type: 'text',
          text: JSON.stringify({
            code: 0,
            data: {
              list: [{ dimensions: { campaign_id: String(2000 + Number(args.page)), stat_time_day: '2026-12-15 00:00:00' }, metrics: { impressions: '5', clicks: '1', spend: '100' } }],
              page_info: { page: args.page, page_size: 100, total_page: 25 },
            },
          }),
        }],
      })),
    });
    expect(tiktokPartial.recordsAcquired).toBe(20);
    expect(tiktokPartial.report.pages).toBe(20);
    expect(tiktokPartial.report.syncStatus).toBe('PARTIAL');
    expect(tiktokPartial.report.truncated).toBe(true);
    expect(tiktokPartial.report.continuationCursor).toBe('page:21/25');
  });
});
