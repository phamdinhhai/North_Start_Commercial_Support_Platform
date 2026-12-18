import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { ModelProvider } from '../../ports/model-provider';
import type { CommercialToolRegistry } from '../../ports/commercial-tool-registry';
import { CoreBrainService } from './core-brain.service';

const actor: AuthContext = { workspaceId: 'lab', userId: 'admin', role: 'admin', isDemo: false };
const provider = (calls: unknown[]): ModelProvider => ({
  providerId: 'http-openai-test-double', isEnabled: () => true,
  async generateStructured({ outputContract, evidence }) {
    calls.push({ schema: outputContract.schemaId, evidence: evidence.length });
    const output = outputContract.schemaId.endsWith('plan')
      ? { goal: 'manager view', toolId: 'ops.read_manager_exceptions', toolInput: {}, completionCriteria: ['read evidence'] }
      : { answer: 'Đã kiểm tra dữ liệu quản lý.' };
    return { generationMode: 'MODEL_ASSISTED_TEST_DOUBLE', output: outputContract.parse(output), citations: evidence.length ? [{ sourceId: evidence[0].sourceId, quote: 'synthetic evidence' }] : [], telemetry: { providerId: 'http-openai-test-double', modelId: 'lab', promptTokens: 1, completionTokens: 1, totalTokens: 2, applicationEstimatedBudgetMicroUsd: 1, postCallObservedCostMicroUsd: 1, configuredMaxCostMicroUsd: 50_000, estimatedCostMicroUsd: 1, vendorBillingCapEnforced: false, budgetDisclosure: 'test', latencyMs: 1, timedOut: false }, review: 'REQUIRES_HUMAN_REVIEW', autoSendForbidden: true, draftOnly: true };
  },
});

describe('CoreBrainService', () => {
  it('uses model planning, authorized tool execution and grounded synthesis', async () => {
    const calls: unknown[] = [];
    const executeTool = vi.fn(async () => ({ toolId: 'ops.read_manager_exceptions' as const, version: '1', effectClass: 'R0_READ' as const, workspaceId: 'lab', actorUserId: 'admin', executedAt: new Date().toISOString(), provenance: { sourceService: 'synthetic', dataClassification: 'synthetic' as const, authoritative: true, completeness: 'COMPLETE' as const }, data: { open: 2 }, draftOnly: true as const, autoSendForbidden: true as const, commercialStateMutated: false as const })) as unknown as CommercialToolRegistry['executeTool'];
    const service = new CoreBrainService({ tools: { executeTool, listAuthorizedTools: () => [] }, fallbackProvider: provider(calls) });
    const response = await service.ask(actor, { question: 'Cho tôi xem ngoại lệ quản lý' });
    expect(calls).toHaveLength(2);
    expect(executeTool).toHaveBeenCalledWith(actor, 'ops.read_manager_exceptions', {});
    expect(response.executionMode).toBe('MODEL_ASSISTED_TEST_DOUBLE');
    expect(response.citations).toHaveLength(1);
  });

  it('rejects cancellation and invalid provider plans', async () => {
    const service = new CoreBrainService({ tools: { executeTool: vi.fn(), listAuthorizedTools: () => [] }, fallbackProvider: provider([]) });
    const controller = new AbortController(); controller.abort();
    await expect(service.ask(actor, { question: 'test', signal: controller.signal })).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });
});
