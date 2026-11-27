import { describe, expect, it } from 'vitest';
import { attentionFeatureMode } from './attention-feature-mode';

describe('attentionFeatureMode', () => {
  const safe = { ATTENTION_ENABLED: 'true', DEPLOYMENT_MODE: 'test', NODE_ENV: 'test', AUTH_MODE: 'oidc', PILOT_STORE_MODE: 'postgres', DATABASE_URL: 'postgres://local/test' };
  it('defaults disabled', () => {
    expect(attentionFeatureMode({})).toBe(false);
    expect(attentionFeatureMode({ ATTENTION_ENABLED: 'false' })).toBe(false);
  });
  it('enables only in safe local/test oidc postgres mode', () => {
    expect(attentionFeatureMode(safe)).toBe(true);
    for (const patch of [{ NODE_ENV: 'production' }, { AUTH_MODE: 'legacy' }, { PILOT_STORE_MODE: 'memory' }, { ATTENTION_ENABLED: 'yes' }]) {
      expect(() => attentionFeatureMode({ ...safe, ...patch })).toThrow('ATTENTION_CONFIGURATION_INVALID');
    }
  });
});
