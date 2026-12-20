import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { ModelProvider } from '../../ports/model-provider';
import type { CommercialToolDescriptor, CommercialToolId, CommercialToolRegistry } from '../../ports/commercial-tool-registry';
import { InMemoryDurableAgentRuntimeStore } from '../../infra/assist/pg-durable-agent-runtime.store';
import {
  CoreBrainService,
  createDurableCoreBrainReceiptStore,
  verifyNumericClaimsAgainstEvidence,
} from './core-brain.service';

const actor: AuthContext = { workspaceId: 'lab', userId: 'admin', role: 'admin', isDemo: false };

function makeToolResult(toolId: CommercialToolId, data: unknown) {
  return {
    toolId, version: '1', effectClass: 'R0_READ' as const, workspaceId: 'lab', actorUserId: 'admin',
    executedAt: new Date().toISOString(),
    provenance: { sourceService: 'synthetic', dataClassification: 'synthetic' as const, authoritative: true, completeness: 'COMPLETE' as const },
    data, draftOnly: true as const, autoSendForbidden: true as const, commercialStateMutated: false as const,
  };
}

function makeDescriptor(toolId: CommercialToolId): CommercialToolDescriptor {
  return {
    toolId, version: '1', effectClass: 'R0_READ', allowedRoles: ['admin', 'manager'],
    description: toolId, maxOutputBytes: 32_768, timeoutMs: 5_000, draftOnly: true, requiresHumanReviewForEffect: true,
  };
}

const provider = (
  calls: unknown[],
  overrides?: { readonly plan?: Record<string, unknown>; readonly answer?: string },
): ModelProvider => ({
  providerId: 'http-openai-test-double',
  isEnabled: () => true,
  async generateStructured({ outputContract, evidence }) {
    calls.push({ schema: outputContract.schemaId, evidence: evidence.length });
    const output = outputContract.schemaId.endsWith('plan')
      ? (overrides?.plan ?? { goal: 'manager view', toolId: 'ops.read_manager_exceptions', toolInput: {}, completionCriteria: ['read evidence'] })
      : { answer: overrides?.answer ?? 'Đã kiểm tra dữ liệu quản lý: có 2 ngoại lệ đang mở.' };
    return {
      generationMode: 'MODEL_ASSISTED_TEST_DOUBLE',
      output: outputContract.parse(output),
      citations: evidence.length ? evidence.map((e) => ({ sourceId: e.sourceId, quote: 'synthetic evidence' })) : [],
      telemetry: {
        providerId: 'http-openai-test-double', modelId: 'lab', promptTokens: 1, completionTokens: 1, totalTokens: 2,
        applicationEstimatedBudgetMicroUsd: 1, postCallObservedCostMicroUsd: 1, configuredMaxCostMicroUsd: 50_000,
        estimatedCostMicroUsd: 1, vendorBillingCapEnforced: false, budgetDisclosure: 'test', latencyMs: 1, timedOut: false,
      },
      review: 'REQUIRES_HUMAN_REVIEW',
      autoSendForbidden: true,
      draftOnly: true,
    };
  },
});

