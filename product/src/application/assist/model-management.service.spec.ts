import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import { ModelManagementService } from './model-management.service';

const admin: AuthContext = { workspaceId: 'lab-ws', userId: 'admin', role: 'admin', isDemo: false };
const sales: AuthContext = { workspaceId: 'lab-ws', userId: 'sales', role: 'sales', isDemo: false };

describe('ModelManagementService', () => {
  it('runs the offline connection, model registration, assignment and disablement journey', () => {
    const service = new ModelManagementService();
    expect(() => service.catalog(sales)).toThrowError(DurableAgentRuntimeError);
    const connection = service.addConnection(admin, { provider: 'openai_compatible', displayName: 'Lab loopback', baseUrl: 'http://127.0.0.1:4123' });
    const withModel = service.registerModel(admin, connection.connectionId, { modelId: 'lab-model-v1', displayName: 'Lab model v1' });
    expect(withModel.status).toBe('configured_untested');
    const verified = service.testConnection(admin, connection.connectionId);
    expect(verified.status).toBe('offline_verified');
    const assigned = service.assign(admin, { task: 'copilot_drafting', connectionId: connection.connectionId, modelId: 'lab-model-v1' });
    expect(assigned.assignments.copilot_drafting).toContain('lab-model-v1');
    expect(service.disable(admin, connection.connectionId).status).toBe('disabled');
    expect(service.snapshot(admin).assignments).not.toHaveProperty('copilot_drafting');
  });

  it('keeps registry-only providers truthful and rejects non-loopback endpoints', () => {
    const service = new ModelManagementService();
    const anthropic = service.addConnection(admin, { provider: 'anthropic', displayName: 'Claude catalog' });
    expect(() => service.testConnection(admin, anthropic.connectionId)).toThrow(/registry-only/i);
    expect(() => service.addConnection(admin, { provider: 'openai_compatible', displayName: 'bad', baseUrl: 'https://example.com' })).toThrow(/loopback/i);
  });
});
