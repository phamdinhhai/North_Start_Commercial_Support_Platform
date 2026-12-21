import { describe, expect, it } from 'vitest';
import { attentionFeatureMode, resolveAttentionWorkspaceGate } from './attention-feature-mode';

describe('attentionFeatureMode (GR02-B-01)', () => {
  const safe = {
    ATTENTION_ENABLED: 'true',
    DEPLOYMENT_MODE: 'test',
    NODE_ENV: 'test',
    AUTH_MODE: 'oidc',
    PILOT_STORE_MODE: 'postgres',
    DATABASE_URL: 'postgres://local/test',
  };

  it('defaults disabled', () => {
    expect(attentionFeatureMode({})).toBe(false);
    expect(attentionFeatureMode({ ATTENTION_ENABLED: 'false' })).toBe(false);
  });

  it('enables in safe local/test oidc postgres mode and denies unsafe overrides', () => {
    expect(attentionFeatureMode(safe)).toBe(true);
    expect(attentionFeatureMode({ ...safe, DEPLOYMENT_MODE: 'local' })).toBe(true);
    for (const patch of [
      { NODE_ENV: 'production' },
      { DEPLOYMENT_MODE: 'demo' },
      { DEPLOYMENT_MODE: 'production' },
      { AUTH_MODE: 'legacy' },
      { PILOT_STORE_MODE: 'memory' },
      { ATTENTION_ENABLED: 'yes' },
    ]) {
      expect(() => attentionFeatureMode({ ...safe, ...patch })).toThrow('ATTENTION_CONFIGURATION_INVALID');
    }
    expect(() => attentionFeatureMode({ ...safe, DEPLOYMENT_MODE: 'staging' })).toThrow(/Unsupported deployment mode/);
  });

  it('enables in pilot mode ONLY when ATTENTION_ALLOWED_WORKSPACES explicitly scopes approved workspaces', () => {
    expect(() => attentionFeatureMode({ ...safe, DEPLOYMENT_MODE: 'pilot' })).toThrow('ATTENTION_CONFIGURATION_INVALID');
    expect(() => attentionFeatureMode({ ...safe, DEPLOYMENT_MODE: 'pilot', ATTENTION_ALLOWED_WORKSPACES: '  ' })).toThrow('ATTENTION_CONFIGURATION_INVALID');

    const pilotEnv = {
      ...safe,
      DEPLOYMENT_MODE: 'pilot',
      ATTENTION_ALLOWED_WORKSPACES: 'acceptance-general-9d39aa63',
    };
    expect(attentionFeatureMode(pilotEnv)).toBe(true);
    const gate = resolveAttentionWorkspaceGate(pilotEnv);
    expect(gate('acceptance-general-9d39aa63')).toBe(true);
    expect(gate('ws-unapproved')).toBe(false);
    expect(gate('demo')).toBe(false);
  });

  it('enables in production multi-tenant mode when ATTENTION_ALLOW_ALL_ENTERPRISE_WORKSPACES=true while denying demo workspaces', () => {
    const prodEnv = {
      ...safe,
      NODE_ENV: 'production',
      DEPLOYMENT_MODE: 'production',
      ATTENTION_ALLOW_ALL_ENTERPRISE_WORKSPACES: 'true',
    };
    expect(attentionFeatureMode(prodEnv)).toBe(true);
    const gate = resolveAttentionWorkspaceGate(prodEnv);
    expect(gate('enterprise-uuid-1')).toBe(true);
    expect(gate('demo')).toBe(false);
    expect(gate('demo-workspace')).toBe(false);
  });
});
