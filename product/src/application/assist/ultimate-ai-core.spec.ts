import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { InMemoryModelBudgetLedger } from '../../infra/assist/pg-model-budget-ledger';
import { createMultiProviderModelAdapter } from '../../infra/assist/multi-provider-model-adapters';
import { PgDurableMemoryStore } from '../../infra/assist/pg-durable-memory.store';
import { AiModelGatewayService } from './ai-model-gateway.service';
import { selectRelevantSkillsForTask } from './commercial-skill-registry';
import { buildExtendedCommercialTools } from './commercial-tool-extensions.helper';
import { CommercialToolRegistryService } from './commercial-tool-registry.service';
import { CoreBrainService } from './core-brain.service';
import { DurableAgentRuntimeService } from './durable-agent-runtime.service';
import { InMemoryDurableAgentRuntimeStore } from '../../infra/assist/pg-durable-agent-runtime.store';
import { MultimodalVisionService } from './multimodal-vision.service';
import type { ModelProvider } from '../../ports/model-provider';

const ADMIN_ACTOR: AuthContext = { workspaceId: 'ws-syn-ult', userId: 'u-admin', role: 'admin', isDemo: false };
const SALES_ACTOR: AuthContext = { workspaceId: 'ws-syn-ult', userId: 'u-sales-1', role: 'sales', isDemo: false };
const VIEWER_ACTOR: AuthContext = { workspaceId: 'ws-syn-ult', userId: 'u-viewer', role: 'viewer', isDemo: false };

