import { describe, expect, it } from 'vitest';
import { distributionEnabledForWorkspace } from '../../domain/distribution/distribution.types';
import { resolveAttentionWorkspaceGate } from '../../infra/attention/attention-feature-mode';
import { resolveDistributionFeatureConfig } from '../../infra/distribution/distribution-feature-config';

describe('controlled workspace activation', () => {
  const pilot = 'acceptance-general-9d39aa63';
  const other = 'acceptance-education-9d39aa63';
  const env = {
    DISTRIBUTION_ENABLED: 'true', ATTENTION_ENABLED: 'true',
    DEPLOYMENT_MODE: 'test', NODE_ENV: 'test', AUTH_MODE: 'oidc',
    PILOT_STORE_MODE: 'postgres', DATABASE_URL: 'postgres://local/test',
  };

  function gates(allowlist?: string, enabled = 'true') {
    const config = resolveDistributionFeatureConfig({
      ...env, DISTRIBUTION_ENABLED: enabled, DISTRIBUTION_ALLOWED_WORKSPACES: allowlist,
    });
    return [
      (workspace?: string) => distributionEnabledForWorkspace(config, workspace),
      resolveAttentionWorkspaceGate({ ...env, ATTENTION_ENABLED: enabled, ATTENTION_ALLOWED_WORKSPACES: allowlist }),
    ];
  }

  it('allows only exact configured workspace IDs', () => {
    for (const gate of gates('  ' + pilot + '  ')) {
      expect(gate(pilot)).toBe(true);
      expect(gate(other)).toBe(false);
      expect(gate(pilot.toUpperCase())).toBe(false);
      expect(gate('')).toBe(false);
    }
  });

  it.each([undefined, '', '*', pilot + ',*', pilot + ','])('fails closed for allowlist %s', (allowlist) => {
    for (const gate of gates(allowlist)) expect(gate(pilot)).toBe(false);
  });

  it('requires deployment opt-in even when the workspace is listed', () => {
    for (const gate of gates(pilot, 'false')) expect(gate(pilot)).toBe(false);
  });
});
