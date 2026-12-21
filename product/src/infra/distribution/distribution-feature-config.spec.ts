import { describe, expect, it } from 'vitest';
import { resolveDistributionFeatureConfig } from './distribution-feature-config';

describe('resolveDistributionFeatureConfig', () => {
  it('defaults to disabled (ADR-007) with 3600s TTL', () => {
    expect(resolveDistributionFeatureConfig({})).toEqual({
      enabled: false,
      proposalTtlSeconds: 3600,
    });
    expect(resolveDistributionFeatureConfig({ DISTRIBUTION_ENABLED: 'false' })).toEqual({
      enabled: false,
      proposalTtlSeconds: 3600,
    });
  });

  it('enables only on explicit true and parses bounded TTL', () => {
    expect(
      resolveDistributionFeatureConfig({
        DISTRIBUTION_ENABLED: 'true',
        DISTRIBUTION_ALLOWED_WORKSPACES: ' pilot-a, pilot-b ',
        DISTRIBUTION_PROPOSAL_TTL_SECONDS: '900',
      }),
    ).toEqual({
      enabled: true,
      allowedWorkspaces: ['pilot-a', 'pilot-b'],
      proposalTtlSeconds: 900,
    });
  });

  it('enables for all authenticated enterprise workspaces only when DISTRIBUTION_ALLOW_ALL_ENTERPRISE_WORKSPACES=true in production oidc mode', () => {
    expect(
      resolveDistributionFeatureConfig({
        DISTRIBUTION_ENABLED: 'true',
        DISTRIBUTION_ALLOW_ALL_ENTERPRISE_WORKSPACES: 'true',
        DEPLOYMENT_MODE: 'production',
        AUTH_MODE: 'oidc',
      }),
    ).toEqual({
      enabled: true,
      proposalTtlSeconds: 3600,
    });
    expect(resolveDistributionFeatureConfig({ DISTRIBUTION_ENABLED: 'true' })).toEqual({
      enabled: true,
      allowedWorkspaces: [],
      proposalTtlSeconds: 3600,
    });
  });

  it('fails closed on invalid env values', () => {
    expect(() => resolveDistributionFeatureConfig({ DISTRIBUTION_ENABLED: 'yes' })).toThrow('INVALID_DISTRIBUTION_ENABLED');
    expect(() => resolveDistributionFeatureConfig({ DISTRIBUTION_PROPOSAL_TTL_SECONDS: '0' })).toThrow('INVALID_DISTRIBUTION_PROPOSAL_TTL_SECONDS');
    expect(() => resolveDistributionFeatureConfig({ DISTRIBUTION_PROPOSAL_TTL_SECONDS: 'abc' })).toThrow('INVALID_DISTRIBUTION_PROPOSAL_TTL_SECONDS');
    expect(() => resolveDistributionFeatureConfig({ DISTRIBUTION_PROPOSAL_TTL_SECONDS: '99999999' })).toThrow('INVALID_DISTRIBUTION_PROPOSAL_TTL_SECONDS');
  });
});
