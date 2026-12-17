import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { CoreBrainService } from './core-brain.service';

const actor: AuthContext = { workspaceId: 'lab-ws', userId: 'owner', role: 'admin', isDemo: false };

describe('CoreBrainService', () => {
  it('plans, authorizes one typed tool and returns a grounded draft-only receipt', async () => {
    const executeTool = vi.fn(async () => ({
      toolId: 'ops.read_manager_exceptions', version: '1.0', effectClass: 'R0_READ', workspaceId: actor.workspaceId, actorUserId: actor.userId,
      executedAt: new Date().toISOString(), provenance: { sourceService: 'synthetic-manager-store', dataClassification: 'synthetic', authoritative: true, completeness: 'COMPLETE' },
      data: { openActions: 2 }, draftOnly: true, autoSendForbidden: true, commercialStateMutated: false,
    }));
    const service = new CoreBrainService(
      { toolRegistry: { executeTool } } as never,
      { resolveRouteForTask: vi.fn(() => ({ selectedProvider: 'deterministic_local' })) } as never,
    );
    const response = await service.ask(actor, { question: 'Cho tôi xem ngoại lệ quản lý', toolId: 'ops.read_manager_exceptions', toolInput: {} });
    expect(executeTool).toHaveBeenCalledWith(actor, 'ops.read_manager_exceptions', {});
    expect(response.executionMode).toBe('DETERMINISTIC');
    expect(response.plan.toolId).toBe('ops.read_manager_exceptions');
    expect(response.evidence.authoritative).toBe(true);
    expect(response.autoSendForbidden).toBe(true);
  });

  it('rejects unknown tools before execution', async () => {
    const executeTool = vi.fn();
    const service = new CoreBrainService({ toolRegistry: { executeTool } } as never, { resolveRouteForTask: vi.fn(() => ({ selectedProvider: 'deterministic_local' })) } as never);
    await expect(service.ask(actor, { question: 'xem dữ liệu', toolId: 'shell.exec' })).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    expect(executeTool).not.toHaveBeenCalled();
  });
});
