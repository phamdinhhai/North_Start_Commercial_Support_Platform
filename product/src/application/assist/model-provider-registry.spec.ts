import { describe, expect, it } from 'vitest';
import type { ModelProvider } from '../../ports/model-provider';
import { ModelProviderRegistry } from './model-provider-registry';

const provider = (id: string, enabled = true): ModelProvider => ({
  providerId: id,
  isEnabled: () => enabled,
  generateStructured: async () => { throw new Error('not invoked in registry tests'); },
});

describe('ModelProviderRegistry', () => {
  it('keeps endpoint and model identity distinct', () => {
    const registry = new ModelProviderRegistry();
    registry.register({
      providerId: 'custom-local', providerFamily: 'custom', endpointId: 'custom-local:lab',
      protocol: 'openai_compatible', modelId: 'lab-model-v1', modelRevision: '2026-12-17',
      capabilities: new Set(['text_generation', 'structured_output']), dataBoundary: 'local_only',
      qualification: 'live_authorized', provider: provider('custom-local'),
    });
    const selected = registry.resolve({
      endpointId: 'custom-local:lab', requiredCapabilities: ['structured_output'], dataClass: 'real',
    });
    expect(selected.providerId).toBe('custom-local');
    expect(selected.endpointId).toBe('custom-local:lab');
    expect(selected.modelId).toBe('lab-model-v1');
  });

  it('fails closed for unsupported capability and data boundary', () => {
    const registry = new ModelProviderRegistry();
    registry.register({
      providerId: 'openrouter', providerFamily: 'intermediary', endpointId: 'openrouter:test',
      protocol: 'openai_compatible', modelId: 'synthetic-model', capabilities: new Set(['text_generation']),
      dataBoundary: 'synthetic_only', qualification: 'offline_verified', provider: provider('openrouter'),
    });
    expect(() => registry.resolve({ endpointId: 'openrouter:test', requiredCapabilities: ['tool_calling'], dataClass: 'synthetic' })).toThrow();
    expect(() => registry.resolve({ endpointId: 'openrouter:test', requiredCapabilities: ['text_generation'], dataClass: 'real' })).toThrow();
  });

  it('does not select disabled endpoints', () => {
    const registry = new ModelProviderRegistry();
    registry.register({
      providerId: 'disabled', providerFamily: 'openai', endpointId: 'disabled:v1', protocol: 'openai_compatible',
      modelId: 'x', capabilities: new Set(['text_generation']), dataBoundary: 'local_only',
      qualification: 'disabled', provider: provider('disabled'),
    });
    expect(() => registry.resolve({ endpointId: 'disabled:v1', requiredCapabilities: ['text_generation'], dataClass: 'real' })).toThrow();
  });
});
