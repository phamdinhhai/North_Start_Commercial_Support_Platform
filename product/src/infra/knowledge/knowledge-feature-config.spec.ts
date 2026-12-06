import { describe, expect, it } from 'vitest';
import { resolveKnowledgeFeatureConfig } from './knowledge-feature-config';

describe('resolveKnowledgeFeatureConfig', () => {
  it('defaults to disabled and syntheticOnly=true (ADR-007)', () => {
    expect(resolveKnowledgeFeatureConfig({})).toEqual({ enabled: false, syntheticOnly: true });
    expect(resolveKnowledgeFeatureConfig({ KNOWLEDGE_ENABLED: 'false' })).toEqual({
      enabled: false,
      syntheticOnly: true,
    });
  });

  it('rejects invalid env flags and blocks non-synthetic mode in production', () => {
    expect(() => resolveKnowledgeFeatureConfig({ KNOWLEDGE_ENABLED: 'yes' })).toThrow('INVALID_KNOWLEDGE_ENABLED');
    expect(() => resolveKnowledgeFeatureConfig({ KNOWLEDGE_SYNTHETIC_ONLY: '0' })).toThrow(
      'INVALID_KNOWLEDGE_SYNTHETIC_ONLY',
    );
    expect(() =>
      resolveKnowledgeFeatureConfig({
        KNOWLEDGE_ENABLED: 'true',
        KNOWLEDGE_SYNTHETIC_ONLY: 'false',
        NODE_ENV: 'production',
      }),
    ).toThrow('KNOWLEDGE_NON_SYNTHETIC_NOT_AUTHORIZED');
    expect(() =>
      resolveKnowledgeFeatureConfig({
        KNOWLEDGE_ENABLED: 'true',
        KNOWLEDGE_SYNTHETIC_ONLY: 'false',
        DEPLOYMENT_MODE: 'production',
      }),
    ).toThrow('KNOWLEDGE_NON_SYNTHETIC_NOT_AUTHORIZED');
  });

  it('allows explicit local/test enablement', () => {
    expect(
      resolveKnowledgeFeatureConfig({ KNOWLEDGE_ENABLED: 'true', DEPLOYMENT_MODE: 'test' }),
    ).toEqual({ enabled: true, syntheticOnly: true });
  });
});
