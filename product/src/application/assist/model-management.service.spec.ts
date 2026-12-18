import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import { ModelManagementService } from './model-management.service';

const admin: AuthContext = { workspaceId: 'lab-ws', userId: 'admin', role: 'admin', isDemo: false };
const sales: AuthContext = { workspaceId: 'lab-ws', userId: 'sales', role: 'sales', isDemo: false };

describe('ModelManagementService', () => {
  it('requires a durable store for mutations', async () => {
    const service = new ModelManagementService();
    expect(() => service.catalog(sales)).toThrowError(DurableAgentRuntimeError);
    await expect(service.addConnection(admin, { provider: 'openai_compatible', displayName: 'Lab loopback', baseUrl: 'http://127.0.0.1:4123' })).rejects.toThrow(DurableAgentRuntimeError);
  });

  it('keeps registry-only providers truthful and rejects non-loopback endpoints', async () => {
    const service = new ModelManagementService();
    await expect(service.addConnection(admin, { provider: 'anthropic', displayName: 'Claude catalog' })).rejects.toThrow(DurableAgentRuntimeError);
    await expect(service.addConnection(admin, { provider: 'openai_compatible', displayName: 'bad', baseUrl: 'https://example.com' })).rejects.toThrow(/loopback/i);
  });
});