describe('CoreBrainService', () => {
  it('uses model planning, authorized tool execution, grounded synthesis, and truthful persistedReceipt=false without a receipt store', async () => {
    const calls: unknown[] = [];
    const executeTool = vi.fn(async () => makeToolResult('ops.read_manager_exceptions', { open: 2 })) as unknown as CommercialToolRegistry['executeTool'];
    const service = new CoreBrainService({
      tools: { executeTool, listAuthorizedTools: () => [makeDescriptor('ops.read_manager_exceptions')] },
      fallbackProvider: provider(calls),
    });
    const response = await service.ask(actor, { question: 'Cho tôi xem ngoại lệ quản lý' });
    expect(calls).toHaveLength(2);
    expect(executeTool).toHaveBeenCalledWith(actor, 'ops.read_manager_exceptions', {});
    expect(response.executionMode).toBe('MODEL_ASSISTED_TEST_DOUBLE');
    expect(response.citations).toHaveLength(1);
    expect(response.persistedReceipt).toBe(false);
    expect(response.runId).toBeNull();
    expect(response.numericVerification.verified).toBe(true);
    expect(response.autoSendForbidden).toBe(true);
    expect(response.commercialStateMutated).toBe(false);
  });

  it('persists durable run + step receipts via DurableAgentRuntimeStore and returns persistedReceipt=true + runId', async () => {
    const runtimeStore = new InMemoryDurableAgentRuntimeStore(() => new Date('2026-12-18T09:00:00.000Z'));
    const executeTool = vi.fn(async (_actor: AuthContext, toolId: CommercialToolId) => {
      if (toolId === 'ads.read_campaign_summary') return makeToolResult(toolId, { campaigns: 3, spendVnd: 1_500_000 });
      if (toolId === 'inbox.read_conversation_summary') return makeToolResult(toolId, { unread: 4 });
      return makeToolResult(toolId, { open: 2 });
    }) as unknown as CommercialToolRegistry['executeTool'];

    const service = new CoreBrainService({
      tools: {
        executeTool,
        listAuthorizedTools: () => [
          makeDescriptor('ads.read_campaign_summary'),
          makeDescriptor('inbox.read_conversation_summary'),
          makeDescriptor('ops.read_manager_exceptions'),
        ],
      },
      fallbackProvider: provider([], {
        plan: {
          goal: 'Cross-check Ads, Inbox, and Ops',
          toolId: 'ads.read_campaign_summary',
          toolInput: {},
          followUpToolId: 'inbox.read_conversation_summary',
          followUpToolInput: {},
          additionalSteps: [{ toolId: 'ops.read_manager_exceptions', toolInput: {} }],
          completionCriteria: ['read ads', 'read inbox', 'read ops'],
        },
        answer: 'Ghi nhận 3 chiến dịch chi tiêu 1.500.000 VND, 4 hội thoại chưa đọc và 2 ngoại lệ quản lý.',
      }),
      receiptStore: createDurableCoreBrainReceiptStore(runtimeStore),
    });

    const response = await service.ask(actor, { question: 'Tổng hợp Ads, Inbox và ngoại lệ', maxToolSteps: 3 });
    expect(response.persistedReceipt).toBe(true);
    expect(response.runId).toBeTruthy();
    expect(response.toolCalls).toBe(3);
    expect(response.toolsInvoked).toEqual([
      'ads.read_campaign_summary', 'inbox.read_conversation_summary', 'ops.read_manager_exceptions',
    ]);
    expect(response.citations).toHaveLength(3);
    expect(response.numericVerification.verified).toBe(true);

    // Durable receipt survives inspection via DurableAgentRuntimeStore
    const stored = await runtimeStore.getRun(actor.workspaceId, response.runId!);
    expect(stored).not.toBeNull();
    expect(stored!.run.status).toBe('completed');
    expect(stored!.run.toolsInvoked).toEqual([
      'ads.read_campaign_summary', 'inbox.read_conversation_summary', 'ops.read_manager_exceptions',
    ]);
    expect(stored!.steps).toHaveLength(5); // plan + 3 tool calls + verify
    expect(stored!.run.outputJson?.providerId).toBe('http-openai-test-double');
    expect(stored!.run.outputJson?.autoSendForbidden).toBe(true);
    expect(stored!.run.outputJson?.commercialStateMutated).toBe(false);
  });

  it('refuses unsupported numeric claims not backed by returned tool evidence', async () => {
    const runtimeStore = new InMemoryDurableAgentRuntimeStore();
    const executeTool = vi.fn(async () => makeToolResult('ads.read_campaign_summary', { spendVnd: 1_500_000, clicks: 45 })) as unknown as CommercialToolRegistry['executeTool'];
    const service = new CoreBrainService({
      tools: { executeTool, listAuthorizedTools: () => [makeDescriptor('ads.read_campaign_summary')] },
      fallbackProvider: provider([], {
        plan: { goal: 'Check ads spend', toolId: 'ads.read_campaign_summary', toolInput: {}, completionCriteria: ['spend'] },
        answer: 'Chi tiêu hôm nay là 9.900.000 VND với 45 lượt nhấp và ROAS 850%.',
      }),
      durableRuntimeStore: runtimeStore,
    });

    const response = await service.ask(actor, { question: 'Chi tiêu quảng cáo hôm nay?' });
    expect(response.persistedReceipt).toBe(true);
    expect(response.numericVerification.verified).toBe(false);
    expect(response.numericVerification.action).toBe('REFUSED_UNSUPPORTED_NUMBERS');
    expect(response.numericVerification.unsupportedNumbers).toEqual(['9.900.000', '850%']);
    expect(response.numericVerification.supportedNumbers).toEqual(['45']);
    expect(response.answer).toContain('Không thể xác nhận số liệu');
    expect(response.answer).toContain('9.900.000');

    const checkDirect = verifyNumericClaimsAgainstEvidence('CTR 15% trên 100 clicks', [{ ctr: 0.15, clicks: 100 }]);
    expect(checkDirect.verified).toBe(true);
  });

  it('checks cancellation before and between multi-step tool executions and persists cancelled receipt', async () => {
    const runtimeStore = new InMemoryDurableAgentRuntimeStore();
    const controller = new AbortController();
    const executeTool = vi.fn(async (_actor: AuthContext, toolId: CommercialToolId) => {
      controller.abort(); // Cancel right after step 1 completes
      return makeToolResult(toolId, { open: 2 });
    }) as unknown as CommercialToolRegistry['executeTool'];

    const service = new CoreBrainService({
      tools: {
        executeTool,
        listAuthorizedTools: () => [makeDescriptor('ops.read_manager_exceptions'), makeDescriptor('kb.search_approved')],
      },
      fallbackProvider: provider([], {
        plan: {
          goal: 'Two-step check', toolId: 'ops.read_manager_exceptions', toolInput: {},
          followUpToolId: 'kb.search_approved', completionCriteria: ['done'],
        },
      }),
      durableRuntimeStore: runtimeStore,
    });

    await expect(service.ask(actor, { question: 'test cancel between steps', maxToolSteps: 2, signal: controller.signal }))
      .rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION', status: 409 });
    expect(executeTool).toHaveBeenCalledTimes(1);

    const runs = await runtimeStore.listRuns(actor.workspaceId);
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('cancelled');
  });
});