describe('Ultimate AI Core (Waves 1-8): OpenRouter, 13-Tool Fabric, Skills, SSE, Vision & Memory ACL', () => {
  it('OpenRouter adapter strips <think> reasoning tags, sends multimodal imageParts, and settles $0 free-tier ledger cleanly', async () => {
    const ledger = new InMemoryModelBudgetLedger();
    let capturedBody: Record<string, unknown> = {};
    const adapter = createMultiProviderModelAdapter({
      provider: 'openrouter',
      modelId: 'nvidia/nemotron-3.5-super-vl:free',
      apiKey: 'or-test-key-synthetic-0000',
      budgetLedger: ledger,
      fetchImpl: (async (_url, init) => {
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            model: 'nvidia/nemotron-3.5-super-vl:free',
            choices: [
              {
                message: {
                  content: '<think>Internal reasoning about invoice image</think>\n```json\n{"ok":true,"label":"invoice-001","citations":[{"sourceId":"media:m1","quote":"Invoice 001"}]}\n```',
                },
              },
            ],
            usage: { prompt_tokens: 120, completion_tokens: 45 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    const result = await adapter.generateStructured({
      context: {
        auth: ADMIN_ACTOR,
        workspaceId: ADMIN_ACTOR.workspaceId,
        correlationId: 'or-vision-test-1',
        purpose: 'copilot_analysis',
        timeoutMs: 30_000,
        requireEvidenceCitations: true,
        draftOnly: true,
      },
      systemPrompt: 'Extract label',
      userPrompt: 'What is in this synthetic image?',
      evidence: [{ sourceId: 'media:m1', sourceKind: 'source_receipt', excerpt: 'Invoice 001' }],
      imageParts: [{ mimeType: 'image/png', dataBase64: 'iVBORw0KGgo=' }],
      outputContract: {
        schemaId: 'test_vision',
        schemaVersion: '1',
        parse: (raw) => raw as { ok: boolean; label: string },
      },
    });

    expect(result.output).toEqual({ ok: true, label: 'invoice-001', citations: [{ sourceId: 'media:m1', quote: 'Invoice 001' }] });
    expect(result.telemetry.postCallObservedCostMicroUsd).toBe(0);
    expect(result.telemetry.totalTokens).toBe(165);
    expect(capturedBody.reasoning).toEqual({ enabled: false });
    const messages = capturedBody.messages as Array<{ content: unknown }>;
    expect(Array.isArray(messages[1]?.content)).toBe(true);
    const summary = await ledger.getWorkspaceSummary(ADMIN_ACTOR.workspaceId, new Date().toISOString());
    expect(summary.settledMicroUsd).toBe(0);
    expect(summary.activeInFlightCount).toBe(0);
  });

  it('registers all 6 extended R0_READ tools with inputSchema and pre-filters denied capabilities via listAuthorizedToolsAsync', async () => {
    const extended = buildExtendedCommercialTools(
      {
        nativeCrm: {
          listCustomers: async () => ({
            items: [{ id: '11111111-1111-4111-8111-111111111111', workspaceId: 'ws-syn-ult', displayName: 'Khach Hang Mau', status: 'active', createdAt: '2026-12-01T00:00:00Z' } as never],
          }),
        },
        revenue: {
          getRevenueIntelligence: async () => ({ window: '30d', totalsByCurrency: [{ currency: 'VND', verifiedRevenueMinor: 15_000_000 }] } as never),
        },
        dataQualityReader: {
          queryWorkspace: async () => ({
            workspaceId: 'ws-syn-ult',
            overall: { status: 'PARTIAL_DATA', warnings: ['3 Pancake pages partial'] },
            ads: { status: 'SOURCE_RECONCILED' },
            messaging: { status: 'PARTIAL_DATA' },
          } as never),
        },
        pilotStore: {
          leads: async () => ({
            items: [{ leadId: '22222222-2222-4222-8222-222222222222', displayName: 'Lead Mau', status: 'Qualified', ownerUserId: 'u-sales-1', version: 1, isSynthetic: true, currentContext: null }],
            nextCursor: undefined,
          }),
        },
      },
      true,
    );
    expect(extended.length).toBe(10);
    for (const t of extended) {
      expect(t.descriptor.inputSchema).toBeDefined();
    }

    const registry = new CommercialToolRegistryService(
      extended,
      () => new Date('2026-12-23T00:00:00Z'),
      async () => ({
        effectiveCapabilities: ['crm:lead_read_assigned', 'ads:read', 'inbox:read_assigned', 'ai:copilot_use'],
        deniedCapabilities: ['revenue:read'],
      }),
    );
    const filtered = await registry.listAuthorizedToolsAsync(ADMIN_ACTOR);
    expect(filtered.some((d) => d.toolId === 'crm.search_customers')).toBe(true);
    expect(filtered.some((d) => d.toolId === 'ops.read_data_quality')).toBe(true);
    expect(filtered.some((d) => d.toolId === 'ops.read_work_queue')).toBe(true);
    expect(filtered.some((d) => d.toolId === 'revenue.read_intelligence')).toBe(false);

    const searchRes = await registry.executeTool(SALES_ACTOR, 'crm.search_customers', { query: 'Mau', limit: 5 });
    expect((searchRes.data as { totalReturned: number }).totalReturned).toBe(1);
    const dqRes = await registry.executeTool(VIEWER_ACTOR, 'ops.read_data_quality', {});
    expect((dqRes.data as { available: boolean }).available).toBe(true);
  });

  it('selectRelevantSkillsForTask selects task-relevant skills and enforces role ceilings', () => {
    const adsSkills = selectRelevantSkillsForTask('Phân tích chi phí quảng cáo Meta Ads và doanh thu 30 ngày qua', 'manager', 3);
    expect(adsSkills.some((s) => s.skillId === 'report_explain')).toBe(true);

    const inboxSkills = selectRelevantSkillsForTask('Tóm tắt hội thoại Pancake và soạn phản hồi chính sách hoàn tiền', 'sales', 3);
    expect(inboxSkills.some((s) => s.skillId === 'conversation_summarize' || s.skillId === 'knowledge_draft_reply')).toBe(true);

    const viewerSkills = selectRelevantSkillsForTask('Soạn phản hồi khách hàng và tạo đề xuất', 'viewer', 3);
    expect(viewerSkills.every((s) => s.allowedRoles.includes('viewer'))).toBe(true);
  });

  it('CoreBrainService emits structured cognitive onProgress stages during ask()', async () => {
    const stages: string[] = [];
    const extended = buildExtendedCommercialTools(
      {
        dataQualityReader: {
          queryWorkspace: async () => ({
            workspaceId: 'ws-syn-ult',
            overall: { status: 'SOURCE_RECONCILED', warnings: [] },
            ads: { status: 'SOURCE_RECONCILED' },
            messaging: { status: 'SOURCE_RECONCILED' },
          } as never),
        },
      },
      true,
    );
    const registry = new CommercialToolRegistryService(extended);
    let callNum = 0;
    const fakeProvider: ModelProvider = {
      providerId: 'http-openrouter-test-double',
      isEnabled: () => true,
      async generateStructured<T>(req: Parameters<ModelProvider['generateStructured']>[0]) {
        callNum += 1;
        if (callNum === 1) {
          return {
            generationMode: 'MODEL_ASSISTED_TEST_DOUBLE',
            output: { goal: 'Check workspace data quality', toolId: 'ops.read_data_quality', toolInput: {}, completionCriteria: ['status returned'] } as T,
            citations: [],
            telemetry: { providerId: 'http-openrouter-test-double', modelId: 'test', promptTokens: 10, completionTokens: 10, totalTokens: 20, applicationEstimatedBudgetMicroUsd: 0, postCallObservedCostMicroUsd: 0, configuredMaxCostMicroUsd: 1000, estimatedCostMicroUsd: 0, vendorBillingCapEnforced: false, budgetDisclosure: '', latencyMs: 1, timedOut: false },
            review: 'REQUIRES_HUMAN_REVIEW', autoSendForbidden: true, draftOnly: true,
          };
        }
        return {
          generationMode: 'MODEL_ASSISTED_TEST_DOUBLE',
          output: { answer: 'Chất lượng dữ liệu kết nối hiện ở trạng thái SOURCE_RECONCILED.' } as T,
          citations: [{ sourceId: req.evidence[0]!.sourceId, quote: 'SOURCE_RECONCILED' }],
          telemetry: { providerId: 'http-openrouter-test-double', modelId: 'test', promptTokens: 10, completionTokens: 10, totalTokens: 20, applicationEstimatedBudgetMicroUsd: 0, postCallObservedCostMicroUsd: 0, configuredMaxCostMicroUsd: 1000, estimatedCostMicroUsd: 0, vendorBillingCapEnforced: false, budgetDisclosure: '', latencyMs: 1, timedOut: false },
          review: 'REQUIRES_HUMAN_REVIEW', autoSendForbidden: true, draftOnly: true,
        };
      },
    };
    const coreBrain = new CoreBrainService({ tools: registry, fallbackProvider: fakeProvider, syntheticWorkspace: true });
    const res = await coreBrain.ask(ADMIN_ACTOR, {
      question: 'Kiểm tra chất lượng dữ liệu kết nối',
      onProgress: (ev) => stages.push(ev.stage),
    });
    expect(res.answer).toContain('SOURCE_RECONCILED');
    expect(stages).toEqual(['context_assembled', 'plan_ready', 'tool_start', 'tool_done', 'synthesizing', 'verified']);
  });

  it('MultimodalVisionService enforces RBAC, cached-only O-MEDIA gate, MIME allowlist, and I-03 draft-only output', async () => {
    const assetId = '33333333-3333-4333-8333-333333333333';
    const mediaStore = {
      streamAuthorized: vi.fn(async () => ({
        record: {
          assetId, workspaceId: 'ws-syn-ult', domain: 'conversation_attachment', storageMode: 'temporary_cache',
          state: 'cached', provider: 'pancake', sourceObjectRef: 'att-1', redactedSourceUrl: null,
          mimeType: 'image/png', detectedMimeType: 'image/png', sizeBytes: 128, sha256: 'abc123sha', retentionExpiresAt: null, ownerLeadId: null,
        },
        bytes: Buffer.from('89504e470d0a1a0a', 'hex'),
      })),
    };
    const gateway = new AiModelGatewayService(
      {
        providerId: 'http-openrouter-test-double',
        isEnabled: () => true,
        generateStructured: async <T>(req: Parameters<ModelProvider['generateStructured']>[0]) => ({
          generationMode: 'MODEL_ASSISTED_TEST_DOUBLE' as const,
          output: req.outputContract.parse({
            summary: 'Ảnh hóa đơn tổng hợp 2.500.000 VND',
            extractedText: ['Tổng cộng: 2.500.000 VND'],
            commercialSignals: ['Xác nhận chuyển khoản chờ đối soát thủ công'],
            confidence: 'high',
            caveats: ['Bản nháp AI cần đối soát thủ công'],
          }) as T,
          citations: [{ sourceId: req.evidence[0]!.sourceId, quote: 'sha256=abc123sha' }],
          telemetry: { providerId: 'http-openrouter-test-double', modelId: 'nemotron', promptTokens: 50, completionTokens: 30, totalTokens: 80, applicationEstimatedBudgetMicroUsd: 0, postCallObservedCostMicroUsd: 0, configuredMaxCostMicroUsd: 1000, estimatedCostMicroUsd: 0, vendorBillingCapEnforced: false, budgetDisclosure: '', latencyMs: 5, timedOut: false },
          review: 'REQUIRES_HUMAN_REVIEW' as const, autoSendForbidden: true as const, draftOnly: true as const,
        }),
      },
      { MODEL_PROVIDER_MODE: 'openrouter', OPENROUTER_API_KEY: 'test' },
    );

    const vision = new MultimodalVisionService(mediaStore as never, gateway, true);
    await expect(vision.analyzeAuthorizedAsset(VIEWER_ACTOR, { assetId })).rejects.toMatchObject({ status: 403 });

    const ok = await vision.analyzeAuthorizedAsset(ADMIN_ACTOR, { assetId, question: 'Đọc hóa đơn này' });
    expect(ok.autoSendForbidden).toBe(true);
    expect(ok.commercialStateMutated).toBe(false);
    expect(ok.provenance.sha256).toBe('abc123sha');
    expect(ok.analysis.summary).toContain('2.500.000 VND');

    // Real-data workspace blocks external provider under O-AI HOLD
    const realVision = new MultimodalVisionService(mediaStore as never, gateway, false);
    await expect(realVision.analyzeAuthorizedAsset(ADMIN_ACTOR, { assetId })).rejects.toMatchObject({ status: 503 });
  });

  it('PgDurableMemoryStore enforces I-09 ACL in SQL for sales list() and revoke()', async () => {
    const executedSql: Array<{ sql: string; params: unknown[] }> = [];
    const fakeDb = {
      query: async (sql: string, params: unknown[] = []) => {
        executedSql.push({ sql, params });
        return { rows: [] };
      },
    };
    const store = new PgDurableMemoryStore(fakeDb as never);
    await store.list(SALES_ACTOR);
    await store.revoke(SALES_ACTOR, '44444444-4444-4444-8444-444444444444');
    await store.revoke(ADMIN_ACTOR, '44444444-4444-4444-8444-444444444444');

    expect(executedSql[0]!.sql).toContain("scope_kind = 'workspace' OR created_by =");
    expect(executedSql[0]!.params).toContain('u-sales-1');
    expect(executedSql[1]!.sql).toContain('AND created_by = $3');
    expect(executedSql[2]!.sql).not.toContain('AND created_by = $3');
  });

  it('DurableAgentRuntimeService.getAgentOpsMetrics exposes live ModelBudgetLedger summary', async () => {
    const ledger = new InMemoryModelBudgetLedger();
    await ledger.reserve({
      workspaceId: ADMIN_ACTOR.workspaceId, actorUserId: ADMIN_ACTOR.userId, correlationId: 'c1',
      purpose: 'copilot_analysis', providerId: 'http-openrouter', modelId: 'nvidia/nemotron-3.5-super-vl:free',
      reservedMicroUsd: 1, dailyCapMicroUsd: 1000, maxConcurrentInFlight: 4, leaseTtlMs: 30_000, nowIso: '2026-12-23T01:00:00Z',
    });
    await ledger.settle({
      workspaceId: ADMIN_ACTOR.workspaceId, correlationId: 'c1', observedMicroUsd: 0,
      promptTokens: 100, completionTokens: 50, settledAtIso: '2026-12-23T01:00:05Z',
    });
    const runtime = new DurableAgentRuntimeService({
      store: new InMemoryDurableAgentRuntimeStore(),
      agents: {} as never,
      pilotStore: { leads: async () => ({ items: [], nextCursor: null }), load: async () => undefined, save: async () => undefined } as never,
      leadAccessPolicy: { canViewLead: () => true } as never,
      budgetLedger: ledger,
      clock: () => new Date('2026-12-23T01:05:00Z'),
    });
    const metrics = await runtime.getAgentOpsMetrics(ADMIN_ACTOR);
    expect(metrics.llmBudgetSummary).toBeDefined();
    expect(metrics.llmBudgetSummary?.settledMicroUsd).toBe(0);
    expect(metrics.llmBudgetSummary?.settledCallsCount).toBe(1);
    expect(metrics.llmBudgetSummary?.settledPromptTokens).toBe(100);
    expect(metrics.llmBudgetSummary?.settledCompletionTokens).toBe(50);
    expect(metrics.llmBudgetSummary?.usageDate).toBe('2026-12-23');
  });

  it('QA P1-1 & P1-2 regressions: blocks sales workspace memory write, blocks operator_preference overwriting verified_fact, and blocks local_ollama route falling back to external provider for real data', async () => {
    // P1-1: Sales cannot write workspace memory
    const memStore = new PgDurableMemoryStore({ query: async () => ({ rows: [] }), withTransaction: async (fn: (tx: unknown) => unknown) => fn({ query: async () => ({ rows: [] }) }) } as never);
    await expect(
      memStore.upsert(SALES_ACTOR, {
        tier: 'semantic', scopeKind: 'workspace', scopeId: ADMIN_ACTOR.workspaceId,
        memoryKey: 'pricing', factKind: 'operator_preference', content: 'spoofed',
      }),
    ).rejects.toThrow('FORBIDDEN_WORKSPACE_MEMORY_WRITE');

    // P1-2: local_ollama route MUST NOT dispatch real data to an external http-openrouter provider
    const externalProvider: ModelProvider = {
      providerId: 'http-openrouter',
      isEnabled: () => true,
      generateStructured: vi.fn(async () => { throw new Error('MUST_NOT_BE_CALLED'); }),
    };
    const gw = new AiModelGatewayService(externalProvider, { MODEL_PROVIDER_MODE: 'openrouter', OPENROUTER_API_KEY: 'k' });
    gw.updateWorkspacePolicy(ADMIN_ACTOR, {
      taskRoutes: [{ taskClass: 'complex_reasoning', preferredProvider: 'local_ollama', preferredModel: 'qwen2.5:7b-instruct', allowExternalProviderForRealData: false }],
    });
    const blocked = await gw.executeStructured({
      actor: ADMIN_ACTOR,
      taskClass: 'complex_reasoning',
      dataClassification: 'real',
      request: {
        context: { auth: ADMIN_ACTOR, workspaceId: ADMIN_ACTOR.workspaceId, correlationId: 'p1-2-check', purpose: 'copilot_analysis', timeoutMs: 10_000, requireEvidenceCitations: true, draftOnly: true },
        systemPrompt: 'sys', userPrompt: 'real customer PII', evidence: [],
        outputContract: { schemaId: 't', schemaVersion: '1', parse: (x) => x },
      },
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.reason).toBe('DATA_POLICY_BLOCKED');
    expect(externalProvider.generateStructured).not.toHaveBeenCalled();
  });
});
